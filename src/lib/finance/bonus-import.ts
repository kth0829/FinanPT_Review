import { z } from "zod";
import { bonusSchema, isStock, paymentSchema, type Bonus, type Payment } from "./bonuses";
import { readFinancialDocument } from "./financial-data-import";
import type { ComparisonItem } from "./payroll-comparison";

const header = bonusSchema.shape;
const payment = paymentSchema.shape;
const partSchema = z.strictObject({
  form:payment.form, state:payment.state, plannedOn:payment.plannedOn, paidOn:payment.paidOn,
  planned:payment.planned, gross:payment.gross, net:payment.net, dcContribution:payment.dcContribution,
  receiptValue:payment.receiptValue, withholding:payment.withholding, deductions:payment.deductions,
  ratioBps:payment.ratioBps, security:payment.security, quantity:payment.quantity, deductionNote:payment.deductionNote,
}).partial();
const patchSchema = z.strictObject({
  kind:header.kind, performanceYear:header.performanceYear, taxYear:header.taxYear.optional(),
  form:header.form.optional(), status:header.status.optional(), plannedOn:header.plannedOn.optional(),
  estimated:header.estimated.optional(), confirmed:header.confirmed.optional(), memo:header.memo.optional(),
  payments:z.array(partSchema).max(100).optional(),
});
export const bonusDocument = z.strictObject({
  schemaVersion:z.literal(2),documentType:z.literal("Financial_Data_Import"),financialType:z.literal("bonus"),
  source:z.literal("bonus_notice"),currency:z.literal("KRW"),unit:z.literal("원"),payload:patchSchema,
});
export type BonusPatch = z.infer<typeof patchSchema>;
export type PartPatch = z.infer<typeof partSchema>;
export const headerLabels = {kind:"성과급 유형",performanceYear:"실적 귀속연도",status:"성과급 상태",form:"대표 지급 형태",
  estimated:"예상 세전 총액",confirmed:"확정 세전 총액",plannedOn:"대표 예정일",taxYear:"확인된 세법상 귀속연도",memo:"메모"};
export const partLabels = {form:"지급 형태",state:"회차 상태",plannedOn:"예정일",planned:"예정 지급·납입액",
  paidOn:"실제 지급·납입일",gross:"실제 세전 지급액",net:"실제 현금 수령액",receiptValue:"교부 시점 평가액",
  dcContribution:"실제 DC 납입액",withholding:"원천징수액",deductions:"기타 공제액",ratioBps:"배분 비율",
  security:"종목명 또는 코드",quantity:"주식 수량",deductionNote:"공제 설명"};
export const amountKeys = new Set(["estimated","confirmed","planned","gross","net","receiptValue","dcContribution","withholding","deductions"]);

export function readBonusNotice(raw:string) {
  const parsed=bonusDocument.safeParse(readFinancialDocument(raw));
  if(!parsed.success){
    const issue=parsed.error.issues[0];
    if(issue.code==="unrecognized_keys")throw new Error("지원하지 않는 정보가 있습니다. 문서 번호나 거래 연결을 제외하고 추출 지침을 확인하세요.");
    const index=issue.path[2];
    const fields:Record<string,string>=typeof index==="number"?partLabels:headerLabels;
    const label=fields[String(issue.path.at(-1))]??"문서 형식과 필수 정보";
    const prefix=typeof index==="number" ? (index+1)+"회차 · " : "";
    throw new Error(prefix+label+" 값을 확인하세요. 원화는 0 이상의 정수, 날짜는 YYYY-MM-DD 형식입니다.");
  }
  return parsed.data.payload;
}
export function bonusPrompt(){
  return ["성과급 안내에서 확인되는 사실만 추출해 UTF-8 JSON 또는 JSON 코드 블록 하나로 반환하세요.",
    "종류와 실적연도가 불명확하면 사용자에게 확인하세요. 없는 필드는 생략하세요. 실명·사번·계좌번호·문서 ID·연결 거래는 제외하세요.",
    "전체 예상·확정 세전 금액과 회차 금액을 구분하세요. 회차는 이번 안내에 나온 것만 작성하세요. 날짜, 세율, 완료 여부를 추측하지 마세요.",
    "배분 예정액은 planned, 실제 세전액은 gross, 현금 수령은 net, 주식 교부 평가는 receiptValue, 확인된 DC 납입은 dcContribution입니다. DC 배분을 납입으로 바꾸지 마세요.",
    "실적연도와 확인된 세법상 귀속연도를 구분하세요. 지급 안내 일부만 보고 전체 지급 완료를 결정하지 마세요. 원화 금액은 0 이상의 정수로 쓰고 모르는 정보는 생략하세요.",
    "ratioBps는 1%=100입니다. 예정과 실제 날짜를 구분하고 원문에 없는 합계를 계산하지 마세요.",
    JSON.stringify(z.toJSONSchema(bonusDocument)), "가상 예시", JSON.stringify({schemaVersion:2,documentType:"Financial_Data_Import",financialType:"bonus",source:"bonus_notice",currency:"KRW",unit:"원",payload:{kind:"PS",performanceYear:2031,status:"확정",confirmed:12000,payments:[{form:"DC",state:"예정",planned:3000,plannedOn:"2032-03-15"}]}})].join("\n\n");
}

function supplied<T extends object>(value:T) {
  return Object.fromEntries(Object.entries(value).filter(([,v])=>v!==undefined && v!==null && v!==""));
}
function emptyPart(id:string):Payment {
  return {id,form:"기타",state:"예정",plannedOn:null,paidOn:null,planned:null,gross:null,net:null,
    withholding:null,deductions:null,deductionNote:"",ratioBps:null,security:"",quantity:"",receiptValue:null,incomeId:""};
}

// A suggested match may skip a manual choice only for an already recorded, dated fact.
// Changed facts always need an explicit installment selection.
export function unchangedPart(p:PartPatch, existing:Payment[]) {
  if(!p.form || p.form==="미확인" || !(p.paidOn || p.plannedOn))return undefined;
  const fields=Object.entries(supplied(p));
  const matches=existing.filter(e=>fields.every(([k,v])=>e[k as keyof Payment]===v));
  return matches.length===1?matches[0].id:undefined;
}

export function mergeBonusNotice(input:BonusPatch,previous:Bonus|null,matches:string[],newIds:string[]) {
  const parsed=patchSchema.safeParse(input);
  if(!parsed.success)throw new Error("성과급 유형, 연도, 날짜와 원 단위 정수 금액을 확인하세요.");
  const patch=parsed.data;
  if(previous && (previous.kind!==patch.kind || previous.performanceYear!==patch.performanceYear))throw new Error("성과급 유형과 실적연도를 다시 확인하세요.");
  if(patch.status==="예상" && patch.confirmed!=null)throw new Error("예상 안내의 금액을 확정 총액으로 반영할 수 없습니다.");
  const {payments:incoming=[],...facts}=patch;
  const parts=previous?.payments.map(p=>({...p}))??[];
  const used=new Set<string>();
  for(const [i,p] of incoming.entries()){
    if(!Object.keys(supplied(p)).length)throw new Error("내용이 없는 회차를 확인하세요.");
    const target=matches[i] || unchangedPart(p,previous?.payments??[]);
    if(previous?.payments.length && !target)throw new Error("안내의 회차가 기존 어느 회차인지 선택하세요.");
    const old=previous?.payments.find(x=>x.id===target);
    if(target && target!=="new" && !old)throw new Error("선택한 회차가 변경되었습니다.");
    if(target==="new" && unchangedPart(p,previous?.payments??[]))throw new Error("내용이 일치하는 회차가 있습니다. 해당 회차를 선택하세요.");
    const id=old?.id??newIds[i];
    if(!id || used.has(id))throw new Error("여러 안내 행을 같은 회차로 지정할 수 없습니다.");
    used.add(id);
    if(!old && (!p.form || !p.state))throw new Error("새 회차의 지급 형태와 상태를 확인하세요.");
    if(p.state && p.state!=="지급" && [p.paidOn,p.gross,p.net,p.receiptValue,p.dcContribution,p.withholding,p.deductions].some(v=>v!=null))
      throw new Error("예정·취소 안내에 실제 지급 정보가 있습니다.");
    const next={...(old??emptyPart(id)),...supplied(p)} as Payment;
    if(old && p.form==="미확인")next.form=old.form;
    if(old?.state==="지급" && p.state==="예정"){
      if(p.form && p.form!=="미확인" && p.form!==old.form)throw new Error("예정 안내의 지급 형태가 완료 회차와 다릅니다. 반영 대상을 확인하세요.");
      next.state="지급";
    }
    if(old?.state==="취소" && p.state && p.state!=="취소")throw new Error("취소한 회차를 다시 사용할지 직접 확인하세요.");
    if(old)parts[parts.findIndex(x=>x.id===id)]=next;else parts.push(next);
  }
  const b={taxYear:null,plannedOn:null,estimated:null,confirmed:null,memo:"",...previous,...supplied(facts),payments:parts};
  if(!b.form || b.form==="미확인")b.form=previous?.form??"미확인";
  if(!b.status)throw new Error("성과급 상태를 확인하세요.");
  // Cancellation is a separate decision, never a step after payment.
  if(previous?.status==="취소" && b.status!=="취소")
    throw new Error("취소된 성과급입니다. 재개 여부는 성과급 관리에서 직접 확인하세요.");
  if(b.status==="취소" && previous?.payments.some(p=>p.state==="지급"))
    throw new Error("실제 지급된 회차가 있어 전체 성과급을 취소할 수 없습니다.");
  const order=["예상","확정","부분 지급","지급 완료"];
  if(previous && b.status!=="취소" && order.indexOf(b.status)<order.indexOf(previous.status))b.status=previous.status;
  const validated=bonusSchema.safeParse(b);
  if(!validated.success)throw new Error(validated.error.issues.map(i=>i.code==="custom"?i.message:"지급 형태·날짜·금액을 확인하세요.").join(" "));
  return validated.data;
}

export function bonusChanges(old:Bonus|null,next:Bonus):ComparisonItem[] {
  const result:ComparisonItem[]=[];
  function fields(labels:Record<string,string>, before:object|null, after:object, prefix="") {
    for(const [key,label] of Object.entries(labels)){
      const a=Reflect.get(before??{},key)??null,b=Reflect.get(after,key)??null;
      if((a===null || a==="") && (b===null || b===""))continue;
      const money=amountKeys.has(key);
      const show=(v:unknown)=>v==null||v===""?"미확인":money?Number(v).toLocaleString("ko-KR")+"원":key==="ratioBps"?Number(v)/100+"%":String(v);
      result.push({label:prefix+label,before:show(a),after:show(b),changes:[a===b?"변경 없음":a==null||!before?"신규 추가":money?"금액 변경":"메타데이터 변경"],
        ...(money && a!==b && typeof a==="number" && typeof b==="number" && {delta:(BigInt(b)-BigInt(a)).toLocaleString("ko-KR")+"원"})});
    }
  }
  fields(headerLabels,old,next);
  next.payments.forEach((p,i)=>{
    const before=old?.payments.find(part=>part.id===p.id)??null;
    const prefix=(i+1)+"회차 · ";
    if(old && !before){
      const values=Object.entries(partLabels).flatMap(([key,label])=>{
        const value=Reflect.get(p,key);
        if(value==null || value==="")return [];
        const text=amountKeys.has(key)?value.toLocaleString("ko-KR")+"원":key==="ratioBps"?value/100+"%":String(value);
        return [label+" "+text];
      });
      if(p.incomeId)values.push("수입 거래 연결됨");
      result.push({label:prefix+"회차 추가",before:"",after:values.join(" · "),changes:["신규 추가"]});
      return;
    }
    fields(partLabels,before,p,prefix);
    if((before?.incomeId??"")!==p.incomeId){
      result.push({label:prefix+"수입 거래",before:before?.incomeId?"연결됨":"미연결",
        after:p.incomeId?before?.incomeId?"다른 거래 연결":"연결됨":"연결 해제",changes:["메타데이터 변경"]});
    }
  });
  old?.payments.forEach((p,i)=>{
    if(next.payments.some(part=>part.id===p.id))return;
    result.push({label:(i+1)+"회차 · "+p.form,before:[p.state,p.paidOn??p.plannedOn,
      ...Object.entries(partLabels).filter(([k])=>amountKeys.has(k) && Reflect.get(p,k)!=null)
        .map(([k,label])=>label+" "+Reflect.get(p,k).toLocaleString("ko-KR")+"원"),
      p.incomeId?"수입 거래 연결됨":""].filter(Boolean).join(" · "),after:"회차 삭제",changes:["삭제"]});
  });
  return result;
}
export function visiblePartFields(p:PartPatch) {
  return (Object.keys(partLabels) as (keyof PartPatch)[]).filter(k=>{
    if(p[k]!=null && p[k]!=="")return true;
    if(["form","state","plannedOn","planned","ratioBps"].includes(k))return true;
    if(["security","quantity"].includes(k))return p.form && isStock(p.form);
    if(p.state!=="지급")return false;
    if(k==="net")return p.form!=="DC" && !(p.form && isStock(p.form));
    if(k==="dcContribution")return p.form==="DC";
    if(k==="receiptValue")return p.form && isStock(p.form);
    return true;
  });
}
