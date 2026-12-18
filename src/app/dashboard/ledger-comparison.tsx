import { hasChange, type ComparisonItem } from "@/lib/finance/payroll-comparison";

function ComparisonTable({rows}:{rows: ComparisonItem[]}) {
  return <div className="ledger-table-wrap"><table className="ledger-table">
    <thead><tr>{["항목", "검토 상태", "기존 기록", "반영 후", "금액 차이"].map(h=><th key={h} scope="col">{h}</th>)}</tr></thead>
    <tbody>{rows.map((r,i)=><tr key={i} className={r.after==="취소" || r.changes.includes("삭제")?"notice-cancel":undefined}><th scope="row">{r.label}</th><td>{r.changes.join(" · ")}</td><td>{r.before}</td><td>{r.after}</td><td>{r.delta??"—"}</td></tr>)}</tbody>
  </table></div>;
}

export function LedgerComparison({items,compact=false}:{items:ComparisonItem[];compact?:boolean}) {
  const changed=items.filter(hasChange);
  const kept=items.filter(item=>item.changes.includes("기존 확인값 유지"));
  const unchanged=items.filter(item=>item.changes.includes("변경 없음"));
  const monetary=changed.some(item=>item.changes.includes("금액 변경") || (item.changes.includes("신규 추가") && item.after.endsWith("원")) || (item.delta && item.delta!=="0원"));
  return <section className="ledger-comparison" aria-label="항목별 금융정보 비교">
    {!compact && <h4>반영할 변경 {changed.length}건</h4>}
    {!monetary && !compact && <p>항목 금액 변경 없음</p>}
    {changed.some(r=>r.changes.includes("항목명 변경")) && <p>항목명 변경은 분류와 금액이 같고 이전·이후에 한 건씩만 남은 항목을 짝지어 표시합니다.</p>}
    {!compact && changed.some(r=>r.changes.includes("삭제")) && changed.some(r=>r.changes.includes("신규 추가")) &&
      <p>대응 관계를 특정할 수 없는 항목은 삭제와 신규 추가로 각각 표시합니다. 승인 전에 두 목록을 확인하세요.</p>}
    {changed.length>0 && <ComparisonTable rows={changed}/>}
    {kept.length>0 && <details><summary>기존 확인값 유지 · {kept.length}건</summary><p>가져온 자료에서 확인되지 않아 기존 값을 유지합니다.</p><ComparisonTable rows={kept}/></details>}
    {unchanged.length>0 && <details><summary>{compact?"변경 없는 항목 및 기존 확인값 유지":"변경 없는 항목 · "+unchanged.length+"건"}</summary><ComparisonTable rows={unchanged}/></details>}
  </section>;
}
