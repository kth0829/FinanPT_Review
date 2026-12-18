import { Fragment, useState } from "react";
import { Trash2 } from "lucide-react";
import { forms, kinds, paymentStates, statuses } from "@/lib/finance/bonuses";
import { amountKeys, headerLabels, partLabels, visiblePartFields, type BonusPatch, type PartPatch } from "@/lib/finance/bonus-import";
import { readWonEdit } from "@/lib/finance/balances";
import { MoneyInput } from "./payroll-draft-review";

type HeaderKey = keyof typeof headerLabels;
type PartKey = keyof PartPatch;
type Change = (value:string | number | undefined)=>void;
const choices:Record<string,readonly string[]> = { kind:kinds, status:statuses, state:paymentStates, form:forms };
const columns:PartKey[] = ["form","state","plannedOn","planned","ratioBps"];
const headers = Object.keys(headerLabels) as HeaderKey[];
const present = (value:unknown) => value != null && value !== "";
const won = (n:bigint) => n.toLocaleString("ko-KR")+"원";
const percent = (bps:number) => (bps/100).toFixed(2).replace(/\.?0+$/, "");

function readNumber(text:string, ratio:boolean) {
  if (!text) return undefined;
  if (!ratio) {
    const value=readWonEdit(text);
    return value==="invalid"?NaN:value;
  }
  if (!/^\d{1,3}(?:\.\d{0,2})?$/.test(text)) return NaN;
  const [whole, fraction=""]=text.split(".");
  const bps=Number(whole)*100+Number(fraction.padEnd(2,"0"));
  return bps<=10000 ? bps : NaN;
}

// Keep unfinished decimals and invalid input visible until corrected.
// The domain schema still receives integer KRW and integer hundredths of a percent.
function Amount({label,value,ratio,change}:{label:string;value:unknown;ratio:boolean;change:Change}) {
  const [raw,setRaw]=useState(()=>value==null?"":ratio?percent(Number(value)):String(value));
  function update(text:string|null) {
    setRaw(text??"");
    change(readNumber(text??"",ratio));
  }
  if (!ratio) return <MoneyInput label={label} value={raw} onChange={update} plainOnFocus/>;
  return <input aria-label={label} inputMode="decimal" className="draft-money" placeholder="미확인"
    value={raw} onChange={e=>update(e.target.value)} onBlur={()=>{
      if (typeof value==="number" && Number.isFinite(value)) setRaw(percent(value));
    }}/>;
}

function Field({name,label,value,change,cell=false}:{
  name:string; label:string; value:unknown; change?:Change; cell?:boolean;
}) {
  const money=amountKeys.has(name);
  const ratio=name==="ratioBps";
  const title=label+(money?" (원)":ratio?" (%)":"");
  const options=choices[name];
  let control;
  if (!change) {
    const text=!present(value)?"미확인":money?won(BigInt(String(value))):ratio?percent(Number(value))+"%":String(value);
    control=<strong className={money||ratio?"notice-number":undefined}>{text}</strong>;
  } else if (money || ratio) {
    control=<Amount label={title} value={value} ratio={ratio} change={change}/>;
  } else if (options) {
    control=<select aria-label={title} value={String(value??"")} onChange={e=>change(e.target.value||undefined)}>
      <option value="">자료에 없음</option>{options.map(s=><option key={s}>{s}</option>)}
    </select>;
  } else {
    const year=name==="taxYear" || name==="performanceYear";
    control=<input aria-label={title} type={name.endsWith("On")?"date":year?"number":"text"}
      value={String(value??"")} placeholder="자료에 없음"
      onChange={e=>change(e.target.value===""?undefined:year?Number(e.target.value):e.target.value)}/>;
  }
  if (cell) return control;
  return change?<label>{title}{control}</label>:<div><span>{label}</span>{control}</div>;
}

function total(rows:PartPatch[],key:"planned"|"ratioBps") {
  if (!rows.length || rows.some(p=>!Number.isSafeInteger(p[key]))) return null;
  return rows.reduce((sum,p)=>sum+BigInt(p[key]!),BigInt(0));
}

function CheckTotals({draft}:{draft:BonusPatch}) {
  const active=(draft.payments??[]).filter(p=>p.state!=="취소");
  const sum=total(active,"planned");
  const ratio=total(active,"ratioBps");
  const headline=draft.confirmed??draft.estimated;
  const base=Number.isSafeInteger(headline)?BigInt(headline!):null;
  const difference=base===null||sum===null?null:base-sum;
  const title=draft.confirmed!=null?"확정 세전 총액":draft.estimated!=null?"예상 세전 총액":"세전 총액";
  return <div className="notice-check">
    <h3>합계 및 검산</h3>
    <dl className="draft-metrics" aria-label="가져온 회차 검산">
      <div><dt>{title} · 입력값</dt><dd>{base===null?"미확인":won(base)}</dd></div>
      <div><dt>회차 예정액 합계</dt><dd>{sum===null?"미확인":won(sum)}</dd></div>
      <div><dt>배분 비율 합계</dt><dd>{ratio===null?"미확인":percent(Number(ratio))+"%"}</dd></div>
      <div className="net"><dt>총액 − 회차 예정액</dt><dd>{difference===null?"계산 보류":won(difference)}</dd></div>
    </dl>
    <p>{!active.length?"검산할 지급 회차가 없습니다.":sum===null?"예정액이 미확인인 회차가 있어 합계와 차액 계산을 보류합니다.":
      difference===BigInt(0) && ratio===BigInt(10000)?"입력 총액과 회차 예정액이 일치하고 배분 비율은 100%입니다.":
      "가져온 회차만 검산합니다. 일부 지급 안내는 전체 계획과 차이가 날 수 있습니다."}
      {draft.payments?.some(p=>p.state==="취소") && " 취소 회차는 제외했습니다."}</p>
  </div>;
}

type ReviewProps = {
  draft:BonusPatch;
  ids:string[];
  edit?:(draft:BonusPatch)=>void;
  remove?:(index:number)=>void;
  add?:()=>void;
};

export function BonusNoticeReview({draft,ids,edit,remove,add}:ReviewProps) {
  // Stable groups keep fields in place as a user fills or clears optional values.
  const [primary]=useState(()=>headers.filter(k=>["kind","performanceYear","status"].includes(k) || present(draft[k])));
  const fields=(keys:HeaderKey[])=><div className="draft-facts">{keys.map(k=>
    <Field key={k} name={k} label={headerLabels[k]} value={draft[k]}
      change={edit && (value=>edit({...draft,[k]:value}))}/>)}</div>;
  const rows=draft.payments??[];
  const optional=headers.filter(k=>!primary.includes(k));
  return <>
    <h3>성과급 기본 정보</h3>
    {fields(edit?primary:headers.filter(k=>present(draft[k]) && draft[k]!=="미확인"))}
    {edit && optional.length>0 && <details className="notice-more">
      <summary>추가 정보 입력</summary>{fields(optional)}
    </details>}
    {(edit || rows.length>0) && <>
      <div className="draft-table-heading"><h3>지급 회차</h3>
        {add && <button type="button" disabled={ids.length>=100} onClick={add}>회차 추가</button>}
      </div>
      {rows.length>0 && <div className="ledger-table-wrap">
        <table className="notice-table" aria-label={edit?"지급 회차 편집":"지급 회차 확인"}>
          <thead><tr><th>회차</th><th>지급 형태</th><th>상태</th><th>예정일</th>
            <th>예정 지급·납입액{edit?" (원)":""}</th><th>배분 비율 (%)</th>{edit && <th>초안에서 제외</th>}
          </tr></thead>
          <tbody>{rows.map((row,index)=>{
            const details=visiblePartFields(row).filter(k=>!columns.includes(k) && (edit || present(row[k])));
            function field(key:PartKey,cell=false){
              const label=cell?(index+1)+"회차 "+partLabels[key]:partLabels[key];
              return <Field key={key} name={key} label={label} value={row[key]} cell={cell}
                change={edit && (value=>edit({...draft,payments:rows.map((p,i)=>i===index?{...p,[key]:value}:p)}))}/>;
            }
            return <Fragment key={ids[index]}>
              <tr className="notice-line"><th scope="row">{index+1}</th>
                {columns.map(key=><td key={key}>{field(key,true)}</td>)}
                {remove && <td><button className="draft-delete" type="button" aria-label={(index+1)+"회차 초안에서 제외"}
                  onClick={()=>remove(index)}><Trash2 size={16} aria-hidden="true"/></button></td>}
              </tr>
              {details.length>0 && <tr><td colSpan={edit?7:6}>
                <details className="notice-more" open={row.state==="지급" || details.some(k=>present(row[k]))}>
                  <summary>{index+1}회차 · {row.form} 상세</summary>
                  <div className="draft-facts">{details.map(k=>field(k))}</div>
                </details>
              </td></tr>}
            </Fragment>;
          })}</tbody>
        </table>
      </div>}
    </>}
    <CheckTotals draft={draft}/>
  </>;
}
