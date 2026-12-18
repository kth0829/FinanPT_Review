import { useEffect, useState } from "react";
import { ImportManager } from "./import-manager";
import { GoalsManager } from "./goals-manager";
import { SimulationManager } from "./simulation-manager";
import { AnnualIncomeDialog } from "./annual-income";
import { listenGoals, type SavedGoal } from "@/lib/firebase/goals";
import { remainingTime } from "@/lib/finance/goals";
import { calendarDay } from "@/lib/finance/valuation-history";
import { AgentChat } from "./agent-chat";
import { SnapshotExport } from "./snapshot-export";
import { BalanceManager } from "./balance-manager";
import { TransactionManager } from "./transaction-manager";
import { PayrollManager } from "./payroll-manager";
import { BonusManager } from "./bonus-manager";
import { cashFlow, kinds } from "@/lib/finance/transactions";
import { listenTransactions, type TransactionRow } from "@/lib/firebase/transactions";
import { listenBalances, listenDebtState, listenValuations, type Entry, type StoredValuation } from "@/lib/firebase/balances";
import { assetTrend } from "@/lib/finance/valuation-history";
import { summarize, won } from "@/lib/finance/balances";
import { Activity, Bell, CalendarDays, ChartNoAxesCombined, ChevronDown, Coins, CreditCard, Diamond, FileChartColumn, House, Info, Lightbulb, List, LogOut, Search, Upload, Sparkles, Target, Wallet } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { AssetHistory, AssetMix, MonthlyFlow, SpendingRing, Timeline } from "./charts";
import "./overview.css";

const navGroups = [
  { title: "Main menu", items: [[House, "Dashboard"], [CreditCard, "Transactions"], [Wallet, "Budgets"], [Coins, "Savings Goals"], [Upload, "자료 가져오기"]] },
  { title: "Growth & analysis", items: [[ChartNoAxesCombined, "자산 시뮬레이션"], [CalendarDays, "PS · PI"], [FileChartColumn, "연간 소득 분석"], [Sparkles, "AI Agent"]] },
] as const;
const sections = [
  ["assets", "Asset Total", "총자산"], ["worth", "Net Worth Total", "순자산"], ["forecast", "AI Forecast Summary", "AI 재무 전망"],
  ["spending", "Spending Breakdown", "지출 구성"], ["flow", "Cash Flow Forecast", "월별 실제 기록"], ["transactions", "Transactions", "최근 입력"],
  ["insight", "Today's Insight", "오늘의 인사이트"], ["goals", "Goals Progress", "재무 목표"],
] as const;
type SectionId = typeof sections[number][0];

function Heading({ id, icon: Icon }: { id: SectionId; icon?: LucideIcon }) {
  const section = sections.find(item => item[0] === id)!;
  return <h2 id={id} tabIndex={-1}>{Icon && <Icon />}<span>{section[1]} <small>({section[2]})</small></span></h2>;
}

function Sidebar({ open, openBonuses, openAgent, openGoals, openAnnual, openSim, openImport, ready }: { openImport: () => void; openSim: () => void; openGoals: () => void; openAnnual: () => void; openAgent: () => void; open: () => void; openBonuses: () => void; ready: boolean }) {
  return <aside className="side">
    <div className="brand"><span><ChartNoAxesCombined /></span>FinanPT</div>
    <nav aria-label="서비스 메뉴">{navGroups.map(group => <div key={group.title}>
      <h2>{group.title}</h2>
      {group.items.map(([Icon, label]) => label === "자료 가져오기" ? <button key={label} className="nav-item" onClick={openImport}><Icon />{label}</button> : label === "자산 시뮬레이션" ? <button key={label} className="nav-item" onClick={openSim}><Icon />{label}</button> : label === "Savings Goals" || label === "연간 소득 분석" ?
        <button key={label} className="nav-item" onClick={label === "Savings Goals" ? openGoals : openAnnual}><Icon />{label}</button> : label === "AI Agent" ?
        <button key={label} className="nav-item" onClick={openAgent}><Icon />{label}</button> : label === "Transactions" || label === "PS · PI" ?
        <button key={label} className="nav-item" disabled={!ready} onClick={label === "Transactions" ? open : openBonuses}><Icon />{label}</button> :
        <div key={label} className="nav-item" aria-current={label === "Dashboard" ? "page" : undefined}>
        <Icon />{label}{label !== "Dashboard" && <small>준비 중</small>}
      </div>)}
    </div>)}</nav>
    <div className="side-foot"><Diamond /><div><b>FinanPT</b><small>개인 자산 관리</small></div></div>
  </aside>;
}

function Toolbar({ uid, logout, busy }: { uid: string; logout: () => void; busy: boolean }) {
  const [query, setQuery] = useState("");
  const matches = sections.filter(section => section.join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  return <header className="topbar">
    <div className="search" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setQuery(""); }}>
      <Search /><input type="search" aria-label="대시보드 검색" placeholder="자산, 거래, 목표 등을 검색해보세요..." value={query}
        onChange={event => setQuery(event.target.value)} onKeyDown={event => { if (event.key === "Escape") setQuery(""); }} />
      {query.trim() && <div className="search-results">{matches.length ? matches.map(([id, title, ko]) =>
        <a key={id} href={`#${id}`} onClick={() => setQuery("")}>{title} <small>{ko}</small></a>) : <p>검색 결과가 없습니다.</p>}</div>}
    </div>
    <SnapshotExport uid={uid} />
    <details className="notifications"><summary aria-label="알림"><Bell /></summary><p>새 알림이 없습니다.</p></details>
    <button className="logout" aria-label="로그아웃" title="로그아웃" onClick={logout} disabled={busy}><LogOut /></button>
  </header>;
}

const dateFormat = new Intl.DateTimeFormat("ko-KR", { year: "numeric", month: "long", day: "numeric" });

export function Overview({ uid, logout, busy, error }: { uid: string; logout: () => void; busy: boolean; error: string }) {
  const [items, setRows] = useState<Entry[] | null>(null);
  const [transactions, setTransactions] = useState<TransactionRow[] | null>(null);
  const [transactionFailed, setTransactionFailed] = useState(false);
  const [strategy, setStrategy] = useState<"annual" | "goals" | "simulation" | "import" | null>(null);
  const [goals, setGoals] = useState<SavedGoal[] | null>(null);
  const [goalFailed, setGoalFailed] = useState(false);
  useEffect(() => listenGoals(uid, rows => {setGoals(rows); setGoalFailed(false);}, () => {setGoals(null); setGoalFailed(true);}), [uid]);
  const activeGoals = goals?.filter(g => !g.archived);
  const nextGoal = activeGoals?.[0];
  const today = calendarDay(new Date());
  const [agentOpen,setAgentOpen] = useState(false);
  const [ledger, setLedger] = useState<"transactions" | "payroll" | "bonuses" | null>(null);
  useEffect(() => listenTransactions(uid, data => {
    setTransactions(data); setTransactionFailed(false);
  }, () => { setTransactions(null); setTransactionFailed(true); }), [uid]);
  const transactionStatus = transactionFailed ? "거래를 불러올 수 없습니다. 연결을 확인하고 새로고침하세요." : "거래를 불러오는 중…";
  const rows = items?.filter(item => !item.archivedOn) ?? null;
  const [history, setHistory] = useState<StoredValuation[] | null>(null);
  const [historyFailed, setHistoryFailed] = useState(false);
  const [none, setNone] = useState<boolean | null>(null);
  useEffect(() => listenDebtState(uid, setNone, () => setNone(null)), [uid]);
  useEffect(() => listenValuations(uid, records => { setHistory(records); setHistoryFailed(false); }, () => {
    setHistory(null); setHistoryFailed(true);
  }), [uid]);
  const [readError, setReadError] = useState(false);
  const [manage, setManage] = useState(false);
  const [view, setView] = useState("mix");
  useEffect(() => listenBalances(uid, data => { setRows(data); setReadError(false); }, () => {
    setReadError(true); setRows(null);
  }), [uid]);
  const totals = summarize(rows ?? [], none === true);
  const loading = readError ? "자산을 불러올 수 없습니다. 연결을 확인하고 새로고침하세요." : "자산을 불러오는 중…";
  const [period, setPeriod] = useState(12);
  const [end] = useState(() => new Date());
  const months = Array.from({ length: period }, (_, index) => new Date(end.getFullYear(), end.getMonth() - period + 1 + index, 1));
  const dayFormat = new Intl.DateTimeFormat("sv-SE", {year: "numeric", month: "2-digit", day: "2-digit"});
  const flow = cashFlow(transactions ?? [], dayFormat.format(months[0]), dayFormat.format(end));
  const points = view === "history" && items && history
    ? assetTrend(items, history, dayFormat.format(months[0]), dayFormat.format(end)) : [];
  const missing = [totals.assetTotal === null && "자산", totals.debtTotal === null && "부채"].filter(Boolean).join("·");
  return <div className="overview">
    <Sidebar openImport={() => setStrategy("import")} openSim={() => setStrategy("simulation")} openGoals={() => setStrategy("goals")} openAnnual={() => setStrategy("annual")} openAgent={()=>setAgentOpen(true)} open={() => setLedger("transactions")} openBonuses={() => setLedger("bonuses")} ready={!!transactions} />
    <div className="workspace">
      <Toolbar uid={uid} logout={logout} busy={busy} />
      {error && <p role="alert">{error}</p>}
      <main>
        <div className="filters"><h1>Overview</h1><button className="import-mobile" onClick={()=>setStrategy("import")}>자료 가져오기</button><span className="filter">자산: 전체</span>
          <span className="filter date"><CalendarDays />{dateFormat.format(months[0])} – {dateFormat.format(end)}</span>
          <label className="filter period"><select aria-label="조회 기간" value={period} onChange={e => setPeriod(Number(e.target.value))}>
            {[3, 6, 12].map(n => <option value={n} key={n}>최근 {n}개월</option>)}</select><ChevronDown /></label>
        </div>
        <div className="cards">
          <div className="row first">
            <section className="panel asset"><div className="asset-tools"><Heading id="assets" /><button disabled={!rows} onClick={() => setManage(true)}>자산·부채 관리</button></div>
              <strong className="amount">{won(totals.assetTotal)}</strong>
              {!!items?.length && <label className="asset-view">보기 <select value={view} onChange={e => setView(e.target.value)}>
                <option value="mix">유형별 구성</option><option value="history">자산 추이</option></select></label>}
              {!rows ? <p role="status">{loading}</p> : view === "history" && items?.length ?
                history ? <AssetHistory points={points} /> : <p role="status">{historyFailed ? "평가 이력을 불러올 수 없습니다." : "평가 이력을 불러오는 중…"}</p> :
                totals.assetTotal !== null ? <AssetMix byType={totals.byType} /> : <Timeline months={months} />}
            </section>
            <div className="summaries">
              <section className="panel"><Heading id="worth" /><strong className="amount">{won(totals.net)}</strong>
                <span className="comparison">{missing ? missing + " 정보 미확인" : none && !rows?.some(r => r.scope === "debt") ? "부채 없음 확인 · 0원" : "등록 부채 " + won(totals.debtTotal)}</span></section>
              <section className="panel"><Heading id="forecast" icon={Sparkles} /><div className="notice"><Info /><div><b>가상 데이터로 금융 도구 조회</b><p><button className="agent-launch" onClick={()=>setAgentOpen(true)}>AI Agent 열기</button></p></div></div></section>
            </div>
          </div>
          <div className="row second">
            <section className="panel"><Heading id="spending" />{transactions ? <SpendingRing spending={flow.spending} total={flow.expense} /> : <p role="status">{transactionStatus}</p>}</section>
            <section className="panel"><div className="asset-tools"><Heading id="flow" icon={Activity} /><button disabled={!transactions} onClick={() => setLedger("bonuses")}>성과급 일정</button></div><div className="metrics">{(["income","expense","net"] as const).map((key,i) =>
              <div key={key}>{["총 수입","총 지출","순현금흐름"][i]}<strong>{won(flow.monthly.length ? flow[key] : null)}</strong></div>)}</div>
              {transactions ? <div className="cash-chart">{flow.monthly.length ? <MonthlyFlow monthly={flow.monthly} /> : <Timeline months={months} cash />}
                <div className="legend"><span>수입</span><span>지출</span><span>순액</span></div></div> : <p role="status">{transactionStatus}</p>}</section>
          </div>
          <div className="row third">
            <section className="panel"><div className="asset-tools"><Heading id="transactions" icon={List} /><button disabled={!transactions} onClick={() => setLedger("transactions")}>거래 관리</button></div>
              {flow.filtered.length ? <ul className="recent-transactions">{flow.filtered.slice(0,3).map(row => <li key={row.id}>
                <div><b title={row.title}>{row.title}</b><small>{row.day} · {row.category}</small></div><span>{kinds[row.kind]} {won(row.amount)}</span>
              </li>)}</ul> : <div className="bottom-empty"><p>{transactions ? "선택 기간에 입력된 거래가 없습니다." : transactionStatus}</p></div>}</section>
            <section className="panel insight"><Heading id="insight" icon={Lightbulb} /><div className="bottom-empty"><Lightbulb /><button className="agent-launch" onClick={() => setStrategy("annual")}>연간 소득 분석 열기</button><button className="agent-launch" onClick={() => setStrategy("simulation")}>자산 시뮬레이션 열기</button></div></section>
            <section className="panel"><Heading id="goals" icon={Target} /><div className="bottom-empty"><b>{goalFailed ? "목표 조회 실패" : !activeGoals ? "목표 조회 중…" : nextGoal ? nextGoal.name : "등록된 목표가 없습니다."}</b>
              {nextGoal && <p>진행 중 {activeGoals?.length}건 · {remainingTime(nextGoal.targetOn, today)}</p>}
              <button className="agent-launch" onClick={() => setStrategy("goals")}>재무 목표 관리</button></div></section>
          </div>
        </div>
      </main>
      {manage && rows && <BalanceManager uid={uid} rows={rows} archived={items?.filter(i => i.archivedOn) ?? []}
        history={history} none={none} close={() => setManage(false)} />}
      {strategy === "import" && <ImportManager uid={uid} close={()=>setStrategy(null)}/>}
      {strategy === "simulation" && <SimulationManager uid={uid} close={() => setStrategy(null)} />}
      {strategy === "annual" && <AnnualIncomeDialog uid={uid} close={() => setStrategy(null)} />}
      {strategy === "goals" && <GoalsManager uid={uid} rows={goals} failed={goalFailed} today={today} close={() => setStrategy(null)} />}
      {agentOpen && <AgentChat uid={uid} close={()=>setAgentOpen(false)} />}
      {ledger === "transactions" && transactions && <TransactionManager uid={uid} rows={transactions} balances={items ?? []} openPayroll={() => setLedger("payroll")} close={() => setLedger(null)} />}
      {ledger === "payroll" && transactions && <PayrollManager uid={uid} transactions={transactions} close={() => setLedger("transactions")} />}
      {ledger === "bonuses" && transactions && <BonusManager uid={uid} transactions={transactions} close={() => setLedger(null)} />}
    </div>
  </div>;
}
