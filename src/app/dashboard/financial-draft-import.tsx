"use client";

import { useEffect, useRef, useState } from "react";
import { PayrollDatesNeeded } from "@/lib/finance/hynix-payroll";
import { maxImportBytes, readPayrollTextDraft } from "@/lib/finance/import-format";
import { payrollExtractionPrompt, readFinancialDraft, validateFinancialDraft, type FinancialDraft } from "@/lib/finance/financial-data-import";
import { applyImport, previewPayrollStatement, type PreviewRow } from "@/lib/firebase/import-ledger";
import { PayrollDraftReview } from "./payroll-draft-review";
import "./financial-draft-import.css";
import { ImportSteps } from "./import-steps";
import { ImportDifference } from "./import-difference";

type Props={mode:"payroll"|"external";uid:string; busy:boolean; run:(task:()=>Promise<void>)=>Promise<void>; cancel:()=>void};

export function FinancialDraftImport({mode,uid,busy,run,cancel}:Props){
  const [raw,setRaw]=useState(""),[draft,setDraft]=useState<FinancialDraft|null>(null);
  const [row,setRow]=useState<PreviewRow|null>(null),[approved,setApproved]=useState(false);
  const [message,setMessage]=useState(""),[prompt,setPrompt]=useState("");
  const [saved,setSaved]=useState(false);
  const [dateCorrection,setDateCorrection]=useState<{period:string;scheduledOn:string}|undefined>();
  const direct=mode==="payroll";
  const stage=saved?4:row?3:draft?2:1;
  const check=draft && validateFinancialDraft(draft);
  function invalidate(){setSaved(false);setRow(null);setApproved(false);setMessage("");}
  function input(value:string){invalidate();setDateCorrection(undefined);setRaw(value);setDraft(null);}
  function edit(value:FinancialDraft){invalidate();setDraft(value);}
  const comparisonHeading=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{if(row)comparisonHeading.current?.focus();},[row]);
  async function compare(target?:string,distinctStatement=false){
    if(!draft)throw new Error("검토할 급여 자료가 없습니다.");
    const {record}=validateFinancialDraft(draft);
    if(!record)throw new Error("검증 오류를 먼저 해결하세요.");
    return previewPayrollStatement(uid,record,target,distinctStatement);
  }
  function preview(target?:string,distinctStatement=false){
    void run(async()=>{invalidate();setRow(await compare(target,distinctStatement));});
  }
  function save(){
    void run(async()=>{
      if(!approved || !row?.save)return;
      setApproved(false);
      const target=row.status==="기존 항목 수정"?row.target:undefined;
      const next=await compare(target,!!row.possibleDuplicate && row.status==="신규 등록");
      if(!next.save || next.status!==row.status || next.target!==row.target ||
        JSON.stringify([next.before,next.after,next.candidates])!==JSON.stringify([row.before,row.after,row.candidates])){
        setRow(next);setMessage("기존 기록이 변경되었습니다. 최신 비교 결과를 다시 확인하세요.");return;
      }
      const result=(await applyImport([next],new Set([0])))[0];
      setSaved(result.ok);setRow(null);setMessage(result.message);
    });
  }
  const comparison=row && <article className="draft-scroll draft-comparison-stage" aria-label="변경 내역 확인 및 승인"><h3 ref={comparisonHeading} tabIndex={-1}>{row.status==="충돌"?"기존 급여 확인 필요":row.status}</h3><p>{row.message}</p>
      {!!row.candidates?.length && <label>수정할 급여명세서<select value={row.status==="기존 항목 수정"?row.target:""} onChange={e=>preview(e.target.value)}>
        <option value="">대상 선택</option>{row.candidates.map(c=><option key={c.id} value={c.id}>{c.label}</option>)}</select></label>}
      {row.possibleDuplicate && !row.save && <button onClick={()=>preview(undefined,true)}>같은 달의 별도 지급 건으로 비교</button>}
      <ImportDifference row={row}/>
      {row.save && <label><input type="checkbox" checked={approved} onChange={e=>setApproved(e.target.checked)}/>원본·경고·변경 내역을 확인했습니다</label>}
    </article>;
  return <section className={draft?"draft-workspace":undefined} aria-label={direct?"급여 문자 가져오기":"외부 AI 금융자료 가져오기"}>
    <ImportSteps stage={stage}/>
    {!draft && <fieldset disabled={busy}>
    {!direct && <>
    <button type="button" onClick={()=>void run(async()=>{
      const instructions=payrollExtractionPrompt();setPrompt(instructions);
      try{await navigator.clipboard.writeText(instructions);setMessage("추출 지침을 복사했습니다.");}
      catch{setMessage("아래 지침을 선택하여 복사하세요.");}
    })}>외부 AI 자료 추출 지침 복사</button>
    {prompt && <details open><summary>추출 지침과 가상 예시</summary><textarea aria-label="외부 AI 추출 지침" readOnly rows={5} value={prompt}/></details>}
    <label>Markdown 또는 JSON 파일<input type="file" accept=".md,.markdown,.json,text/markdown,application/json" onChange={e=>{
      const file=e.target.files?.[0];e.target.value="";if(!file)return;
      void run(async()=>{invalidate();setDraft(null);if(file.size>maxImportBytes)throw new Error("파일은 1 MiB 이하로 나누세요.");
        input(new TextDecoder("utf-8",{fatal:true}).decode(await file.arrayBuffer()));});
    }}/></label>
    </>}
    {direct && <p>국내 원화 급여명세서(KRW, 원) 문자를 그대로 붙여넣으세요. 브라우저에서 직접 읽으며 외부 AI 전송이 없습니다.</p>}
    <label>{direct?"급여명세서 원문":"외부 AI 출력 원본"}<textarea rows={7} value={raw} onChange={e=>input(e.target.value)}/></label>
    {dateCorrection && <fieldset><legend>문자에서 확정할 수 없는 날짜 확인</legend>
      <label>확인한 급여 대상 연월<input type="month" value={dateCorrection.period} onChange={e=>setDateCorrection({...dateCorrection,period:e.target.value})}/></label>
      <label>확인한 급여 지급일<input type="date" value={dateCorrection.scheduledOn} onChange={e=>setDateCorrection({...dateCorrection,scheduledOn:e.target.value})}/></label></fieldset>}
    <button disabled={!raw.trim()} onClick={()=>void run(async()=>{
      invalidate();
      try{setDraft(direct?readPayrollTextDraft(raw,dateCorrection):readFinancialDraft(raw));}
      catch(e){if(e instanceof PayrollDatesNeeded && !dateCorrection)setDateCorrection({period:"",scheduledOn:""});throw e;}
    })}>검토 초안 열기</button></fieldset>}
    {stage===2 && draft && check && <PayrollDraftReview busy={busy} draft={draft} check={check} raw={raw} edit={edit} reenter={()=>input(raw)}/>}
    {stage===3 && comparison}
    {saved && <div className="draft-scroll draft-complete"><h3>급여명세서를 저장했습니다.</h3><p>{draft?.payload.period} 급여는 Transactions → 급여 명세에서 확인할 수 있습니다.</p></div>}
    <footer className={draft?"draft-actions":undefined}>
      <button type="button" disabled={busy} onClick={cancel}>{saved?"가져오기 마치기":"가져오기 취소 및 닫기"}</button>
      {message && !saved && <span role="status">{message}</span>}
      {stage===3 && <button type="button" disabled={busy} onClick={invalidate}>검토 및 수정으로 돌아가기</button>}
      {saved && <button type="button" onClick={()=>input("")}>다른 자료 가져오기</button>}
      {(stage===2 || saved) && <button className={row?.save?undefined:"primary"} disabled={!check?.record || busy} onClick={()=>preview()}>기존 급여명세서와 비교</button>}
      {row?.save && <button className="primary" disabled={!approved || busy} onClick={save}>급여 변경 최종 승인 및 저장</button>}
    </footer>
  </section>;
}
