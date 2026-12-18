import { useEffect, useRef, useState, type FormEvent } from "react";
import { goalSchema, goalTypes, treatments, remainingTime, type Goal } from "@/lib/finance/goals";
import { saveGoal, type SavedGoal } from "@/lib/firebase/goals";
import { won } from "@/lib/finance/balances";

function GoalForm({ original, submit, cancel, busy }: {
  original?: SavedGoal; submit: (g: Goal) => Promise<void>; cancel: () => void; busy: boolean;
}) {
  const [type, setType] = useState<Goal["type"]>(original?.type ?? "결혼 자금");
  const [effect, setEffect] = useState<Goal["treatment"]>(original?.treatment ?? "expense");
  const [invalid, setInvalid] = useState("");
  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fields = new FormData(e.currentTarget);
    const amount = String(fields.get("amount")).trim();
    if (amount && !/^[0-9]+$/.test(amount)) { setInvalid("목표 금액은 양의 정수 원화로 입력하세요."); return; }
    const parsed = goalSchema.safeParse({ type, treatment: effect, name: fields.get("name"),
      amount: amount ? Number(amount) : null, targetOn: fields.get("targetOn") || null,
      memo: fields.get("memo"), status: fields.get("status"), priority: fields.get("priority") });
    if (!parsed.success) { setInvalid("금액·날짜와 확인 상태를 확인하세요. 확인한 목표에는 양의 정수 금액과 날짜가 필요합니다."); return; }
    setInvalid("");
    void submit(parsed.data);
  }
  return <form onSubmit={handleSubmit}>
    <label>목표 이름<input name="name" required maxLength={100} defaultValue={original?.name} /></label>
    <label>목표 유형<select value={type} onChange={e => {
      const value = e.target.value as Goal["type"]; setType(value);
      if (value !== "기타 재무 목표") setEffect(value === "목표 금융자산" ? "assetTarget" : "expense");
    }}>{goalTypes.map(t => <option key={t}>{t}</option>)}</select></label>
    <label>목표 금액 (원)<input name="amount" inputMode="numeric" defaultValue={original?.amount ?? ""} placeholder="미확인" /></label>
    <label>목표 날짜<input name="targetOn" type="date" defaultValue={original?.targetOn ?? ""} /></label>
    <label>자금 용도<select value={effect} disabled={type !== "기타 재무 목표"} onChange={e => setEffect(e.target.value as Goal["treatment"])}>
      {Object.entries(treatments).map(([k,v]) => <option key={k} value={k}>{v}</option>)}</select></label>
    <label>우선순위<select name="priority" defaultValue={original?.priority ?? "보통"}>{["높음","보통","낮음"].map(s => <option key={s}>{s}</option>)}</select></label>
    <label>확인 상태<select name="status" defaultValue={original?.status ?? "미확인"}><option>미확인</option><option>확인</option></select></label>
    <label className="wide">메모<textarea name="memo" maxLength={500} defaultValue={original?.memo} /></label>
    {invalid && <p role="alert" className="wide">{invalid}</p>}
    <footer><button type="button" disabled={busy} onClick={cancel}>취소</button><button className="primary" disabled={busy}>{busy ? "저장 중…" : "목표 저장"}</button></footer>
  </form>;
}

export function GoalsManager({uid, rows, failed, today, close}: {
  uid: string; rows: SavedGoal[] | null; failed: boolean; today: string; close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [editing, setEditing] = useState<SavedGoal | "new" | null>(null);
  const [archived, setArchived] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { dialog.current?.showModal(); }, []);
  async function persist(input: Goal, original?: SavedGoal, archive = false) {
    if (!window.confirm(archive ? "이 목표를 보관할까요?" : "입력한 목표를 저장할까요?")) return;
    setBusy(true); setError("");
    try { await saveGoal(uid, input, original, archive); setEditing(null); }
    catch { setError("저장하지 못했습니다. 연결 상태를 확인하고 목록에서 최신 목표를 다시 여세요."); }
    finally { setBusy(false); }
  }
  return <dialog className="balance-dialog strategy-dialog" ref={dialog} aria-labelledby="goals-title" onCancel={e => { if (busy) e.preventDefault(); else close(); }}>
    <header><h2 id="goals-title">재무 목표 관리</h2><button disabled={busy} onClick={close}>닫기</button></header>
    {error && <p role="alert">{error}</p>}
    {editing ? <GoalForm original={editing === "new" ? undefined : editing} busy={busy} cancel={() => { setEditing(null); setError(""); }}
      submit={g => persist(g, editing === "new" ? undefined : editing)} /> : <>
      <div className="goal-actions"><label>목표 목록<select value={archived ? "archived" : "active"} onChange={e => setArchived(e.target.value === "archived")}>
        <option value="active">진행 중</option><option value="archived">보관한 목표</option></select></label>
        <button className="primary" disabled={!rows || busy} onClick={() => { setArchived(false); setEditing("new"); setError(""); }}>목표 등록</button></div>
      {failed ? <p role="alert">목표를 읽지 못했습니다. 연결을 확인한 뒤 새로고침하세요.</p> : !rows ? <p>목표 조회 중…</p> :
        !rows.some(g => g.archived === archived) ? <p>{archived ? "보관한 목표가 없습니다." : "진행 중인 목표가 없습니다."}</p> :
        <ul>{rows.filter(g => g.archived === archived).map(g => <li key={g.id}><div><strong>{g.name}</strong>
          <p>{g.type} · {treatments[g.treatment]} · 우선순위 {g.priority} · {g.status}</p>
          <p>{g.amount === null ? "금액 미확인" : won(g.amount)} · {g.targetOn} {remainingTime(g.targetOn,today)}</p>
          {g.memo && <p>{g.memo}</p>}</div>{!archived && <><button disabled={busy} onClick={() => { setEditing(g); setError(""); }}>수정</button>
          <button disabled={busy} onClick={() => void persist(g,g,true)}>보관</button></>}</li>)}</ul>}
    </>}
  </dialog>;
}
