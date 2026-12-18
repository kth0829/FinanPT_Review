import {useCallback,useEffect,useRef,useState} from "react";
import {Bar,BarChart,CartesianGrid,Legend,Line,LineChart,ResponsiveContainer,XAxis,YAxis} from "recharts";
import {won} from "@/lib/finance/balances";
import {financialSnapshot} from "@/lib/finance/snapshot";
import {presets,simulate,simulationPolicy,type Preset,type Simulation} from "@/lib/finance/simulation";
import {readFinancialLedgers} from "@/lib/firebase/snapshot";
import {saveScenario} from "@/lib/firebase/scenarios";
import {AgentChat} from "./agent-chat";
import {ReviewDialog} from "./review-export";
import {SimulationEditor} from "./simulation-editor";

const colors=["#7662a6","#007568","#bd681c"];
type Read = Awaited<ReturnType<typeof readFinancialLedgers>>;
function prepare(source:Read){
  const snapshot=financialSnapshot(source.ledger,source.generated);
  return {snapshot,goals:source.goals,scenarios:source.scenarios,results:source.scenarios.map(s=>simulate(s,snapshot,source.goals))};
}
function Comparison({results,goals}:{results:Simulation[];goals:Read["goals"]}) {
  const years=[...new Set(results.flatMap(r=>r.annualResults.map(y=>y.period)))].sort();
  if(!years.length) return <p>계산 가능한 시나리오를 저장하면 비교 차트가 표시됩니다.</p>;
  const rows=years.map(year=>({year,...Object.fromEntries(results.map(r=>{
    const amount=r.annualResults.find(y=>y.period===year)?.assets;
    return [r.preset,amount===undefined?null:Number(amount)/10000];
  }))}));
  return <><p>그래프는 저장된 가정의 연말을 비교합니다. 각 시작일과 금액을 함께 확인하세요.</p>
    <ul>{results.map(r=><li key={r.preset}>{r.preset} · {r.inputs.startOn} ~ {r.assumptions.endYear}년 · {r.inputs.source==="manual"?"사용자 가정":"원장"} {won(r.inputs.assets)}{r.status==="blocked"?" · 계산 보류":""}</li>)}</ul>
    <p>{presets.map((p,i)=><span key={p} style={{color:colors[i],marginRight:"1em"}}>● {p}</span>)} · 연말 금융자산 (만원)</p>
    <div style={{height:"15rem",minWidth:0}}><ResponsiveContainer width="100%" height="100%"><LineChart data={rows}>
      <CartesianGrid strokeDasharray="3 3"/><XAxis dataKey="year"/><YAxis width={78}/>{presets.map((p,i)=><Line key={p} dataKey={p} stroke={colors[i]} strokeWidth={2} isAnimationActive={false} dot/>)}</LineChart></ResponsiveContainer></div>
    <details><summary>연도별 시나리오 비교 (원)</summary><div className="simulation-scroll"><table><thead><tr><th>연도</th>{presets.map(p=><th key={p}>{p}</th>)}</tr></thead>
    <tbody>{years.map(y=><tr key={y}><td>{y}</td>{presets.map(p=><td key={p}>{won(results.find(r=>r.preset===p)?.annualResults.find(a=>a.period===y)?.assets??null)}</td>)}</tr>)}</tbody></table></div></details>
    {goals.some((_,i)=>results.some(r=>r.assessments.some(a=>a.goalIndex===i))) && <div className="simulation-scroll"><table>
      <caption>목표별 시나리오 비교</caption><thead><tr><th>목표</th>{presets.map(p=><th key={p}>{p}</th>)}</tr></thead>
      <tbody>{goals.map((g,i)=>{
        const assessments=presets.map(p=>results.find(r=>r.preset===p)?.assessments.find(a=>a.goalIndex===i));
        if(assessments.every(a=>!a)) return null;
        return <tr key={g.id}><th>{g.name}</th>{assessments.map((a,j)=><td key={j}>{!a?"미평가":a.shortfall>BigInt(0)?"부족 "+won(a.shortfall):"충족 · 초과 "+won(a.surplus)}</td>)}</tr>;
      })}</tbody></table></div>}</>;
}

export function SimulationManager({uid,close}:{uid:string;close:()=>void}) {
  const [localOpen,setLocalOpen]=useState(false);
  const dialog=useRef<HTMLDialogElement>(null);
  const [data,setData]=useState<ReturnType<typeof prepare>|null>(null);
  const [preset,setPreset]=useState<Preset>("기준"),[tab,setTab]=useState<"input"|"results">("input");
  const [failed,setFailed]=useState(false),[attempt,setAttempt]=useState(0),[review,setReview]=useState(false);
  const load=useCallback(async()=>prepare(await readFinancialLedgers(uid,true,true)),[uid]);
  useEffect(()=>{dialog.current?.showModal();},[]);
  useEffect(()=>{
    let active=true;
    load().then(d=>{if(active)setData(d);}).catch(()=>{if(active)setFailed(true);});
    return ()=>{active=false;};
  },[attempt,load]);
  const original=data?.scenarios.find(s=>s.preset===preset);
  const result=data?.results.find(r=>r.preset===preset);
  return <dialog ref={dialog} className="balance-dialog strategy-dialog simulation-dialog" aria-labelledby="sim-title" onCancel={close}>
    <header><h2 id="sim-title">자산 시뮬레이션</h2><button onClick={close}>닫기</button></header>
    <p>직접 입력한 가정에 따른 조건부 계산입니다. 세 시나리오의 이름은 발생 확률을 뜻하지 않습니다.</p>
    <div className="goal-actions"><label>시나리오 선택<select value={preset} onChange={e=>setPreset(e.target.value as Preset)}>{presets.map(p=><option key={p}>{p}</option>)}</select></label>
      <button onClick={()=>setTab("input")}>가정 입력</button><button onClick={()=>setTab("results")}>계산 결과와 비교</button>
      <button onClick={()=>{if(tab==="input" && data && !window.confirm("편집 내용을 닫고 저장된 가정을 조회할까요?"))return;setData(null);setFailed(false);setAttempt(n=>n+1);}}>다시 조회</button></div>
    {failed?<p role="alert">원장을 확인하지 못했습니다. 다시 조회하세요.</p>:!data?<p role="status">원장과 시나리오 조회 중…</p>:tab==="input"?
      <SimulationEditor key={preset} preset={preset} original={original} snapshot={data.snapshot} goals={data.goals} submit={async s=>{
        await saveScenario(uid,s,original?.updatedAt??null); const fresh=await load();setData(fresh);setTab("results");
      }}/>:
      <><section><h3>시나리오 비교</h3><Comparison results={data.results} goals={data.goals}/></section>
        <section><h3>{preset} 시나리오 결과</h3>
        {!result?<p>저장된 가정이 없습니다.</p>:<>
          <p>시작 {result.inputs.startOn} · {result.inputs.source==="manual"?"사용자 가정":"금융 Snapshot"} · 시작 자산 {won(result.inputs.assets)} · 부채 {won(result.inputs.debt)}</p>
          {result.warnings.map(w=><p key={w}>{w}</p>)}
          {result.annualResults.length>0 && <div style={{height:"15rem",minWidth:0}}><ResponsiveContainer width="100%" height="100%">
            <BarChart data={result.annualResults.map(y=>({year:y.period,...Object.fromEntries(Object.entries(y.closing).map(([k,v])=>[k,Number(v)/10000]))}))}>
              <CartesianGrid strokeDasharray="3 3"/><XAxis dataKey="year"/><YAxis width={78}/><Legend/>
              {([["cash","현금성","#008775"],["investment","일반 투자","#5fbab0"],["locked","인출 제약","#686897"],["unknown","미분류","#a0aaa7"]] as const).map(([k,n,c])=><Bar key={k} dataKey={k} name={n+" (만원)"} stackId="assets" fill={c} isAnimationActive={false}/>)}
            </BarChart></ResponsiveContainer></div>}
          <div className="simulation-scroll"><table><caption>연도별 전망 (원)</caption><thead><tr>{["연도","기초 자산","정기 저축","세후 성과급","기타 유입","기타 유출","현금 수익","투자 수익","제약 자산 수익","목표 지출","기말 현금","기말 투자","기말 제약","미분류","금융자산","부채","조건부 순자산"].map(t=><th key={t}>{t}</th>)}</tr></thead>
          <tbody>{result.annualResults.map(y=><tr key={y.period}><th>{y.period}</th>{[Object.values(y.opening).reduce((a,b)=>a+b),y.savings,y.bonus,y.extra,y.withdrawal,y.returns.cash,y.returns.investment,y.returns.locked,y.goalSpent,y.closing.cash,y.closing.investment,y.closing.locked,y.closing.unknown,y.assets,y.debt,y.net].map((v,i)=><td key={i}>{won(v)}</td>)}</tr>)}</tbody></table></div>
          <h4>목표 시점 평가</h4>{!result.assumptions.goals.length && <p>선택한 목표가 없습니다.</p>}
          {result.assessments.map(g=><p key={g.goalIndex}>{data.goals[g.goalIndex!].name} · {g.day} · {g.shortfall>BigInt(0)?"부족 "+won(g.shortfall):"충족 · 초과 "+won(g.surplus)} · {g.outcome} · 평가 자금 {won(g.available)} · 지출 {won(g.spent)} · 전 {won(g.before)} / 후 {won(g.after)}</p>)}
          {result.assumptions.goals.filter(g=>g.reason).map((g,i)=><p key={i}>{data.goals[g.goalIndex??-1]?.name??"연결 목표 없음"} · {g.reason}</p>)}
          {result.intermediateValues.events.filter(f=>f.shortfall>BigInt(0)).map((f,i)=><p key={i}>{f.day} 추가 유출 부족 {won(f.shortfall)}</p>)}
          <details><summary>저장한 가정과 계산 기준</summary><p>월 현금 {won(result.assumptions.monthlyCash)} · 월 투자 {won(result.assumptions.monthlyInvestment)} · 성과급 {result.assumptions.includesBonus?"정기 저축에 포함":"별도"}</p>
          <p>시작 배분 · 현금 {won(result.inputs.allocation.cash)} · 투자 {won(result.inputs.allocation.investment)} · 인출 제약 {won(result.inputs.allocation.locked)} · 미분류 {won(result.inputs.allocation.unknown)}</p>
          <p>종료 {result.assumptions.endYear}년 · 원장 기준일 {result.inputs.snapshotAsOf} · 합산 항목 평가일 {[...new Set(result.inputs.evaluations.filter(e=>e.counted).map(e=>e.day))].join(", ") || "해당 없음"}</p>
          {result.assumptions.goals.map((g,i)=><p key={i}>{data.goals[g.goalIndex??-1]?.name??"연결 목표 없음"} · {g.selectedTreatment==="expense"?"지출 적용":"보유액 평가"} · {g.pool==="total"?"총 금융자산":g.pool==="liquid"?"현금성 + 일반 투자":"현금성"}</p>)}
          <p>현금 / 투자 / 제약 연 수익률 {Object.values(result.assumptions.rates).map(v=>v/100+"%").join(" / ")}</p>
          {result.assumptions.flows.map((f,i)=><p key={i}>{f.day} · {f.kind==="bonus"?"세후 성과급":f.kind==="saving"?"세후 저축":f.kind==="extra"?"추가 자금":"유출"} · {f.pool==="cash"?"현금성":"일반 투자"} · {won(f.amount)}</p>)}
          </details></>}
        </section><button onClick={()=>setLocalOpen(true)}>이 시나리오 로컬 분석</button> <button onClick={()=>setReview(true)}>종합 보고서로 내보내기</button></>}
    <details><summary>계산 방법과 제약</summary>{Object.values(simulationPolicy).filter(v=>typeof v==="string").map(v=><p key={v}>{v}</p>)}</details>
    {localOpen && <AgentChat uid={uid} localPreset={preset} localYear={result?.assumptions.endYear} close={()=>setLocalOpen(false)}/>}
    {review && <ReviewDialog uid={uid} close={()=>setReview(false)}/>}
  </dialog>;
}
