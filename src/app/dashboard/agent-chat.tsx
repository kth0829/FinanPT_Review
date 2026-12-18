"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { getFirebaseClient } from "@/lib/firebase/client";
import { LocalAnalysis } from "./local-analysis";
import type { Preset } from "@/lib/finance/simulation";
import { ReviewDialog } from "./review-export";
import type { ToolTrace } from "@/lib/agent/orchestrator";

type Mode = "mock" | "gemini";
type Turn = { question:string; answer?:string; error?:string; model:string; mode:Mode; evidence:ToolTrace[] };

export function AgentChat({uid,close,localPreset,localYear}: {uid:string;close:()=>void;localPreset?:Preset;localYear?:number}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const active = useRef<AbortController | null>(null);
  const [question,setQuestion] = useState("");
  const [local,setLocal]=useState(Boolean(localPreset));
  const [mode,setMode] = useState<Mode>("mock");
  const [model,setModel] = useState("");
  const [consent,setConsent] = useState(false);
  const [turns,setTurns] = useState<Turn[]>([]);
  const [reviewOpen,setReviewOpen] = useState(false);
  const [busy,setBusy] = useState(false);

  useEffect(() => {
    dialog.current?.showModal();
    const controller = new AbortController();
    async function settings() {
      const token = await getFirebaseClient().auth.currentUser?.getIdToken();
      const response = await fetch("/api/agent",{headers:{Authorization:"Bearer "+token},signal:controller.signal,cache:"no-store"});
      if (!response.ok) throw new Error();
      setModel((await response.json()).model);
    }
    settings().catch(()=>{ if (!controller.signal.aborted) setModel("설정 조회 실패"); });
    return () => { controller.abort(); active.current?.abort(); };
  },[]);

  async function send(text:string, retry=false) {
    if (active.current || !text.trim() || (mode==="gemini" && !consent)) return;
    const controller = new AbortController();
    active.current=controller;
    setBusy(true);
    const entry:Turn={question:text,mode,model:mode==="mock" ? "local-mock" : model,evidence:[]};
    setTurns(old=>[...(retry ? old.slice(0,-1) : old),entry]);
    setQuestion("");
    const update=(patch:Partial<Turn>)=>setTurns(old=>[...old.slice(0,-1),{...entry,...patch}]);
    try {
      const token=await getFirebaseClient().auth.currentUser?.getIdToken();
      if (!token) throw new Error();
      const response=await fetch("/api/agent",{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},
        body:JSON.stringify({question:text,source:"example",provider:mode,consent}),signal:controller.signal});
      const data=await response.json();
      if (!response.ok) update({error:data.error,evidence:data.evidence ?? []});
      else update({answer:data.answer,evidence:data.evidence,model:data.model});
    } catch {
      if (!controller.signal.aborted) update({error:"Agent 서버에 연결하지 못했습니다. 연결 상태를 확인하세요."});
    } finally {
      active.current=null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  function submit(e:FormEvent) { e.preventDefault(); void send(question); }
  return <dialog ref={dialog} onCancel={e=>{e.stopPropagation();close();}} className="balance-dialog agent-dialog" aria-labelledby="agent-title">
    <header><h2 id="agent-title">AI Agent</h2><button onClick={close}>닫기</button></header>
    <div className="analysis-topics" aria-label="분석 데이터 선택">
      <button aria-pressed={local} disabled={busy} onClick={()=>setLocal(true)}>로컬 금융 분석</button>
      <button aria-pressed={!local} disabled={busy} onClick={()=>setLocal(false)}>가상 원장 AI 분석</button></div>
    {local ? <LocalAnalysis uid={uid} initialPreset={localPreset} initialYear={localYear}/> : <>
    <p>가상 금융 Snapshot과 가상 시나리오만 조회합니다. 예상 금융자산, 시나리오 차이, 목표 부족액, 수익률 가정과 계산 경고를 질문할 수 있습니다. 결과는 입력 가정에 따른 조건부 계산입니다.</p>
    <label>응답 제공자 <select value={mode} disabled={busy} onChange={e=>{setMode(e.target.value as Mode);setConsent(false);}}>
      <option value="mock">로컬 Mock</option><option value="gemini">Google Gemini</option></select></label>
    {mode==="gemini" && <><p>설정 모델 · {model || "서버에서 확인 중"}</p>
      <label><input type="checkbox" checked={consent} disabled={busy} onChange={e=>setConsent(e.target.checked)}/>
        질문에서 선택한 주제·조회 기간과 가상 도구 결과를 Google에 보내는 데 동의합니다. 무료 티어 입력은 제품 개선에 사용될 수 있습니다.</label></>}
    <div role="log" aria-label="대화" className="agent-messages">
      {turns.map((t,i)=><article key={i}><b>{t.question}</b>
        {t.answer && <p>{t.answer}</p>}{t.error && <p role="alert">{t.error}</p>}
        <small>{t.model} · 가상 데이터</small>
        {!!t.evidence.length && <details><summary>도구 실행 기록 ({t.evidence.length})</summary>
          {t.evidence.map((e,j)=><p key={j}><b>{e.name} · {e.success?"성공":"실패"}</b><br/>{e.asOf} · {e.model} · {e.source}<br/>{e.status}<br/>{e.basis} {e.text}</p>)}</details>}
        {t.error && i===turns.length-1 && t.mode===mode && <button disabled={busy || (mode==="gemini" && !consent)} onClick={()=>void send(t.question,true)}>다시 시도</button>}
      </article>)}
    </div>
    {turns.some(t => t.answer) && <button disabled={busy} onClick={() => setReviewOpen(true)}>대화를 선택해 종합 보고서 만들기</button>}
    {reviewOpen && <ReviewDialog uid={uid} close={() => setReviewOpen(false)} turns={turns.flatMap(t => t.answer ? [{...t, answer:t.answer}] : [])} />}
    {busy && <p role="status">답변 생성 중…</p>}
    <form onSubmit={submit}><label>질문<input value={question} maxLength={600} placeholder="이번 달 현금흐름은 어떤가요?" onChange={e=>setQuestion(e.target.value)}/></label>
      <button disabled={busy || !question.trim() || (mode==="gemini" && !consent)}>질문 보내기</button></form>
    </>}
  </dialog>;
}
