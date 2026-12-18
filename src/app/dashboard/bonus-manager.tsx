import { useEffect, useRef, useState, type FormEvent } from "react";
import { amountInput, won } from "@/lib/finance/balances";
import { awardSchedule, bonusSchema, forms, futureCash, isStock, kinds, matchesYear, paymentStates, receivedGross, statuses, type Bonus, type Payment, type YearBasis } from "@/lib/finance/bonuses";
import { bonusNoticeRecords, bonusOverlapWarnings } from "@/lib/firebase/bonus-notice";
import { listenBonuses, writeBonus, type StoredBonus } from "@/lib/firebase/bonuses";
import type { TransactionRow } from "@/lib/firebase/transactions";

const amountNames = { planned:"회차 예정액", gross:"실제 세전 지급액", withholding:"확인 원천징수액", deductions:"확인 기타 공제액", net:"실제 수령액", receiptValue:"교부 시점 평가액" } as const;
const moneyKeys = Object.keys(amountNames) as (keyof typeof amountNames)[];
const money = (n:number|null) => n === null ? "미확인" : won(n);
function MoneyField({label,name,value}:{label:string;name:string;value?:number|null}) {
  return <label>{label} (원)<input name={name} inputMode="numeric" pattern="[0-9]+" defaultValue={value ?? ""} placeholder="미확인" /></label>;
}
function options(values:readonly string[]) { return values.map(s => <option key={s}>{s}</option>); }

function PaymentFields({id,index,initial,incomes,remove}:{id:string;index:number;initial?:Payment;incomes:TransactionRow[];remove:()=>void}) {
  const [form,setForm] = useState(initial?.form ?? "현금");
  const [state,setState]=useState<Payment["state"]>(initial?.state??"예정");
  const paid=state==="지급";
  const prefix = id + ".";
  return <fieldset className="wide bonus-fields"><legend>{index+1}회차</legend>
    <label>지급 형태<select aria-label="회차 지급 형태" name={prefix+"form"} value={form} onChange={e=>setForm(e.target.value as Payment["form"])}>{options(forms)}</select></label>
    <label>회차 상태<select aria-label="회차 상태" name={prefix+"state"} value={state} onChange={e=>setState(e.target.value as Payment["state"])}>{options(paymentStates)}</select></label>
    <label>{form==="DC"?"예정 납입일":"회차 예정일"}<input type="date" name={prefix+"plannedOn"} defaultValue={initial?.plannedOn ?? ""} /></label>
    {(paid || initial?.paidOn) && <label>{form==="DC"?"실제 납입일":"실제 지급일"}<input type="date" name={prefix+"paidOn"} defaultValue={initial?.paidOn ?? ""} /></label>}
    <label>지급 비율 (%)<input name={prefix+"ratio"} inputMode="decimal" pattern="[0-9]+([.][0-9]{1,2})?" defaultValue={initial?.ratioBps != null ? initial.ratioBps/100 : ""} /></label>
    {moneyKeys.filter(k=>k!=="receiptValue" && (k==="planned" || initial?.[k]!=null || (paid && (k!=="net" || (!isStock(form) && form!=="DC"))))).map(k=><MoneyField key={k} label={form==="DC" && k==="planned"?"예정 납입액":amountNames[k]} name={prefix+k} value={initial?.[k]} />)}
    {(isStock(form) || initial?.security || initial?.quantity || initial?.receiptValue!=null) && <><label>종목명 또는 코드<input name={prefix+"security"} maxLength={100} defaultValue={initial?.security} /></label>
      <label>주식 수량<input name={prefix+"quantity"} inputMode="decimal" defaultValue={initial?.quantity} /></label>
      {(paid || initial?.receiptValue!=null) && <MoneyField name={prefix+"receiptValue"} label={amountNames.receiptValue} value={initial?.receiptValue} />}</>}
    {((form==="DC" && paid) || initial?.dcContribution!=null) && <MoneyField name={prefix+"dcContribution"} label="실제 DC 납입액" value={initial?.dcContribution}/>}
    {(paid || initial?.deductionNote) && <label>공제 내역<input name={prefix+"deductionNote"} maxLength={300} defaultValue={initial?.deductionNote} /></label>}
    {((paid && form!=="DC") || initial?.incomeId) && <label>연결 수입 거래<select aria-label="연결 수입 거래" name={prefix+"incomeId"} defaultValue={initial?.incomeId}>
      <option value="">미연결</option>{initial?.incomeId && !incomes.some(t=>t.id===initial.incomeId) && <option value={initial.incomeId}>기존 연결 확인 필요</option>}
      {incomes.map(t=><option key={t.id} value={t.id}>{t.day} · {t.title} · {won(t.amount)}</option>)}</select></label>}
    <div><button type="button" onClick={remove}>회차 제거</button></div>
  </fieldset>;
}

function BonusForm({row,incomes,busy,save,cancel}:{row:StoredBonus|null;incomes:TransactionRow[];busy:boolean;save:(b:Bonus)=>void;cancel:()=>void}) {
  const [ids,setIds] = useState(row?.payments.map(p=>p.id) ?? []);
  const [error,setError] = useState("");
  function submit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const str = (key:string) => String(data.get(key) ?? "").trim();
    const number = (key:string) => {
      const s = str(key);
      if (!s) return null;
      const n = amountInput.safeParse(s);
      return n.success ? n.data : NaN;
    };
    const payments = ids.map(id => {
      const key = (field:string) => id+"."+field;
      const ratio = str(key("ratio"));
      return { id, form:str(key("form")),state:str(key("state")),plannedOn:str(key("plannedOn"))||null,paidOn:str(key("paidOn"))||null,
        ...(data.has(key("dcContribution")) && {dcContribution:number(key("dcContribution"))}),
        ...Object.fromEntries(moneyKeys.map(k=>[k,number(key(k))])),ratioBps:ratio ? Math.round(Number(ratio)*100) : null,
        security:str(key("security")),quantity:str(key("quantity")),deductionNote:str(key("deductionNote")),incomeId:str(key("incomeId")) };
    });
    const result = bonusSchema.safeParse({kind:str("kind"),performanceYear:number("performanceYear"),taxYear:number("taxYear"),
      form:str("form"),status:str("status"),plannedOn:str("plannedOn")||null,estimated:number("estimated"),confirmed:number("confirmed"),memo:str("memo"),payments});
    if (!result.success) {
      const issue = result.error.issues[0];
      setError(issue.code === "custom" ? issue.message : "연도, 날짜, 수량 및 원 단위 금액을 확인하세요.");
      return;
    }
    setError("");
    if (window.confirm(result.data.performanceYear+"년 "+result.data.kind+" · "+result.data.status+" 성과급을 저장할까요?")) save(result.data);
  }
  return <form onSubmit={submit} inert={busy}>
    <label>성과급 유형<select aria-label="성과급 유형" name="kind" defaultValue={row?.kind}>{options(kinds)}</select></label>
    <label>실적 귀속연도<input required pattern="[1-9][0-9]{3}" inputMode="numeric" name="performanceYear" defaultValue={row?.performanceYear} /></label>
    <label>성과급 상태<select aria-label="성과급 상태" name="status" defaultValue={row?.status}>{options(statuses)}</select></label>
    <label>대표 지급 형태<select aria-label="대표 지급 형태" name="form" defaultValue={row?.form}>{options(forms)}</select></label>
    {(!ids.length || row?.plannedOn) && <label>대표 예정일<input type="date" name="plannedOn" defaultValue={row?.plannedOn ?? ""} /></label>}
    <label>확인된 세법상 귀속연도<input pattern="[1-9][0-9]{3}" inputMode="numeric" name="taxYear" defaultValue={row?.taxYear ?? ""} /></label>
    <MoneyField label="예상 세전 총액" name="estimated" value={row?.estimated} /><MoneyField label="확정 세전 총액" name="confirmed" value={row?.confirmed} />
    <label className="wide">메모<textarea maxLength={500} name="memo" defaultValue={row?.memo} /></label>
    {ids.map((id,index)=><PaymentFields key={id} id={id} index={index} incomes={incomes} initial={row?.payments.find(p=>p.id===id)} remove={()=>setIds(ids.filter(k=>k!==id))} />)}
    <div className="wide"><button type="button" disabled={ids.length>=100} onClick={()=>setIds([...ids,crypto.randomUUID()])}>지급 회차 추가</button></div>
    {error && <p className="wide" role="alert">{error}</p>}
    <footer><button type="button" onClick={cancel}>취소</button><button className="primary">성과급 저장</button></footer>
  </form>;
}

export function BonusManager({uid,transactions,close}:{uid:string;transactions:TransactionRow[];close:()=>void}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [rows,setRows] = useState<StoredBonus[]|null>(null);
  const [editing,setEditing] = useState<StoredBonus|null|undefined>();
  const [basis,setBasis] = useState<YearBasis>("performance");
  const [year,setYear] = useState("");
  const [kind,setKind] = useState("");
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  useEffect(()=>{dialog.current?.showModal();},[]);
  useEffect(()=>listenBonuses(uid,setRows,()=>{setRows(null);setError("성과급을 읽을 수 없습니다. 연결을 확인하고 다시 여세요.");}),[uid]);
  async function persist(row:StoredBonus|null,value:Bonus|null) {
    setBusy(true);setError("");
    try {
      if(value?.payments.some(p=>p.state==="지급")){
        const records=await bonusNoticeRecords(uid,value);
        const warnings=bonusOverlapWarnings(value,row?.id,records);
        if(warnings.length && !window.confirm(warnings.join("\n")+"\n확인한 내용으로 저장할까요?"))return;
      }
      await writeBonus(uid,row,value);setEditing(undefined);
    }
    catch(e) {setError(e instanceof Error && !("code" in e) ? e.message : "저장하지 못했습니다. 연결과 수입 거래를 확인하세요.");}
    finally {setBusy(false);}
  }
  const visible = rows?.filter(b=>(!kind || b.kind===kind) && matchesYear(b,basis,year)) ?? [];
  const today = new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Seoul",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
  const future = visible.flatMap(b=>futureCash(b,today).filter(p=>basis!=="planned"||!year||p.day.startsWith(year))
    .map((p,i)=>({...p,key:b.id+i,title:b.performanceYear+"년 "+b.kind}))).sort((a,b)=>a.day.localeCompare(b.day));
  const schedule = visible.flatMap(b=>awardSchedule(b,basis,year).map((p,i)=>({...p,key:b.id+i,title:b.performanceYear+"년 "+b.kind})))
    .sort((a,b)=>a.day.localeCompare(b.day));
  return <dialog ref={dialog} className="balance-dialog bonus-dialog" aria-labelledby="bonus-title" onCancel={e=>{if (busy) e.preventDefault(); else close();}}>
    <header><h2 id="bonus-title">PS·PI 성과급 관리</h2><button disabled={busy} onClick={close}>닫기</button></header>
    {error && <p role="alert">{error}</p>}
    {!rows ? !error && <p>성과급을 불러오는 중…</p> : editing!==undefined ?
      <BonusForm key={editing?.id ?? "new"} row={editing} incomes={transactions.filter(t=>t.kind==="income")} busy={busy} save={v=>void persist(editing,v)} cancel={()=>setEditing(undefined)} /> : <>
      <div className="bonus-controls"><button className="primary" disabled={busy} onClick={()=>setEditing(null)}>성과급 등록</button>
        <label>유형 조회<select aria-label="유형 조회" value={kind} onChange={e=>setKind(e.target.value)}><option value="">전체 유형</option>{options(kinds)}</select></label>
        <label>조회 기준<select aria-label="조회 기준" value={basis} onChange={e=>setBasis(e.target.value as YearBasis)}><option value="performance">실적 귀속연도</option><option value="planned">예정 지급연도</option><option value="paid">실제 지급연도</option></select></label>
        <label>조회 연도<input value={year} maxLength={4} placeholder="전체 연도" inputMode="numeric" onChange={e=>setYear(e.target.value.replace(/\D/g,""))} /></label></div>
      <section className="bonus-future"><h3>조회 대상 성과급의 미래 현금흐름 · 세전 지급 예정</h3>
        {future.length ? <ul>{future.map(f=><li key={f.key}>{f.day} · {f.title} · {f.basis} <b>{money(f.amount)}</b></li>)}</ul> : <p>조회 조건에 해당하는 미래 현금 지급 일정이 없습니다.</p>}</section>
      {!visible.length && <p>조회할 성과급이 없습니다.</p>}
      {!!visible.length && <details><summary>연도별 지급 일정</summary>
        {schedule.length ? <ul>{schedule.map(s=><li key={s.key}>{s.day} · {s.phase} · {s.title} · {s.form} · {s.state}</li>)}</ul> : <p>확인된 일정이 없습니다.</p>}</details>}
      {visible.map(b=><article key={b.id} className="bonus-record"><h3>{b.performanceYear}년 {b.kind} <small>{b.status}</small></h3>
        <p><span className="bonus-estimate">예상 {money(b.estimated)}</span> <strong>확정 {money(b.confirmed)}</strong> · 실제 세전 합계 {receivedGross(b) === null ? "미확인" : won(receivedGross(b))}</p>
        <p>{b.form} · 대표 예정일 {b.plannedOn ?? "미확인"}{b.taxYear && " · 세법상 귀속연도 "+b.taxYear+"년"}</p>
        {b.memo && <p>{b.memo}</p>}
        <details><summary>지급 일정 및 상세</summary>
          {b.payments.slice().sort((a,c)=>(a.plannedOn ?? a.paidOn ?? "9999").localeCompare(c.plannedOn ?? c.paidOn ?? "9999")).map(p=>{
            const bank = transactions.find(t=>t.id===p.incomeId);
            return <section key={p.id}><b>{p.form} · {p.state}</b>
              <p>예정 {p.plannedOn ?? "미정"} · {money(p.planned)} · 비율 {p.ratioBps===null ? "미확인" : p.ratioBps/100+"%"}</p>
              {p.state==="지급" && <>
              <p>{p.form==="DC"?"실제 납입일":"실제 지급일"} {p.paidOn ?? "미확인"} · 세전 {money(p.gross)}{(p.form!=="DC" && (!isStock(p.form) || p.net!==null)) && <> · 실제 수령 {money(p.net)}</>}</p>
              <p>확인 원천징수 {money(p.withholding)} · 기타 공제 {money(p.deductions)} {p.deductionNote}</p>
              {p.form==="DC" && <p>실제 DC 납입액 {money(p.dcContribution??null)}</p>}
              </>}
              {isStock(p.form) && <p>종목 {p.security || "미확인"} · 수량 {p.quantity || "미확인"} · 교부 시점 평가액 {money(p.receiptValue)}</p>}
              {p.incomeId && <p>{bank ? "연결 거래 "+bank.title+" · "+bank.day+" · "+won(bank.amount)+(bank.kind!=="income" || bank.day!==p.paidOn || (p.net!==null && p.net!==bank.amount) ? " · 거래 대조 필요" : "") : "연결 거래가 삭제되었습니다."}</p>}
            </section>;})}</details>
        <button disabled={busy} onClick={()=>{setEditing(b);setError("");}}>수정</button> <button disabled={busy} onClick={()=>{if(window.confirm(b.performanceYear+"년 "+b.kind+" 및 지급 회차를 삭제할까요?")) void persist(b,null);}}>삭제</button>
      </article>)}</>}
  </dialog>;
}
