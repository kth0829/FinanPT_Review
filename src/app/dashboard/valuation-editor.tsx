import { assetKinds, detailLabels } from "@/lib/finance/asset-fields";
import { useState, type FormEvent } from "react";
import { amountInput, balanceSchema, scopes, won } from "@/lib/finance/balances";
import { writeBalance, type Entry, type StoredValuation } from "@/lib/firebase/balances";

export function ValuationEditor({ uid, item, history, back }: {
  uid: string; item: Entry; history: StoredValuation[]; back: () => void;
}) {
  const records = history.filter(p => p.balanceId === item.id).sort((a,b) => b.asOf.localeCompare(a.asOf));
  const [day, setDay] = useState("");
  const [amount, setAmount] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const existing = records.find(p => p.asOf === day);
  async function save(event: FormEvent) {
    event.preventDefault();
    const parsed = amountInput.safeParse(amount);
    const date = balanceSchema.shape.asOf.safeParse(day);
    if (!parsed.success || !date.success || day > item.asOf) {
      setMessage("현재 평가 기준일 이하의 유효한 날짜와 원 단위 금액을 입력하세요."); return;
    }
    // Preserve the classification of an existing date. For a new observation the user
    // confirms the most recent known classification, or the earliest known one.
    const basis = existing ?? records.find(p => p.asOf <= day) ?? records.at(-1) ?? item;
    if (!window.confirm([day, item.name, won(parsed.data), scopes[basis.scope],
      basis.parentId ? "연결 계좌에 포함" : "", existing || day === item.asOf ? "이 날짜의 평가액을 수정할까요?" : "평가 기록을 추가할까요?"].filter(Boolean).join(" · "))) return;
    setBusy(true);
    try {
      await writeBalance(uid, item, { ...item, asOf: day, amount: parsed.data },
        { expected: existing?.updatedAt ?? null, scope: basis.scope, parentId: basis.parentId });
      setMessage("평가 기록을 저장했습니다."); setAmount(""); setDay("");
    } catch (error) {
      setMessage(error instanceof Error && !("code" in error) ? error.message : "평가 기록을 저장할 수 없습니다.");
    } finally { setBusy(false); }
  }
  return <section><button onClick={back} disabled={busy}>목록으로</button>
    <h3>{item.name} · 평가 이력</h3>
    {item.assetInfo && <p>{assetKinds[item.assetInfo.kind]} · {Object.entries(item.assetInfo).filter(([k])=>k!=="kind")
      .map(([k,v])=>detailLabels[k as keyof typeof detailLabels]+" "+v).join(" · ")}</p>}
    {!records.some(p => p.asOf === item.asOf) && <p>기존 평가액 · {item.asOf} · {won(item.amount)}</p>}
    <ul>{records.map(p => <li key={p.asOf}><div><strong>{p.asOf} · {won(p.amount)}</strong>
      {p.figures && <small>{Object.entries(p.figures).map(([k,v])=>detailLabels[k as keyof typeof detailLabels]+" "+(typeof v==="number"?won(v):v)).join(" · ")}</small>}
      <p>기록 {p.createdAt.toDate().toLocaleString("ko-KR")} · 수정 {p.updatedAt.toDate().toLocaleString("ko-KR")}</p></div>
      {!item.archivedOn && <button onClick={() => { setDay(p.asOf); setAmount(String(p.amount)); setMessage(""); }}>이 날짜 수정</button>}
    </li>)}</ul>
    {!item.archivedOn && <form onSubmit={save}>
      <label>이력 기준일<input type="date" required max={item.asOf} value={day} onChange={e => setDay(e.target.value)} /></label>
      <label>이력 금액 (원)<input required inputMode="numeric" value={amount} onChange={e => setAmount(e.target.value)} /></label>
      <footer><button disabled={busy} className="primary">평가 기록 저장</button></footer>
    </form>}
    {message && <p role="status">{message}</p>}
  </section>;
}
