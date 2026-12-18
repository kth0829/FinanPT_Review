import { groupLabels, type Payroll, type PayrollLine } from "./payroll";

export type Change = "변경 없음" | "금액 변경" | "항목명 변경" | "분류 변경" | "신규 추가" | "삭제" | "메타데이터 변경" | "기존 확인값 유지";
export type ComparisonItem = {
  label: string;
  changes: Change[];
  before: string;
  after: string;
  delta?: string;
};

export function hasChange(item: ComparisonItem) {
  return item.changes.some(status => status !== "변경 없음" && status !== "기존 확인값 유지");
}

const won = (n: number) => n.toLocaleString("ko-KR") + "원";
function difference(a: number, b: number) {
  const n = BigInt(b) - BigInt(a);
  return (n > BigInt(0) ? "+" : "") + n.toLocaleString("ko-KR") + "원";
}
const lineText = (line: PayrollLine) => [line.label, groupLabels[line.group], won(line.amount)].join(" · ");

function compareLines(before: PayrollLine[], after: PayrollLine[]) {
  const pairs = new Map<number, number>();
  const used = new Set<number>();
  type Key = keyof PayrollLine;
  function buckets(lines: PayrollLine[], keys: Key[], skip: (i: number) => boolean) {
    const grouped = new Map<string, number[]>();
    lines.forEach((line, i) => {
      if (skip(i)) return;
      const key = JSON.stringify(keys.map(k => line[k]));
      const indices = grouped.get(key) ?? [];
      indices.push(i);
      grouped.set(key, indices);
    });
    return grouped;
  }
  function match(keys: Key[], exact = false) {
    const left = buckets(before, keys, i => used.has(i));
    const right = buckets(after, keys, i => pairs.has(i));
    for (const [key, indices] of right) {
      const old = left.get(key);
      if (!old || (!exact && (old.length !== 1 || indices.length !== 1))) continue;
      for (let i = 0; i < Math.min(old.length, indices.length); i++) {
        pairs.set(indices[i], old[i]);
        used.add(old[i]);
      }
    }
  }
  // Match exact occurrences first, then only unambiguous pairs. Never use array positions as identity.
  match(["label", "group", "amount"], true);
  match(["label", "group"]);
  match(["label", "amount"]);
  match(["label"]);
  match(["group", "amount"]);

  const rows: ComparisonItem[] = after.map((line, i) => {
    const index = pairs.get(i);
    if (index === undefined) return { label: line.label, changes: ["신규 추가"], before: "—", after: lineText(line), delta: difference(0, line.amount) };
    const old = before[index];
    const changes: Change[] = [];
    if (line.label !== old.label) changes.push("항목명 변경");
    if (line.group !== old.group) changes.push("분류 변경");
    if (line.amount !== old.amount) changes.push("금액 변경");
    return { label: line.label, changes: changes.length ? changes : ["변경 없음"], before: lineText(old), after: lineText(line), delta: difference(old.amount, line.amount) };
  });
  before.forEach((line, i) => {
    if (!used.has(i)) rows.push({ label: line.label, changes: ["삭제"], before: lineText(line), after: "—", delta: difference(line.amount, 0) });
  });
  return rows;
}

type Scalar = string | number | null | undefined;
export function comparePayroll(before: Payroll | undefined, after: Payroll, supplied?: Record<string, unknown>) {
  const rows = compareLines(before?.lines ?? [], after.lines);
  function field(key: string, label: string, a: Scalar, b: Scalar, money = false, provided = supplied?.[key] != null) {
    const known = (v: Scalar) => v != null && v !== "";
    const format = (v: Scalar) => !known(v) ? "미확인" : money ? won(Number(v)) : key === "incomeId" ? "수입 거래 연결됨" : String(v);
    const same = a === b || (!known(a) && !known(b));
    const kept = before && supplied && !provided && known(a) && same;
    const status: Change = kept ? "기존 확인값 유지" : same ? "변경 없음" : !before ? "신규 추가" : money ? "금액 변경" : "메타데이터 변경";
    rows.push({ label, changes: [status], before: before ? format(a) : "—", after: format(b),
      delta: money && typeof a === "number" && typeof b === "number" ? difference(a, b) : undefined });
  }
  field("period", "급여 대상 연월", before?.period, after.period);
  field("scheduledOn", "급여 지급일", before?.scheduledOn, after.scheduledOn);
  field("paidOn", "실제 지급일", before?.paidOn, after.paidOn);
  if(before?.cumulativePay!=null || after.cumulativePay!=null)field("cumulativePay","현재누계 급여 (참고)",before?.cumulativePay,after.cumulativePay,true);
  field("deposit", "실제 입금액", before?.deposit, after.deposit, true);
  field("taxYear", "세법상 귀속연도", before?.taxYear, after.taxYear);
  field("source", "자료 출처", before?.statement && "급여명세서", after.statement && "급여명세서", false, !!supplied?.statement);
  field("asOf", "자료 기준일", before?.statement?.asOf, after.statement?.asOf, false, (supplied?.statement as Payroll["statement"])?.asOf != null);
  for (const [key, label] of [["hiwell", "하이웰포인트"], ["farm", "농산물 포인트"]] as const) {
    field(key, "(과표) " + label, before?.taxReferences?.[key], after.taxReferences?.[key], true, (supplied?.taxReferences as Payroll["taxReferences"])?.[key] != null);
  }
  field("incomeId", "연결 수입 거래", before?.incomeId, after.incomeId);
  field("memo", "급여 메모", before?.memo, after.memo);
  return rows;
}
