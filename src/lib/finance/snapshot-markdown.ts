import type { FinancialSnapshot } from "./snapshot";

const won = (value: bigint | null) => value === null ? "미확인" : value.toString() + "원";
const known = (value: string | number | null) => value ?? "미확인";

export function table(headers: string[], rows: (string | number)[][]) {
  if (!rows.length) return "기록 없음";
  const line = (cells: (string | number)[]) => "| " + cells.join(" | ") + " |";
  return [line(headers), line(headers.map(() => "---")), ...rows.map(line)].join("\n");
}

function bank(link: FinancialSnapshot["payroll"][number]["linked"]) {
  return link.status + (link.day ? ` · ${link.day} · ${won(link.amount)} · 차이 ${won(link.difference)}` : "");
}

export function contractSection(s:FinancialSnapshot,format=won){
  const current=s.contracts.find(c=>c.status==="현재 적용");
  const heading="계약연봉 · 기준일 현재 세전 "+format(current?.annualGross??null);
  if(!s.contracts.length)return heading;
  return [heading,"계약상 연간 보수입니다. 월 환산은 12로 나눈 원 단위 반올림 참고액입니다. 지급 실적에 합산하지 않습니다. 종료일 미확인 시 다음 시작일을 우선합니다.",
    table(["시작","확인된 종료","상태","세전 연봉","월 환산","직전 대비","변동률","출처","확인된 구성(참고)"],
      s.contracts.map(c=>[c.startOn,known(c.endOn),c.status,format(c.annualGross),format(c.monthlyReference),
        format(c.change),c.rate??"—",known(c.source),c.components.map(l=>l.label+" "+l.unit+" "+format(l.amount)).join(" / ")||"미확인"]))
  ].join("\n\n");
}

export function snapshotSections(s: FinancialSnapshot) {
  const b = s.balances;
  const recentFrom = s.asOf.slice(0, 7);
  const [year, month] = recentFrom.split("-").map(Number);
  const firstMonth = new Date(Date.UTC(year, month - 12, 1)).toISOString().slice(0, 7);
  const sections = [
    "## 1. 보고서 생성일과 계산 기준",
    `생성 시각(UTC) ${s.generatedAt} · 계산 기준일(한국) ${s.asOf}\n\n보관 처리한 항목을 제외한 수동 원장의 최근 확인 평가액을 사용합니다. 월별 현금흐름에는 거래일 기준 수입·지출만 반영합니다. 명세, 지급 예정액, 계좌 간 이체는 현금흐름에 더하지 않습니다.`,
    "## 2. 현재 자산·부채·순자산",
    table(["등록 자산", "등록 부채", "순자산", "평가 상태", "부채 확인 상태", "무부채 확인일"], [
      [won(b.assets), won(b.debts), won(b.net), b.assessment, b.debtStatus, known(b.noDebtConfirmedOn)],
    ]),
    "## 3. 자산 유형별 구성과 원본 평가일",
    table(["자산 유형", "마지막 등록 평가액 합계"], b.byType.map(t => [t.type, won(t.amount)])),
    table(["유형", "평가 범위", "기준일", "평가액", "합산 처리"], b.evaluations.map(e =>
      [e.type, e.scope, e.day, won(e.amount), e.counted ? "합산 대상" : "계좌 전체액에 포함"])),
    "## 4. 최근 월별 현금흐름",
    `${firstMonth} ~ ${s.asOf} · 기록이 있는 달만 표시합니다. 전체 월별 기록은 9절에 있습니다.`,
    `집계 대상 원본 거래일 범위 ${known(s.transactionDates.first)} ~ ${known(s.transactionDates.last)}`,
    table(["거래월", "수입", "지출", "순현금흐름"], s.monthly.filter(m => m.month >= firstMonth).map(m =>
      [m.month, won(m.income), won(m.expense), won(m.net)])),
    "## 5. 급여·근로소득",
    contractSection(s),
    table(["대상 월", "급여 지급일(명세서)", "실제 지급일", "세법상 연도", "세전", "공제", "공제 후", "별도 저축·공제", "계산 실수령", "입력 입금액", "입금액−계산액", "거래 대조(거래액−계산액)"],
      s.payroll.map(p => [p.period, known(p.scheduledOn??null), known(p.paidOn), known(p.taxYear), won(p.earnings), won(p.deductions), won(p.afterDeductions),
        won(p.separate), won(p.net), won(p.deposit), won(p.depositDifference), bank(p.linked)])),
    "## 6. PS·PI 및 기타 성과급 지급 일정",
    ...s.bonuses.flatMap((a, i) => [
      `### ${i + 1}. ${a.kind} · 실적 ${a.performanceYear}년 · ${a.status}`,
      `세법상 귀속연도 ${known(a.taxYear)} · 대표 지급 형태 ${a.form} · 대표 예정일 ${known(a.plannedOn)} · 예상 총액 ${won(a.estimated)} · 확정 총액 ${won(a.confirmed)} · 기록된 지급 회차 세전 합계 ${won(a.grossReceived)} · 기준일까지 지급 세전 ${won(a.grossThroughDate)} · 확정 총액−기준일까지 지급 세전 ${won(a.confirmedLessReceived)} · 완료 시 실제−확정 차이 ${won(a.settlementDifference)}`,
      table(["지급 형태", "회차 상태", "예정일", "지급일", "예정액", "실제 세전", "원천징수", "기타 공제", "실수령", "교부 평가액", "DC 납입액", "입금 대조(거래액−실수령)"],
        a.payments.map(p => [p.form, p.state, known(p.plannedOn), known(p.paidOn), won(p.planned), won(p.gross),
          won(p.withholding), won(p.deductions), won(p.net), won(p.receiptValue), won(p.dcContribution), bank(p.linked)])),
    ]),
    ...(s.bonuses.length ? [] : ["기록 없음"]),
    "## 7. 미래 예정 현금과 실제 수령 현금",
    table(["성과급", "현금 구분", "날짜", "기준", "금액"], s.bonuses.flatMap((a, i) => {
      const label = `${i + 1}. ${a.kind} (${a.performanceYear})`;
      return [
        ...a.futureCash.map(p => [label, "예정", p.day, p.basis, won(p.amount)]),
        ...a.payments.filter(p => p.state === "지급" && p.paidOn && p.paidOn <= s.asOf && ["현금", "이연 현금"].includes(p.form))
          .map(p => [label, "수령", p.paidOn!, "회차 실수령", won(p.net)]),
      ];
    })),
    "## 8. 미확인 항목 및 분석 시 주의사항",
    ...(s.empty ? ["현재 보고서에 포함할 금융 기록이 없습니다."] : []),
    ...s.warnings.map(w => "- " + w),
    "미확인은 0원과 구분합니다. 합계는 등록한 원장 범위이며, 명세의 입금 대조 차이는 연결 거래액에서 비교 기준액을 뺀 값입니다. 기록이 없는 달의 현금흐름과 미확인 세율·목표는 추정하지 않습니다.",
  ];
  return sections;
}

export function snapshotMarkdown(s: FinancialSnapshot) {
  const sections = ["# FinanPT 금융 현황", ...snapshotSections(s),
    "## 9. 구조화된 요약",
    "금액은 원 단위 10진 정수 문자열이며 미확인은 null입니다.",
    "```json\n" + JSON.stringify(s, (_, v) => typeof v === "bigint" ? v.toString() : v, 2) + "\n```",
  ];
  return sections.join("\n\n") + "\n";
}

export const snapshotFilename = (s: FinancialSnapshot) => `FinanPT_Financial_Snapshot_${s.asOf}.md`;
