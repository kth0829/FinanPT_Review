import {SalaryManager} from "./contract-salary";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { amountInput, won } from "@/lib/finance/balances";
import { groups, groupLabels, maxLines, suggestions, payrollSchema, payrollTotals, reconcilePayroll, type Group, type Payroll } from "@/lib/finance/payroll";
import { listenPayroll, writePayroll, type Payslip } from "@/lib/firebase/payroll";
import type { TransactionRow } from "@/lib/firebase/transactions";
import { PayrollDetail } from "./payroll-detail";

function Reconciliation({ slip, income }: { slip: Payroll; income?: TransactionRow }) {
  const check = reconcilePayroll(slip, income);
  return <div className="payroll-check">
    {check.depositDelta !== null && <p className={check.depositDelta ? "mismatch" : undefined}>실제 입금액 {won(slip.deposit)} · 실수령액과의 차이 {won(check.depositDelta)}</p>}
    {!slip.incomeId ? <p>수입 거래 미연결</p> : check.missing ? <p className="mismatch">연결된 거래가 삭제되었습니다.</p> : income && <>
      <p>{income.title} · {income.day} · 거래 금액 {won(income.amount)}</p>
      {check.wrongKind && <p className="mismatch">거래 유형이 수입에서 변경되었습니다.</p>}
      {check.wrongDay && <p className="mismatch">거래일과 실제 지급일이 다릅니다.</p>}
      <p className={check.incomeDelta ? "mismatch" : undefined}>거래 금액 − 계산 실수령액 {won(check.incomeDelta)}</p>
      {slip.deposit !== null && slip.deposit !== income.amount && <p className="mismatch">거래 금액 − 실제 입금액 {won(BigInt(income.amount) - BigInt(slip.deposit))}</p>}
    </>}
  </div>;
}

type DraftLine = { key: string; group: Group; label: string; value: string };
function PayrollForm({ previous, transactions, slips, busy, save, cancel }: {
  previous: Payslip | null; transactions: TransactionRow[]; slips: Payslip[]; busy: boolean;
  save: (value: Payroll) => void; cancel: () => void;
}) {
  const [period,setPeriod] = useState(previous?.period ?? "");
  const [scheduledOn,setScheduledOn]=useState(previous?.scheduledOn??"");
  const [incomeId,setIncomeId] = useState(previous?.incomeId ?? "");
  const [memo,setMemo] = useState(previous?.memo ?? "");
  const [error,setError] = useState("");
  const [draft,setDraft] = useState<DraftLine[]>(() => previous ? previous.lines.map((l,i) => ({
    key: String(i), group: l.group, label: l.label, value: String(l.amount),
  })) : [{ key: "0", group: "earnings", label: "기본급", value: "" }]);
  function change(key: string, patch: Partial<Pick<DraftLine,"label"|"value">>) {
    setDraft(rows => rows.map(l => l.key === key ? { ...l,...patch } : l));
  }
  const used = new Set(slips.filter(s => s.id !== previous?.id && s.incomeId).map(s => s.incomeId));
  const choices = transactions.filter(t => t.kind === "income" && !used.has(t.id));
  const lines = groups.flatMap(group => draft.filter(l => l.group === group).map(l => {
    const result = amountInput.safeParse(l.value);
    return { group, label: l.label, amount: result.success ? result.data : NaN };
  }));
  const input={...(previous?.statement && {statement:previous.statement}),...(previous?.taxReferences && {taxReferences:previous.taxReferences}),
    ...(previous?.cumulativePay!==undefined && {cumulativePay:previous.cumulativePay}),...(scheduledOn && {scheduledOn}),
    period,paidOn:previous?.paidOn??null,taxYear:previous?.taxYear??null,deposit:previous?.deposit??null,incomeId,memo,lines};
  const totals = lines.some(l => l.group === "earnings") && lines.every(l => Number.isSafeInteger(l.amount)) ? payrollTotals(lines) : null;
  const linked = transactions.find(t => t.id === incomeId);
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!totals) { setError("금액을 0 이상의 원화 정수로 입력하세요."); return; }
    const result = payrollSchema.safeParse(input);
    if (!result.success) { setError(result.error.issues[0].message); return; }
    setError("");
    if (window.confirm(period + " 급여 명세 · 최종 실수령액 " + won(totals.net) + "을 저장할까요?")) save(result.data);
  }
  return <form onSubmit={submit} className="payroll-form" inert={busy}>
    <label>급여 대상 연월<input type="month" required value={period} onChange={e => setPeriod(e.target.value)} /></label>
    <label>급여 지급일<input type="date" required={!previous?.paidOn} value={scheduledOn} onChange={e=>setScheduledOn(e.target.value)}/></label>
    {groups.map(group => <fieldset className="wide" key={group}><legend>{groupLabels[group]} 항목</legend>
      <datalist id={"names-" + group}>{suggestions[group].map(name => <option key={name} value={name} />)}</datalist>
      {draft.filter(l => l.group === group).map((line,i) => <div key={line.key} className="payroll-line">
        <label>항목명<input aria-label={groupLabels[group] + " 항목명 " + (i+1)} list={"names-" + group} placeholder="선택 또는 직접 입력" required maxLength={80} value={line.label} onChange={e => change(line.key,{label:e.target.value})} /></label>
        <label>금액 (원)<input aria-label={groupLabels[group] + " 금액 " + (i+1)} inputMode="numeric" required value={line.value} onChange={e => change(line.key,{value:e.target.value})} /></label>
        <button type="button" aria-label={groupLabels[group] + " 항목 삭제 " + (i+1)} onClick={() => setDraft(rows => rows.filter(l => l.key !== line.key))}>삭제</button>
      </div>)}
      <button type="button" disabled={draft.length >= maxLines} onClick={() => setDraft([...draft,{ key:crypto.randomUUID(),group,label:"",value:"" }])}>{groupLabels[group]} 항목 추가</button>
    </fieldset>)}
    {draft.length >= maxLines && <p className="wide">한 명세에 입력할 수 있는 최대 항목 수는 {maxLines}개입니다.</p>}
    <label>연결 수입 거래<select aria-label="연결 수입 거래" value={incomeId} onChange={e => setIncomeId(e.target.value)}>
      <option value="">연결 없음</option>{incomeId && !choices.some(t => t.id === incomeId) && <option value={incomeId}>기존 연결 확인 필요</option>}
      {choices.map(t => <option key={t.id} value={t.id}>{t.day} · {t.title} · {won(t.amount)}</option>)}
    </select></label>
    <label className="wide">메모 (선택)<textarea maxLength={500} value={memo} onChange={e => setMemo(e.target.value)} /></label>
    <section className="payroll-summary wide" aria-label="계산 결과"><h3>계산 결과</h3>
      {totals ? <><dl>{([["세전 총지급액",totals.earnings],["법정·기타 공제 합계",totals.deductions],["공제 후 금액",totals.afterDeductions],
        ["별도 저축·급여공제 합계",totals.separate],["최종 실수령액",totals.net]] as const).map(([label,value]) => <div key={label}><dt>{label}</dt><dd>{won(value)}</dd></div>)}</dl>
        <Reconciliation slip={input} income={linked} /></> : <p>지급 항목과 금액을 입력하면 합계가 표시됩니다.</p>}
    </section>
    {error && <p className="wide" role="alert">{error}</p>}
    <footer><button type="button" disabled={busy} onClick={cancel}>취소</button><button className="primary" disabled={busy}>명세 저장</button></footer>
  </form>;
}

export function PayrollManager({ uid, transactions, close }: { uid: string; transactions: TransactionRow[]; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [salary,showSalary]=useState(false);
  const [slips,setSlips] = useState<Payslip[] | null>(null);
  const [detailId,setDetailId] = useState<string | null>(null);
  const detail = slips?.find(slip => slip.id === detailId);
  const [editing,setEditing] = useState<Payslip | null | undefined>();
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [period,setPeriod] = useState("");
  useEffect(() => { dialog.current?.showModal(); },[]);
  useEffect(() => listenPayroll(uid,setSlips,() => { setSlips(null); setError("급여 명세를 읽을 수 없습니다. 연결을 확인하고 다시 여세요."); }),[uid]);
  async function persist(previous: Payslip | null, input: Payroll | null) {
    setBusy(true); setError("");
    try { await writePayroll(uid, previous, input); setEditing(undefined); }
    catch (e) { setError(e instanceof Error && !("code" in e) ? e.message : "명세를 저장하지 못했습니다. 연결 상태를 확인하세요."); }
    finally { setBusy(false); }
  }
  const filtered = slips?.filter(s => !period || s.period === period);
  return <dialog ref={dialog} className="balance-dialog" aria-labelledby="payroll-heading" onCancel={e => { if (busy) e.preventDefault(); else close(); }}>
    <header><h2 id="payroll-heading">{salary ? "계약연봉 관리" : detail && editing === undefined ? "급여 명세 상세" : "급여 명세"}</h2><button disabled={busy} onClick={close}>닫기</button></header>
    {error && <p role="alert">{error}</p>}
    {salary?<SalaryManager uid={uid} busy={busy} setBusy={setBusy} back={()=>showSalary(false)}/>:slips === null ? !error && <p>명세를 불러오는 중…</p> : editing !== undefined ?
      <PayrollForm key={editing?.id ?? "new"} previous={editing} transactions={transactions} slips={slips} busy={busy}
        save={input => void persist(editing,input)} cancel={() => { setEditing(undefined); setError(""); }} /> : detail ?
      <PayrollDetail slip={detail} income={transactions.find(t => t.id === detail.incomeId)}
        back={() => { setDetailId(null); setError(""); }} edit={() => { setError(""); setEditing(detail); }} /> : <>
      <div className="payroll-actions"><button className="primary" disabled={busy} onClick={() => { setError(""); setEditing(null); }}>명세 등록</button>
        <button disabled={busy} onClick={()=>showSalary(true)}>계약연봉 관리</button>
        <label>대상 연월 조회<input type="month" value={period} onChange={e => setPeriod(e.target.value)} /></label></div>
      <p>현금흐름에는 거래 관리에 등록된 수입만 반영됩니다.</p>
      {period && !!filtered?.length && <strong>대상 월 실수령액 합계 {won(filtered.reduce((sum,s) => sum + payrollTotals(s.lines).net,BigInt(0)))}</strong>}
      {!filtered?.length && <p>조회할 급여 명세가 없습니다.</p>}
      <ul>{filtered?.map(s => <li key={s.id}><div><strong>{s.period} 급여 · 계산 실수령액 {won(payrollTotals(s.lines).net)}</strong>
        <p>{s.paidOn ? "실제 지급일 " + s.paidOn :  "급여 지급일 " + (s.scheduledOn ?? "미확인") + " · 실제 지급일 미확인"}</p>
        <p>{s.deposit === null ? "실제 입금액 미확인" : "실제 입금액 확인"} · {s.incomeId ?
          transactions.some(t => t.id === s.incomeId) ? "수입 거래 연결" : "연결된 거래 없음" : "수입 거래 미연결"}</p></div>
        <button disabled={busy} onClick={() => { setError(""); setDetailId(s.id); }}>상세 보기</button>
        <button disabled={busy} onClick={() => { setError(""); setEditing(s); }}>수정</button>
        <button disabled={busy} onClick={() => { if (window.confirm(s.period + " 급여 명세를 삭제할까요? 연결된 거래는 보존됩니다.")) void persist(s,null); }}>삭제</button>
      </li>)}</ul></>}
  </dialog>;
}
