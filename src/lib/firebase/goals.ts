import { collection, doc, onSnapshot, runTransaction, serverTimestamp, Timestamp, type QueryDocumentSnapshot } from "firebase/firestore";
import { goalSchema, type Goal } from "../finance/goals";
import { getFirebaseClient } from "./client";

export type SavedGoal = Goal & { id: string; archived: boolean; updatedAt: Timestamp };

function goalsFor(uid: string) {
  const { auth, db } = getFirebaseClient();
  if (auth.currentUser?.uid !== uid) throw new Error("로그인을 확인하세요.");
  return collection(db, "users", uid, "goals");
}

export function readGoal(d: QueryDocumentSnapshot): SavedGoal {
  const data = d.data();
  if (!(data.updatedAt instanceof Timestamp) || typeof data.archived !== "boolean") throw new Error("목표 기록을 확인하세요.");
  return { ...goalSchema.parse(data), archived: data.archived, updatedAt: data.updatedAt, id: d.id };
}

export function listenGoals(uid: string, receive: (items: SavedGoal[]) => void, fail: () => void) {
  return onSnapshot(goalsFor(uid), { includeMetadataChanges: true }, snapshot => {
    if (snapshot.metadata.hasPendingWrites || snapshot.metadata.fromCache) return;
    try {
      const goals = snapshot.docs.map(readGoal);
      receive(goals.sort((a,b) => (a.targetOn ?? "9999-99").localeCompare(b.targetOn ?? "9999-99") || a.id.localeCompare(b.id)));
    } catch { fail(); }
  }, fail);
}

export async function saveGoal(uid: string, input: Goal, original?: SavedGoal, archive = false, createId?:string) {
  const fields = goalSchema.parse(input);
  const goals = goalsFor(uid);
  const ref = original ? doc(goals, original.id) : createId ? doc(goals,createId) : doc(goals);
  await runTransaction(goals.firestore, async tx => {
    const current = await tx.get(ref);
    if (!original) {
      if (current.exists() || archive) throw new Error("목표 등록 상태를 확인하세요.");
      tx.set(ref, { ...fields, source: "manual", createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
        previousUpdatedAt: null, archived: false, archivedAt: null });
      return;
    }
    if (!current.exists() || current.get("archived") || !original.updatedAt.isEqual(current.get("updatedAt"))) {
      throw new Error("목표가 변경되었습니다. 목록에서 다시 열어 주세요.");
    }
    tx.update(ref, { ...(archive ? { archived: true, archivedAt: serverTimestamp() } : fields),
      previousUpdatedAt: original.updatedAt, updatedAt: serverTimestamp() });
  });
  return ref.id;
}
