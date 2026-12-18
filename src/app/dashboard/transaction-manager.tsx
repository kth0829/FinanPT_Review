import { useEffect, useRef, useState, type FormEvent } from "react";
import { amountInput, won } from "@/lib/finance/balances";
import { kinds, categories, transactionSchema, type ManualTransaction } from "@/lib/finance/transactions";
import { writeTransaction, type TransactionRow } from "@/lib/firebase/transactions";
import type { Entry } from "@/lib/firebase/balances";

export function TransactionManager({ uid, rows, balances, close, openPayroll }: {
  uid: string; rows: TransactionRow[]; balances: Entry[]; close: () => void; openPayroll: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  const [editing, setEditing] = useState<TransactionRow | null | undefined>();
  const [kind, setKind] = useState<ManualTransaction["kind"]>("expense");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  function edit(row: TransactionRow | null) {
    setEditing(row); setKind(row?.kind ?? "expense"); setError("");
  }
  async function persist(row: TransactionRow | null, input: ManualTransaction | null) {
    setBusy(true); setError("");
    try {
      await writeTransaction(uid, row, input);
      setEditing(undefined);
    } catch (e) {
      setError(e instanceof Error && !("code" in e) ? e.message : "저장하지 못했습니다. 연결과 선택한 계좌를 확인하세요.");
    } finally { setBusy(false); }
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.currentTarget));
    const amount = amountInput.safeParse(data.amount);
    if (!amount.success || amount.data <= 0) { setError("양의 정수 원 금액을 입력하세요."); return; }
    const parsed = transactionSchema.safeParse({ ...data, kind, amount: amount.data, destinationId: data.destinationId ?? "" });
    if (!parsed.success) { setError(parsed.error.issues[0].message); return; }
    const value = parsed.data;
    if (window.confirm([value.day, kinds[kind], value.category, value.title, won(value.amount), "저장할까요?"].join(" · "))) {
      void persist(editing ?? null, value);
    }
  }
  function accountSelect(field: "accountId" | "destinationId", label: string) {
    const selected = editing?.[field] ?? "";
    const options = balances.filter(b => (!b.archivedOn && b.scope !== "debt") || b.id === selected);
    return <label>{label}<select aria-label={label} name={field} defaultValue={selected}>
      <option value="">연결 없음</option>{selected && !options.some(b => b.id === selected) && <option value={selected}>기존 연결 항목</option>}
      {options.map(b => <option key={b.id} value={b.id}>{b.name}{b.archivedOn ? " (보관)" : ""}</option>)}
    </select></label>;
  }
  return <dialog ref={dialog} className="balance-dialog" aria-labelledby="tx-heading" onCancel={e => { if (busy) e.preventDefault(); else close(); }}>
    <header><h2 id="tx-heading">거래 관리</h2><button disabled={busy} onClick={close}>닫기</button></header>
    {editing === undefined ? <>
      <button className="primary" disabled={busy} onClick={() => edit(null)}>거래 등록</button>
      <button disabled={busy} onClick={openPayroll}>급여 명세</button>
      <p>전체 기간 · 최근 입력순</p>
      {!rows.length && <p>등록된 거래가 없습니다.</p>}
      <ul>{rows.map(row => <li key={row.id}><div><strong>{row.title}</strong>
        <p>{row.day} · {kinds[row.kind]} · {row.category}</p></div><b>{won(row.amount)}</b>
        <button disabled={busy} onClick={() => edit(row)}>수정</button>
        <button disabled={busy} onClick={() => { if (window.confirm(row.title + " 거래를 삭제할까요?")) void persist(row, null); }}>삭제</button></li>)}</ul>
    </> : <form onSubmit={submit} key={editing?.id ?? "new"}>
      <label>거래 유형<select aria-label="거래 유형" value={kind} onChange={e => setKind(e.target.value as typeof kind)}>
        {Object.entries(kinds).map(([key,label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      <label>카테고리<select aria-label="카테고리" name="category" key={kind} defaultValue={editing?.kind === kind ? editing.category : undefined}>
        {categories[kind].map(item => <option key={item}>{item}</option>)}</select></label>
      <label>거래일<input type="date" required name="day" defaultValue={editing?.day} /></label>
      <label>금액 (원)<input inputMode="numeric" required name="amount" defaultValue={editing?.amount} /></label>
      <label className="wide">거래명<input name="title" required maxLength={100} defaultValue={editing?.title} /></label>
      {accountSelect("accountId", kind === "transfer" ? "출발 자산·계좌 (선택)" : "연결 자산·계좌 (선택)")}
      {kind === "transfer" && accountSelect("destinationId", "도착 자산·계좌 (선택)")}
      <label className="wide">메모 (선택)<textarea name="memo" maxLength={500} defaultValue={editing?.memo} /></label>
      <p className="wide">{kind === "transfer" ? "이체와 매수·매도 원금은 수입·소비 집계에서 제외됩니다." :
        kind === "income" ? "급여·성과급은 실제 계좌에 입금된 금액으로 입력하세요." : "저축·투자 원금 이동은 이체로 등록하세요."}</p>
      <footer><button type="button" disabled={busy} onClick={() => { setEditing(undefined); setError(""); }}>취소</button>
        <button className="primary" disabled={busy}>{busy ? "저장 중…" : "확인 후 저장"}</button></footer>
    </form>}{error && <p role="alert">{error}</p>}
  </dialog>;
}
