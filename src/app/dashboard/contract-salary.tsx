"use client";

import {useEffect,useState} from "react";
import {readWonEdit,won} from "@/lib/finance/balances";
import {calendarDay} from "@/lib/finance/valuation-history";
import {contractSchema,maxComponents,readSalaryDocument,salaryPrompt,salaryTimeline,sources,type Contract,type SalaryDocument} from "@/lib/finance/contract-salary";
import {commitSalary,previewSalary,salaryBook,type SalaryAction,type SalaryBook} from "@/lib/firebase/contract-salary";
import {StatementInput,type StatementProps} from "./statement-input";
import {MoneyInput} from "./payroll-draft-review";
import {ImportSteps} from "./import-steps";
import "./contract-salary.css";

type Plan=ReturnType<typeof previewSalary>;
type Change={action:SalaryAction;plan:Plan};
type Line={label:string;unit:"월"|"연"|"";amount:string};
type Common={busy:boolean;cancel:()=>void};
const today=()=>calendarDay(new Date());
const money=(n:bigint|null)=>n===null?"미확인":won(n);
const delta=(c:ReturnType<typeof salaryTimeline>[number])=>c.change===null?"비교 이력 없음":
  (c.change>BigInt(0)?"+":"")+won(c.change)+" ("+c.rate+")";

function Summary({rows}:{rows:Contract[]}){
  const current=salaryTimeline(rows,today()).find(c=>c.status==="현재 적용");
  return <div className="salary-summary">
    <div>현재 세전 계약연봉<b>{money(current?.annualGross??null)}</b>{current?.startOn&&current.startOn+"부터"}</div>
    <div>월 환산 참고액<b>{money(current?.monthlyReference??null)}</b></div>
    <div>직전 계약연봉<b>{money(current?.previous??null)}</b>{current&&delta(current)}</div>
  </div>;
}

function Conditions({item}:{item:Contract}){
  return <>
    <strong>{won(item.annualGross)}</strong>
    <p>{item.startOn} ~ {item.endOn??"종료일 미확인"}</p>
    {item.source&&<p>출처 · {item.source}</p>}
    {item.components?.map(c=><p key={c.label}>{c.label} · {c.unit} {won(c.amount)}</p>)}
    {item.memo&&<p>메모 · {item.memo}</p>}
  </>;
}

function Comparison({plan}:{plan:Plan}){
  const {old,value,changed}=plan;
  const current=salaryTimeline(plan.after,today()).find(c=>c.status==="현재 적용");
  return <>
    <h3>{!changed?"변경 없음":!value?"계약연봉 기록 삭제":old?"기존 계약연봉 정정":"새 적용 기간 등록"}</h3>
    <div className="salary-compare">
      {old&&changed&&<div><h4>기존 기록</h4><Conditions item={old}/></div>}
      {value&&<div><h4>{changed?"반영 후":"등록된 계약연봉"}</h4><Conditions item={value}/></div>}
    </div>
    {changed&&old&&value&&<p>정정 차이 · {won(BigInt(value.annualGross)-BigInt(old.annualGross))}</p>}
    {!!plan.kept.length&&<p>기존 확인값 유지 · {plan.kept.join(", ")}</p>}
    {changed&&<>
      <p>반영 후 현재 적용 · {money(current?.annualGross??null)} {current&&"("+current.startOn+"부터)"}</p>
      {plan.warnings.map(w=><p className="salary-note" key={w}>{w}</p>)}
      {!value&&<p role="alert">잘못 등록한 이력만 삭제하세요. 적용 중인 연봉과 후속 변동률이 달라질 수 있습니다.</p>}
    </>}
  </>;
}

function Editor({initial,external,submit,busy,cancel,notice}:Common&{
  initial?:Contract|SalaryDocument["payload"]&{source?:Contract["source"];memo?:string};
  external:boolean;submit:(c:Contract)=>void;notice:string;
}){
  const [annual,amount]=useState(String(initial?.annualGross??""));
  const [start,setStart]=useState(initial?.startOn??"");
  const [end,setEnd]=useState(initial?.endOn??"");
  const [source,setSource]=useState<string>(initial?.source??"");
  const [memo,setMemo]=useState(initial?.memo??"");
  const [lines,update]=useState<Line[]>(()=>(initial?.components??[]).map(l=>({...l,amount:String(l.amount)})));
  const parsed=contractSchema.safeParse({startOn:start,annualGross:readWonEdit(annual),
    ...(end&&{endOn:end}),...(source&&{source}),...(memo.trim()&&{memo}),
    ...(lines.length&&{components:lines.map(l=>({...l,amount:readWonEdit(l.amount)}))})});
  const error=parsed.success?"":parsed.error.issues.map(e=>{
    if(e.code==="custom")return e.message;
    if(e.path[0]==="components")return "구성 항목명과 0 이상 원 단위 금액을 확인하세요. 식별정보는 제외하세요.";
    if(e.path[0]==="annualGross")return "세전 계약연봉은 1원 이상 안전한 정수로 입력하세요.";
    return "적용 시작일과 종료일을 확인하세요.";
  }).filter((m,i,a)=>a.indexOf(m)===i).join(" ");
  const field=(i:number,patch:Partial<Line>)=>update(lines.map((l,j)=>i===j?{...l,...patch}:l));
  return <>
    <div className="draft-scroll salary-fields" inert={busy}>
      <p>연간 세전 총액을 입력하세요. 월 급여나 성과급에서 추산하지 않습니다.</p>
      <div className="salary-grid">
        <label>세전 계약연봉 (원)<MoneyInput plainOnFocus label="세전 계약연봉 (원)" value={annual} onChange={v=>amount(v??"")}/></label>
        <label>적용 시작일<input type="date" value={start} onChange={e=>setStart(e.target.value)}/></label>
        <label>적용 종료일 (선택)<input type="date" value={end} onChange={e=>setEnd(e.target.value)}/></label>
      </div>
      <details open={!!initial?.components?.length||!!initial?.source||!!initial?.memo}>
        <summary>구성 항목 및 선택 정보</summary>
        <p>총액에 다시 더하지 않습니다. 계약서에서 확인된 항목만 단위를 구분해 입력하세요. 최대 {maxComponents}개까지 등록할 수 있습니다.</p>
        {lines.map((l,i)=><div className="salary-line" key={i}>
          <input aria-label={"구성 항목명 "+(i+1)} maxLength={100} placeholder="기본급, 고정시간외수당 등" value={l.label} onChange={e=>field(i,{label:e.target.value})}/>
          <select aria-label={"금액 단위 "+(i+1)} value={l.unit} onChange={e=>field(i,{unit:e.target.value as Line["unit"]})}>
            <option value="">단위</option><option>월</option><option>연</option></select>
          <MoneyInput label={"구성 금액 "+(i+1)} plainOnFocus value={l.amount} onChange={v=>field(i,{amount:v??""})}/>
          <button onClick={()=>update(lines.filter((_,j)=>j!==i))}>{external?"제외":"삭제"}</button>
        </div>)}
        <button disabled={lines.length>=maxComponents} onClick={()=>update([...lines,{label:"",amount:"",unit:""}])}>구성 항목 추가</button>
        {external&&<p>초안에서 제외한 기존 구성 항목은 유지됩니다. 항목명 변경과 삭제는 직접 수정에서 진행하세요.</p>}
        <label>자료 출처<select value={source} onChange={e=>setSource(e.target.value)}>
          <option value="">선택 안 함</option>{sources.map(s=><option key={s}>{s}</option>)}</select></label>
        {!external&&<label>메모 (선택)<textarea value={memo} maxLength={500} onChange={e=>setMemo(e.target.value)} placeholder="개인 식별정보는 입력하지 마세요."/></label>}
      </details>
      {(error||notice)&&<p role="alert">{error||notice}</p>}
    </div>
    <footer className="draft-actions">
      <button disabled={busy} onClick={cancel}>{external?"가져오기 취소":"취소"}</button>
      <button className="primary" disabled={!parsed.success||busy} onClick={()=>{if(parsed.success)submit(parsed.data)}}>{external?"기존 계약연봉과 비교":"변경 내역 확인"}</button>
    </footer>
  </>;
}

function Approve({change,busy,cancel,back,save,external=false}:{change:Change;busy:boolean;cancel:()=>void;back:()=>void;save:()=>void;external?:boolean}){
  const [confirmed,check]=useState(false);
  return <>
    <div className="draft-scroll salary-fields">
      <Comparison plan={change.plan}/>
      {change.plan.changed&&<label className="salary-approve"><input type="checkbox" checked={confirmed} onChange={e=>check(e.target.checked)}/>
        적용 기간과 변경 내역을 확인하고 승인합니다</label>}
    </div>
    <footer className="draft-actions">
      <button disabled={busy} onClick={cancel}>{external?"가져오기 취소":"취소"}</button>
      {change.action.input&&<button disabled={busy} onClick={back}>검토 및 수정으로 돌아가기</button>}
      {change.plan.changed&&<button className="primary" disabled={busy||!confirmed} onClick={()=>{check(false);save()}}>
        {change.action.input?"계약연봉 최종 승인 및 저장":"기록 삭제 승인"}</button>}
    </footer>
  </>;
}

function useComparison(){
  const [notice,message]=useState("");
  const [change,setChange]=useState<Change>();
  function compare(book:SalaryBook,action:SalaryAction){
    message("");
    try{setChange({action,plan:previewSalary(book,action)})}
    catch(e){message(e instanceof Error&&!("issues" in e)?e.message:"계약 조건을 다시 확인하세요.");}
  }
  return {notice,change,compare,reset:()=>{message("");setChange(undefined)}};
}

export function SalaryManager({uid,busy,setBusy,back}:{uid:string;busy:boolean;setBusy:(b:boolean)=>void;back:()=>void}){
  const [book,load]=useState<SalaryBook>();
  const [error,fail]=useState("");
  const [editing,edit]=useState<Contract|null>();
  const [draft,setDraft]=useState<Contract>();
  const {notice,change,compare,reset}=useComparison();
  useEffect(()=>{
    let active=true;
    salaryBook(uid).then(r=>{if(active)load(r)}).catch(()=>{if(active)fail("계약연봉 조회에 실패했습니다. 연결과 보안 규칙을 확인하세요.")});
    return ()=>{active=false};
  },[uid]);
  function begin(c?:Contract|null){reset();fail("");edit(c);setDraft(undefined)}
  async function save(){
    if(!book||!change||busy)return;
    setBusy(true);fail("");
    try{
      await commitSalary(uid,book,change.action,true);
      begin();load(undefined);
      load(await salaryBook(uid));
    }catch(e){fail(e instanceof Error&&!("code" in e)?e.message:"저장 여부를 확인하려면 화면을 다시 여세요. 연결과 보안 규칙을 확인하세요.");}
    finally{setBusy(false);}
  }
  const rows=book?.records??[];
  const history=salaryTimeline(rows,today());
  return <section className="salary-panel">
    {error&&<p role="alert">{error}</p>}
    {!book?<><button disabled={busy} onClick={back}>급여 명세로 돌아가기</button>{!error&&<p>계약연봉 조회 중…</p>}</>:
      change?<Approve change={change} busy={busy} cancel={()=>begin()} back={reset} save={()=>void save()}/>:
      editing!==undefined?<Editor initial={draft??editing??undefined} external={false} busy={busy} notice={notice} cancel={()=>begin()}
        submit={input=>{setDraft(input);compare(book,{input,mode:editing?"edit":"new",original:editing?.startOn})}}/>:
      <>
        <div className="salary-actions"><button onClick={back}>급여 명세로 돌아가기</button>
          <button className="primary" onClick={()=>begin(null)}>{rows.length?"새 적용 기간 등록":"계약연봉 등록"}</button></div>
        <Summary rows={rows}/>
        <p>월 환산은 연봉을 12로 나누어 원 단위로 반올림한 참고액입니다. 실제 지급액이나 실수령액에 합산하지 않습니다.</p>
        <h3>계약연봉 변경 이력</h3>
        {!rows.length&&<p>등록된 계약연봉이 없습니다.</p>}
        {notice&&<p role="alert">{notice}</p>}
        <ul>{history.map((c,i)=>{
          const item=rows[i];
          return <li key={c.startOn}>
            <div><strong>{c.status} · {won(c.annualGross)}</strong>
              <p>{c.startOn} ~ {c.endOn??"종료일 미확인"} · {delta(c)}</p>
              {!c.endOn&&c.nextStart&&<small>다음 적용 시작일 {c.nextStart}부터 후속 계약 우선</small>}
              {(item.components?.length||item.memo||item.source)?<details><summary>계약 조건 보기</summary><Conditions item={item}/></details>:null}
            </div>
            <button onClick={()=>begin(item)}>수정</button>
            <button onClick={()=>compare(book,{mode:"delete",input:null,original:item.startOn})}>삭제</button>
          </li>;
        }).reverse()}</ul>
      </>}
  </section>;
}

export function SalaryImport({uid,busy,run,cancel,onEdit}:StatementProps){
  const [raw,setRaw]=useState("");
  const [book,load]=useState<SalaryBook>();
  const [document,read]=useState<SalaryDocument>();
  const [draft,setDraft]=useState<Contract>();
  const [saved,finish]=useState(false);
  const {notice,change,compare,reset}=useComparison();
  async function open(){
    const parsed=readSalaryDocument(raw);
    const records=await salaryBook(uid);
    reset();setDraft(undefined);read(parsed);load(records);
  }
  async function save(){
    if(!book||!change)return;
    try{await commitSalary(uid,book,change.action,true);finish(true)}
    catch(e){
      reset();
      throw e instanceof Error&&!("code" in e)?e:new Error("저장 여부를 확인하려면 원본을 다시 열어 비교하세요.");
    }
  }
  if(!document||!book)return <section className="bonus-input">
    <ImportSteps stage={1}/>
    <StatementInput title="계약연봉" description="한 번에 한 적용 기간을 검토합니다. 서명일과 적용 시작일을 구분하세요."
      makePrompt={salaryPrompt} raw={raw} setRaw={setRaw} open={open} run={run} busy={busy}/>
    <button disabled={busy} onClick={cancel}>가져오기 취소</button>
  </section>;
  return <section className="draft-workspace salary-panel" aria-label="계약연봉 가져오기">
    <ImportSteps stage={saved?4:change?3:2}/>
    {saved?<><h3>계약연봉을 저장했습니다.</h3><footer className="draft-actions"><button onClick={cancel}>확인</button></footer></>:
      change?<Approve external change={change} busy={busy} cancel={cancel} back={reset} save={()=>void run(save)}/>:
      <>
        <div className="salary-actions">
          <button disabled={busy} onClick={()=>{onEdit();read(undefined)}}>원본 다시 입력</button>
          {!!document.reviewItems?.length&&<details><summary>검토 필요 사항 {document.reviewItems.length}건</summary>
            {document.reviewItems.map((w,i)=><p key={i}>{w}</p>)}</details>}
        </div>
        <Editor initial={draft??{...document.payload,source:document.source}} external busy={busy} notice={notice} cancel={cancel}
          submit={input=>{onEdit();setDraft(input);compare(book,{input,mode:"import"})}}/>
      </>}
  </section>;
}
