import { collection, doc, onSnapshot, runTransaction, serverTimestamp, Timestamp } from "firebase/firestore";
import { bonusSchema, type Bonus } from "../finance/bonuses";
import { getFirebaseClient } from "./client";

export type StoredBonus = Bonus & {id:string; updatedAt:Timestamp};
function awards(uid: string) {
  const {auth,db} = getFirebaseClient();
  if (auth.currentUser?.uid !== uid) throw new Error("로그인 상태를 확인하세요.");
  return collection(db,"users",uid,"bonuses");
}

export async function readBonus(uid: string, id: string): Promise<StoredBonus | null> {
  const list = awards(uid);
  const ref = doc(list,id);
  return runTransaction(list.firestore,async tx => {
    const header = (await tx.get(ref)).data();
    if (!header) return null;
    const parts = await Promise.all((header.paymentIds as string[]).map(key => tx.get(doc(ref,"payments",key))));
    const payments = parts.map(s => ({...s.data(),id:s.id}));
    return {...bonusSchema.parse({...header,payments}),id,updatedAt:header.updatedAt};
  });
}

export function listenBonuses(uid:string, receive:(rows:StoredBonus[])=>void, fail:()=>void) {
  let revision = 0;
  let cache = new Map<string,StoredBonus>();
  const stop = onSnapshot(awards(uid),{includeMetadataChanges:true},async snap => {
    if (snap.metadata.fromCache || snap.metadata.hasPendingWrites) return;
    const version = ++revision;
    try {
      const records = await Promise.all(snap.docs.map(d => {
        const old = cache.get(d.id);
        return old?.updatedAt.isEqual(d.data().updatedAt) ? old : readBonus(uid,d.id);
      }));
      if (version !== revision) return;
      const rows = records.filter((r): r is StoredBonus => r !== null);
      cache = new Map(rows.map(r => [r.id,r]));
      receive(rows.sort((a,b) => b.performanceYear - a.performanceYear || a.kind.localeCompare(b.kind)));
    } catch { if (revision === version) fail(); }
  },() => { revision++; fail(); });
  return () => { revision++; stop(); };
}

export async function writeBonus(uid:string, previous:StoredBonus|null, input:Bonus|null, createId?:string) {
  const list = awards(uid);
  const ref = previous ? doc(list,previous.id) : createId ? doc(list,createId) : doc(list);
  const value = input && bonusSchema.parse(input);
  if (!value && !previous) throw new Error("삭제할 성과급을 선택하세요.");
  await runTransaction(list.firestore,async tx => {
    const existing = (await tx.get(ref)).data();
    if (previous && (!existing || !previous.updatedAt.isEqual(existing.updatedAt))) throw new Error("다른 곳에서 변경된 성과급입니다. 다시 열어 주세요.");
    if (!previous && existing) throw new Error("이미 등록된 항목입니다. 다시 미리보세요.");
    const oldPayments = new Map(previous?.payments.map(p => [p.id,p]));
    for (const p of value?.payments ?? []) {
      if (p.incomeId && p.incomeId !== oldPayments.get(p.id)?.incomeId) {
        const bank = await tx.get(doc(list.firestore,"users",uid,"transactions",p.incomeId));
        if (bank.data()?.kind !== "income") throw new Error("본인의 수입 거래를 선택하세요.");
      }
    }
    const ids = value?.payments.map(p => p.id) ?? [];
    for (const id of existing?.paymentIds ?? []) if (!ids.includes(id)) tx.delete(doc(ref,"payments",id));
    if (!value) { tx.delete(ref); return; }
    const {payments,...header} = value;
    tx.set(ref,{...header,paymentIds:ids,schemaVersion:1,source:"manual",updatedAt:serverTimestamp(),createdAt:existing?.createdAt ?? serverTimestamp()});
    for (const p of payments) {
      const old = oldPayments.get(p.id);
      if (old && JSON.stringify(old) === JSON.stringify(p)) continue;
      const part = doc(ref,"payments",p.id);
      tx.set(part,{...p,...(old?.dcContribution!=null && p.dcContribution==null && {dcContribution:null}),source:"manual",updatedAt:serverTimestamp(),...(!old ? {createdAt:serverTimestamp()} : {})},{merge:true});
    }
  });
  return ref.id;
}
