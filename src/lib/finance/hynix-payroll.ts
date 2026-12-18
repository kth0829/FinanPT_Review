import { z } from "zod";
import { normalizePayrollV2, type FinancialDraft } from "./financial-data-import";

export type ConfirmedDates = { period:string; scheduledOn:string };
export class PayrollDatesNeeded extends Error {}
const normalize=(s:string)=>s.normalize("NFKC").replace(/\s+/g," ").trim();
export function isHynixPayroll(text:string) {
  return /■\s*(?:급여\s*개요|지급\s*내역|공제\s*내역)/u.test(text);
}

function dates(lines:string[], confirmed?:ConfirmedDates):ConfirmedDates {
  const periods=new Set<string>(), years=new Set<string>(), payDays=new Set<string>();
  const two=(n:string)=>n.padStart(2,"0");
  let hasTitle=false;
  for(const line of lines){
    if(/\d{1,2}\s*월\s*급여\s*명세서/.test(line))hasTitle=true;
    for(const m of line.matchAll(/(?:(\d{4})\s*년\s*)?(\d{1,2})\s*월\s*(?:급여\s*명세서|현재\s*누계액)/g)){
      if(m[1])years.add(m[1]);
      periods.add(two(m[2]));
    }
    for(const m of line.matchAll(/(?:(\d{4})\s*년\s*)?(\d{1,2})\s*월\s*(\d{1,2})\s*일(?:에)?\s*(?:급여\s*)?(?:계좌(?:로|에)\s*)?(?:지급|입금)/g)){
      if(m[1])years.add(m[1]);payDays.add(two(m[2])+"-"+two(m[3]));
    }
    const explicit=/지급\s*(?:예정)?일\s*[:：]?\s*(\d{4})[-./년]\s*(\d{1,2})[-./월]\s*(\d{1,2})/.exec(line);
    if(explicit){years.add(explicit[1]);payDays.add(two(explicit[2])+"-"+two(explicit[3]));}
  }
  const year=[...years][0], month=[...periods][0], pay=[...payDays][0];
  const inferred={period:year+"-"+month,scheduledOn:year+"-"+pay};
  if(lines.some(line=>/^■\s*\d{4}\s*년\s*\d{1,2}\s*월\s*현재\s*누계액/.test(line)) && hasTitle && years.size===1 && periods.size===1 && payDays.size===1 && pay.startsWith(month+"-") &&
    z.iso.date().safeParse(inferred.scheduledOn).success)return inferred;
  if(confirmed && /^\d{4}-(0[1-9]|1[0-2])$/.test(confirmed.period) && z.iso.date().safeParse(confirmed.scheduledOn).success)return confirmed;
  throw new PayrollDatesNeeded("날짜 확인 필요 · 문자에 나온 연월·지급일이 불완전하거나 서로 다릅니다. 확인한 두 날짜를 입력하고 다시 미리보세요.");
}

const overviewLabels=["총지급액","공제계","저축/상환","차인지급액"] as const;
const points={"하이웰포인트":"hiwell","농산물포인트":"farm"} as const;
type Section="급여개요"|"지급내역"|"공제내역"|"저축/상환내역";

// Split once so a malformed amount (e.g. 1,23) cannot become part of the label.
function splitItem(raw:string) {
  const text=raw.replace(/^[-·ㆍ▶▷]\s*/,"");
  const colon=text.indexOf(":");
  const separator=colon>=0 ? colon : text.search(/,|\s+(?=[+\-−₩]?\d)/);
  if(separator<1)return null;
  const label=text.slice(0,separator).trim();
  const amount=text.slice(separator+1).trim();
  const match=/^(\d+|\d{1,3}(?:,\d{3})+)\s*원?\s*(\(\s*과표\s*\))?$/.exec(amount);
  if(!label || !match)return null;
  const value=Number(match[1].replaceAll(",",""));
  if(!Number.isSafeInteger(value))return null;
  return {label:label+(match[2]?"(과표)":""), value};
}

function isMetadata(raw:string) {
  const compact=raw.replaceAll(" ","");
  return /^(?:\[Web발신\]|(?:수신자|성명|이름|사번|사원번호|직원번호|연락처|전화번호|계좌번호)[:：])/.test(compact) ||
    /^(?:수신자|성명|이름|사\s*번|사원번호|직원번호|연락처|전화번호|계좌번호)\s+/.test(raw) ||
    /^(?:항목명?|구분)금액$|^(?:\(?단위:?원\)?|통화:?KRW)$/.test(compact) ||
    /월급여명세서|월\d{1,2}일(?:에)?(?:급여)?(?:계좌(?:로|에))?(?:지급|입금)/.test(compact) ||
    /^지급(?:예정)?일:/.test(compact) ||
    /^(?:SK하이닉스|SKhynix)(?:입니다[.!]?|[.!])?$/i.test(compact) ||
    (/^(?:※|안내\s*:)/.test(raw) && /(?:니다|세요)[.!]?$/.test(raw) && !/[\d,]+\s*원/.test(raw));
}

export function readHynixDraft(text:string,confirmed?:ConfirmedDates):FinancialDraft {
  if(text.length>30000)throw new Error("급여 문자는 30,000자 이내로 입력하세요.");
  const input=text.split(/\r\n?|\n/);
  const lines:FinancialDraft["payload"]["lines"]=[];
  const summary=new Map<string,number>();
  const sections=new Set<Section>();
  const dateLines:string[]=[];
  let cumulativePay:number|null=null;
  let section:Section|"excluded"|"cumulative"|"contact"|null=null;
  for(const [index,line] of input.entries()){
    const raw=normalize(line), compact=raw.replaceAll(" ","");
    const issue=(reason:string)=>new Error((index+1)+"행 "+(section??"구역 밖")+" 확인 필요 · "+reason);
    if(/^■.*(?:USD|달러|만원|천원|EUR|엔화)|^(?!(?:\(?단위:?원\)?|통화:?KRW)$)(?:\(?단위|통화)/i.test(compact))
      throw issue("지원 단위는 KRW 원입니다. 원본 통화·단위를 확인하세요.");
    const header=/^■(급여개요|지급내역|공제내역|저축\/상환(?:상세)?(?:내역)?)(?:\(단위:?원\))?[:■]?$/.exec(compact);
    if(header){section=header[1].startsWith("저축/상환")?"저축/상환내역":header[1] as Section;sections.add(section);continue;}
    if(/^■(?:(?:\d{4}년)?\d{1,2}월)?현재누계액/.test(compact)){section="cumulative";dateLines.push(raw);continue;}
    if(/^(?:[■※▷▶☞☎*·\[\]-])*(?:문의처|문의전화|급여문의|문의:)/.test(compact)){section="contact";continue;}
    if(/^(?:[■※▷▶☞☎*·\[\]-])*(?:연차내역|안내문|안내사항)(?:$|[:(■\]])/.test(compact)){section="excluded";continue;}
    if(raw.startsWith("■"))section=null;
    if(section==="contact")continue;
    dateLines.push(raw);
    if(section==="excluded" || !raw || /^[-─━=_.＊*·\s]+$/u.test(raw) || isMetadata(raw))continue;
    if(section==="cumulative" && /^급여\s*상세\s*내역은/.test(raw))continue;
    if(section==="cumulative" && !/^(?:급여|총지급액)(?:[\s:,]|$)/.test(raw)){
      if(/^[-\d,. ]+$/.test(raw))throw issue("누계액의 항목명을 확인하세요.");
      continue;
    }
    if(section===null && !/[:₩]|(?:\s|,)[+\-−]?\d|[\d,]\s*원|^\d+$/.test(raw))continue;
    const item=splitItem(line.trim().replace(/[：]/g,":").replace(/，/g,","));
    if(!item)throw issue("항목명 또는 금액 형식을 확인하세요. 음수·소수·잘못된 쉼표·저장 범위를 초과한 금액은 지원하지 않습니다.");
    const {label,value}=item, name=normalize(label).replaceAll(" ","");
    if(label.length>80 || !/\p{L}/u.test(label) || /[:@=,]|\d{6,}|\d{2,4}[- ]\d{3,4}[- ]\d{4}|(?:사번|사원번호|주민등록|계좌번호|전화번호|수신자|성명)/.test(name))
      throw issue("항목명에 식별 정보 또는 잘못된 구분자가 있습니다.");
    if(section==="cumulative"){
      if(cumulativePay!==null)throw issue("현재누계 급여가 여러 번 기재되었습니다.");
      cumulativePay=value;continue;
    }
    if(section==="급여개요"){
      if(!overviewLabels.some(s=>s===name))throw issue("인식되지 않은 개요 항목입니다.");
      if(summary.has(name))throw issue("같은 개요 합계가 반복되었습니다.");
      summary.set(name,value);continue;
    }
    if(overviewLabels.some(s=>s===name) || /(?:합계|소계|총계)$/.test(name))throw issue("상세 항목과 합계 행을 구분하세요.");
    const point=name.replace("(과표)","");
    const group=!section?"unclassified":name.includes("(과표)") && Object.hasOwn(points,point)?points[point as keyof typeof points]:
      /과표|비현금|현물|포인트|상품권/.test(name)?"unclassified":
      section==="공제내역"?"deductions":section==="저축/상환내역"?"separate":"earnings";
    lines.push({group,label,amount:value});
  }
  for(const required of ["급여개요","지급내역","공제내역"] as const)
    if(!sections.has(required))throw new Error(required+" 구역 제목을 확인하세요.");
  for(const label of overviewLabels)if(!summary.has(label))throw new Error("급여개요 확인 필요 · "+label+"이 누락되었습니다.");
  const estimated=dateLines.some(line=>/(?:예상|잠정|가안).{0,10}급여\s*명세서|급여\s*명세서\s*\((?:예상|잠정|가안)\)/.test(line));
  return normalizePayrollV2({...dates(dateLines,confirmed),status:estimated?"estimated":"confirmed",lines,cumulativePay,totals:{
    earnings:summary.get("총지급액")!,deductions:summary.get("공제계")!,separate:summary.get("저축/상환")!,net:summary.get("차인지급액")!
  }});
}
