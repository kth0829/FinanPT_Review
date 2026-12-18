"use client";

import {flushSync} from "react-dom";
import {Fragment,useRef,useState} from "react";
import {calendarDay} from "@/lib/finance/valuation-history";
import {reviewIssues,validParent,possibleMatch,type InvalidEdits,type Issue} from "@/lib/finance/asset-review";
import {assets,won,summarize,type Balance} from "@/lib/finance/balances";
import {assetKinds,assetViews,detailLabels} from "@/lib/finance/asset-fields";
import {assetChecks,assetPrompt,isComponent,readAssetDocument,type AssetLine,type AssetDocument} from "@/lib/finance/asset-import";
import {Money,StatementInput,StatementDay,type StatementProps as Props} from "./statement-input";
import {assetRecords,compatible,entryLabel,rowsForChecks,previewAssets,proposedChoices,type AssetRecords,type Choices,type Choice} from "@/lib/firebase/asset-import";

import {ImportSteps} from "./import-steps";
import "./asset-import.css";

type Preview=Awaited<ReturnType<typeof previewAssets>>;
type Check=NonNullable<AssetDocument["payload"]["checks"]>[number];
const ranges={full:"전체 목록",partial:"일부 목록",unknown:"범위 미확인"};
const labels={amount:"평가액",profit:"평가손익",returnPct:"수익률"};
const options=(choices:Record<string,string>)=>Object.entries(choices).map(([id,label])=><option key={id} value={id}>{label}</option>);

function Checks({draft,rows,update,invalid={}}:{draft:AssetDocument;rows:AssetLine[];invalid?:InvalidEdits;update?:(i:number,v:Check)=>void}){
  const [extra,toggleExtra]=useState(false);
  const checks=draft.payload.checks??[];
  if(!checks.length)return <p>표시된 원문 합계가 없어 개별 금액만 확인합니다.</p>;
  const hasExtra=checks.some(c=>c.amount!=null&&(c.profit!=null||c.returnPct!=null));
  let index=0;
  return <section className="asset-checks"><h3>원문 대조 · 선택한 행 기준 {hasExtra&&<button aria-expanded={extra} onClick={()=>toggleExtra(!extra)}>손익·수익률 {extra?"접기":"보기"}</button>}</h3>
    <table><thead><tr><th>검산 대상</th><th>자료 범위</th><th>원문 금액</th><th>반영 대상 합계</th><th>차이</th><th>검산 상태</th></tr></thead>
    <tbody>{checks.map((c,i)=>{
      const metrics=assetChecks({...draft,payload:{items:rows,checks:[c]}},rows);
      const belongs=(r:AssetLine)=>r.view===c.view&&(!c.group||r.group===c.group);
      const all=draft.payload.items.filter(belongs),selected=rows.filter(belongs);
      const onlyExcluded=all.length>0&&!selected.length;
      const show=(n:bigint|null)=>n===null?"—":won(n);
      return metrics.map((m,j)=>{
        const position=index++;
        if(j>0&&!extra&&!m.mismatch)return null;
        const status=selected.some(r=>invalid[r.ref+":"+m.key]!=null)?"금액 입력 오류":m.mismatch?"전체 목록 합계 불일치":!all.length?"상세 자료 미제공":
          onlyExcluded?(all.every(r=>r.amount===0)?"반영 제외 (0원)":"반영 제외"):
          m.key==="returnPct"?"원문 참고":m.calculated===null?"실제 금액 미확인":
          c.coverage==="partial"?"일부 자료":c.coverage==="unknown"?"범위 미확인":"일치";
        return <tr key={i+m.key} data-check={"check"+position} tabIndex={-1} className={m.mismatch?"asset-invalid":""}>
          <th>{m.label}{m.key!=="amount"&&" · "+labels[m.key]}</th>
          <td>{j===0&&(update?<select aria-label={(i+1)+"번 검산 범위"} value={c.coverage}
            onChange={e=>update(i,{...c,coverage:e.target.value as Check["coverage"]})}>{options(ranges)}</select>:ranges[c.coverage])}</td>
          <td>{m.key==="returnPct"?m.source+"%":won(BigInt(m.source))}</td>
          <td>{show(m.calculated)}</td><td>{show(m.delta)}</td>
          <td className={m.mismatch?"asset-error":""}>{status}</td>
        </tr>;
      });
    })}</tbody></table>
    <p>차이 = 원문 − 반영 대상 합계 · 소계와 손익은 자산에 더하지 않습니다. 합계와 별개로 포함 관계를 확인하세요.</p>
  </section>;
}

// Translate the visible copy only. The source JSON and reviewItems stay intact.
function reviewText(message:string, rows:AssetLine[]){
  const fields=new Map(Object.entries({
    ...detailLabels, asOf:"평가 기준일", includedIn:"포함 계좌", category:"자산 유형",
    kind:"금액 구분", institution:"금융기관", accountName:"계좌 표시명", amount:"평가액",
    ref:"항목", name:"표시명", view:"원문 화면", coverage:"자료 범위"
  }));
  return message.replace(/asOf를\s*생략했습니다/g,"평가 기준일이 확인되지 않았습니다")
    .replace(/[a-zA-Z][a-zA-Z0-9_-]*/g,token=>{
      const field=fields.get(token);
      if(field)return field;
      const i=rows.findIndex(row=>row.ref===token);
      return i<0?token:"「"+(rows[i].name||"이름 미확인")+" · "+(i+1)+"행」";
    });
}

function ReviewNotes({draft,warnings}:{draft:AssetDocument;warnings:string[]}){
  const notes=draft.reviewItems??[];
  if(!notes.length&&!warnings.length)return null;
  return <details className="asset-notes">
    <summary>검토 필요 사항 {notes.length+warnings.length}건</summary>
    {notes.map((note,i)=><p key={i}>{reviewText(note,draft.payload.items)}</p>)}
    {warnings.map(w=><p key={w}>{w}</p>)}
  </details>;
}

function Comparison({preview,records,excluded}:{preview:Preview;records:AssetRecords;excluded:number}){
  const current=records.assets;
  const projected=new Map<string,Balance>(current.map(a=>[a.id,a]));
  for(const p of preview.plans)if(!p.old||p.day>=p.old.asOf)
    projected.set(p.id,{...p.value,id:p.id});
  const all=[...projected.values()];
  const today=calendarDay(new Date());
  const total=(items:typeof all)=>items.some(b=>b.asOf>today||b.parentId&&!items.some(a=>a.scope==="account"&&a.id===b.parentId))
    ?null:summarize(items).assetTotal;
  const before=total(current),after=preview.overlaps.length?null:total(all);
  const included=preview.plans.filter(p=>p.value.parentId).length;
  const fresh=preview.plans.filter(p=>!p.old),changes=preview.plans.filter(p=>p.old&&p.changed);
  const kept=preview.plans.filter(p=>!p.changed||p.kept.length);
  const table=(items:Preview["plans"],existing:boolean)=><div className="ledger-table-wrap"><table className="asset-output">
    <thead><tr><th>항목</th><th>구분</th>{existing&&<th>기존 기록</th>}<th>반영할 평가</th>{existing&&<th>금액 차이</th>}<th>집계 및 상세</th></tr></thead>
    <tbody>{items.map(p=><tr key={p.id}>
      <th>{p.value.name}<small>{p.kind} · {p.value.category}</small></th><td>{p.status}</td>
      {existing&&<td>{p.previousDay}<strong>{won(p.prev!)}</strong></td>}
      <td>{p.day}<strong>{won(p.value.amount)}</strong></td>
      {existing&&<td>{won(BigInt(p.value.amount)-BigInt(p.prev!))}</td>}
      <td>{p.parentName?p.parentName+"에 포함 · 별도 합산 제외":"개별 합산"}<small>{p.notes.join(" · ")}</small></td>
    </tr>)}</tbody></table></div>;
  return <>
    <div className="asset-summary">
      <strong>신규 {fresh.length} · 기존 갱신 {changes.length} (이력 추가 {changes.filter(p=>!p.point).length}) · 변경 없음 {preview.plans.length-fresh.length-changes.length} · 반영 제외 {excluded}</strong>
      <span>선택한 평가 중 개별 합산 {preview.plans.length-included} · 계좌 전체에 포함 {included}</span>
      <span>기록별 최신 평가 기준 총자산 {before===null?"미확인":won(before)} → {after===null?"미확인":won(after)}
        {after!==null&&before!==null&&" (변화 "+won(after-before)+")"}</span>
    </div>
    {!!preview.overlaps.length&&<div className="asset-overlap" role="alert">
      <strong>새 계좌 전체액에 기존 독립 자산이 포함됐는지 확인하세요.</strong>
      <p>아래 자산은 이번 반영 대상에 없어 별도로 합산됩니다. 중복된다면 저장하지 말고 해당 항목도 가져와 연결하세요.</p>
      {preview.overlaps.map(a=><p key={a.id}>{entryLabel(a)}</p>)}
    </div>}
    {!!fresh.length&&<><h3>금융자산 신규 등록</h3>{table(fresh,false)}</>}
    {!!changes.length&&<><h3>기존 기록 및 평가 이력 변경</h3>{table(changes,true)}
      <p>행별 차이는 총자산 변화와 다를 수 있습니다. 이력 추가의 차이는 기존 최신 평가와 비교합니다. 과거 평가를 추가해도 최신 잔액은 유지됩니다.</p></>}
    {!preview.changed&&<h3>변경 없음</h3>}
    {!!kept.length&&<details><summary>변경 없는 항목 및 기존 확인값 유지</summary>
      {kept.map(p=><p key={p.id}>{p.value.name} · {p.day} · {won(p.value.amount)} · {p.kept.join(" · ")}</p>)}</details>}
  </>;
}

export function AssetImport({uid,busy,run,cancel,onEdit}:Props){
  const [raw,setRaw]=useState("");
  const [draft,setDraft]=useState<AssetDocument|null>(null);
  const [records,setRecords]=useState<AssetRecords>({assets:[],history:[]});
  const [choices,select]=useState<Choices>({});
  const [preview,setPreview]=useState<Preview|null>(null);
  const [approved,approve]=useState(false),[saved,finish]=useState(false);
  const rows=draft?.payload.items??[],active=rowsForChecks(rows,choices,records.assets);
  const pane=useRef<HTMLDivElement>(null);
  const [invalid,setInvalid]=useState<InvalidEdits>({});
  function rememberInvalid(id:string,error?:string){
    setInvalid(current=>{
      if(!error && current[id]==null)return current;
      const copy={...current};
      if(!error)delete copy[id];else copy[id]=error;
      return copy;
    });
  }
  const [expanded,expand]=useState(new Set<string>());
  const [batch,setBatch]=useState(false);
  const batchRange=useRef<HTMLSelectElement>(null);
  const batchButton=useRef<HTMLButtonElement>(null);
  const [selected,pick]=useState(new Set<string>());
  const [filter,filterBy]=useState("");
  const [batchParent,assign]=useState("");
  const issues=draft?reviewIssues(draft,choices,records.assets,invalid):[];
  const grouped=new Map<string,Issue[]>();
  for(const i of issues)grouped.set(i.label,[...grouped.get(i.label)??[],i]);
  const missingDate=active.some(r=>!r.asOf&&!draft?.asOf);
  const stage=saved?4:preview?3:draft?2:1;
  function reset(){approve(false);setPreview(null);}
  async function open(){
    const data=readAssetDocument(raw);
    setInvalid({});pick(new Set());setBatch(false);filterBy("");assign("");
    const existing=await assetRecords(uid);
    setRecords(existing);select(proposedChoices(data.payload.items,existing.assets));setDraft(data);reset();
  }
  function choose(r:AssetLine,patch:Partial<Choice>){
    select({...choices,[r.ref]:{...choices[r.ref],...patch}});reset();
  }
  function edit(r:AssetLine,patch:Partial<AssetLine>){
    if(!draft)return;
    setDraft({...draft,payload:{...draft.payload,items:rows.map(a=>a===r?{...r,...patch}:a)}});
    if(["institution","name","kind","code","market","accountName"].some(k=>k in patch))
      choose(r,{target:"",...(patch.kind&&{parent:""})});
    reset();
  }
  const pending=rows.filter(r=>!choices[r.ref].skip&&issues.some(i=>i.ref===r.ref&&(i.field==="target"||i.field==="parent")));
  const picked=rows.filter(r=>!choices[r.ref].skip&&selected.has(r.ref));
  const unmatched=picked.filter(r=>!choices[r.ref].target);
  const unlinked=picked.filter(r=>isComponent(r)&&!choices[r.ref].parent&&
    !records.assets.some(a=>a.id===choices[r.ref].target));
  const assigned=picked.filter(r=>isComponent(r)&&choices[r.ref].parent);
  const totals=rows.filter(r=>r.kind==="total"&&!choices[r.ref].skip);
  const parents=records.assets.filter(validParent);
  const parentOptions=<>
    {totals.map(a=><option key={a.ref} value={"row:"+a.ref}>{a.name} · 자료 {rows.indexOf(a)+1}행</option>)}
    {parents.map(a=><option key={a.id} value={a.id}>{entryLabel(a)} · 기록 {records.assets.indexOf(a)+1}</option>)}
  </>;
  const batchValid=totals.some(r=>"row:"+r.ref===batchParent)||parents.some(a=>a.id===batchParent);
  function applyBatch(items:AssetLine[],patch:Partial<Choice>){
    const next={...choices};
    for(const r of items)next[r.ref]={...next[r.ref],...patch};
    select(next);reset();onEdit();
  }
  const jumpIndex=useRef(new Map<string,number>());
  function jump(group:Issue[]){
    const next=jumpIndex.current.get(group[0].label)??0;
    const issue=group[next%group.length];
    jumpIndex.current.set(issue.label,next+1);
    const {ref,field}=issue;
    const selector=ref?'[data-row="'+ref+'"] [data-field="'+field+'"]':field==="asOf"?'[data-day]':'[data-check="'+field+'"]';
    if(ref&&!pane.current?.querySelector(selector))flushSync(()=>expand(new Set(expanded).add(ref)));
    const el=pane.current?.parentElement?.querySelector<HTMLElement>(selector);
    const input=el?.querySelector<HTMLElement>("input,select")??el;
    input?.scrollIntoView({block:"center",inline:"center"});
    input?.focus({preventScroll:true});
  }
  function table(product:boolean){
    const group=rows.filter(r=>(r.kind==="holding")===product);
    if(!group.length)return null;
    return <section><h3>{product?"보유 종목·상품":"계좌·현금 및 연금"}</h3>
      <div className="ledger-table-wrap"><table className={product?"asset-grid asset-products":"asset-grid"}>
        <thead><tr><th>{batch?"반영 / 일괄":"반영"}</th><th>금융기관</th><th>{product?"종목·상품명":"계좌·상품명"}</th><th>금액 구분</th>
          <th>자산 유형</th><th>평가액 (원)</th>{product&&<th>평가손익 (원)</th>}<th>기존 기록 대응</th><th>포함 관계</th><th>상세</th></tr></thead>
        <tbody>{group.map(r=>{
          const choice=choices[r.ref], n=rows.indexOf(r)+1, title=n+"행 ";
          const current=records.assets.find(b=>b.id===choice.target);
          const candidates=records.assets.filter(b=>compatible(r,b)).sort((a,b)=>Number(possibleMatch(r,b))-Number(possibleMatch(r,a)));
          const details=(Object.keys(detailLabels) as (keyof typeof detailLabels)[]).filter(key=>!(product&&key==="profit"));
          const bad=issues.filter(i=>i.ref===r.ref);
          const cell=(key:string)=>({"data-field":key,className:bad.some(i=>i.field===key)?"asset-issue":undefined});
          const money=(key:"profit"|"amount"|"purchase",label:string)=>{
            const id=r.ref+":"+key;
            return <Money label={title+label} value={r[key]} signed={key==="profit"} bad={invalid[id]}
              set={(value,error)=>{
                rememberInvalid(id,error);
                edit(r,{[key]:value});
              }}/>;
          };
          const text=(k:"name"|"institution"|"accountName",label:string)=><input value={r[k]??""} title={r[k]} aria-label={title+label}
            placeholder="미확인" onChange={e=>edit(r,{[k]:e.target.value||undefined})}/>;
          return <Fragment key={r.ref}><tr data-row={r.ref} className={choice.skip?"asset-skip":bad.length?"asset-invalid":""}>
            <td><div className="asset-select"><span>{n}</span><input type="checkbox" aria-label={title+"반영"} checked={!choice.skip} onChange={e=>{
              choose(r,{skip:!e.target.checked});
              const copy=new Set(selected);copy.delete(r.ref);pick(copy);
            }}/>
              {batch&&<input type="checkbox" aria-label={title+"일괄 선택"} disabled={choice.skip} checked={selected.has(r.ref)} onChange={e=>{
                const copy=new Set(selected);if(e.target.checked)copy.add(r.ref);else copy.delete(r.ref);pick(copy);
              }}/>}
            </div>{choice.skip&&<small>{r.amount===0?"0원 제외":"제외"}</small>}</td>
            <td {...cell("institution")}>{text("institution","금융기관")}</td><td {...cell("name")}>{text("name","이름")}{r.asOf&&<small>개별 기준일 {r.asOf}</small>}</td>
            <td><select aria-label={title+"금액 구분"} value={r.kind} onChange={e=>edit(r,{kind:e.target.value as AssetLine["kind"]})}>{options(assetKinds)}</select></td>
            <td {...cell("category")}><select aria-label={title+"자산 유형"} value={r.category??""} onChange={e=>edit(r,{category:(e.target.value||undefined) as AssetLine["category"]})}>
              <option value="">{current?.category??"선택"}</option>{assets.map(a=><option key={a}>{a}</option>)}</select></td>
            <td {...cell("amount")}>{money("amount","평가액")}</td>
            {product&&<td {...cell("profit")}>{money("profit","평가손익")}</td>}
            <td {...cell("target")}><select title={current?entryLabel(current):undefined} value={choice.target} aria-label={title+"반영 대상"} onChange={e=>choose(r,{target:e.target.value})}>
              <option value="">대상 선택</option><option value="new">신규 등록</option>
              {candidates.map(b=><option key={b.id} value={b.id}>{entryLabel(b)}{b.parentId?" · "+(records.assets.find(a=>a.id===b.parentId)?.name??"연결 계좌"):""} · 기록 {records.assets.indexOf(b)+1}</option>)}</select>
              {choice.target==="new"&&candidates.some(a=>possibleMatch(r,a))&&<small className="asset-error">기존 기록과 중복 가능</small>}
            </td>
            <td {...cell("parent")}>{!isComponent(r)?"개별 합산":<select title={rows.find(a=>"row:"+a.ref===choice.parent)?.name??records.assets.find(a=>a.id===(choice.parent||current?.parentId))?.name} value={choice.parent} aria-label={title+"포함 관계"} onChange={e=>choose(r,{parent:e.target.value})}>
              <option value="">{current?(current.parentId?(records.assets.find(a=>a.id===current.parentId)?.name??"기존 연결 유지"):"기존 독립 합산"):"관계 선택"}</option>
              <option value="independent">독립 합산</option>{parentOptions}
            </select>}
              {bad.filter(i=>i.field==="parent").map(i=><small key={i.label} className="asset-error">{i.label}</small>)}</td>
            <td><button type="button" aria-label={title+"상세"} aria-expanded={expanded.has(r.ref)} onClick={()=>{
              const next=new Set(expanded);if(!next.delete(r.ref))next.add(r.ref);expand(next);
            }}>{expanded.has(r.ref)?"접기":r.asOf||details.some(k=>r[k]!=null)||r.accountName?"보기":"추가"}</button></td>
          </tr>
          {expanded.has(r.ref)&&<tr data-row={r.ref}><td colSpan={product?10:9}>
            <p className="asset-full-name">{[r.institution,r.name,current&&"기존 기록 · "+entryLabel(current)].filter(Boolean).join(" / ")}</p>
            <div className="draft-facts">
            <label>원문 화면<select value={r.view} onChange={e=>edit(r,{view:e.target.value as AssetLine["view"]})}>{options(assetViews)}</select></label>
            <label {...cell("asOf")}>개별 기준일<input type="date" value={r.asOf??""} max={calendarDay(new Date())} onChange={e=>{
              rememberInvalid(r.ref+":asOf",e.target.validity.badInput?"날짜 오류":undefined);
              edit(r,{asOf:e.target.value||undefined});
            }}/></label>
            <label {...cell("accountName")}>계좌 표시명{text("accountName","계좌 표시명")}</label>
            {details.map(k=><label key={k} {...cell(k)}>{detailLabels[k]}
              {k==="purchase"||k==="profit"?money(k,detailLabels[k]):
                <input type={k.endsWith("On")?"date":"text"} value={r[k]??""} onChange={e=>edit(r,{[k]:e.target.value||undefined})}/>}</label>)}
          </div></td></tr>}
          </Fragment>;
        })}</tbody></table></div></section>;
  }
  return <section onChangeCapture={onEdit} className={draft?"draft-workspace asset-workspace":"bonus-input"} aria-label="금융자산 가져오기">
    <ImportSteps stage={stage}/>
    {!draft?<StatementInput busy={busy} run={run} open={open} raw={raw} setRaw={setRaw} title="금융자산"
      makePrompt={assetPrompt} description="계좌·투자·연금 중 필요한 화면의 추출 결과를 함께 검토하세요."/>:saved?<h3>자산과 평가 이력을 함께 저장했습니다.</h3>:<>
      {!preview&&<div className="asset-tools-panel" inert={busy}><div className="asset-day">
        <StatementDay asOf={draft.asOf} missingDate={missingDate} change={asOf=>{setDraft({...draft,asOf});onEdit();}}/>
        <button type="button" ref={batchButton} aria-expanded={batch} aria-controls={batch?"asset-batch":undefined} onClick={()=>{
          // Reopening after choosing a date must keep the selection and panel intact.
          if(!batch)flushSync(()=>setBatch(true));
          batchRange.current?.focus({preventScroll:true});
        }}>일괄 설정</button>
        <button type="button" onClick={()=>{setDraft(null);expand(new Set());}}>원본 다시 입력</button>
      </div>
      {batch&&<div id="asset-batch" className="asset-batch" role="region" aria-label="일괄 설정 도구">
        <div>
          <label>설정 범위
            <select ref={batchRange} aria-label="일괄 선택 범위" value={filter} onChange={e=>filterBy(e.target.value)}>
              <option value="">미확정 전체</option>
              {[...new Set(rows.map(r=>r.institution??""))].map(k=><option value={"org:"+k} key={k}>{k||"기관 미확인"}</option>)}
              {[...new Set(rows.map(r=>r.category??""))].map(k=><option value={"cat:"+k} key={k}>{k||"유형 미확인"}</option>)}
            </select>
          </label>
          <button type="button" onClick={()=>pick(new Set(pending.filter(r=>!filter||filter==="org:"+(r.institution??"")||filter==="cat:"+(r.category??"")).map(r=>r.ref)))}>미확정 선택</button>
          <strong aria-live="polite">일괄 대상 {picked.length}건</strong>
          <button type="button" disabled={!picked.length} onClick={()=>pick(new Set())}>선택 해제</button>
          <button type="button" className="asset-batch-close" onClick={()=>{
            setBatch(false);pick(new Set());filterBy("");assign("");batchButton.current?.focus();
          }}>일괄 설정 닫기</button>
        </div>
        <div>
          <button type="button" disabled={!unmatched.length} onClick={()=>applyBatch(unmatched,{target:"new"})}>신규 등록 지정 {unmatched.length}건</button>
          <button type="button" disabled={!unlinked.length} onClick={()=>applyBatch(unlinked,{parent:"independent"})}>독립 합산 {unlinked.length}건</button>
          <select aria-label="일괄 포함 관계" disabled={!totals.length&&!parents.length} value={batchValid?batchParent:""} onChange={e=>assign(e.target.value)}>
            <option value="">{totals.length||parents.length?"전체액 계좌 선택":"전체액 계좌 없음"}</option>{parentOptions}
          </select>
          <button type="button" disabled={!batchValid||!unlinked.length} onClick={()=>applyBatch(unlinked,{parent:batchParent})}>계좌 전체액에 포함 {unlinked.length}건</button>
          <button type="button" disabled={!assigned.length} onClick={()=>applyBatch(assigned,{parent:""})}>관계 초기화 {assigned.length}건</button>
        </div>
        {unmatched.some(r=>records.assets.some(a=>possibleMatch(r,a)))&&<strong className="asset-error">기존 기록 후보가 있습니다. 별도 자산인지 확인하세요.</strong>}
      </div>}
      <div className="asset-issues" aria-live="polite">
        {!active.length?"반영할 개별 자산을 선택하세요.":!issues.length?"비교 가능 · 필수 확인 완료":
          [...grouped].map(([label,group])=><button type="button" key={label} title="클릭하면 해당 입력란으로 이동합니다" onClick={()=>jump(group)}>{label} {group.length}건</button>)}
      </div>
      </div>}
      <div key={stage} ref={pane} inert={busy} className="draft-scroll" tabIndex={0} role="region" aria-label={preview?"변경 내역 및 검산":"금융자산 목록 및 검산"}>
      <ReviewNotes draft={draft} warnings={preview?.warnings??[]}/>
      {preview?<><Comparison preview={preview} records={records} excluded={rows.length-active.length}/><Checks draft={draft} rows={active}/>
        {preview.changed&&<label><input type="checkbox" checked={approved} onChange={e=>approve(e.target.checked)}/>대응 관계와 변경 내역을 확인하고 승인합니다</label>}</>:
        <>
          {batch&&<p>왼쪽은 반영 여부, 오른쪽은 일괄 선택입니다. 독립 합산과 계좌 포함은 기존 기록에 연결되지 않은 미설정 행만 변경합니다. 초기화하면 기존 관계로 돌아갑니다.</p>}
          <p>반복 노출은 한 행만 선택하세요. 새 0원 계좌는 기본 제외합니다. 종목·현금은 전체액에 포함되지 않을 때만 독립 합산하세요.</p>
          {table(false)}{table(true)}
          {!rows.length&&<p>개별 자산이 없어 소계만 검토할 수 있습니다.</p>}
          <Checks draft={draft} rows={active} invalid={invalid} update={(index,c)=>setDraft({...draft,payload:{...draft.payload,checks:draft.payload.checks?.map((a,i)=>i===index?c:a)}})}/>
          <details><summary>가져온 원본 확인</summary><textarea rows={6} value={raw} readOnly/></details>
        </>}
      </div>
    </>}
    <footer className="draft-actions"><button disabled={busy} onClick={cancel}>{saved?"확인":"가져오기 취소"}</button>
      {stage===2&&draft&&<button disabled={busy||!active.length||issues.length>0} onClick={()=>void run(async()=>{
        const fresh=await assetRecords(uid);
        setRecords(fresh);
        const freshIssues=reviewIssues(draft,choices,fresh.assets,invalid);
        if(freshIssues.length)throw new Error("기존 기록이 변경되었습니다. 필수 확인 사항을 다시 검토하세요.");
        setPreview(await previewAssets(uid,draft,choices,fresh));
      })}>기존 자산과 비교</button>}
      {preview&&!saved&&<button disabled={busy} onClick={reset}>검토 및 수정으로 돌아가기</button>}
      {preview?.changed&&!saved&&<button className="primary" disabled={busy||!approved} onClick={()=>void run(async()=>{
        approve(false);
        try{await preview.save();finish(true);}catch(error){
          reset();setRecords(await assetRecords(uid));
          throw error instanceof Error && !("code" in error)?error:new Error("일괄 저장을 완료하지 못했습니다. 연결과 보안 규칙을 확인하고 다시 비교하세요.");
        }
      })}>금융자산 최종 승인 및 저장</button>}
    </footer>
  </section>;
}
