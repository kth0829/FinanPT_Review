import { useEffect, useRef } from "react";
import { won } from "@/lib/finance/balances";
import { groups, payrollTotals, reconcilePayroll, type Payroll, type Group } from "@/lib/finance/payroll";
import type { TransactionRow } from "@/lib/firebase/transactions";

const sectionNames: Record<Group, string> = {
  earnings: "지급내역",
  deductions: "공제내역",
  separate: "별도 저축·상환",
};
const sumLabels: Record<Group, string> = {
  earnings: "총지급액",
  deductions: "공제 합계",
  separate: "저축·상환 합계",
};

export function PayrollDetail({ slip, income, edit, back }: {
  slip: Payroll; income?: TransactionRow; edit: () => void; back: () => void;
}) {
  const backButton = useRef<HTMLButtonElement>(null);
  useEffect(() => { backButton.current?.focus(); }, []);
  const sums = payrollTotals(slip.lines);
  const check = reconcilePayroll(slip, income);
  const points = slip.taxReferences;
  const linkLabel = !slip.incomeId ? "미연결" : income ? income.title : "연결된 거래 없음";

  return <article className="payslip-detail" aria-label="급여 명세 상세">
    <div className="payslip-toolbar">
      <button type="button" ref={backButton} onClick={back}>목록으로</button>
      <button type="button" onClick={edit}>수정</button>
    </div>
    <section aria-label="급여 개요">
      <h3>급여 개요</h3>
      <dl className="payslip-facts">
        {slip.statement?.asOf && <div><dt>가져온 급여명세서 기준일</dt><dd>{slip.statement.asOf??"미확인"}</dd></div>}
        <div><dt>급여 대상 연월</dt><dd>{slip.period}</dd></div>
        <div><dt>급여 지급일</dt><dd>{slip.scheduledOn ?? "미확인"}</dd></div>
        <div><dt>실제 지급일</dt><dd>{slip.paidOn ?? "미확인"}</dd></div>
        <div><dt>실제 입금액</dt><dd>{slip.deposit === null ? "미확인" : won(slip.deposit)}</dd></div>
        <div><dt>수입 거래</dt><dd>{income && "연결 · "}{linkLabel}{income && <small>{income.day} · {won(income.amount)}</small>}</dd></div>
        {slip.cumulativePay!==undefined && <div><dt>현재누계 급여 (참고)</dt><dd>{won(slip.cumulativePay)}</dd></div>}
        {slip.taxYear !== null && <div><dt>세법상 귀속연도</dt><dd>{slip.taxYear}년</dd></div>}
        {groups.map(group => <div key={group}><dt>{sumLabels[group]}</dt><dd>{won(sums[group])}</dd></div>)}
        <div className="payslip-net"><dt>계산 실수령액</dt><dd>{won(sums.net)}</dd></div>
      </dl>
      {slip.memo && <p className="payslip-memo">메모 · {slip.memo}</p>}
    </section>
    {groups.map(group => {
      const lines = slip.lines.filter(line => line.group === group);
      return <section key={group} className={"payslip-" + group} aria-label={sectionNames[group]}>
        <h3>{sectionNames[group]}</h3>
        {!lines.length && <p>등록된 항목이 없습니다.</p>}
        <dl className="payslip-lines">
          {lines.map((line, index) => <div key={index}><dt>{line.label}
            {group === "separate" && line.label === "저축/상환 (세부 미확인)" && <small>세부 내역 미확인</small>}
          </dt><dd>{won(line.amount)}</dd></div>)}
          <div className="payslip-total"><dt>{sumLabels[group]}</dt><dd>{won(sums[group])}</dd></div>
        </dl>
      </section>;
    })}
    <section aria-label="과세 참고 정보">
      <h3>과세 참고 정보</h3>
      {points?.hiwell === undefined && points?.farm === undefined ? <p>등록된 과세 참고 항목이 없습니다.</p> : <>
        <p>과표 참고액은 현금 지급 합계와 실수령액에서 제외됩니다.</p>
        <dl className="payslip-lines">
          {points.hiwell !== undefined && <div><dt>(과표) 하이웰포인트</dt><dd>{won(points.hiwell)}</dd></div>}
          {points.farm !== undefined && <div><dt>(과표) 농산물 포인트</dt><dd>{won(points.farm)}</dd></div>}
        </dl>
      </>}
    </section>
    <section className="payslip-settlement" aria-label="급여 정산 요약">
      <h3>급여 정산 요약</h3>
      <p>총지급액 − 공제 합계 − 별도 저축·상환 합계 = 계산 실수령액</p>
      <strong>{won(sums.earnings)} − {won(sums.deductions)} − {won(sums.separate)} = {won(sums.net)}</strong>
      {check.depositDelta === null ? <p>실제 입금액 미확인</p> :
        <p>실제 입금액 − 계산 실수령액 {won(check.depositDelta)}</p>}
      {income && <>
        <p>거래 금액 − 계산 실수령액 {won(check.incomeDelta)}</p>
        {check.wrongKind && <p>연결된 거래의 유형이 변경되었습니다.</p>}
        {check.wrongDay && <p>거래일과 실제 지급일이 다릅니다.</p>}
        {slip.deposit !== null && slip.deposit !== income.amount && <p>거래 금액 − 실제 입금액 {won(BigInt(income.amount) - BigInt(slip.deposit))}</p>}
      </>}
    </section>
  </article>;
}
