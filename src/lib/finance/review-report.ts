import { version as projectVersion } from "../../../package.json";
import type { ToolTrace } from "../agent/orchestrator";
import { annualIncome, incomeBases, type IncomeBasis } from "./annual-income";
import { reportAnalysis } from "./simulation-analysis";
import { simulate, simulationPolicy, type Scenario } from "./simulation";
import type { Goal } from "./goals";
import { financialSnapshot, type SnapshotLedgers } from "./snapshot";
import { snapshotSections, table } from "./snapshot-markdown";

export type ReviewTurn = {
  question: string; answer: string; mode: "mock" | "gemini"; model: string; evidence: ToolTrace[];
};
type ReportGoal = Goal & { archived: boolean; id?: string };

// Agent answers and traces are generated from the example ledger. Only the
// selected question is unrestricted user input. Keep obvious identifiers out.
export function selectableTurn(turn: ReviewTurn) {
  return !/(?:bearer\s+|-----BEGIN|AIza[\w-]{30,}|(?:api[_ -]?key|password|비밀번호|계좌번호|인증\s*토큰)\s*[:=]|eyJ[\w-]+\.[\w-]+\.[\w-]+|\b[^\s@]+@[^\s@]+\.[^\s@]+|\b\d{9,}\b|\b\d{2,6}-\d{2,6}-\d{4,}\b)/i.test(turn.question);
}

const version = 1;
export function makeReview(ledger: SnapshotLedgers, generated: Date, goals: ReportGoal[], selected: ReviewTurn[] = [], scenarios: Scenario[] = [], includeLocalAnalysis = true) {
  const snapshot = financialSnapshot(ledger, generated);
  const runs = scenarios.map(s => simulate(s, snapshot, goals));
  const years = new Set<number>([Number(snapshot.asOf.slice(0,4))]);
  const addDay = (day: string | null) => { if (day) years.add(Number(day.slice(0,4))); };
  for (const t of ledger.transactions) if (t.kind === "income") addDay(t.day);
  for (const c of snapshot.contracts) { addDay(c.startOn); addDay(c.endOn); }
  for (const s of snapshot.payroll) { addDay(s.paidOn); addDay(s.scheduledOn??null); if (s.taxYear !== null) years.add(s.taxYear); }
  for (const b of snapshot.bonuses) {
    years.add(b.performanceYear);
    if (b.taxYear !== null) years.add(b.taxYear);
    addDay(b.plannedOn);
    for (const p of b.payments) { addDay(p.plannedOn); addDay(p.paidOn); }
  }
  const analyses = [...years].sort((a,b) => a-b).flatMap(year =>
    (Object.keys(incomeBases) as IncomeBasis[]).map(basis => annualIncome(snapshot, ledger.transactions, year, basis)));
  const bankIndices = new Map(ledger.transactions.map((t,i) => [t.id,i]));
  const accountIndices = new Map(ledger.balances.map((b,i) => [b.id,i]));
  function bankLink(id: string) {
    return { hasLink: Boolean(id), transactionIndex: bankIndices.get(id) ?? null };
  }
  const exportedGoals = goals.map((g,i) => ({
    label: "목표 " + (i+1), type: g.type, priority: g.priority, treatment: g.treatment, status: g.status,
    amount: g.amount === null ? null : BigInt(g.amount), targetOn: g.targetOn, archived: g.archived,
  }));
  if (selected.some(t => !selectableTurn(t))) throw new Error("질문에 식별 정보가 있습니다.");
  return {
    schemaVersion: 2, project: "FinanPT", projectVersion,
    baseCommitAtStartup: process.env.NEXT_PUBLIC_FINANPT_BASE_COMMIT || null,
    generatedAt: snapshot.generatedAt, asOf: snapshot.asOf, timezone: "Asia/Seoul", currency: "KRW",
    engine: { version, validation: "서버 원장 버전 대조 및 원본 스키마 검증", automatedTestResult: null },
    calculationPolicy: {
      amounts: "정수 원화, 10진 문자열. 미확인은 null",
      assets: "보관 항목 제외, 계좌 전체액에 포함된 종목 중복 제외. 평가일별 차이와 미확인 부채는 Snapshot에서 확인",
      income: "실제 입금은 거래일 기준 수입만 집계. 명세·이체·주식 교부·DC 납입·예정액을 더하지 않음",
      attribution: "지급 연도별 전체 성과급 배분 및 미확인 세법상 귀속연도 추정 없음",
      limits: ["원장 범위의 부분합", "세법상 과세소득 미계산", "시나리오별 사용자 가정은 실제 원장과 별도"],
    },
    snapshot: { feature: "financialSnapshot", version: snapshot.version, source: "user-ledger", data: snapshot,
      evaluationInputs: ledger.balances.map(b => ({scope:b.scope, hasParent:Boolean(b.parentId),
        parentBalanceIndex:accountIndices.get(b.parentId) ?? null})) },
    annual: { feature: "annualIncome", version, source: "user-ledger", analyses,
      transactions: ledger.transactions.map(t => ({ kind:t.kind, day:t.day, category:t.category, amount:BigInt(t.amount) })),
      payrollLines: ledger.payroll.map((p,i) => ({ snapshotIndex:i, bankLink:bankLink(p.incomeId), lines:p.lines.map(l => ({group:l.group,amount:BigInt(l.amount)})) })),
      paymentLinks: ledger.bonuses.map((b,i) => ({snapshotIndex:i, payments:b.payments.map(p => bankLink(p.incomeId))})) },
    goals: { feature: "goals", version, source: "user-ledger", entries: exportedGoals },
    simulation: { feature:"simulation",schemaVersion:3,engineVersion:simulationPolicy.version,policy:simulationPolicy,
      status: !runs.length ? "not-selected" : runs.every(r=>r.status==="calculated") ? "calculated" : "incomplete",
      assumptions:runs.length ? runs.map(r=>r.assumptions) : null,
      inputs:runs.length ? runs.map(r=>({preset:r.preset,...r.inputs})) : null,
      intermediateValues:runs.length ? runs.map(r=>({preset:r.preset,...r.intermediateValues})) : null,
      annualResults:runs.length ? runs.map(r=>({preset:r.preset,years:r.annualResults})) : null,
      finalResult:runs.length ? runs.map(r=>({preset:r.preset,status:r.status,lastYear:r.finalResult,goals:r.assessments,warnings:r.warnings})) : null },
    localAnalysis:includeLocalAnalysis?reportAnalysis(snapshot,runs,goals):null,
    agent: { feature:"AgentChat", version, source:"synthetic-example-ledger", turns:selected.map(t => ({
      provider:t.mode, model:t.model, question:t.question, answer:t.answer,
      tools:t.evidence.map(e => ({name:e.name,success:e.success,asOf:e.asOf,model:e.model,source:e.source,status:e.status,basis:e.basis,text:e.text})),
    })) },
  };
}
export type ReviewReport = ReturnType<typeof makeReview>;

const won = (amount: bigint | null) => amount === null ? "미확인" : amount.toString() + "원";
export function reviewMarkdown(r: ReviewReport) {
  const s = r.snapshot.data;
  const incomeAmount = (v: { amount: bigint | null; missing: number }) =>
    won(v.amount) + (v.missing ? ` (미확인 ${v.missing}건)` : "");
  const parts = [
    "# FinanPT 종합 분석 보고서",
    `보고서 v${r.schemaVersion} · 프로젝트 ${r.projectVersion ?? "미확인"} · 서버 시작 또는 빌드 시점 Git HEAD ${r.baseCommitAtStartup ?? "미확인"}`,
    `생성 시각(UTC) ${r.generatedAt} · 금융 기준일(한국) ${r.asOf} · 계산 엔진 v${r.engine.version} · ${r.engine.validation} · 이 실행본의 자동 테스트 결과 미확인`,
    "사용자 원장에 입력된 기록을 집계했습니다. 입력 내용의 실제 발생 여부는 독립 확인하지 않았습니다. 선택한 AI 대화의 가상 원장은 별도 구분합니다.",
    table(["등록 자산","등록 부채","순자산","진행 목표","선택 대화"],[[won(s.balances.assets),won(s.balances.debts),won(s.balances.net),r.goals.entries.filter(g=>!g.archived).length,r.agent.turns.length]]),
    ...snapshotSections(s).map(part => part.startsWith("## ") ? part + " · financialSnapshot v" + s.version : part.replace("전체 월별 기록은 9절에 있습니다.", "전체 월별 기록은 하단 JSON에 있습니다.")),
    "## 연간 소득 통합 분석 · annualIncome v" + r.annual.version,
    "금액은 등록 자료의 부분합입니다. 미확인 귀속연도는 추정하지 않습니다. 지급연도에는 성과급 전체액을 배분하지 않습니다. 거래일 기준 실제 입금은 연도별로 한 번 표시합니다. 기준별 행과 명세·입금은 서로 더할 수 없습니다.",
    table(["연도","기준","급여 세전","공제","별도 저축","계산 실수령","성과급 예상","전체 확정","회차 실제 세전","현금 회차 실수령","주식 교부 평가","실제 DC 납입","원장 입금"],
      r.annual.analyses.map(a => [a.year,incomeBases[a.basis],incomeAmount(a.salary.gross),incomeAmount(a.salary.deductions),
        incomeAmount(a.salary.separate),incomeAmount(a.salary.net),a.basis === "paid" ? "배분 없음" : incomeAmount(a.bonus.estimated),
        a.basis === "paid" ? "배분 없음" : incomeAmount(a.bonus.confirmed),incomeAmount(a.bonus.gross),incomeAmount(a.bonus.cashNet),
        incomeAmount(a.bonus.stockValue),incomeAmount(a.bonus.dcContribution),a.basis === "paid" ? incomeAmount(a.bank.total) : "거래일 기준 참조"])),
    table(["명세서 급여 지급연도","기준일까지 등록된 차인지급액 (입금 확인과 별도)"],
      r.annual.analyses.filter(a=>a.basis==="paid").map(a=>[a.year,incomeAmount(a.statementNet)])),
    "## 등록된 재무 목표 · goals v" + r.goals.version,
    table(["목표","유형","용도","금액","기한","우선순위","확인","보관"],r.goals.entries.map(g=>[g.label,g.type,g.treatment === "expense" ? "일시 지출" : "목표 보유액",won(g.amount),g.targetOn ?? "미확인",g.priority,g.status,g.archived ? "보관" : "진행"])),
    "## 미래 자산 시뮬레이션 · 스키마 v" + r.simulation.schemaVersion,
    r.simulation.assumptions ? "선택한 시나리오의 사용자 가정에 따른 조건부 결과입니다. 원화 금액과 월별 중간값은 하단 JSON에 있습니다." : "포함하도록 선택한 시나리오가 없습니다.",
    ...Object.values(r.simulation.policy).filter(v=>typeof v==="string"),
    ...(r.simulation.finalResult??[]).flatMap(r=>[
      "### "+r.preset+" · "+(r.status==="calculated"?"계산 완료":"계산 보류"),
      ...r.warnings,
      table(["연도","연말 금융자산","부채","조건부 순자산"],(r.lastYear?[r.lastYear]:[]).map(y=>[y.period,won(y.assets),won(y.debt),won(y.net)])),
      table(["목표","시점","가용 자금","목표액","부족","처리","조건부 차감","지출 전","지출 후"],r.goals.map(g=>["목표 "+((g.goalIndex??-1)+1),g.day,won(g.available),won(g.amount),won(g.shortfall),g.outcome,won(g.spent),won(g.before),won(g.after)])),
    ]),
    "## 로컬 금융 분석 · 계산 규칙 v1",
    ...(r.localAnalysis ? ["사용자 원장과 보고서에 선택한 가정을 다시 계산했습니다. 질문 원문은 포함하지 않습니다. 아래 금액은 계산 근거이며 독립적인 투자 판단이 아닙니다.",
      ...r.localAnalysis.evidence.flatMap(e=>[
        "### "+e.title+" · "+e.status, "근거 · "+e.basis+" · 원장 기준일 "+e.asOf,
        ...(e.facts.length?[table(["항목","계산값"],e.facts.map(f=>[f.label,f.value===null?"미확인":f.value+f.unit]))]:[]),
        ...e.notes,
      ])] : ["로컬 분석 포함을 선택하지 않았습니다."]),
    "## 선택한 AI 분석 · AgentChat v" + r.agent.version,
    r.agent.turns.length ? "가상 금융 원장으로 실행한 대화입니다. 질문·답변 원문과 도구별 근거는 하단 JSON의 agent.turns에 있습니다." : "포함하도록 선택한 대화가 없습니다.",
    table(["대화","제공자","모델","도구 호출"],r.agent.turns.map((t,i)=>[i+1,t.provider,t.model,t.tools.length])),
    "## 독립 검토용 JSON · Review Report v" + r.schemaVersion,
    "금액은 원 단위 10진 정수 문자열이며 미확인은 null입니다. annual의 부분합에는 기록 수와 미확인 건수가 함께 들어 있습니다. 순번은 모두 이 파일 안의 0부터 시작하는 배열 위치입니다. snapshotIndex는 해당 급여·성과급, transactionIndex는 annual.transactions, parentBalanceIndex는 snapshot.data.balances.evaluations를 가리킵니다. 연결이 있었지만 원본이 없으면 연결 순번은 null입니다.",
  ];
  const json = JSON.stringify(r, (_,v) => typeof v === "bigint" ? v.toString() : v, 2)
    .replaceAll("`", "\\u0060").replaceAll("<","\\u003c").replaceAll(">","\\u003e");
  return [...parts, "```json\n" + json + "\n```"].join("\n\n") + "\n";
}
