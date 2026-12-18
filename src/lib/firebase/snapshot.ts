import {
  collection, doc, getDocFromServer, getDocsFromServer, Timestamp,
  type DocumentSnapshot, type QuerySnapshot,
} from "firebase/firestore";
import { readContract } from "./contract-salary";
import { readScenarios } from "./scenarios";
import { readGoal } from "./goals";
import { readBalance } from "./balances";
import { readTransaction } from "./transactions";
import { financialSnapshot } from "../finance/snapshot";
import { calendarDay } from "../finance/valuation-history";
import { getFirebaseClient } from "./client";
import { readBonus } from "./bonuses";
import { readPayslips } from "./payroll";

function sameVersion(left: DocumentSnapshot, right: DocumentSnapshot) {
  if (left.id !== right.id || left.exists() !== right.exists()) return false;
  if (!left.exists()) return true;
  // All writable ledger headers and debt confirmations carry a server timestamp.
  // Payslip lines carry their original values and share the header's commit.
  if (left.get("recordType") === "line") {
    return ["recordType", "payslipId", "index", "group", "label", "amount"].every(k => left.get(k) === right.get(k));
  }
  const version = left.get("updatedAt");
  return version instanceof Timestamp && right.get("updatedAt") instanceof Timestamp && version.isEqual(right.get("updatedAt"));
}

function sameRows(left: QuerySnapshot, right: QuerySnapshot) {
  const after = right.docs;
  return left.size === after.length && left.docs.every((d, i) => sameVersion(d, after[i]));
}

export async function readFinancialLedgers(uid: string, includeGoals = false, includeScenarios = false, includeArchivedBalances = false) {
  const { auth, db } = getFirebaseClient();
  const user = auth.currentUser;
  if (!user || user.uid !== uid) throw new Error("로그인 상태를 확인하세요.");
  const root = doc(db, "users", uid);
  const collections = ["balances", "transactions", "payslips", "bonuses"];
  if (includeGoals || includeScenarios) collections.push("goals");
  if (includeScenarios) collections.push("scenarios");
  collections.push("salaryContracts");
  const readLedgers = () => Promise.all([
    Promise.all(collections.map(name => getDocsFromServer(collection(root, name)))),
    getDocFromServer(doc(root, "financeSettings", "debt")),
  ] as const);

  // Separate collection queries have independent read times. Bracket installment
  // reads with two complete passes, including collection membership and line rows.
  const first = await readLedgers();
  const awards = await Promise.all(first[0][3].docs.map(async header => {
    const award = await readBonus(uid, header.id);
    if (!award || !award.updatedAt.isEqual(header.data().updatedAt)) throw new Error("성과급이 변경되었습니다.");
    return award;
  }));
  const generated = new Date();
  const last = await readLedgers();
  if (auth.currentUser !== user) throw new Error("로그인 상태가 변경되었습니다.");
  if ([...first[0], first[1], ...last[0], last[1]].some(s => s.metadata.hasPendingWrites)) {
    throw new Error("서버에서 아직 확인하지 않은 변경이 있습니다.");
  }
  if (!first[0].every((rows, i) => sameRows(rows, last[0][i])) || !sameVersion(first[1], last[1])) {
    throw new Error("조회 중 원장이 변경되었습니다. 다시 조회하세요.");
  }

  const [[balances, transactions, payroll], setting] = first;
  const debt = setting.data();
  if (debt && (typeof debt.none !== "boolean" || !(debt.updatedAt instanceof Timestamp))) throw new Error("부채 확인 상태를 읽지 못했습니다.");
  return { ledger: {
    balances: balances.docs.map(readBalance).filter(b => includeArchivedBalances || !b.archivedOn),
    noDebt: debt?.none === true,
    noDebtConfirmedOn: debt?.none ? calendarDay(debt.updatedAt.toDate()) : null,
    transactions: transactions.docs.map(readTransaction),
    contracts:first[0][collections.indexOf("salaryContracts")].docs.map(readContract),
    payroll: readPayslips(payroll.docs), bonuses: awards,
  }, generated, scenarios: includeScenarios ? readScenarios(first[0][5].docs) : [], goals: includeGoals || includeScenarios ? first[0][4].docs.map(readGoal) : [] };
}

export async function readFinancialSnapshot(uid: string) {
  const { ledger, generated } = await readFinancialLedgers(uid);
  return financialSnapshot(ledger, generated);
}
