import { bonusChanges } from "@/lib/finance/bonus-import";
import { bonusSchema } from "@/lib/finance/bonuses";
import type { PreviewRow } from "@/lib/firebase/import-ledger";
import { groupLabels, payrollTotals, type PayrollLine } from "@/lib/finance/payroll";

import { LedgerComparison } from "./ledger-comparison";

const labels:Record<string,string>={name:"이름",category:"유형",amount:"금액",asOf:"평가 기준일",scope:"평가 구분",parentId:"연결 계좌 ID",
  accountName:"계좌명",institution:"금융기관",memo:"메모",period:"급여 대상 연월",paidOn:"실제 지급일",cumulativePay:"현재누계 급여 (참고)",scheduledOn:"급여 지급일",statement:"명세서 출처·기준일",taxReferences:"과세 참고 (현금 합산 제외)",taxYear:"세법상 귀속연도",
  deposit:"실제 입금액",incomeId:"연결 수입 거래",lines:"급여 항목",kind:"성과급 유형",performanceYear:"실적 귀속연도",form:"지급 형태",
  status:"상태",plannedOn:"지급 예정일",estimated:"예상액",confirmed:"확정액",payments:"지급 회차",type:"목표 유형",targetOn:"목표 날짜",
  treatment:"목표 용도",priority:"우선순위"};
function show(value:unknown,key:string):string {
  if(key==="lines" && Array.isArray(value)){
    return (value as PayrollLine[]).map(line=>groupLabels[line.group]+" · "+line.label+" · "+line.amount.toLocaleString("ko-KR")+"원").join("\n");
  }
  if(key==="taxReferences" && value && typeof value==="object"){
    return Object.entries(value).map(([k,v])=>(k==="hiwell"?"하이웰포인트":"농산물 포인트")+" · "+v.toLocaleString("ko-KR")+"원").join(" / ") || "항목 없음";
  }
  if(key==="statement" && value && typeof value==="object" && "asOf" in value)return "급여명세서 · "+(value.asOf??"기준일 미확인");
  if(value===undefined)return "—";
  if(value===null)return "미확인";
  if(value==="")return "미입력";
  if(typeof value==="object")return JSON.stringify(value,null,2);
  return String(value);
}
export function ImportDifference({row}:{row:PreviewRow}) {
  if(!row.after)return null;
  if("payments" in row.after){
    if(row.status==="변경 없음")return null;
    const before=row.before?bonusSchema.parse(row.before):null;
    return <LedgerComparison compact items={bonusChanges(before,bonusSchema.parse(row.after))}/>;
  }
  if(row.payrollComparison){
    if(!row.before && !row.save && row.candidates?.length)return null;
    const oldLines=row.before?.lines as PayrollLine[]|undefined;
    const newLines=row.after.lines as PayrollLine[];
    const oldNet=oldLines && payrollTotals(oldLines).net;
    const newNet=payrollTotals(newLines).net;
    return <>
      {oldNet!==undefined && oldNet!==newNet && <p className="ledger-net">계산 실수령액 <strong>{oldNet.toLocaleString("ko-KR")}원 → {newNet.toLocaleString("ko-KR")}원</strong></p>}
      <LedgerComparison items={row.payrollComparison}/>
    </>;
  }
  return <details open={row.status==="기존 항목 수정"}><summary>반영 값과 기존 값 비교</summary>
          <dl>{Object.entries(row.after).filter(([k,v])=>!row.before || JSON.stringify(row.before[k])!==JSON.stringify(v)).map(([k,v])=>
            <div key={k}><dt>{labels[k]??k}</dt><dd>{row.before && <><del>{show(row.before[k],k)}</del>{" → "}</>}{show(v,k)}</dd></div>)}</dl></details>;
}
