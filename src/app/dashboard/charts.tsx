import { Area, AreaChart, Bar, BarChart, CartesianGrid, ComposedChart, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useId } from "react";
import { won } from "@/lib/finance/balances";
import type { assetTrend } from "@/lib/finance/valuation-history";
import { categories, type CashFlow } from "@/lib/finance/transactions";

export function AssetHistory({ points }: { points: ReturnType<typeof assetTrend> }) {
  const data = points.map(p => ({ ...p, time: Date.parse(p.day), value: p.total === null ? null : Number(p.total) }));
  const incomplete = points.filter(p => p.missing > 0).length;
  if (!points.some(p => p.total !== null)) return <p role="status">{incomplete ? "평가 기록이 누락되어 전체 합계를 확인할 수 없습니다." : "선택 기간에 자산 평가 기록이 없습니다."}</p>;
  return <div className="timeline" aria-label="실제 평가 기록에 따른 총자산 추이">
    <small>기준일별 마지막 확인 금액 · 원{incomplete > 0 && ` · 미확인 ${incomplete}일 제외`}</small>
    <table className="sr-only"><caption>기준일별 총자산</caption><thead><tr><th>기준일</th><th>총자산</th></tr></thead>
      <tbody>{points.map(p => <tr key={p.day}><td>{p.day}</td><td>{p.total === null ? "미확인" : won(p.total)}</td></tr>)}</tbody></table>
    <div className="plot"><ResponsiveContainer width="100%" height="100%" minWidth={0}>
      <LineChart data={data} margin={{ top: 8, right: 20, left: 20, bottom: 0 }}>
        <CartesianGrid vertical={false} stroke="#e3e9ea" strokeDasharray="5 4" />
        <XAxis dataKey="time" type="number" domain={["dataMin","dataMax"]} ticks={data.map(p => p.time)}
          tickFormatter={v => new Date(v).toISOString().slice(5,10)} minTickGap={30} />
        <YAxis hide domain={["auto","auto"]} />
        <Tooltip content={({ active, payload }) => active && payload?.[0] ?
          <div className="filter">{payload[0].payload.day} · {won(payload[0].payload.total)}</div> : null} />
        <Line dataKey="value" stroke="#008d7d" strokeWidth={2} dot={{ r: 4 }} isAnimationActive={false} connectNulls={false} />
      </LineChart>
    </ResponsiveContainer></div>
  </div>;
}

export function Timeline({ months, cash = false, hasAssets = false }: { months: Date[]; cash?: boolean; hasAssets?: boolean }) {
  const rows = months.map(month => ({ month: month.getMonth() + 1 + "월" }));
  const axes = <>
    <CartesianGrid vertical={false} stroke="#e3e9ea" strokeDasharray="5 4"
      horizontalCoordinatesGenerator={({ height }) => [0.12, 0.36, 0.6, 0.84].map(fraction => fraction * (height - 20))} />
    <XAxis dataKey="month" scale="band" axisLine={{ stroke: "#dce4e4" }} tickLine={false}
      tick={{ fill: "#667582", fontSize: "0.85em" }} height={26} interval="preserveStartEnd" minTickGap={30} />
  </>;
  return <div className="timeline" role="img" aria-label={cash ? "현금흐름 전망 데이터 없음" : "자산 추이 데이터 없음"}>
    <span className="unit">단위: 원</span>
    <div className="plot" aria-hidden="true">
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        {cash ? <BarChart data={rows}>{axes}<Bar dataKey="income" fill="#66cfc1" /><Bar dataKey="spending" fill="#c6eeee" /></BarChart>
          : <AreaChart data={rows}>{axes}<Area dataKey="assets" stroke="#23bda6" fill="#c7eee6" /></AreaChart>}
      </ResponsiveContainer>
    </div>
    <p className="plot-empty">{cash ? "현금흐름 내역이 없습니다." : hasAssets ? "과거 자산 기록이 없습니다." : "등록된 자산이 없습니다."}</p>
  </div>;
}

const palette = ["#007d70", "#42afa1", "#7acdb2", "#587dad", "#8997c1", "#b87c97", "#a29551", "#849395"];

export function AssetMix({ byType }: { byType: Map<string, bigint> }) {
  const data = Array.from(byType, ([name, amount], index) => ({
    name, amount: Number(amount), label: won(amount), fill: palette[index % palette.length],
  }));
  return <div className="asset-mix">
    {data.some(item => item.amount > 0) ? <div role="img" aria-label="자산 유형별 구성 도넛 차트">
      <ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={data} dataKey="amount" nameKey="name" innerRadius="50%" outerRadius="90%" isAnimationActive={false} /></PieChart></ResponsiveContainer>
    </div> : <p>구성 비율을 계산할 양수 잔액이 없습니다.</p>}
    <ul>{data.map(item => <li key={item.name}><i style={{ background: item.fill }} />{item.name} <b>{item.label}</b></li>)}</ul>
  </div>;
}

export function MonthlyFlow({ monthly }: { monthly: CashFlow["monthly"] }) {
  const chart = monthly.map(m => ({ month: m.month, income: Number(m.income), expense: Number(m.expense),
    net: Number(m.net), exact: m }));
  return <div className="timeline">
    <table className="sr-only"><caption>월별 실제 현금흐름</caption><thead><tr>
      <th>거래월</th><th>수입</th><th>지출</th><th>순현금흐름</th></tr></thead><tbody>
      {monthly.map(m => <tr key={m.month}><th>{m.month}</th><td>{won(m.income)}</td><td>{won(m.expense)}</td><td>{won(m.net)}</td></tr>)}
    </tbody></table>
    <div className="plot"><ResponsiveContainer width="100%" height="100%">
      <ComposedChart data={chart} margin={{ top: 10, right: 15, left: 15, bottom: 0 }}>
        <CartesianGrid vertical={false} stroke="#e3e9ea" strokeDasharray="5 4" /><XAxis dataKey="month" minTickGap={18} />
        <YAxis hide /><Tooltip content={({ active, payload }) => {
          const m = payload?.[0]?.payload.exact;
          return active && m ? <div className="filter">{m.month} · 수입 {won(m.income)} · 지출 {won(m.expense)} · 순액 {won(m.net)}</div> : null;
        }} />
        <Bar dataKey="income" name="수입" fill="#66cfc1" isAnimationActive={false} />
        <Bar dataKey="expense" name="지출" fill="#c6eeee" isAnimationActive={false} />
        <Line dataKey="net" name="순현금흐름" stroke="#156c60" strokeWidth={0} dot={{ r: 4, fill: "#156c60" }} isAnimationActive={false} />
      </ComposedChart>
    </ResponsiveContainer></div>
  </div>;
}

export function SpendingRing({ spending, total }: { spending: CashFlow["spending"]; total: bigint }) {
  const gradient = useId();
  const data = Array.from(spending, ([name, amount]) => ({ name, amount })).sort((a,b) => a.amount === b.amount ? a.name.localeCompare(b.name) : a.amount > b.amount ? -1 : 1)
    .map(({name, amount}, i) => ({ name, value: Number(amount), label: won(amount), fill: palette[i],
      share: (Number((amount * BigInt(1000) + total / BigInt(2)) / total) / 10).toFixed(1) + "%" }));
  return <div className="spend-body"><div className="spending-ring" role="img" aria-label={data.length ? "지출 카테고리별 구성" : "지출 구성 데이터 없음"}>
    <ResponsiveContainer width="100%" height="100%">
      <PieChart>
        <defs><linearGradient id={gradient} x1="0" y1="0" x2="1" y2="1"><stop stopColor="#e3f4ee" /><stop offset="1" stopColor="#cce8e3" /></linearGradient></defs>
        {!data.length && <circle cx="50%" cy="50%" r="42%" fill="none" stroke={`url(#${gradient})`} strokeWidth="8%" />}
        <Pie data={data} dataKey="value" nameKey="name" innerRadius="70%" outerRadius="90%" isAnimationActive={false} />
      </PieChart>
    </ResponsiveContainer>
    <div><strong>{won(data.length ? total : null)}</strong><span>{data.length ? "기간 지출" : "지출 내역 없음"}</span></div>
  </div><ul>{data.length ? data.map(d => <li key={d.name} title={d.label}><i style={{ background: d.fill }} />{d.name}<span>{d.share}</span><b className="sr-only">{d.label}</b></li>) :
    categories.expense.map(name => <li key={name}><i />{name}<span>—</span></li>)}</ul></div>;
}
