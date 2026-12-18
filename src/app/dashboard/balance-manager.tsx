import { useEffect, useRef, useState, type FormEvent } from "react";
import { debtLabels, describeDebtInfo, detailKeys } from "@/lib/finance/debt-import";
import { amountInput, assets, balanceSchema, debts, scopes, won, type BalanceInput } from "@/lib/finance/balances";
import { confirmDebtState, writeBalance, type Entry, type StoredValuation } from "@/lib/firebase/balances";
import { ValuationEditor } from "./valuation-editor";

type Props = { uid: string; rows: Entry[]; archived: Entry[]; history: StoredValuation[] | null; none: boolean | null; close: () => void };
export function BalanceManager({ uid, rows, archived, history, none, close }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [historyId, setHistoryId] = useState("");
  const selected = [...rows, ...archived].find(r => r.id === historyId);
  const [editing, setEditing] = useState<Entry | null | undefined>(undefined);
  const [scope, setScope] = useState<BalanceInput["scope"]>("holding");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { dialog.current?.showModal(); }, []);

  function edit(row: Entry | null) {
    setError(""); setScope(row?.scope ?? "holding"); setEditing(row);
  }
  async function persist(previous: Entry | null, value: BalanceInput | null) {
    setBusy(true); setError("");
    try {
      await writeBalance(uid, previous, value);
      setEditing(undefined);
    } catch (e) {
      setError(e instanceof Error && !("code" in e) ? e.message : "저장에 실패했습니다. 로그인과 Emulator 연결을 확인하세요.");
    } finally { setBusy(false); }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    const amount = amountInput.safeParse(data.amount);
    if (!amount.success) { setError("금액은 정확하게 표현 가능한 0 이상의 원 단위 정수여야 합니다."); return; }
    const parsed = balanceSchema.safeParse({ ...data, scope, amount: amount.data, parentId: data.parentId ?? "" });
    if (!parsed.success) { setError(parsed.error.issues[0].message); return; }
    const value = parsed.data;
    const parent = rows.find(row => row.id === value.parentId);
    const releasesHoldings = editing?.scope === "account" && value.scope !== "account" && rows.some(row => row.parentId === editing.id);
    if (window.confirm([value.name, value.category, scopes[value.scope], won(value.amount), value.asOf,
      parent ? parent.name + " 계좌에 포함" : "", releasesHoldings ? "기존 연결 종목은 개별 합산됩니다." : "",
      "이 내용으로 저장할까요?"].filter(Boolean).join(" · "))) {
      void persist(editing ?? null, value);
    }
  }
  return <dialog ref={dialog} className="balance-dialog" aria-labelledby="balance-title" onCancel={e => { if (busy) e.preventDefault(); else close(); }}>
    <header><h2 id="balance-title">자산·부채 관리</h2><button onClick={close} disabled={busy}>닫기</button></header>
    {selected && history ? <ValuationEditor uid={uid} item={selected} history={history} back={() => setHistoryId("")} /> : editing === undefined ? <>
      <button className="primary" disabled={busy} onClick={() => edit(null)}>항목 등록</button>
      {!rows.some(r => r.scope === "debt") && <button disabled={busy || none === null} onClick={async () => {
        if (!window.confirm(none ? "부채 상태를 미확인으로 변경할까요?" : "현재 부채가 없음을 확인하고 순자산에 0원으로 반영할까요?")) return;
        setBusy(true);
        try { await confirmDebtState(uid, !none); } catch { setError("부채 상태를 저장할 수 없습니다."); } finally { setBusy(false); }
      }}>{none ? "부채 없음 확인 취소" : "부채 없음 확인"}</button>}
      {rows.length === 0 && <p>등록한 자산·부채가 없습니다.</p>}
      <ul>{rows.map(row => <li key={row.id}>
        <div><strong>{row.name}</strong><p>{row.category} · {scopes[row.scope]} · {row.asOf}</p>
          {row.debtInfo && <details><summary>대출·채무 조건</summary>{detailKeys.map(key=>{
            const value=row.debtInfo?.[key];
            return value==null?null:<p key={key}>{debtLabels[key]} · {describeDebtInfo(key,value)}</p>;
          })}</details>}
          {row.parentId && <small>{rows.some(r => r.id === row.parentId && r.scope === "account") ? "계좌 전체액에 포함" : "연결 계좌 없음 · 개별 합산"}</small>}</div>
        <b>{won(row.amount)}</b><button disabled={busy || !history} onClick={() => setHistoryId(row.id)}>평가 이력</button><button disabled={busy} onClick={() => edit(row)}>수정</button>
        <button disabled={busy} onClick={() => {
          const linked = rows.some(r => r.parentId === row.id);
          if (window.confirm(row.name + " 항목을 현재 목록에서 삭제하고 평가 이력은 보관할까요?" + (linked ? " 연결된 보유 자산은 개별 합산됩니다." : ""))) void persist(row, null);
        }}>삭제</button>
      </li>)}</ul>
      {archived.length > 0 && <details><summary>보관된 항목 ({archived.length})</summary>{archived.map(item =>
        <button key={item.id} disabled={!history} onClick={() => setHistoryId(item.id)}>{item.name} 보관 이력</button>)}</details>}
    </> : <form onSubmit={submit} key={editing?.id ?? "new"}>
      <label>평가 구분<select value={scope} onChange={e => setScope(e.target.value as typeof scope)}>
        {Object.entries(scopes).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</select></label>
      <label>유형<select name="category" aria-label="유형" key={scope === "debt" ? "debt" : "asset"} defaultValue={editing?.category}>
        {(scope === "debt" ? debts : assets).map(v => <option key={v}>{v}</option>)}</select></label>
      <label>{scope === "debt" ? "부채명" : "자산명"}<input name="name" required maxLength={100} defaultValue={editing?.name} /></label>
      <label>금액 (원)<input name="amount" required inputMode="numeric" defaultValue={editing?.amount} /></label>
      <label>평가 기준일<input type="date" name="asOf" required defaultValue={editing?.asOf} /></label>
      {scope === "holding" && <label>합계에 포함하는 계좌<select name="parentId" defaultValue={editing?.parentId ?? ""}>
        <option value="">독립 자산으로 합산</option>{rows.filter(r => r.scope === "account" && r.id !== editing?.id).map(r =>
          <option key={r.id} value={r.id}>{r.name} · {r.accountName || r.institution || r.asOf}</option>)}</select></label>}
      <label>금융기관 (선택)<input name="institution" maxLength={100} defaultValue={editing?.institution} /></label>
      <label>계좌명 (선택)<input name="accountName" maxLength={100} defaultValue={editing?.accountName} /></label>
      <label className="wide">메모 (선택)<textarea name="memo" maxLength={500} defaultValue={editing?.memo} /></label>
      <p className="wide">같은 계좌의 전체 평가액과 종목을 함께 등록할 때는 종목을 해당 계좌에 연결하세요. 연결된 종목은 합계에서 제외됩니다.</p>
      <footer><button type="button" disabled={busy} onClick={() => { setEditing(undefined); setError(""); }}>취소</button>
      <button className="primary" disabled={busy}>{busy ? "저장 중…" : "확인 후 저장"}</button></footer>
    </form>}
    {error && <p role="alert">{error}</p>}
  </dialog>;
}
