import {useState, type FormEvent} from "react";
import {won} from "@/lib/finance/balances";
import {scenarioSchema,type Preset,type Scenario,type ScenarioItem} from "@/lib/finance/simulation";
import type {FinancialSnapshot} from "@/lib/finance/snapshot";
import type {SavedGoal} from "@/lib/firebase/goals";

const flowLabels={saving:"지정일 세후 저축·투자금",bonus:"PS·PI 세후 현금",extra:"기타 추가 자금",withdraw:"추가 유출"};
function integer(value:string) {
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) throw new Error("원화 금액은 안전한 범위의 0 이상 정수로 입력하세요.");
  return Number(value);
}
export function SimulationEditor({preset,original,snapshot,goals,submit}:{
  preset:Preset; original?:Scenario; snapshot:FinancialSnapshot;goals:SavedGoal[];submit:(s:Scenario)=>Promise<void>;
}) {
  const [source,setSource]=useState(original?.source??"ledger");
  const [flows,setFlows]=useState(()=>(original?.items??[]).flatMap((i,k)=>i.kind==="goal"?[]:[{key:String(k),kind:i.kind,day:i.day,amount:String(i.amount),pool:i.pool}]));
  const [error,setError]=useState(""),[busy,setBusy]=useState(false);
  const moneyField=(name:keyof Scenario,label:string,required=false)=><label>{label}<input name={name} inputMode="numeric" pattern="[0-9]+" required={required}
    defaultValue={original?.[name]?.toString()??""} /></label>;
  async function save(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data=new FormData(e.currentTarget), value=(k:string)=>String(data.get(k)??"").trim();
    try{
      const rate=(k:string)=>{
        const v=value(k);
        if(!/^-?\d+(\.\d{1,2})?$/.test(v)) throw new Error("연 수익률은 소수 둘째 자리까지 입력하세요.");
        return Math.round(Number(v)*100);
      };
      const items:ScenarioItem[]=flows.map(f=>({kind:f.kind,pool:f.pool,day:f.day,amount:integer(f.amount)}));
      goals.forEach(g=>{
        if(data.has("use-"+g.id)) items.push({kind:"goal",treatment:g.treatment,goalId:g.id,pool:value("pool-"+g.id) as "cash"|"liquid"|"total"});
      });
      const scenario=scenarioSchema.safeParse({preset,source,startOn:value("startOn"),endYear:integer(value("endYear")),
        manualAssets:source==="manual"?integer(value("manualAssets")):null,
        manualDebt:source==="manual" && value("manualDebt")!==""?integer(value("manualDebt")):null,
        cash:integer(value("cash")||"0"),investment:integer(value("investment")||"0"),locked:integer(value("locked")||"0"),
        monthlyCash:integer(value("monthlyCash")||"0"),monthlyInvestment:integer(value("monthlyInvestment")||"0"),
        shortagePolicy:value("shortagePolicy"),includesBonus:value("bonusPolicy")==="included",cashRate:rate("cashRate"),investmentRate:rate("investmentRate"),lockedRate:rate("lockedRate"),items});
      if(!scenario.success) throw new Error(scenario.error.issues[0].message);
      if(source==="ledger" && scenario.data.startOn!==snapshot.asOf) throw new Error("원장 기준일을 확인하고 시작일을 갱신하세요.");
      if(source==="ledger" && snapshot.balances.assets!==null && BigInt(scenario.data.cash)+BigInt(scenario.data.investment)+BigInt(scenario.data.locked)>snapshot.balances.assets)
        throw new Error("배분한 금액이 원장 시작 자산을 초과합니다.");
      if(!window.confirm(preset+" 시나리오의 가정을 저장하고 계산할까요?")) return;
      setBusy(true); setError(""); await submit(scenario.data);
    }catch(cause){setError(cause instanceof Error && !("code" in cause)?cause.message:"저장 또는 재조회에 실패했습니다. 다시 조회하세요.");}
    finally{setBusy(false);}
  }
  return <form onSubmit={save}>
    <h3 className="wide">시작 자산과 기간</h3>
    <label>시작 금액 출처<select value={source} onChange={e=>setSource(e.target.value as Scenario["source"])}><option value="ledger">현재 금융 Snapshot</option><option value="manual">사용자 시나리오 가정</option></select></label>
    <label>시작 기준일<input name="startOn" type="date" required defaultValue={original?.startOn??snapshot.asOf}/></label>
    <label>종료연도<input name="endYear" type="number" min="1000" max="9999" required defaultValue={original?.endYear} placeholder="예: 2035"/></label>
    <p className="wide">원장 기준일 {snapshot.asOf} · 자산 {won(snapshot.balances.assets)} · 부채 {won(snapshot.balances.debts)}. 원장 방식은 기준일이 일치해야 합니다. 종료연도는 시작연도에서 최대 60년 뒤까지 선택할 수 있습니다.</p>
    {source==="manual" && <>{moneyField("manualAssets","가정 시작 자산 (원)",true)}{moneyField("manualDebt","가정 부채 (빈칸은 미확인)")}</>}
    <h3 className="wide">유동성 배분과 명목 연 수익률</h3>
    <p className="wide">배분·월 저축의 빈칸은 0원입니다. 남은 시작 자산은 미분류로 유지합니다. 연금의 인출 조건도 직접 분류하세요. 연 수익률은 −100%~100% 안에서 소수 둘째 자리까지 입력합니다.</p>
    {([["cash","현금성"],["investment","일반 투자"],["locked","인출 제약"]] as const).map(([k,text])=><div className="simulation-pair" key={k}>
      {moneyField(k,text+" 배분 (원)")}<label>{text} 연 수익률 (%)<input name={k+"Rate"} required type="number" step=".01" min="-100" max="100" defaultValue={original?original[(k+"Rate") as "cashRate"|"investmentRate"|"lockedRate"]/100:""}/></label></div>)}
    <h3 className="wide">매월 말 세후 저축</h3>
    {moneyField("monthlyCash","월 현금 저축 (원)")}{moneyField("monthlyInvestment","월 투자금 (원)")}
    <label className="wide">정기 저축에 성과급 포함 여부<select name="bonusPolicy" required defaultValue={original?(original.includesBonus?"included":"separate"):""}>
      <option value="">선택하세요</option><option value="separate">별도 · 지정일 세후 성과급 추가</option><option value="included">포함 · 지정일 성과급 추가 합산 제외</option></select></label>
    <h3 className="wide">날짜별 추가 자금</h3>
    {flows.map((f,i)=>{
      const change=(patch:Partial<typeof f>)=>setFlows(old=>old.map(x=>x.key===f.key?{...x,...patch}:x));
      return <fieldset className="wide simulation-grid" key={f.key}><legend>자금 {i+1}</legend>
        <label>자금 유형<select value={f.kind} onChange={e=>change({kind:e.target.value as typeof f.kind})}>{Object.entries(flowLabels).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
        <label>투입·유출일<input type="date" required value={f.day} onChange={e=>change({day:e.target.value})}/></label>
        <label>자금액 (원)<input inputMode="numeric" pattern="[0-9]+" required value={f.amount} onChange={e=>change({amount:e.target.value})}/></label>
        <label>자금 구분<select value={f.pool} onChange={e=>change({pool:e.target.value as typeof f.pool})}><option value="cash">현금성</option><option value="investment">일반 투자</option></select></label>
        <button type="button" onClick={()=>setFlows(old=>old.filter(x=>x.key!==f.key))}>자금 항목 제거</button></fieldset>;
    })}
    <button type="button" onClick={()=>setFlows(old=>[...old,{key:crypto.randomUUID(),kind:"extra",amount:"",day:"",pool:"cash"}])}>자금 항목 추가</button>
    <h3 className="wide">반영할 목표</h3>
    <label className="wide">지출 목표 자금 부족 시<select name="shortagePolicy" defaultValue={original?.shortagePolicy??"defer"}>
      <option value="defer">지출 전액 보류</option><option value="partial">가용액만 조건부 차감 (목표 미충족)</option></select></label>
    {!goals.length && <p className="wide">등록된 목표가 없습니다.</p>}
    {goals.map(g=>{
      const choice=original?.items.find(i=>i.kind==="goal" && i.goalId===g.id);
      return <fieldset key={g.id} className="wide"><label><input name={"use-"+g.id} type="checkbox" defaultChecked={choice?.kind==="goal" && choice.treatment===g.treatment}/>{g.name} · {g.treatment==="expense"?"지출":"보유액 평가"} · {won(g.amount)} · {g.targetOn??"기한 미확인"}{g.archived?" · 보관":""}</label>
        <label>목표 자금 범위<select name={"pool-"+g.id} defaultValue={choice?.pool??"cash"}><option value="cash">현금성</option><option value="liquid">현금성 + 일반 투자</option>{g.treatment==="assetTarget" && <option value="total">총 금융자산</option>}</select></label></fieldset>;
    })}
    {error && <p className="wide" role="alert">{error}</p>}
    <footer><button className="primary" disabled={busy}>{busy?"저장 중…":"시나리오 저장 및 계산"}</button></footer>
  </form>;
}
