import { useState } from "react";
import { flushSync } from "react-dom";
import { Trash2 } from "lucide-react";
import { classifications, classificationLabels, totalKeys, totalLabels, type FinancialDraft, type validateFinancialDraft } from "@/lib/finance/financial-data-import";

type Payload = FinancialDraft["payload"];
type Check = ReturnType<typeof validateFinancialDraft>;
type Money = Payload["deposit"];
const formatWon = (value: bigint) => value.toLocaleString("ko-KR");

export function MoneyInput({id,label,value,onChange,plainOnFocus=false,signed=false,invalid}:{invalid?:boolean;signed?:boolean;plainOnFocus?:boolean;id?:string;label:string;value:Money;onChange:(value:string|null)=>void}){
  const [editing,setEditing]=useState(false);
  const raw=String(value??"");
  const display=!editing && (signed?/^[+-]?(0|[1-9]\d{0,19})$/:/^(0|[1-9]\d{0,19})$/).test(raw)?formatWon(BigInt(raw)):raw;
  return <input id={id} aria-invalid={invalid} className="draft-money" aria-label={label} inputMode="numeric" placeholder="미확인" value={display}
    onFocus={e=>{
      // Select the unformatted digits after React updates the input value.
      if(plainOnFocus)flushSync(()=>setEditing(true));
      e.currentTarget.select();
    }} onBlur={()=>setEditing(false)} onChange={e=>{
      setEditing(true);
      const entered=e.target.value;
      onChange((signed?/^[+-]?\d{1,3}(,\d{3})+$/:/^\d{1,3}(,\d{3})+$/).test(entered)?entered.replaceAll(",",""):entered||null);
    }}/>;
}

function reviewNotices(warnings:string[]){
  const notes=new Map<string,string>();
  for(const warning of warnings){
    const text=warning.replace(/^(미확인|검토) · /,"").trim();
    const key=text.replace(/[\s.·]/g,"").replace(/(미확인|확인필요|정보없음|미기재|확인되지않음)$/,"미확인")
      .replace(/^(실제)?(계좌)?입금(액|금액)?미확인$/,"실제입금액미확인").replace(/^(실제)?지급(일자|날짜|일)미확인$/,"실제지급일미확인");
    if(!notes.has(key))notes.set(key,warning);
  }
  return [...notes.values()];
}

export function PayrollDraftReview({busy,draft,check,raw,edit,reenter}:{
  busy:boolean;draft:FinancialDraft;check:Check;raw:string;edit:(value:FinancialDraft)=>void;reenter:()=>void;
}){
  const p=draft.payload;
  const patch=(change:Partial<Payload>)=>edit({...draft,payload:{...p,...change}});
  function updateLine(index:number,change:Partial<Payload["lines"][number]>){
    patch({lines:p.lines.map((entry,i)=>i===index?{...entry,...change}:entry)});
  }
  const notices=reviewNotices(check.warnings);
  return <div className="draft-scroll"><fieldset className="draft-content" aria-label="급여 항목 검토" disabled={busy}>
    <dl className="draft-metrics" aria-label="입력 항목 계산 합계">
      {totalKeys.map(k=><div key={k} className={k==="net"?"net":undefined}><dt>{totalLabels[k]}</dt>
        <dd>{check.calculated?<>{formatWon(check.calculated[k])}<small>원</small></>:"계산 보류"}</dd></div>)}
    </dl>
    <div className="draft-columns">
      <div className="draft-edit">
        <h3>급여 기본 정보</h3>
        <div className="draft-facts">
          <label>급여 대상 연월<input type="month" value={p.period??""} onChange={e=>patch({period:e.target.value||null})}/></label>
          <label>급여 지급일<input type="date" value={p.scheduledOn??""} onChange={e=>patch({scheduledOn:e.target.value||null})}/></label>
          <label>현재누계 급여 (참고 · 원)<MoneyInput label="현재누계 급여 (참고 · 원)" value={p.cumulativePay??null} onChange={cumulativePay=>patch({cumulativePay})}/></label>
        </div>
        <div className="draft-table-heading"><h3>급여 항목</h3>
          <button type="button" onClick={()=>patch({lines:[...p.lines,{label:"",group:"unclassified",amount:null}]})}>누락된 항목 추가</button></div>
        <table className="draft-table" aria-label="급여 항목 편집"><thead><tr>{["항목명","분류","금액 (원)","검토 상태","삭제"].map(t=><th scope="col" key={t}>{t}</th>)}</tr></thead>
          <tbody>{p.lines.map((entry,i)=>{
            const problems=check.rowProblems.get(i);
            const state=problems?.length?"확인 필요":!check.checkedLines?"검토 대기":
              entry.group==="farm" || entry.group==="hiwell"?"과표 참고":"형식 확인";
            return <tr key={i} data-issue={problems?.length?"true":undefined}>
              <td><input aria-label={(i+1)+"번 항목명"} value={entry.label} onChange={e=>updateLine(i,{label:e.target.value})}/></td>
              <td><select aria-label={(i+1)+"번 항목 분류"} value={entry.group} onChange={e=>updateLine(i,{group:e.target.value as typeof entry.group})}>
                {classifications.map(g=><option key={g} value={g}>{classificationLabels[g]}</option>)}</select></td>
              <td><MoneyInput label={(i+1)+"번 항목 금액 (원)"} value={entry.amount} onChange={amount=>updateLine(i,{amount})}/></td>
              <td><span className="draft-row-state" title={problems?.join("\n")}>{state}</span></td>
              <td><button type="button" className="draft-delete" aria-label={(i+1)+"번 초안 항목 제거"} onClick={()=>patch({lines:p.lines.filter((_,index)=>index!==i)})}><Trash2 size={16} aria-hidden="true"/></button></td>
            </tr>;
          })}</tbody>
        </table>
      </div>
      <aside className="draft-aside" aria-label="검증 및 원본">
        <div className="draft-panel"><h3>원문 합계 대조</h3>
          {totalKeys.map(k=>{
            const reported=p.totals[k];
            const valid=reported!==null && /^(0|[1-9]\d{0,19})$/.test(String(reported));
            const state=reported===null?"미확인":!valid?"입력 오류":!check.calculated?"대조 대기":
              BigInt(reported)===check.calculated[k]?"일치":"불일치";
            return <div className="draft-check" key={k}><label htmlFor={"reported-"+k}>{totalLabels[k]}</label>
              <MoneyInput id={"reported-"+k} label={totalLabels[k]+" 원문 금액 (원)"} value={reported} onChange={value=>patch({totals:{...p.totals,[k]:value}})}/>
              <span data-error={state==="불일치"||state==="입력 오류"}>{state}</span></div>;
          })}
        </div>
        {!!check.errors.length && <div className="draft-panel draft-errors" role="alert"><h3>오류 · 저장 차단</h3><ul>{[...new Set(check.errors)].map(v=><li key={v}>{v}</li>)}</ul></div>}
        {!!notices.length && <div className="draft-panel draft-notices"><h3>사용자 확인 필요</h3><ul>{notices.map(v=><li key={v}>{v}</li>)}</ul></div>}
        <div className="draft-panel draft-reference"><h3>참고</h3><p>과표 참고액은 현금 합계에서 제외합니다. 현재누계 급여는 당월 합계에 포함하지 않습니다. 명세서의 급여 지급일과 차인지급액은 은행 입금 증빙이 아닙니다.</p></div>
        {(draft.unknownItems.length>0 || draft.reviewItems.length>0) && <details className="draft-panel draft-original"><summary>원본 AI 메모</summary>
          {([["미확인",draft.unknownItems],["검토 요청",draft.reviewItems]] as const).map(([label,entries])=>entries.length>0 && <div key={String(label)}><strong>{label}</strong><ul>{entries.map((note,i)=><li key={i}>{note}</li>)}</ul></div>)}</details>}
        <details className="draft-panel draft-original"><summary>가져온 원본 데이터 확인</summary>
          <textarea aria-label="가져온 원본" rows={7} readOnly value={raw}/>
          <button type="button" onClick={reenter}>원본 다시 입력</button></details>
      </aside>
    </div>
  </fieldset></div>;
}
