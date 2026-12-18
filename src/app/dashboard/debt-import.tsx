"use client";

import {Fragment,useState} from "react";
import {flushSync} from "react-dom";
import {debts,won} from "@/lib/finance/balances";
import {calendarDay} from "@/lib/finance/valuation-history";
import {debtChecks,debtIssues,debtLabels,debtPrompt,detailKeys,proposeDebts,readDebtDocument,
  type DebtChoice,type DebtDocument,type DebtLine} from "@/lib/finance/debt-import";
import {debtRecords,debtRevision,previewDebts,type DebtRecords} from "@/lib/firebase/debt-import";
import {entryLabel} from "@/lib/firebase/asset-import";
import {StatementDay,StatementInput,Money,type StatementProps} from "./statement-input";
import {ImportSteps} from "./import-steps";
import "./asset-import.css";

type Preview=Awaited<ReturnType<typeof previewDebts>>;
const shown=(value:bigint|null)=>value===null?"미확인":won(value);
function Compare({preview,excluded}:{preview:Preview;excluded:number}){
  const {plans,before,after}=preview;
  const fresh=plans.filter(p=>!p.old),changes=plans.filter(p=>p.old&&p.changed);
  const kept=plans.filter(p=>!p.changed||p.kept.length);
  const table=(rows:Preview["plans"],existing:boolean)=><div className="ledger-table-wrap"><table className="asset-output">
    <thead><tr><th>부채명</th><th>반영 구분</th>{existing&&<th>기존 잔액</th>}<th>반영 잔액</th>{existing&&<th>차이</th>}<th>상세 정보</th></tr></thead>
    <tbody>{rows.map(p=>{
      const previous=p.point??p.old;
      return <tr key={p.id}><th>{p.value.name}<small>{p.value.institution} · {p.value.category}</small></th>
        <td>{p.status}{p.past&&<small>과거 이력만 반영</small>}</td>
        {existing&&previous&&<td>{previous.asOf}<strong>{won(previous.amount)}</strong></td>}
        <td>{p.value.asOf}<strong>{won(p.value.amount)}</strong></td>
        {existing&&previous&&<td>{won(BigInt(p.value.amount)-BigInt(previous.amount))}</td>}
        <td>{p.notes.join(" · ")||"잔액 기준"}</td></tr>;
    })}</tbody></table></div>;
  return <>
    <div className="asset-summary"><strong>신규 {fresh.length} · 기존 변경 {changes.length} · 평가 이력 추가 {plans.filter(p=>!p.point).length} · 변경 없음 {plans.length-fresh.length-changes.length} · 반영 제외 {excluded}</strong></div>
    <section className="asset-checks"><h3>현재 평가 기준</h3>
      <table><thead><tr><th>구분</th><th>반영 전</th><th>반영 후</th></tr></thead>
        <tbody>{(["assets","debts","net"] as const).map((k,i)=><tr key={k}><th>{["총자산","총부채","순자산"][i]}</th>
          <td>{shown(before[k])}</td><td>{shown(after[k])}</td></tr>)}</tbody></table>
      <p>부채 상태 · {before.debtStatus} → {after.debtStatus} · 과거 이력은 현재 잔액을 바꾸지 않습니다.</p>
    </section>
    {preview.warnings.map(w=><p key={w} className="asset-overlap">{w}</p>)}
    {!!fresh.length&&<><h3>신규 부채</h3>{table(fresh,false)}</>}
    {!!changes.length&&<><h3>기존 부채 변경</h3>{table(changes,true)}<p>같은 날 기록이 없으면 기존 최신 잔액과 비교합니다.</p></>}
    {!preview.changed&&<h3>변경 없음</h3>}
    {!!kept.length&&<details><summary>변경 없음 및 기존 확인값 유지</summary>
      {kept.map(p=><p key={p.id}>{p.value.name} · {p.value.asOf} · {won(p.value.amount)} · {p.kept.join(" · ")}</p>)}</details>}
  </>;
}

export function DebtImport({uid,run,busy,cancel,onEdit}:StatementProps){
  const [raw,setRaw]=useState("");
  const [records,setRecords]=useState<DebtRecords>();
  const [draft,setDraft]=useState<DebtDocument>();
  const [choices,select]=useState<DebtChoice[]>([]);
  const [invalid,flag]=useState<Record<string,string>>({});
  const [expanded,expand]=useState<Set<number>>(new Set());
  const [preview,show]=useState<Preview>();
  const [approved,approve]=useState(false),[saved,finish]=useState(false);
  const stage=saved?4:preview?3:draft?2:1;
  async function open(){
    const doc=readDebtDocument(raw),book=await debtRecords(uid);
    setRecords(book);setDraft(doc);select(proposeDebts(doc.payload.items,book.debts));
    expand(new Set());flag({});approve(false);show(undefined);
  }
  if(!draft||!records)return <section className="bonus-input" aria-label="부채 가져오기">
    <ImportSteps stage={1}/>
    <StatementInput busy={busy} run={run} open={open} raw={raw} setRaw={setRaw} title="부채" makePrompt={debtPrompt}
      description="현재 남은 원금과 실제 사용 잔액만 반영합니다. 직접 등록은 자산·부채 관리에서 할 수 있습니다."/>
    <button disabled={busy} onClick={cancel}>가져오기 취소</button>
  </section>;
  const rows=draft.payload.items, active=rows.filter((_,i)=>!choices[i].skip);
  const errors=debtIssues(draft,choices,records.debts,invalid);
  const groups=new Map<string,typeof errors>();
  for(const e of errors)groups.set(e.label,[...groups.get(e.label)??[],e]);
  const checks=debtChecks(draft,choices);
  const revise=()=>{show(undefined);approve(false);onEdit();};
  const choose=(i:number,patch:Partial<DebtChoice>)=>{
    select(choices.map((c,j)=>j===i?{...c,...patch}:c));revise();
  };
  const edit=(i:number,patch:Partial<DebtLine>)=>{
    const items=rows.map((r,j)=>j===i?{...r,...patch}:r);
    setDraft({...draft,payload:{...draft.payload,items}});
    if(["name","institution","category","openedOn"].some(k=>k in patch))choose(i,{target:""});
    revise();
  };
  function jump(button:HTMLButtonElement,list:typeof errors){
    const section=button.closest('section');
    const index=Number(button.dataset.position??0);
    button.dataset.position=String(index+1);
    const {row,field}=list[index%list.length];
    const selector=field==="common"?"[data-day]":'[data-debt="'+row+':'+field+'"]';
    if(row>=0&&!section?.querySelector(selector))flushSync(()=>expand(new Set(expanded).add(row)));
    const el=section?.querySelector<HTMLElement>(selector);
    const input=el?.querySelector<HTMLElement>("input,select")??el;
    input?.scrollIntoView({block:"center"});input?.focus({preventScroll:true});
  }
  return <section className="draft-workspace asset-workspace debt-workspace" aria-label="부채 가져오기">
    <ImportSteps stage={stage}/>
    {saved?<h3>부채 잔액과 평가 이력을 함께 저장했습니다.</h3>:<>
      {!preview&&<div className="asset-tools-panel" inert={busy}>
        <div className="asset-day">
          <StatementDay asOf={draft.asOf} change={asOf=>{setDraft({...draft,asOf});revise()}} missingDate={active.some(r=>!r.asOf&&!draft.asOf)}/>
          <button onClick={()=>{setDraft(undefined);revise()}}>원본 다시 입력</button>
        </div>
        <div className="asset-issues" aria-live="polite">{!active.length?"반영할 부채를 선택하세요. 빈 목록은 무부채 확인이 아닙니다.":!errors.length?"비교 가능 · 필수 확인 완료":
          [...groups].map(([label,list])=><button key={label} onClick={e=>jump(e.currentTarget,list)}>{label} {list.length}건</button>)}</div>
      </div>}
      <div className="draft-scroll" key={stage} role="region" aria-label="부채 목록 및 검산" tabIndex={0} inert={busy}>
        {!!draft.reviewItems?.length&&<details className="asset-notes"><summary>검토 필요 사항 {draft.reviewItems.length}건</summary>
          {draft.reviewItems.map((x,i)=><p key={i}>{x}</p>)}</details>}
        {preview?<Compare preview={preview} excluded={rows.length-active.length}/>:<>
        <p>한도·이자·일반 카드 결제 예정액은 제외하세요. 새 부채는 현재 잔액으로 등록합니다. 0원은 완납이나 무부채 확인을 뜻하지 않습니다.</p>
        <div className="ledger-table-wrap"><table className="asset-grid debt-grid">
          <thead><tr><th>반영</th><th>금융기관</th><th>부채명</th><th>부채 유형</th><th>현재 잔액 (원)</th><th>기존 기록 대응</th><th>상세</th></tr></thead>
          <tbody>{rows.map((r,i)=>{
            const c=choices[i],title=i+1+"행 ",bad=errors.filter(e=>e.row===i);
            const cell=(key:string)=>({"data-debt":i+":"+key,className:bad.some(e=>e.field===key)?"asset-issue":undefined});
            const money=(key:"amount"|"originalAmount"|"monthlyPayment")=>{
              const id=i+":"+key;
              return <Money label={title+(key==="amount"?"현재 잔액":debtLabels[key])} value={r[key]} bad={invalid[id]}
                set={(value,error)=>{
                  const next={...invalid};if(error==null)delete next[id];else next[id]=error;
                  flag(next);edit(i,{[key]:value});
                }}/>;
            };
            const text=(key:"name"|"institution"|"interestRate"|"repayment"|"openedOn"|"maturesOn"|"asOf",label:string)=>
              <input type={["openedOn","maturesOn","asOf"].includes(key)?"date":"text"} max={key==="asOf"?calendarDay(new Date()):undefined}
                aria-label={title+label} value={r[key]??""} title={r[key]??""} placeholder="미확인"
                onChange={e=>edit(i,{[key]:e.target.value||(key==="name"?"":undefined)})}/>;
            return <Fragment key={i}><tr className={c.skip?"asset-skip":bad.length?"asset-invalid":""}>
              <td><div className="asset-select"><span>{i+1}</span><input type="checkbox" aria-label={title+"반영"} checked={!c.skip} onChange={e=>choose(i,{skip:!e.target.checked})}/></div></td>
              <td {...cell("institution")}>{text("institution","금융기관")}</td>
              <td {...cell("name")}>{text("name","부채명")}{r.asOf&&<small>개별 기준일 {r.asOf}</small>}</td>
              <td {...cell("category")}><select aria-label={title+"부채 유형"} value={r.category??""} onChange={e=>edit(i,{category:e.target.value as DebtLine["category"]||undefined})}>
                <option value="">유형 선택</option>{debts.map(k=><option key={k}>{k}</option>)}</select></td>
              <td {...cell("amount")}>{money("amount")}</td>
              <td {...cell("target")}><select aria-label={title+"반영 대상"} value={c.target} onChange={e=>choose(i,{target:e.target.value})}>
                <option value="">대상 선택</option><option value="new">신규 등록</option>
                {records.debts.map((d,j)=><option value={d.id} key={d.id}>{entryLabel(d)}{d.debtInfo?.openedOn&&" · 실행 "+d.debtInfo.openedOn} · 기록 {j+1}</option>)}</select></td>
              <td><button aria-label={title+"상세"} aria-expanded={expanded.has(i)} onClick={()=>{
                const next=new Set(expanded);if(!next.delete(i))next.add(i);expand(next);
              }}>{expanded.has(i)?"접기":detailKeys.some(k=>r[k]!=null)||r.asOf?"보기":"추가"}</button></td>
            </tr>
            {expanded.has(i)&&<tr><td colSpan={7}><div className="draft-facts">
              <label {...cell("asOf")}>개별 기준일{text("asOf","개별 기준일")}</label>
              {detailKeys.map(k=><label key={k} {...cell(k)}>{debtLabels[k]}{k==="originalAmount"||k==="monthlyPayment"?money(k):text(k,debtLabels[k])}</label>)}
            </div></td></tr>}</Fragment>;
          })}</tbody>
        </table></div>
        <details><summary>가져온 원본 확인</summary><textarea readOnly rows={6} value={raw}/></details></>}
        {!!checks.length&&<section className="asset-checks"><h3>원문 대조 · 선택한 잔액 기준</h3>
          <table><thead><tr><th>구분</th><th>범위</th><th>원문 합계</th><th>계산 합계</th><th>원문 − 계산</th><th>검산</th></tr></thead>
          <tbody>{checks.map((c,i)=>{
            const invalidAmount=rows.some((r,j)=>!choices[j].skip&&(!c.category||c.category===r.category)&&invalid[j+":amount"]!=null);
            return <tr key={i} tabIndex={-1} data-debt={"-1:check"+i} className={c.blocked?"asset-invalid":""}>
              <th>{c.category??"전체 부채"}</th><td>{{full:"전체",partial:"일부",unknown:"범위 미확인"}[c.coverage]}</td>
              <td>{won(c.amount)}</td><td>{shown(c.total)}</td><td>{shown(c.delta)}</td>
              <td>{invalidAmount?"금액 입력 오류":c.total===null?"상세 잔액 확인":c.blocked?"합계 불일치":c.coverage==="full"?"일치":"참고 차이"}</td>
            </tr>;
          })}</tbody></table></section>}
        {preview?.changed&&<label><input type="checkbox" checked={approved} onChange={e=>approve(e.target.checked)}/>부채 대응과 잔액 변경을 확인하고 승인합니다</label>}
      </div>
    </>}
    <footer className="draft-actions">
      <button disabled={busy} onClick={cancel}>{saved?"확인":"가져오기 취소"}</button>
      {!preview&&!saved&&<button disabled={busy||!active.length||!!errors.length} onClick={()=>void run(async()=>{
        const fresh=await debtRecords(uid);
        if(debtRevision(fresh)!==debtRevision(records))throw new Error("기존 기록이 변경되었습니다. 원본 다시 입력에서 초안을 다시 여세요.");
        show(await previewDebts(uid,draft,choices,fresh));
      })}>기존 부채와 비교</button>}
      {preview&&!saved&&<button disabled={busy} onClick={revise}>검토 및 수정으로 돌아가기</button>}
      {preview?.changed&&!saved&&<button className="primary" disabled={busy||!approved} onClick={()=>void run(async()=>{
        approve(false);
        try{await preview.save();finish(true)}catch(e){
          show(undefined);
          throw e instanceof Error&&!("code" in e)?e:new Error("저장에 실패했습니다. 연결 및 보안 규칙을 확인한 후 다시 비교하세요.");
        }
      })}>부채 최종 승인 및 저장</button>}
    </footer>
  </section>;
}
