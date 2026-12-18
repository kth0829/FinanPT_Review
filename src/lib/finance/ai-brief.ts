import type { ReviewReport } from "./review-report";
import { contractSection, table } from "./snapshot-markdown";

export const briefSources = {
  unspecified: "사용자 원장 · 실제 자료/가상 자료 여부 미확인",
  personal: "사용자가 실제 자료로 표시한 원장",
  synthetic: "사용자가 가상 테스트 자료로 표시한 원장",
} as const;

const won = (amount: bigint | null | undefined) => amount == null ? "미확인" : amount.toLocaleString("ko-KR") + "원";
const known = (value: string | number | null | undefined) => value ?? "미확인";
const goalLabel = (index: number | null) => index === null ? "연결 목표 없음" : "목표 " + (index + 1);
const poolNames = { cash: "현금", investment: "일반 투자", liquid: "현금·일반 투자", total: "총 금융자산" };
const flowNames = { saving: "추가 저축", bonus: "세후 성과급", extra: "추가 자금", withdraw: "인출" };

export function aiBriefMarkdown(report: ReviewReport, source: keyof typeof briefSources = "unspecified") {
  const { snapshot, simulation, goals, annual, asOf } = report;
  const { balances, payroll, bonuses } = snapshot.data;
  const { evaluations } = balances;
  const assets = evaluations.filter((_,i) => snapshot.evaluationInputs[i].scope !== "debt");
  const dates = assets.map(a => a.day).sort();
  const lastEligible = assets.filter(e => e.counted && e.day <= asOf).map(e => e.day).sort().at(-1);
  const future = evaluations.some(e => e.day > asOf);
  const warnings = new Set(snapshot.data.warnings);
  if (future) warnings.add("기준일 이후 평가 기록이 있습니다. 아래 개별 금액의 평가일과 집계 상태를 확인하세요.");
  if (payroll.some(p => p.deposit === null)) warnings.add("실제 입금액 미확인 급여가 있습니다. 계산 실수령액은 입금 증빙이 아닙니다.");
  if (payroll.some(p => p.taxYear === null)) warnings.add("세법상 귀속연도가 미확인인 급여가 있습니다.");
  if (payroll.some(p => p.paidOn && p.paidOn > asOf)) warnings.add("기준일 이후 지급일인 급여는 연간 지급 실적에서 제외합니다.");

  // Use the same ordered runs as the full report. No scenario or ledger is recalculated here.
  const runs = (simulation.assumptions ?? []).map((assumption,i) => ({
    a: assumption, input: simulation.inputs![i], result: simulation.finalResult![i],
    events: simulation.intermediateValues![i].events, years: simulation.annualResults![i].years,
  }));
  const scenarioWarnings = new Map<string, string[]>();
  const finals = runs.map(({a,result}) => ({
    scenario:a.preset, endYear:a.endYear, status:result.status,
    assets:result.lastYear?.assets ?? null, net:result.lastYear?.net ?? null,
  }));
  const comparisons = finals.flatMap((left,i) => finals.slice(i+1).map(right => ({
    from:left.scenario, to:right.scenario,
    difference:right.endYear === left.endYear && left.assets !== null && right.assets !== null ? right.assets-left.assets : null,
  })));

  const parts = [
    "# FinanPT AI 분석용 요약 보고서",
    `FinanPT ${report.projectVersion ?? "미확인"} · AI Brief 스키마 v1 · Snapshot v${snapshot.version} · 연간 소득 엔진 v${annual.version} · 시뮬레이션 엔진 v${simulation.engineVersion}`,
    `생성 시각(UTC) ${report.generatedAt} · 금융 기준일(한국) ${asOf} · 통화 KRW · 단위 원(정수)`,
    `자료 출처 · ${briefSources[source]}. 명세는 등록 기록, 지급 예정액은 예상, 시나리오는 사용자 가정입니다. 외부 검증을 거친 금융 실적을 뜻하지 않습니다.`,
    "## 현재 금융 현황",
    table(["총자산","총부채","순자산","평가 상태","부채 상태"], [[won(balances.assets),won(balances.debts),won(balances.net),balances.assessment,balances.debtStatus]]),
    `마지막 등록 자산 평가일 ${known(dates.at(-1))} · 기준일까지 집계 가능한 마지막 자산 평가일 ${known(lastEligible)} · 기준일 이후 평가 ${future ? "있음" : "없음"} · 무부채 확인일 ${known(balances.noDebtConfirmedOn)}`,
    "### 자산 유형별 등록 평가액",
    "기준일까지의 집계 대상 기록과 이후 평가를 분리했습니다. 부분합은 각 원본 평가일의 금액입니다.",
    table(["유형","기준일까지 평가된 부분합","미래 평가로 보류된 금액"],balances.byType.map(({type}) => {
      const rows = assets.filter(e => e.counted && e.type === type);
      const partial = (futureOnly:boolean) => {
        const selected = rows.filter(e => (e.day > asOf) === futureOnly);
        return selected.length ? won(selected.reduce((total,e) => total+e.amount, BigInt(0))) : "해당 기록 없음";
      };
      return [type,partial(false),partial(true)];
    })),
    "### 자산·부채 평가 기록",
    table(["번호","유형","평가 범위","기준일","원본 평가액","집계 상태"],evaluations.map((e,i) => {
      const parent = snapshot.evaluationInputs[i].parentBalanceIndex;
      return [i+1,e.type,e.scope,e.day,won(e.amount),!e.counted ? "계좌 "+(parent!+1)+"에 포함 · 중복 제외" : e.day > asOf ? "미래 평가 · 보류" : "기준일까지 평가"];
    })),
    "## 급여 및 연간 소득",
    contractSection(snapshot.data,won),
    table(["급여 연월","세전","공제","저축·상환","계산 실수령","급여 지급일(명세서)","실제 지급일","입력 입금액","수입 거래 대조","세법 귀속년","과표 하이웰 / 농산물","현재누계 급여(참고)"],payroll.map(p =>
      [p.period,won(p.earnings),won(p.deductions),won(p.separate),won(p.net),known(p.scheduledOn),known(p.paidOn),won(p.deposit),p.linked.status,known(p.taxYear),
        p.taxReferences ? won(p.taxReferences.hiwell)+" / "+won(p.taxReferences.farm) : "자료 없음",won(p.cumulativePay??null)])),
    "과표 참고액은 현금 지급액에서 제외합니다. 아래 급여 합계는 기준일까지 실제 지급일이 확인된 명세의 지급연도별 부분합입니다. 거래 원장 수입과 합산하지 않습니다.",
    table(["지급연도","명세 수","세전","공제","저축·상환","계산 실수령","거래 원장 수입","명세서 지급일 기준 차인지급액(별도)"],annual.analyses.filter(a=>a.basis==="paid").map(a=>
      [a.year,a.salary.gross.records,won(a.salary.gross.amount),won(a.salary.deductions.amount),won(a.salary.separate.amount),won(a.salary.net.amount),won(a.bank.total.amount),won(a.statementNet.amount)])),
    "## PS·PI 및 기타 성과급",
    table(["번호","종류","상태","실적 귀속년","세법 귀속년","예상 세전","확정 세전","대표 예정일","지급 형태","기록된 지급 세전 합계","기준일까지 지급 세전","확정 총액−기준일까지 지급 세전"],bonuses.map((b,i)=>
      [i+1,b.kind,b.status,b.performanceYear,known(b.taxYear),won(b.estimated),won(b.confirmed),known(b.plannedOn),b.form,won(b.grossReceived),won(b.grossThroughDate),won(b.confirmedLessReceived)])),
    table(["성과급·회차","상태","형태","예정일","실제 지급일","예정액","실제 세전","원천징수","기타 공제","실수령","교부 시 평가","DC 납입","거래 대조"],bonuses.flatMap((b,i)=>b.payments.map((p,j)=>
      [(i+1)+"·"+(j+1),p.state,p.form,known(p.plannedOn),known(p.paidOn),won(p.planned),won(p.gross),won(p.withholding),won(p.deductions),won(p.net),won(p.receiptValue),won(p.dcContribution),p.linked.status]))),
    "세전 예상·확정 총액과 회차는 서로 더하지 않습니다. DC 납입액과 주식 교부액은 현금 수입에서 제외하며, 미래 투입액에는 사용자가 입력한 세후 가정만 적용합니다.",
    "## 재무 목표",
    table(["목표","종류","금액","기한","용도","우선순위","확인","보관 상태","선택한 시나리오"],goals.entries.map((g,i)=>
      [g.label,g.type,won(g.amount),known(g.targetOn),g.treatment==="expense"?"일시 지출":"자산 보유",g.priority,g.status,g.archived?"보관":"활성",
        runs.filter(({a})=>a.goals.some(choice=>choice.goalIndex===i)).map(({a})=>a.preset).join(", ") || "선택 없음"])),
    "## 시나리오별 가정 및 결과",
  ];
  if (!runs.length) parts.push("포함할 저장 시나리오가 없습니다.");
  for (const {a,input,result,years,events} of runs) {
    for (const warning of result.warnings) scenarioWarnings.set(warning,[...(scenarioWarnings.get(warning) ?? []),a.preset]);
    parts.push("### "+a.preset+" · "+(result.status==="calculated"?"조건부 계산":"계산 보류"),
      `시작 ${input.startOn} (${input.source==="manual"?"사용자 시작액 가정":"금융 원장"}) · 종료 ${a.endYear}년 · 시작 금융자산 ${won(input.assets)} · 시작 부채 ${won(input.debt)}`,
      table(["시작 자금","현금성","일반 투자","인출 제약","미분류"],[
        ["배분",won(input.allocation.cash),won(input.allocation.investment),won(input.allocation.locked),won(input.allocation.unknown)],
        ["연 명목 수익률",a.rates.cash/100+"%",a.rates.investment/100+"%",a.rates.locked/100+"%","0% 가정"]]),
      `월말 현금 저축 ${won(a.monthlyCash)} · 투자 ${won(a.monthlyInvestment)} · 정기 저축에 성과급 ${a.includesBonus?"포함(별도 성과급 재가산 제외)":"미포함"} · 부족 시 ${a.shortagePolicy==="defer"?"지출 보류":"가용액만 조건부 차감"}`,
      "#### 날짜별 자금 유입·유출",
      table(["자금 일자","유형","배분","가정액","반영액","부족액"],result.status === "calculated"
        ? events.map(e=>[e.day,flowNames[e.kind as keyof typeof flowNames],poolNames[e.pool as keyof typeof poolNames],won(e.requested),won(e.applied),won(e.shortfall)])
        : a.flows.map(f=>[f.day,flowNames[f.kind],poolNames[f.pool],won(f.amount),"계산 보류","미확인"])),
      "#### 목표별 평가",
      table(["선택 목표","기한","대상 자금","평가 결과","가용액","부족액","지출액"],a.goals.map(g=>{
        const assessment=result.goals.find(x=>x.goalIndex===g.goalIndex);
        return [goalLabel(g.goalIndex),known(g.day),poolNames[g.pool],g.reason ?? assessment?.outcome ?? "계산 보류",won(assessment?.available),won(assessment?.shortfall),won(assessment?.spent)];
      })),
      "#### 연말 전망",
      table(["연말","금융자산","부채","순자산"],years.map(y=>[y.period,won(y.assets),won(y.debt),won(y.net)])));
  }
  parts.push("## 시나리오 최종 비교",
    table(["시나리오","종료연도","최종 금융자산","최종 순자산"],finals.map(f=>[f.scenario,f.endYear,won(f.assets),won(f.net)])),
    table(["비교 기준","비교 대상","최종 금융자산 차이 (대상 − 기준)"],comparisons.map(c=>[c.from,c.to,won(c.difference)])),
    "종료연도가 다르거나 계산이 보류되면 차이는 미확인입니다.",
    "## 미확인 정보와 계산 제약",
    ...[...warnings].map(w=>"- "+w),
    ...[...scenarioWarnings].map(([message,names])=>"- "+names.join("·")+" · "+message),
    ...[simulation.policy.compounding,simulation.policy.rounding,simulation.policy.savings,simulation.policy.sequence,simulation.policy.liquidity,simulation.policy.spending,simulation.policy.debt].map(w=>"- "+w),
    "월별 잔액·중간 계산과 독립 재계산 자료는 종합 분석 보고서에 있습니다.",
    "## 검증용 JSON",
    "원화는 10진 정수 문자열, 미확인은 null입니다.",
    "```json\n"+JSON.stringify({schemaVersion:1,source,asOf,assets:balances.assets,debts:balances.debts,net:balances.net,finals,comparisons},
      (_,v)=>typeof v==="bigint"?v.toString():v)+"\n```");
  return parts.join("\n\n")+"\n";
}
