import { collection, doc, getDocsFromServer, onSnapshot, runTransaction, serverTimestamp, Timestamp, type QueryDocumentSnapshot } from "firebase/firestore";
import { payrollSchema, type Payroll } from "../finance/payroll";
import { getFirebaseClient } from "./client";

export type Payslip = Payroll & { id: string; updatedAt: Timestamp };
function payslips(uid: string) {
  const { auth, db } = getFirebaseClient();
  if (auth.currentUser?.uid !== uid) throw new Error("로그인 상태를 확인하세요.");
  return collection(db, "users", uid, "payslips");
}

// Headers and their numbered line documents arrive in one committed query snapshot.
export function readPayslips(docs: QueryDocumentSnapshot[]): Payslip[] {
  const records = new Map(docs.map(d => [d.id, d.data()]));
  const rows: Payslip[] = [];
  for (const [id, data] of records) {
    if (data.recordType === "line") continue;
    if (data.schemaVersion !== 1 || !(data.updatedAt instanceof Timestamp)) throw new Error("명세 형식 오류");
    const lines = Array.from({ length: data.lineCount }, (_, i) => records.get(id + "_" + i));
    rows.push({ ...payrollSchema.parse({ ...data, lines }), id, updatedAt: data.updatedAt });
  }
  return rows.sort((a,b) => b.period.localeCompare(a.period) || (b.paidOn??b.scheduledOn??"").localeCompare(a.paidOn??a.scheduledOn??"") || a.id.localeCompare(b.id));
}

export async function loadPayroll(uid:string) {
  const snapshot=await getDocsFromServer(payslips(uid));
  if(getFirebaseClient().auth.currentUser?.uid!==uid || snapshot.metadata.hasPendingWrites){
    throw new Error("로그인 상태 또는 급여 명세가 변경되었습니다. 다시 조회하세요.");
  }
  return readPayslips(snapshot.docs);
}

export function listenPayroll(uid: string, receive: (rows: Payslip[]) => void, fail: () => void) {
  return onSnapshot(payslips(uid), { includeMetadataChanges: true }, snap => {
    if (snap.metadata.fromCache || snap.metadata.hasPendingWrites) return;
    try {
      receive(readPayslips(snap.docs));
    } catch { fail(); }
  }, fail);
}

export async function writePayroll(uid: string, previous: Payslip | null, input: Payroll | null, createId?:string) {
  const list = payslips(uid);
  const ref = previous ? doc(list, previous.id) : createId ? doc(list,createId) : doc(list);
  const value = input && payrollSchema.parse({ ...(previous?.statement && {statement:previous.statement}), ...input });
  const linkRef = (id: string) => doc(list.firestore, "users", uid, "payrollLinks", id);
  if (!previous && !value) throw new Error("삭제할 명세를 선택하세요.");
  await runTransaction(list.firestore, async tx => {
    const snap = await tx.get(ref);
    const current = snap.data();
    if (previous && (!current || !previous.updatedAt.isEqual(current.updatedAt))) {
      throw new Error("다른 곳에서 변경된 명세입니다. 목록에서 다시 선택하세요.");
    }
    if (!previous && current) throw new Error("이미 등록된 항목입니다. 다시 미리보세요.");
    const oldId = current?.incomeId ?? "";
    const newId = value?.incomeId ?? "";
    if (newId !== oldId) {
      if (newId) {
        const income = await tx.get(doc(list.firestore, "users", uid, "transactions", newId));
        const link = await tx.get(linkRef(newId));
        if (income.data()?.kind !== "income") throw new Error("연결할 수입 거래를 다시 선택하세요.");
        if (link.exists()) throw new Error("이미 다른 급여 명세에 연결된 거래입니다.");
        tx.set(linkRef(newId), { payslipId: ref.id });
      }
      if (oldId) tx.delete(linkRef(oldId));
    }
    const lineRef = (i: number) => doc(list, ref.id + "_" + i);
    const newCount = value?.lines.length ?? 0;
    for (let i = newCount; i < (current?.lineCount ?? 0); i++) tx.delete(lineRef(i));
    if (value) {
      const { lines, ...header } = value;
      tx.set(ref, { ...header, recordType: "slip", lineCount: newCount,
        earningsIndex: lines.findIndex(line => line.group === "earnings"), schemaVersion: 1, source: "manual", status: "confirmed",
        createdAt: current?.createdAt ?? serverTimestamp(), updatedAt: serverTimestamp() });
      lines.forEach((line,i) => {
        const old = previous?.lines[i];
        if (old?.group !== line.group || old.label !== line.label || old.amount !== line.amount) {
          tx.set(lineRef(i), { ...line, recordType: "line", payslipId: ref.id, index: i });
        }
      });
    } else tx.delete(ref);
  });
  return ref.id;
}
