import { collection, doc, onSnapshot, runTransaction, serverTimestamp, Timestamp, type QueryDocumentSnapshot } from "firebase/firestore";
import { transactionSchema, type ManualTransaction } from "../finance/transactions";
import { getFirebaseClient } from "./client";

export type TransactionRow = ManualTransaction & { id: string; createdAt: Timestamp; updatedAt: Timestamp };
function transactions(uid: string) {
  const { db, auth } = getFirebaseClient();
  if (auth.currentUser?.uid !== uid) throw new Error("로그인 상태를 확인하세요.");
  return collection(db, "users", uid, "transactions");
}

export function readTransaction(d: QueryDocumentSnapshot): TransactionRow {
  const data = d.data();
  if (data.schemaVersion !== 1 || data.source !== "manual" || data.status !== "actual" ||
    !(data.createdAt instanceof Timestamp) || !(data.updatedAt instanceof Timestamp)) {
    throw new Error("거래 기록의 형식을 확인하세요.");
  }
  return { ...transactionSchema.parse(data), id: d.id, createdAt: data.createdAt, updatedAt: data.updatedAt };
}

export function listenTransactions(uid: string, receive: (rows: TransactionRow[]) => void, fail: () => void) {
  return onSnapshot(transactions(uid), { includeMetadataChanges: true }, snapshot => {
    if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return;
    try {
      const rows = snapshot.docs.map(readTransaction);
      receive(rows.sort((a,b) => b.createdAt.toMillis() - a.createdAt.toMillis() || b.id.localeCompare(a.id)));
    } catch { fail(); }
  }, fail);
}

export async function writeTransaction(uid: string, previous: TransactionRow | null, input: ManualTransaction | null) {
  const list = transactions(uid);
  const ref = previous ? doc(list, previous.id) : doc(list);
  const value = input && transactionSchema.parse(input);
  await runTransaction(list.firestore, async tx => {
    const current = await tx.get(ref);
    if (previous && (!current.exists() || !previous.updatedAt.isEqual(current.data().updatedAt))) {
      throw new Error("다른 곳에서 변경된 거래입니다. 목록에서 다시 선택하세요.");
    }
    if (!value) {
      if (!previous) throw new Error("삭제할 거래를 선택하세요.");
      tx.delete(ref);
      return;
    }
    tx.set(ref, { ...value, schemaVersion: 1, source: "manual", status: "actual",
      createdAt: current.data()?.createdAt ?? serverTimestamp(), updatedAt: serverTimestamp() });
  });
}
