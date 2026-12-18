import { useEffect, useRef, useState } from "react";
import { annualIncome, incomeBases, type AnnualIncome, type IncomeBasis } from "@/lib/finance/annual-income";
import { financialSnapshot, type FinancialSnapshot, type SnapshotLedgers } from "@/lib/finance/snapshot";
import { calendarDay } from "@/lib/finance/valuation-history";
import { readFinancialLedgers } from "@/lib/firebase/snapshot";

const money = (v: bigint | null) => v === null ? "미확인" : v.toLocaleString("ko-KR") + "원";
type Amount = AnnualIncome["bank"]["total"];
function Metric({ label, value }: { label: string; value: Amount }) {
  return <div><dt>{label}</dt><dd>{money(value.amount)}</dd><small>{!value.records ? "해당 기록 없음" :
    value.missing ? `등록 ${value.records}건 · 금액 미확인 ${value.missing}건` : `등록 ${value.records}건의 금액 확인`}</small></div>;
}
function Deposit({ link }: { link: FinancialSnapshot["payroll"][number]["linked"] }) {
  return <p>입금 대조 · {link.status}{link.day && <> · 거래일 {link.day} · 원장 {money(link.amount)} · 차이 {money(link.difference)}</>}</p>;
}

function IncomeReport({ report: r }: { report: AnnualIncome }) {
  const peak = r.monthly.reduce((max, m) => m.amount !== null && m.amount > max ? m.amount : max, BigInt(0));
  return <>
    <p>계산 기준일 {r.asOf} · 금액은 등록된 자료의 부분합입니다. 한 해 전체의 자료가 확인되었는지는 별도로 판단해야 합니다.</p>
    {!r.payroll.length && !r.awards.length && !r.bank.total.records && !(r.basis==="paid" && r.statementNet.records) && <p role="status">선택한 연도에 표시할 소득 기록이 없습니다.</p>}
    {r.basis === "tax" && <p>급여명세서와 성과급에 직접 기록한 귀속연도를 사용합니다. 성과급 회차는 소속 성과급의 귀속연도로 함께 조회됩니다.</p>}
    <section><h3>계약연봉 · 적용 기간 기준</h3>
      <p>세전 연간 보수입니다. 실제 지급액과 소득 합계에 더하지 않습니다.</p>
      {!r.contracts.length&&<p>선택 연도 계약연봉 미확인</p>}
      {r.contracts.map(c=><p key={c.startOn}>{c.startOn} ~ {c.endOn??"종료일 미확인"} · <strong>{money(c.annualGross)}</strong> · {c.status}
        {c.rate&&" · 직전 대비 "+c.rate}{!c.endOn&&c.nextStart&&" · 다음 적용 "+c.nextStart}</p>)}
    </section>
    <section><h3>급여명세서</h3>
      {r.basis === "performance" ? <p>실적 귀속연도는 성과급에만 적용됩니다.</p> : <>
        {r.basis==="paid" && <p>명세서 급여 지급일 기준 차인지급액 · {r.statementNet.records}건 · {money(r.statementNet.amount)} (입금 확인과 별도)</p>}
        <dl className="income-metrics"><Metric label="세전 총지급액" value={r.salary.gross} /><Metric label="법정·기타 공제" value={r.salary.deductions} />
          <Metric label="별도 저축·급여공제" value={r.salary.separate} /><Metric label="계산 실수령액" value={r.salary.net} /></dl>
        <p>비과세 항목과 세무 처리를 확인하기 전에는 명세서의 세전 총지급액으로 과세대상 근로소득을 확정할 수 없습니다.</p>
        {r.payroll.map((s,i) => <details key={i}><summary>{s.period} 급여 · 지급일 {s.paidOn} · {s.linked.status}</summary>
          <p>세법상 귀속연도 {s.taxYear ?? "미확인"} · 계산 실수령액 {money(s.net)} · 입력 입금액 {money(s.deposit)} · 차이 {money(s.depositDifference)}</p><Deposit link={s.linked} /></details>)}
      </>}
    </section>
    <section><h3>PS·PI 및 기타 성과급</h3>
      {r.basis === "paid" ? <p>예상·확정 총액은 성과급 건별로 표시합니다. 지급연도에는 실제 지급 회차만 집계합니다.</p> :
        <dl className="income-metrics"><Metric label="예상 세전 총액" value={r.bonus.estimated} /><Metric label="확정 세전 총액" value={r.bonus.confirmed} /></dl>}
      <dl className="income-metrics"><Metric label="회차 실제 세전 지급액" value={r.bonus.gross} /><Metric label="현금 회차 실수령액" value={r.bonus.cashNet} />
        <Metric label="주식 교부 시점 평가액" value={r.bonus.stockValue} /><Metric label="실제 DC 납입액" value={r.bonus.dcContribution} /></dl>
      {r.byKind.length > 0 && <details><summary>성과급 유형별 예상·확정·실제 비교</summary>{r.byKind.map(b => <div key={b.kind}>
        <h4>{b.kind}</h4><dl className="income-metrics">{r.basis !== "paid" && <><Metric label="예상 세전 총액" value={b.estimated} />
          <Metric label="확정 세전 총액" value={b.confirmed} /></>}<Metric label="실제 세전 지급액" value={b.gross} /><Metric label="실제 DC 납입액" value={b.dcContribution} /></dl></div>)}</details>}
      {r.awards.map((b,i) => <article key={i}><h4>{b.kind} · {b.performanceYear}년 실적</h4>
        <p>세법상 귀속연도 {b.taxYear ?? "미확인"} · 전체 예상 {money(b.estimated)} · 전체 확정 {money(b.confirmed)}</p>
        <p>전체 회차 중 {r.asOf}까지 지급한 세전 합계 {money(b.grossThroughDate)} · 확정 총액과의 차이(확정−지급) {money(b.confirmedLessReceived)}</p>
        {b.actual.map((p,j) => <div key={j}><b>{p.paidOn} · {p.form} 지급</b>
          <p>세전 {money(p.gross)} · {p.form==="DC" ? "DC 납입액 " + money(p.dcContribution) : p.form.includes("주식") ? "교부 평가액 " + money(p.receiptValue) : "실수령액 " + money(p.net)}</p>
          {p.form==="DC" ? null : <Deposit link={p.linked} />}</div>)}
        {b.planned.filter(p => !p.form.startsWith("이연")).map((p,j) => <p key={j}>지급 예정 · {p.day ?? "일정 미확인"} · {p.form} · {p.source} {money(p.amount)}</p>)}
      </article>)}
    </section>
    <section><h3>이연 지급 일정</h3>
      {r.deferred.length ? <ul>{r.deferred.map((p,i) => <li key={i}><div><b>{p.day ?? "일정 미확인"} · {p.form}</b>
        <p>{p.performanceYear}년 실적 {p.kind} · {p.source} {money(p.amount)}</p></div></li>)}</ul> : <p>선택한 기준에 해당하는 이연 지급 예정 기록이 없습니다.</p>}
    </section>
    <section><h3>{r.year}년 월별 실제 현금 유입</h3><p>모든 조회 기준에서 거래일 기준 수입 원장을 표시합니다. 급여·성과급 명세, 주식 교부 가치, DC 납입액은 여기에 더하지 않습니다.</p>
      <dl className="income-metrics"><Metric label="원장 실제 입금액" value={r.bank.total} /><Metric label="급여 거래" value={r.bank.salary} />
        <Metric label="성과급 거래" value={r.bank.bonus} /><Metric label="기타 수입 (이자·배당 포함)" value={r.bank.other} /></dl>
      <ol className="income-months" aria-label="월별 실제 입금 차트">{r.monthly.map(m => <li key={m.month}>
        <span>{m.month}</span><span className="income-track" aria-hidden="true">{m.amount !== null && <i style={{width: (peak ? Number(m.amount * BigInt(10000) / peak) / 100 : 0) + "%"}} />}</span>
        <span>{m.amount === null ? "입금 기록 없음" : money(m.amount)}</span></li>)}</ol>
    </section>
    <section><h3>분석에서 확인할 자료</h3>
      <p>전체 원장의 세법상 귀속연도 미확인 · 급여 {r.unknownTax.payroll}건 · 성과급 {r.unknownTax.bonuses}건. 귀속연도별 합계에서 제외합니다.</p>
      {r.unconfirmedPayDates>0 && <p>실제 지급일 미확인 급여 {r.unconfirmedPayDates}건은 지급 실적에 포함되지 않았습니다.</p>}
      {(r.futureActuals.income + r.futureActuals.payroll + r.futureActuals.payments > 0) && <p>기준일 이후 기록은 실적에서 제외했습니다. 전체 원장 기준 급여 {r.futureActuals.payroll}건 · 지급 회차 {r.futureActuals.payments}건 · 수입 거래 {r.futureActuals.income}건입니다.</p>}
      <p>전체 원장의 예정일 미입력 {r.undatedPlans}건. 지급연도 화면의 예정 일정에 배정할 수 없습니다.</p>
    </section>
  </>;
}

export function AnnualIncomeDialog({uid, close}: {uid: string; close: () => void}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [year, setYear] = useState(() => calendarDay(new Date()).slice(0,4));
  const [basis, setBasis] = useState<IncomeBasis>("paid");
  const [data, setData] = useState<{snapshot: FinancialSnapshot; rows: SnapshotLedgers["transactions"]} | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    let active = true;
    readFinancialLedgers(uid).then(({ledger, generated}) => {
      if (active) setData({ snapshot: financialSnapshot(ledger, generated), rows: ledger.transactions });
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [uid, attempt]);
  return <dialog ref={dialog} onCancel={close} aria-labelledby="annual-title" className="balance-dialog strategy-dialog">
    <header><h2 id="annual-title">연간 소득 분석</h2><button onClick={close}>닫기</button></header>
    <div className="income-filters"><label>분석 연도<input type="number" min="1000" max="9999" value={year} onChange={e => setYear(e.target.value)} /></label>
      <label>연도 기준<select value={basis} onChange={e => setBasis(e.target.value as IncomeBasis)}>{Object.entries(incomeBases).map(([k,v]) => <option key={k} value={k}>{v}</option>)}</select></label></div>
    {failed ? <p role="alert">원장을 읽지 못했습니다. <button onClick={() => {setFailed(false); retry(n => n + 1);}}>다시 조회</button></p> :
      !data ? <p role="status">금융 원장을 조회하고 있습니다.</p> : !/^[1-9]\d{3}$/.test(year) ? <p>네 자리 연도를 입력하세요.</p> :
      <IncomeReport report={annualIncome(data.snapshot, data.rows, Number(year), basis)} />}
  </dialog>;
}
