import { isHynixPayroll, readHynixDraft, type ConfirmedDates } from "./hynix-payroll";
import { maxImportBytes, parseImportJson } from "./import-json";
export { maxImportBytes, parseImportJson } from "./import-json";
import { normalizePayrollV2, validateFinancialDraft, type FinancialDraft } from "./financial-data-import";
import { z } from "zod";
import { payrollTotals, type PayrollLine } from "./payroll";

export const importKinds = ["balance","payroll","bonus","goal"] as const;
export const kindLabels = {balance:"자산·부채", payroll:"급여", bonus:"성과급", goal:"재무 목표"};
export const importKey = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/);
export const documentId = z.string().regex(/^[a-zA-Z0-9]{20}$/);
export const rowSchema = z.strictObject({
  key: importKey, type: z.enum(importKinds), action: z.enum(["create","update"]),
  targetId: documentId.optional(), parentKey: importKey.optional(), data: z.record(z.string(),z.unknown()),
}).refine(r => !r.targetId || r.action==="update", "targetId는 update에서만 사용합니다.")
  .refine(r => !r.parentKey || (r.type==="balance" && !Object.hasOwn(r.data,"parentId")), "parentKey와 parentId를 함께 지정할 수 없습니다.");
export type ImportRow = z.infer<typeof rowSchema>;
export function readImportMarkdown(text:string):unknown[] {
  if(new TextEncoder().encode(text).length>maxImportBytes)throw new Error("파일은 1 MiB 이하로 나누세요.");
  const fences=[...text.replace(/^\uFEFF/,"").replaceAll("\r\n","\n").matchAll(/^```json[ \t]*\n([\s\S]*?)\n```[ \t]*$/gm)];
  if(fences.length!==1)throw new Error("가져오기 전용 JSON 블록 한 개가 필요합니다.");
  const json=parseImportJson(fences[0][1]);
  const envelope=z.strictObject({format:z.literal("FinanPT_Import"),version:z.literal(1),records:z.array(z.unknown()).min(1).max(100)}).safeParse(json);
  if(!envelope.success)throw new Error("FinanPT_Import 버전 1의 records 배열(1~100건)이 필요합니다. Review 보고서는 가져올 수 없습니다.");
  return envelope.data.records;
}

export async function importId(type:ImportRow["type"],key:string) {
  const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode("FinanPT_Import_v1/"+type+"/"+key));
  return Array.from(new Uint8Array(bytes).slice(0,10),b=>b.toString(16).padStart(2,"0")).join("");
}

const moneyPattern=/^(?:\d+|\d{1,3}(?:,\d{3})+)\s*원?$/;
const amount=(text:string)=>{
  if(!moneyPattern.test(text))throw new Error("원화는 양의 정수 또는 0으로 입력하세요.");
  const value=Number(text.replace(/[,원\s]/g,""));
  if(!Number.isSafeInteger(value))throw new Error("원화 금액 범위를 초과했습니다.");
  return value;
};
const heading:Record<string,PayrollLine["group"]>={"지급":"earnings","지급항목":"earnings","지급내역":"earnings","공제":"deductions","공제항목":"deductions","공제내역":"deductions","별도저축":"separate","별도저축·급여공제":"separate"};
const known:Record<string,PayrollLine["group"]>={기본급:"earnings",고정시간외수당:"earnings",기타수당:"earnings",식대:"earnings",
  소득세:"deductions",지방소득세:"deductions",국민연금:"deductions",건강보험:"deductions",장기요양보험:"deductions",고용보험:"deductions",저축:"separate",별도급여공제:"separate"};
const totalNames:Record<string,keyof ReturnType<typeof payrollTotals>>={"세전총지급액":"earnings","총지급액":"earnings","지급합계":"earnings","지급총액":"earnings","지급액계":"earnings","공제합계":"deductions","공제총액":"deductions","총공제액":"deductions","공제액계":"deductions","별도저축합계":"separate","실수령액":"net","차인지급액":"net"};
function dateValue(raw:string,monthOnly:boolean){
  const pattern=monthOnly?/^(\d{4})[-./년]\s*(\d{1,2})월?$/:/^(\d{4})[-./년]\s*(\d{1,2})[-./월]\s*(\d{1,2})일?$/;
  const m=pattern.exec(raw);
  if(!m)throw new Error("급여 대상 연월 또는 급여 지급일 형식을 확인하세요.");
  return m.slice(1).map(s=>s.padStart(2,"0")).join("-");
}

export function readPayrollTextDraft(text:string, confirmed?:ConfirmedDates):FinancialDraft {
  if(!text.trim() || text.length>30000)throw new Error("급여명세서 텍스트를 30,000자 이내로 입력하세요.");
  if(isHynixPayroll(text))return readHynixDraft(text,confirmed);
  let period="", paidOn="", actualDate=false, deposit:number|undefined, group:PayrollLine["group"]|undefined;
  const lines:PayrollLine[]=[], totals=new Map<keyof ReturnType<typeof payrollTotals>,number>();
  const fail=(n:number)=>new Error(n+"행을 확인하세요. 항목은 한 줄에 하나씩 입력하고 구분이나 금액을 명시하세요.");
  // Preserve the section for each amount column when copying spreadsheet-like payslips.
  let columns:PayrollLine["group"][]=[];
  const entries:{text:string;line:number;group?:PayrollLine["group"]}[]=[];
  for(const [index,source] of text.split(/\r?\n/).entries()){
    const cells=source.split("\t").map(cell=>cell.trim());
    if(cells.length>=4 && cells.length%2===0){
      const sections=cells.filter((_,i)=>i%2===0).map(s=>heading[s.replaceAll(" ","")]);
      if(sections.every(s=>typeof s==="string") && cells.every((s,i)=>i%2===0 || /^(?:금액|지급액|공제액)$/.test(s))){
        columns=sections;continue;
      }
      if(cells.length!==columns.length*2)throw fail(index+1);
      for(const [i,section] of columns.entries()){
        const label=cells[i*2], value=cells[i*2+1];
        if(!label && !value)continue;
        if(!label || !value)throw fail(index+1);
        entries.push({text:label+": "+value,line:index,group:section});
      }
    }else{
      columns=[];
      entries.push({text:source,line:index});
    }
  }
  for(const {text:line,line:i,group:columnGroup} of entries){
    const trimmed=line.trim();
    if(!trimmed || /^(급여\s*명세서|임금\s*명세서)$/.test(trimmed))continue;
    const h=trimmed.replace(/[\s\[\]:：]/g,"");
    if(Object.hasOwn(heading,h)){group=heading[h];continue;}
    const match=/^(.+?)(?:\s*[:：\t]\s*|\s+)(\d.+?|\d)$/.exec(trimmed);
    if(!match)throw fail(i+1);
    const label=match[1].trim(), normalized=label.replaceAll(" ",""), value=match[2].trim();
    if(["급여대상연월","대상연월","귀속연월","급여연월"].includes(normalized)){
      if(period)throw fail(i+1); period=dateValue(value,true);continue;
    }
    if(["실제지급일","지급일","급여지급일"].includes(normalized)){
      if(paidOn)throw fail(i+1); paidOn=dateValue(value,false);actualDate=normalized==="실제지급일";continue;
    }
    const won=amount(value);
    if(["실제입금액","실제계좌입금액"].includes(normalized)){if(deposit!==undefined)throw fail(i+1);deposit=won;continue;}
    if(Object.hasOwn(totalNames,normalized)){
      const field=totalNames[normalized];if(totals.has(field))throw fail(i+1);totals.set(field,won);continue;
    }
    if(/합계|^총|총액|소계|누계|총계|실수령|지급액계|공제액계|계좌번호|사번|사원번호|주민등록|사업자번호/.test(normalized))throw fail(i+1);
    const recognized=Object.hasOwn(known,normalized)?known[normalized]:undefined;
    const declared=columnGroup??group;
    if(declared && recognized && declared!==recognized)throw fail(i+1);
    const section=recognized??declared;
    if(!section)throw fail(i+1);
    lines.push({group:section,label,amount:won});
  }
  if(!period || !paidOn)throw new Error("급여 대상 연월과 급여 지급일을 모두 입력하세요.");
  const calculated=payrollTotals(lines);
  for(const [key,value] of totals)if(calculated[key]!==BigInt(value))throw new Error("명세서 합계와 추출 항목이 일치하지 않습니다. 누락·중복된 행을 확인하세요.");
  const draft=normalizePayrollV2({period,scheduledOn:paidOn,lines,totals:{
    earnings:totals.get("earnings")??null,deductions:totals.get("deductions")??null,
    separate:totals.get("separate")??null,net:totals.get("net")??null}});
  if(actualDate){draft.payload.paidOn=paidOn;draft.payload.scheduledOn=null;}
  draft.payload.deposit=deposit??null;
  return draft;
}

export function parsePayrollText(text:string, confirmed?:ConfirmedDates):ImportRow {
  const draft=readPayrollTextDraft(text,confirmed);
  const checked=validateFinancialDraft(draft);
  if(!checked.record)throw new Error(checked.errors.join(" / "));
  return checked.record;
}
