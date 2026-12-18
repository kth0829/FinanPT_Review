import {useState} from "react";
import {maxImportBytes} from "@/lib/finance/import-json";
import {calendarDay} from "@/lib/finance/valuation-history";
import {readWonEdit} from "@/lib/finance/balances";
import {MoneyInput} from "./payroll-draft-review";

export type StatementProps={uid:string;onEdit:()=>void;busy:boolean;run:(task:()=>Promise<void>)=>Promise<void>;cancel:()=>void};
export function Money({label,value,signed=false,set,bad}:{label:string;value?:number|null;signed?:boolean;bad?:string;set:(value:number|undefined,error?:string)=>void}){
  const [raw,change]=useState(bad??(value==null?"":String(value)));
  return <>
    <MoneyInput signed={signed} label={label} plainOnFocus value={raw} invalid={bad!=null} onChange={v=>{
      const text=v??"";
      change(text);
      const n=readWonEdit(text,signed);
      if(n==="invalid")set(undefined,text);
      else set(n);
    }}/>
    {bad!=null&&<small className="asset-error">{signed?"부호 있는 원화 정수":"0 이상 원화 정수"} · 최대 16자리 안전 범위</small>}
  </>;
}

export function StatementDay({asOf,change,missingDate}:{asOf?:string|null;change:(value:string|null)=>void;missingDate:boolean}){
  return <>
        <label>공통 평가 기준일<input type="date" data-day="" max={calendarDay(new Date())} value={asOf??""} onChange={e=>change(e.target.value||null)}/></label>
        <button type="button" onClick={()=>change(calendarDay(new Date()))}>오늘</button>
        {missingDate?<strong>비교 전 평가 기준일을 지정하세요.</strong>:<span>개별 날짜 우선 · 캡처일과 동기화 시점은 다를 수 있습니다.</span>}
  </>;
}

export function StatementInput({busy,run,open,raw,setRaw,title,makePrompt,description}:Pick<StatementProps,"busy"|"run">&{
  open:()=>Promise<void>;raw:string;setRaw:(text:string)=>void;title:string;makePrompt:()=>string;description:string
}){
  const [prompt,setPrompt]=useState(""),[notice,setNotice]=useState("");
  return <fieldset disabled={busy}>
      <p>{description} 이미지는 받지 않으며 외부 AI에 자동 전송하지 않습니다.</p>
      <button onClick={async()=>{
        const text=makePrompt();setPrompt(text);
        try{await navigator.clipboard.writeText(text);setNotice("추출 지침을 복사했습니다.");}catch{setNotice("아래 지침을 직접 복사하세요.");}
      }}>{title} 추출 지침 복사</button>
      {prompt&&<details open><summary>{notice}</summary><textarea readOnly value={prompt}/></details>}
      <label>Markdown 또는 JSON 파일<input type="file" accept=".md,.markdown,.json" onChange={e=>{
        const file=e.target.files?.[0];e.target.value="";
        if(file)void run(async()=>{
          if(file.size>maxImportBytes)throw new Error("1 MiB 이하 파일을 사용하세요.");
          setRaw(new TextDecoder("utf-8",{fatal:true}).decode(await file.arrayBuffer()));
        });
      }}/></label>
      <label>외부 AI 추출 결과<textarea rows={6} value={raw} onChange={e=>setRaw(e.target.value)}/></label>
      <button disabled={!raw.trim()} onClick={()=>void run(open)}>검토 초안 열기</button>
    </fieldset>;
}
