"use client";

import { useEffect, useRef, useState } from "react";
import { getFirebaseClient } from "@/lib/firebase/client";
import { readFinancialLedgers } from "@/lib/firebase/snapshot";
import { presets, type Preset } from "@/lib/finance/simulation";
import { downloadMarkdown } from "@/lib/finance/download-markdown";
import { makeReview, reviewMarkdown, selectableTurn, type ReviewTurn } from "@/lib/finance/review-report";
import { aiBriefMarkdown, briefSources } from "@/lib/finance/ai-brief";

export function ReviewDialog({uid, close, turns = [], brief = false}: {uid: string; close: () => void; turns?: ReviewTurn[]; brief?: boolean}) {
  const [source,setSource] = useState<keyof typeof briefSources>("unspecified");
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef<symbol | null>(null);
  const [includeLocal,setIncludeLocal]=useState(true);
  const [chosen,setChosen] = useState<Preset[]>([]);
  const [selection, setSelection] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState("");
  useEffect(() => {
    dialog.current?.showModal();
    return () => { request.current = null; };
  }, []);

  async function download() {
    if (request.current) return;
    const id = Symbol();
    request.current = id;
    const user = getFirebaseClient().auth.currentUser;
    setBusy(true); setError(""); setResult("");
    const timer = setTimeout(() => {
      if (request.current === id) {
        request.current = null; setBusy(false); setError("조회 시간이 초과되었습니다. 연결을 확인하고 다시 다운로드하세요.");
      }
    }, 30_000);
    try {
      if (!user || user.uid !== uid) throw new Error();
      const {ledger, goals, generated, scenarios} = await readFinancialLedgers(uid, true, brief || chosen.length > 0);
      if (request.current !== id) return;
      if (getFirebaseClient().auth.currentUser !== user) throw new Error();
      const selectedScenarios=brief ? scenarios : scenarios.filter(s=>chosen.includes(s.preset));
      if(!brief && selectedScenarios.length!==chosen.length) {
        setError("선택한 시나리오를 먼저 저장하거나 선택을 해제하세요."); return;
      }
      const report = makeReview(ledger, generated, goals, brief ? [] : turns.filter((_,i) => selection.includes(i)), selectedScenarios, !brief && includeLocal);
      if (brief) downloadMarkdown(`FinanPT_AI_Brief_${report.asOf}.md`, aiBriefMarkdown(report,source));
      else downloadMarkdown(`FinanPT_Review_${report.asOf}.md`, reviewMarkdown(report));
      setResult("이 기기에 보고서 다운로드를 요청했습니다.");
    } catch {
      if (request.current === id) setError("보고서를 다운로드하지 못했습니다. 로그인과 연결 상태를 확인한 뒤 다시 다운로드하세요. 조회 중 원장이 변경된 경우에도 새 조회가 필요합니다.");
    } finally {
      clearTimeout(timer);
      if (request.current === id) { request.current = null; setBusy(false); }
    }
  }

  return <dialog ref={dialog} className="balance-dialog strategy-dialog" aria-labelledby="review-title" onCancel={e => {e.stopPropagation(); close();}}>
    <header><h2 id="review-title">{brief ? "AI 분석용 요약 보고서" : "종합 분석 보고서"}</h2><button onClick={close}>닫기</button></header>
    {brief ? <>
      <p>계약연봉 이력을 포함한 금융 원장, 등록 목표, 저장된 모든 시나리오의 가정·주요 자금 변동·연말 결과를 요약합니다. 월별 계산은 종합 보고서에 포함되며, AI 대화는 Agent 창에서 종합 보고서를 만들 때 선택할 수 있습니다.</p>
      <label>보고서의 자료 출처<select disabled={busy} value={source} onChange={e=>setSource(e.target.value as keyof typeof briefSources)}>
        {Object.entries(briefSources).map(([value,label])=><option key={value} value={value}>{label}</option>)}
      </select></label>
      <p>금융정보가 담긴 Markdown 파일이 이 기기에 저장됩니다. 외부 공유 여부는 다운로드 후 직접 결정하세요.</p>
    </> : <>
      <p>자산·부채, 계약연봉 이력, 급여·성과급, 거래일·유형·금액, 연도별 분석과 보관한 목표까지 한 Markdown 파일에 담습니다.
        목표 이름은 번호로 대체하고 메모, 계좌명, 사용자 ID는 제외합니다. 금융정보가 담긴 파일은 이 기기에 저장됩니다.</p>
      {turns.length ? <fieldset disabled={busy}><legend>포함할 가상 원장 대화</legend>
        <p>선택한 질문·답변 원문과 모델명, 도구 실행 기록이 포함됩니다. 질문에 개인 정보가 있는지 확인하세요.</p>
        {turns.map((t,i) => <details key={i}><summary>대화 {i+1} · {t.model}</summary><p>{t.question}</p><p>{t.answer}</p>
          <small>{t.evidence.map(e => e.name).join(", ")}</small>
          <label><input type="checkbox" disabled={!selectableTurn(t)} checked={selection.includes(i)} onChange={e => setSelection(e.target.checked ? [...selection,i] : selection.filter(n => n !== i))} />
            {selectableTurn(t) ? `대화 ${i+1} 포함` : "식별 정보가 감지되어 선택할 수 없습니다."}</label></details>)}</fieldset> :
        <p>대화는 기본 제외됩니다. AI Agent 창에서 종합 보고서를 열면 현재 대화 중 포함할 답변을 선택할 수 있습니다.</p>}
      <label><input type="checkbox" disabled={busy} checked={includeLocal} onChange={e=>setIncludeLocal(e.target.checked)}/>로컬 계산 근거 분석 포함</label>
      <fieldset disabled={busy}><legend>포함할 시뮬레이션</legend><p>선택한 시나리오의 최근 저장 가정을 기존 기록·목표와 함께 다시 읽어 계산합니다.</p>
        {presets.map(p=><label key={p}><input type="checkbox" checked={chosen.includes(p)} onChange={e=>setChosen(e.target.checked?[...chosen,p]:chosen.filter(n=>n!==p))}/>{p} 시나리오 포함</label>)}</fieldset>
    </>}
    <button className="primary" disabled={busy} onClick={() => void download()}>{busy ? "원장 확인 중…" : brief ? "AI 분석용 요약 보고서 다운로드" : "종합 분석 보고서 다운로드"}</button>
    {error && <p role="alert">{error}</p>}{result && <p role="status">{result}</p>}
  </dialog>;
}
