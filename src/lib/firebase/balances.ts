import { collection, doc, onSnapshot, runTransaction, serverTimestamp, setDoc, Timestamp, type Transaction, type QueryDocumentSnapshot } from "firebase/firestore";
import { balanceSchema, type Balance, type BalanceInput } from "../finance/balances";
import { calendarDay, valuationSchema, type Valuation } from "../finance/valuation-history";
import { getFirebaseClient } from "./client";

import { assetInfoSchema, figuresSchema, type AssetInfo, type Figures } from "../finance/asset-fields";

import {debtInfoSchema,type DebtInfo} from "../finance/debt-import";

export type Entry = Balance & { debtInfo?:DebtInfo; assetInfo?: AssetInfo; updatedAt: Timestamp; archivedOn: string | null };
export type StoredValuation = Valuation & { figures?: Figures; createdAt: Timestamp; updatedAt: Timestamp };
export function entries(uid: string) {
  const { auth, db } = getFirebaseClient();
  if (auth.currentUser?.uid !== uid) throw new Error("로그인 상태가 변경되었습니다.");
  return collection(db, "users", uid, "balances");
}

export function readBalance(item: QueryDocumentSnapshot): Entry {
  const data = item.data();
  if (!(data.updatedAt instanceof Timestamp)) throw new Error("수정일 오류");
  return { ...balanceSchema.parse(data), ...(data.debtInfo && {debtInfo:debtInfoSchema.parse(data.debtInfo)}), ...(data.assetInfo && {assetInfo:assetInfoSchema.parse(data.assetInfo)}), id: item.id, updatedAt: data.updatedAt,
    archivedOn: data.archivedAt ? calendarDay(data.archivedAt.toDate()) : null };
}

export function listenBalances(uid: string, receive: (rows: Entry[]) => void, fail: () => void) {
  return onSnapshot(entries(uid), { includeMetadataChanges: true }, snapshot => {
    if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return;
    try {
      receive(snapshot.docs.map(readBalance));
    } catch { fail(); }
  }, fail);
}

export function readValuation(item:QueryDocumentSnapshot):StoredValuation {
  const data=item.data();
  if (!(data.createdAt instanceof Timestamp) || !(data.updatedAt instanceof Timestamp)) throw new Error("기록일 오류");
  return { ...valuationSchema.parse(data), ...(data.figures && {figures:figuresSchema.parse(data.figures)}),
    createdAt:data.createdAt, updatedAt:data.updatedAt };
}

export function listenValuations(uid: string, receive: (records: StoredValuation[]) => void, fail: () => void) {
  const list = collection(entries(uid).parent!, "valuations");
  return onSnapshot(list, { includeMetadataChanges: true }, snapshot => {
    if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return;
    try {
      receive(snapshot.docs.map(readValuation));
    } catch { fail(); }
  }, fail);
}

export function debtState(uid: string) { return doc(entries(uid).parent!, "financeSettings", "debt"); }
export function listenDebtState(uid: string, receive: (none: boolean) => void, fail: () => void) {
  return onSnapshot(debtState(uid), { includeMetadataChanges: true }, snapshot => {
    if (!snapshot.metadata.fromCache && !snapshot.metadata.hasPendingWrites) receive(snapshot.data()?.none === true);
  }, fail);
}
export function confirmDebtState(uid: string, none: boolean) {
  return setDoc(debtState(uid), { none, updatedAt: serverTimestamp() });
}

export async function writeBalance(uid: string, previous: Entry | null, input: BalanceInput | null,
  correction?: { expected: Timestamp | null; scope: BalanceInput["scope"]; parentId: string }, createId?: string) {
  const list = entries(uid);
  const target = previous ? doc(list, previous.id) : createId ? doc(list, createId) : doc(list);
  await runTransaction(list.firestore, async tx => {
    const apply=await prepareBalanceWrite(tx,uid,target.id,previous,input,correction);
    apply();
  });
}

// All reads for all assets must finish before the first Firestore transaction write.
export async function prepareBalanceWrite(tx:Transaction, uid:string, id:string, previous:Entry|null, input:BalanceInput|null,
  correction?:{expected:Timestamp|null; scope:BalanceInput["scope"]; parentId:string},
  imported?:{debtStateHandled?:boolean; debtInfo?:DebtInfo; assetInfo?:AssetInfo; figures?:Figures; newParents:Set<string>}) {
  const list=entries(uid);
  const target=doc(list,id);
  const value = input && balanceSchema.parse(input);
  const historyRef = (date: string) => doc(list.parent!, "valuations", target.id + "_" + date);
  const observation = (v: BalanceInput) => ({ balanceId: target.id, asOf: v.asOf, amount: v.amount,
    scope: v.scope, parentId: v.parentId, source: "manual", updatedAt: serverTimestamp() });
  const current = await tx.get(target);
  if (!previous && current.exists()) throw new Error("이미 등록된 항목입니다. 다시 미리보세요.");
  if (current.data()?.archivedAt) throw new Error("보관된 항목입니다.");
  if (previous && !previous.updatedAt.isEqual(current.data()?.updatedAt ?? Timestamp.fromMillis(0))) {
    throw new Error("다른 곳에서 변경된 항목입니다. 목록에서 다시 선택하세요.");
  }
  if (previous && value && value.asOf < previous.asOf && !correction) {
    throw new Error("이전 기준일의 금액은 평가 이력에서 입력하세요.");
  }
  const last = previous && await tx.get(historyRef(previous.asOf));
  const point = value && (value.asOf === previous?.asOf ? last : await tx.get(historyRef(value.asOf)));
  if (correction && (point?.exists() ? !correction.expected || !point.data().updatedAt.isEqual(correction.expected) : correction.expected !== null)) {
    throw new Error("평가 기록이 변경되었습니다. 다시 확인하세요.");
  }
  if (value?.parentId && (!correction || imported) && !imported?.newParents.has(value.parentId)) {
    const parent = (await tx.get(doc(list, value.parentId))).data();
    if (value.parentId === target.id || parent?.scope !== "account" || parent.archivedAt) throw new Error("연결할 계좌를 다시 선택하세요.");
  }
  return () => {
    // Preserve a legacy current value only as part of a user-confirmed edit/archive.
    if (previous && !last?.exists() && value?.asOf !== previous.asOf) {
      tx.set(historyRef(previous.asOf), { ...observation(previous), createdAt: serverTimestamp() });
    }
    if (!value) {
      if (!previous) throw new Error("삭제할 항목을 선택하세요.");
      tx.update(target, { archivedAt: serverTimestamp(), updatedAt: serverTimestamp() });
    } else {
      const payload = observation(value);
      if (correction && previous && value.asOf < previous.asOf) {
        payload.scope = correction.scope;
        payload.parentId = correction.parentId;
      }
      const figures=imported?.figures??point?.data()?.figures;
      const extra=figures?{figures}:{};
      if (correction && point?.exists() && (!imported || (previous && value.asOf<previous.asOf))) {
        tx.update(point.ref, { ...extra, amount: value.amount, updatedAt: serverTimestamp() });
      } else {
        tx.set(historyRef(value.asOf), { ...payload, ...extra, createdAt: point?.data()?.createdAt ?? serverTimestamp() });
      }
      if (previous && value.asOf < previous.asOf) return;
      const info=imported?.assetInfo??(previous?.scope===value.scope?previous?.assetInfo:undefined);
      const debt=value.scope==="debt"?(imported?.debtInfo??previous?.debtInfo):undefined;
      tx.set(target, { ...value, ...(debt && {debtInfo:debt}), ...(info && {assetInfo:info}), source: "manual", status: "confirmed",
        createdAt: current.data()?.createdAt ?? serverTimestamp(), updatedAt: serverTimestamp() });
    }
    if (!imported?.debtStateHandled && (previous?.scope === "debt" || value?.scope === "debt")) {
      tx.set(debtState(uid), { none: false, updatedAt: serverTimestamp() });
    }
  };
}
