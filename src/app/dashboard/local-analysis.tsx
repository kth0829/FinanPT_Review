import {useEffect,useRef,useState} from "react";
import {readFinancialLedgers} from "@/lib/firebase/snapshot";
import {financialSnapshot} from "@/lib/finance/snapshot";
import {presets,simulate,type Preset} from "@/lib/finance/simulation";
import {analysisQuery,analyze,formatEvidence,type AnalysisEvidence} from "@/lib/finance/simulation-analysis";
import {calendarDay} from "@/lib/finance/valuation-history";
import {ReviewDialog} from "./review-export";

export function LocalAnalysis({uid,initialPreset="기준",initialYear}:{uid:string;initialPreset?:Preset;initialYear?:number}){
  const [preset,setPreset]=useState<Preset>(initialPreset);
  const [year,setYear]=useState(String(initialYear??Number(calendarDay(new Date()).slice(0,4))+1));
  const [question,setQuestion]=useState("");
  const [last,setLast]=useState<{text:string;evidence:AnalysisEvidence;generated:string;goalLabels:string[]}|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState(""),[review,setReview]=useState(false);
  const active=useRef(false);
  useEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);
  async function ask(text:string){
    if(busy)return;
    setError("");setLast(null);
    if(!/^[1-9]\d{3}$/.test(year)){setError("네 자리 조회 연도를 입력하세요.");return;}
    const q=analysisQuery(text,Number(year),preset);
    if(!q){setError("현재 자산, 연도별 전망, 시나리오 비교, 목표 자금, 가정 또는 경고를 질문하세요.");return;}
    setBusy(true);setQuestion(text);
    try{
      const data=await readFinancialLedgers(uid,true,true);
      if(!active.current)return;
      const snapshot=financialSnapshot(data.ledger,data.generated);
      const runs=data.scenarios.map(s=>simulate(s,snapshot,data.goals));
      const run=runs.find(s=>s.preset===q.preset);
      const goalLabels=q.topic==="goals" ? (run?.assumptions.goals??[]).flatMap(choice=>{
        const index=choice.goalIndex;
        if(index===null || (q.goalType && data.goals[index]?.type!==q.goalType))return [];
        return ["목표 "+(index+1)+" · "+data.goals[index].name];
      }) : [];
      setLast({text,evidence:analyze(snapshot,runs,data.goals,q),generated:data.generated.toISOString(),goalLabels});
    }catch{if(active.current)setError("원장 전체를 확인하지 못했습니다. 연결을 확인한 뒤 다시 조회하세요.");}
    finally{if(active.current)setBusy(false);}
  }
  return <section aria-label="로컬 금융 분석">
    <p>로그인한 사용자의 원장과 저장 가정을 매 질문마다 다시 읽습니다. 브라우저의 계산 규칙이 설명하며 외부 AI로 보내지 않습니다.</p>
    <div className="income-filters"><label>분석 시나리오<select value={preset} onChange={e=>setPreset(e.target.value as Preset)}>{presets.map(p=><option key={p}>{p}</option>)}</select></label>
      <label>분석 연도<input type="number" value={year} onChange={e=>setYear(e.target.value)}/></label></div>
    <div className="analysis-topics">{["현재 금융 현황","연도별 전망","시나리오 비교","주택 구입 목표 자금","적용 가정","계산 경고"].map(label=>
      <button key={label} disabled={busy} onClick={()=>void ask(label)}>{label}</button>)}</div>
    <form onSubmit={e=>{e.preventDefault();void ask(question);}}><label>로컬 질문<input value={question} maxLength={600} onChange={e=>setQuestion(e.target.value)} placeholder="2030년 기준 시나리오의 금융자산은?"/></label>
      <button disabled={busy || !question.trim()}>로컬 근거 조회</button></form>
    {busy && <p role="status">원장과 가정을 확인하고 있습니다…</p>}{error && <p role="alert">{error}</p>}
    {last && <article><h3>{last.text}</h3>{last.goalLabels.length>0 && <p>{last.goalLabels.join(" / ")}</p>}<p className="analysis-answer">{formatEvidence(last.evidence)}</p>
      <p>계산 근거 · {last.evidence.basis}<br/>원장 기준일 {last.evidence.asOf} · 조회 {new Date(last.generated).toLocaleTimeString("ko-KR")}</p></article>}
    <button onClick={()=>setReview(true)}>로컬 분석 보고서 만들기</button>
    {review && <ReviewDialog uid={uid} close={()=>setReview(false)}/>}
  </section>;
}
