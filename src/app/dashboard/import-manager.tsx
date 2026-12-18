"use client";

import {SalaryImport} from "./contract-salary";
import { DebtImport } from "./debt-import";
import { AssetImport } from "./asset-import";
import { BonusNoticeImport } from "./bonus-notice-import";
import { FinancialDraftImport } from "./financial-draft-import";
import { useEffect, useRef, useState } from "react";
import { applyImport, previewImport, type PreviewRow } from "@/lib/firebase/import-ledger";
import { maxImportBytes, readImportMarkdown } from "@/lib/finance/import-format";

import { ImportDifference } from "./import-difference";

export function ImportManager({uid,close}:{uid:string;close:()=>void}){
  const dialog=useRef<HTMLDialogElement>(null), working=useRef(false);
  const [mode,setMode]=useState<"markdown"|"payroll"|"external">("markdown");
  const [financialType,setFinancialType]=useState("payroll");
  const [text,setText]=useState(""),[rows,setRows]=useState<PreviewRow[]>([]);
  const [targets,setTargets]=useState<Record<number,string>>({});
  const [selected,setSelected]=useState<Set<number>>(new Set());
  const [results,setResults]=useState<Awaited<ReturnType<typeof applyImport>>>({});
  const [busy,setBusy]=useState(false),[error,setError]=useState("");
  const [fileName,setFileName]=useState("");
  useEffect(()=>{dialog.current?.showModal();},[]);
  function clear(){
    setRows([]);setSelected(new Set());setResults({});setError("");
  }
  async function run(task:()=>Promise<void>){
    if(working.current)return;
    working.current=true;setBusy(true);setError("");
    try{await task();}catch(e){setError(e instanceof Error?e.message:"처리하지 못했습니다. 다시 시도하세요.");}
    finally{working.current=false;setBusy(false);}
  }
  function preview(overrides=targets){
    void run(async()=>{
      clear();
      const records=readImportMarkdown(text);
      setRows(await previewImport(uid,records,overrides));
    });
  }
  const isAsset=mode==="external" && financialType==="assets";
  const isDebt=mode==="external" && financialType==="debts";
  const isSalary=mode==="external" && financialType==="contractSalary";
  const complete=Object.keys(results).length>0;
  return <dialog className="balance-dialog strategy-dialog import-dialog" aria-labelledby="import-title" ref={dialog}
    onCancel={e=>{e.preventDefault();if(!working.current)close();}}>
    <header><h2 id="import-title">자료 가져오기</h2><button disabled={busy} onClick={close}>닫기</button></header>
    <p>원문은 브라우저에서 읽습니다. 선택한 항목만 승인 후 내 금융 데이터에 저장합니다.</p>
    <fieldset disabled={busy}><legend>입력 자료</legend>
      <label>입력 방식<select value={mode} onChange={e=>{clear();setTargets({});setText("");setFileName("");setMode(e.target.value as typeof mode);}}>
        <option value="markdown">FinanPT Markdown</option><option value="payroll">급여명세서 문자 직접 입력</option><option value="external">외부 AI 금융자료</option></select></label>
      {mode==="external" && <label>금융자료 유형<select value={financialType} onChange={e=>{clear();setFinancialType(e.target.value);}}><option value="payroll">급여명세서</option><option value="bonus">PS·PI 성과급</option><option value="assets">금융자산 현황</option><option value="debts">부채 현황</option><option value="contractSalary">계약연봉</option></select></label>}
      {mode==="markdown" && <>
        <a href="/FinanPT_Import_v1.md" download>가상 예제가 담긴 Markdown 양식 다운로드</a>
        <label>Markdown 파일<input type="file" accept=".md,text/markdown" onChange={e=>{
          const file=e.target.files?.[0];e.target.value="";if(!file)return;
          void run(async()=>{clear();setText("");setTargets({});setFileName("");
            if(file.size>maxImportBytes)throw new Error("파일은 1 MiB 이하로 나누세요.");
            setText(new TextDecoder("utf-8",{fatal:true}).decode(await file.arrayBuffer()));setFileName(file.name);});
        }}/></label>{fileName && <small>{fileName}</small>}
      <label>Markdown 내용<textarea rows={7} value={text} onChange={e=>{clear();setTargets({});setFileName("");setText(e.target.value);}}/></label>
      <button type="button" disabled={!text.trim()} onClick={()=>preview()}>변경 사항 미리보기</button></>}
    </fieldset>
    {(isAsset||isDebt||isSalary) && error && <p role="alert">{error}</p>}
    {isSalary ? <SalaryImport uid={uid} onEdit={()=>setError("")} run={run} busy={busy} cancel={close}/> : isDebt ? <DebtImport uid={uid} onEdit={()=>setError("")} run={run} busy={busy} cancel={close}/> : isAsset ? <AssetImport uid={uid} onEdit={()=>setError("")} run={run} busy={busy} cancel={close}/> : mode==="external" && financialType==="bonus" ? <BonusNoticeImport uid={uid} run={run} busy={busy} cancel={close}/> : mode!=="markdown" && <FinancialDraftImport key={mode} mode={mode} uid={uid} run={run} busy={busy} cancel={close}/>}
    {busy && <p role="status">자료를 확인하고 있습니다…</p>}{!isAsset && !isDebt && !isSalary && error && <p role="alert">{error}</p>}
    {!!rows.length && <section><h3>미리보기 · {rows.length}건</h3>
      {rows.map(row=><article key={row.index} className="import-row">
        <strong>{row.index+1}. {row.label}</strong> <b>{row.status}</b><p>{row.message}</p>
        {row.totals && <p>{row.totals}</p>}
        {!!row.candidates?.length && !complete && <label>기존 항목 지정<select value={targets[row.index]??""} disabled={busy} onChange={e=>{
          const next={...targets,[row.index]:e.target.value};setTargets(next);preview(next);
        }}><option value="">파일의 지시 사용</option>{row.candidates.map(c=><option key={c.id} value={c.id}>{c.label}</option>)}</select></label>}
        <ImportDifference row={row}/>
        {row.save && !complete && <label><input type="checkbox" checked={selected.has(row.index)} disabled={busy} onChange={e=>{
          const ids=new Set(selected);if(e.target.checked)ids.add(row.index);else ids.delete(row.index);setSelected(ids);
        }}/>{row.index+1}번 변경 선택</label>}
        {complete && <p role="status">{results[row.index]?.message??"저장 대상에서 제외"}</p>}
      </article>)}
      {complete?<p role="status">저장 성공 {Object.values(results).filter(r=>r.ok).length}건 · 실패 {Object.values(results).filter(r=>!r.ok).length}건. 다시 미리보기하면 기존 기록과 대조합니다.</p>:
        <button className="primary" disabled={!selected.size || busy} onClick={()=>void run(async()=>setResults(await applyImport(rows,selected)))}>선택한 {selected.size}건 최종 승인 및 저장</button>}
    </section>}
  </dialog>;
}
