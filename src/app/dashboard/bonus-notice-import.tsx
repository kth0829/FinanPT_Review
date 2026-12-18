"use client";
import { useState } from "react";
import { bonusPrompt, readBonusNotice, unchangedPart, type BonusPatch } from "@/lib/finance/bonus-import";
import { BonusNoticeReview } from "./bonus-notice-review";
import { maxImportBytes } from "@/lib/finance/import-json";
import { bonusNoticeRecords, previewBonusNotice, type NoticeRecords } from "@/lib/firebase/bonus-notice";
import { ImportSteps } from "./import-steps";
import { LedgerComparison } from "./ledger-comparison";

type Props={uid:string;busy:boolean;run:(task:()=>Promise<void>)=>Promise<void>;cancel:()=>void};
const displayAmount=(n?:number|null)=>n==null?"금액 미확인":n.toLocaleString("ko-KR")+"원";
export function BonusNoticeImport({uid,busy,run,cancel}:Props){
  const [raw,setRaw]=useState("");
  const [prompt,setPrompt]=useState("");
  const [copyMessage,setCopyMessage]=useState("");
  const [draft,setDraft]=useState<BonusPatch|null>(null);
  const [records,setRecords]=useState<NoticeRecords|null>(null),[target,setTarget]=useState("");
  const [matches,setMatches]=useState<string[]>([]),[ids,setIds]=useState<string[]>([]);
  const [preview,setPreview]=useState<Awaited<ReturnType<typeof previewBonusNotice>>|null>(null);
  const [approved,setApproved]=useState(false),[saved,setSaved]=useState(false);
  const old=records?.awards.find(b=>b.id===target);
  const invalid=draft && [draft,...draft.payments??[]].some(row=>Object.values(row).some(v=>Number.isNaN(v)));
  const stage=saved?4:records?3:draft?2:1;
  function invalidate(){setPreview(null);setApproved(false);}
  function back(){invalidate();setRecords(null);setTarget("");setMatches([]);}
  function edit(p:BonusPatch){back();setDraft(p);}
  async function copyPrompt(){
    const text=bonusPrompt();
    setPrompt(text);
    try {
      await navigator.clipboard.writeText(text);
      setCopyMessage("추출 지침을 복사했습니다.");
    } catch {
      setCopyMessage("아래 지침을 직접 선택해 복사하세요.");
    }
  }
  async function loadFile(file:File){
    if(file.size>maxImportBytes)throw new Error("파일은 1 MiB 이하로 나누세요.");
    const bytes=await file.arrayBuffer();
    try {
      setRaw(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
    } catch {
      throw new Error("UTF-8로 저장한 Markdown 또는 JSON 파일을 선택하세요.");
    }
  }
  async function compare(data:NoticeRecords,selected:string,links:string[]){
    if(!draft)return;
    invalidate();
    setPreview(await previewBonusNotice(uid,draft,data,selected,links,ids));
  }
  async function openCompare(){
    if(!draft)return;
    const data=await bonusNoticeRecords(uid,draft);
    if(!data.awards.length)await compare(data,"",[]);
    setRecords(data);
  }
  return <section className={draft?"draft-workspace bonus-workspace":"bonus-input"} aria-label="성과급 자료 가져오기">
    <ImportSteps stage={stage}/>
    {stage===1 && <fieldset disabled={busy}><p>성과급 안내에 적힌 사실만 가져옵니다. 자료는 이 브라우저에서 검토합니다.</p>
      <button onClick={()=>void run(copyPrompt)}>성과급 추출 지침 복사</button>
      {copyMessage && <p role="status">{copyMessage}</p>}
      {prompt && <details open><summary>추출 지침과 가상 예시</summary><textarea readOnly value={prompt} aria-label="성과급 추출 지침"/></details>}
      <label>Markdown 또는 JSON 파일<input type="file" accept=".json,.md,.markdown" onChange={e=>{
        const file=e.target.files?.[0];
        e.target.value="";
        if(file)void run(()=>loadFile(file));
      }}/></label><label>외부 AI 추출 결과<textarea rows={6} value={raw} onChange={e=>setRaw(e.target.value)}/></label>
      <button disabled={!raw.trim()} onClick={()=>void run(async()=>{const p=readBonusNotice(raw);setIds((p.payments??[]).map(()=>crypto.randomUUID()));edit(p);})}>검토 초안 열기</button>
    </fieldset>}
    {stage===2 && draft && <fieldset disabled={busy} className="draft-scroll">
      <BonusNoticeReview draft={draft} ids={ids} edit={edit}
        remove={index=>{
          setIds(ids.filter((_,i)=>i!==index));
          edit({...draft,payments:draft.payments?.filter((_,i)=>index!==i)});
        }}
        add={()=>{
          setIds([...ids,crypto.randomUUID()]);
          edit({...draft,payments:[...draft.payments??[],{}]});
        }}/>
      {invalid && <p role="alert">금액은 0 이상의 안전한 원화 정수, 비율은 0~100% 범위의 소수 둘째 자리까지 입력하세요.</p>}
      <details><summary>가져온 원본 확인</summary><textarea readOnly aria-label="가져온 원본" rows={6} value={raw}/><button onClick={()=>setDraft(null)}>원본 다시 입력</button></details>
    </fieldset>}
    {stage===3 && draft && records && <fieldset className="draft-scroll" disabled={busy}>
      <h3>{!records.awards.length || target==="new"?"성과급 신규 등록":"기존 성과급과 비교"}</h3>
      {!!records.awards.length && <p>안내에 없는 값과 회차는 유지합니다. 다른 지급 건이면 별도로 등록하세요.</p>}
      {!!records.awards.length && <label>반영 대상<select value={target} onChange={e=>{setTarget(e.target.value);setMatches([]);invalidate();}}>
        <option value="">같은 유형·실적연도의 기록을 확인하세요</option>
        {records.awards.map((b,i)=><option key={b.id} value={b.id}>{b.performanceYear}년 {b.kind} · {b.status} · {b.form} · {b.payments[0]?.paidOn??b.payments[0]?.plannedOn??b.plannedOn??"날짜 미확인"} · {displayAmount(b.confirmed??b.estimated)} · 기록 {i+1}</option>)}
        <option value="new">별도 성과급 신규 등록</option></select></label>}
      {!!old?.payments.length && draft.payments?.map((p,i)=><label key={ids[i]}>안내 {i+1}회차 · {p.form} {p.paidOn??p.plannedOn} {displayAmount(p.dcContribution??p.gross??p.planned??p.net??p.receiptValue)}
        <select value={matches[i]||unchangedPart(p,old.payments)||""} onChange={e=>{const copy=[...matches];copy[i]=e.target.value;setMatches(copy);invalidate();}}>
          <option value="">대응 회차 선택</option>{old.payments.map((r,j)=><option key={r.id} value={r.id}>{j+1}회차 · {r.form} · {r.state} · {r.paidOn??r.plannedOn??"날짜 미확인"} · {displayAmount(r.dcContribution??r.gross??r.planned??r.net??r.receiptValue)}</option>)}
          <option value="new">새 회차로 추가</option></select></label>)}
      {!preview && <button disabled={!!records.awards.length && !target} onClick={()=>void run(()=>compare(records,target,matches))}>선택한 내용 비교</button>}
      {preview && <>
        {old ? <>
          <h4>{preview.changed?"반영 예정":"변경 없음"}</h4>
          <LedgerComparison compact items={preview.items}/>
        </> : <BonusNoticeReview draft={draft} ids={ids}/>}
        {!!preview.warnings.length && <h3>확인 필요</h3>}
        {preview.warnings.map(w=><p key={w} role="alert">{w}</p>)}{preview.changed && <label><input type="checkbox" checked={approved} onChange={e=>setApproved(e.target.checked)}/>변경 내역을 확인하고 승인합니다</label>}</>}
    </fieldset>}
    {saved && <h3>성과급을 저장했습니다.</h3>}
    <footer className="draft-actions"><button disabled={busy} onClick={cancel}>{saved?"확인":"가져오기 취소"}</button>
      {stage===2 && <button disabled={busy||!!invalid} onClick={()=>void run(openCompare)}>기존 성과급과 비교</button>}
      {stage===3 && <button disabled={busy} onClick={back}>검토 및 수정으로 돌아가기</button>}
      {stage===3 && preview?.changed && <button className="primary" disabled={!approved||busy} onClick={()=>void run(async()=>{
        setApproved(false);try{await preview.save();setSaved(true);}catch(error){back();throw error;}
      })}>성과급 최종 승인 및 저장</button>}
    </footer></section>;
}
