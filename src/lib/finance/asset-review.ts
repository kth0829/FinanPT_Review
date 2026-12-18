import {assetChecks,assetLine,isComponent,type AssetDocument,type AssetLine} from "./asset-import";
import {type AssetInfo} from "./asset-fields";
import {type Balance} from "./balances";
import {calendarDay} from "./valuation-history";
import {z} from "zod";

type RecordAsset=Balance & {assetInfo?:AssetInfo};
export type Choice={target:string; parent:string; skip:boolean};
export type Choices=Record<string,Choice>;

export function compatible(row:AssetLine,b:RecordAsset){
  return b.scope===(isComponent(row)?"holding":"account") && (!b.assetInfo||b.assetInfo.kind===row.kind);
}

export function possibleMatch(r:AssetLine,b:RecordAsset){
  return [b.name,b.accountName].some(n=>n && (n===r.name||n===r.accountName)) ||
    !!(r.code && r.code===b.assetInfo?.code);
}

function exact(r:AssetLine,b:RecordAsset,identifiedParent:boolean){
  return compatible(r,b) && b.assetInfo?.kind===r.kind && (r.institution?b.institution===r.institution:identifiedParent) &&
    b.name===r.name && (!r.category||b.category===r.category) && (!r.accountName||r.accountName===b.accountName) &&
    (!r.group||!b.assetInfo.group||r.group===b.assetInfo.group) &&
    (["code","market","currency"] as const).every(k=>!r[k]||!b.assetInfo?.[k]||r[k]===b.assetInfo[k]);
}

export function proposedChoices(rows:AssetLine[],existing:RecordAsset[]):Choices{
  const choices:Choices={};
  // Resolve accounts first, independently of statement order. A local ref never identifies a stored asset.
  for(const row of [...rows].sort((a,b)=>Number(isComponent(a))-Number(isComponent(b)))){
    const possible=existing.filter(e=>possibleMatch(row,e));
    const parent=row.includedIn?choices[row.includedIn]?.target:undefined;
    const identified=!!parent && parent!=="new";
    const pool=identified?possible.filter(b=>b.parentId===parent):possible;
    const duplicate=rows.some(r=>r!==row && r.kind===row.kind &&
      (r.name===row.name||!!(r.code&&r.code===row.code)) &&
      !(identified&&r.includedIn&&choices[r.includedIn]?.target && choices[r.includedIn].target!==parent));
    const match=pool.length===1 && exact(row,pool[0],identified) && !duplicate?pool[0]:undefined;
    const target=match?match.id:!possible.length&&!duplicate&&row.institution&&row.amount!==0?"new":"";
    choices[row.ref]={target,parent:row.includedIn && !(match&&!match.parentId)?"row:"+row.includedIn:"",skip:row.amount===0&&!possible.length};
  }
  const assigned=Object.values(choices).map(c=>c.target);
  for(const c of Object.values(choices))if(c.target!=="new"&&assigned.filter(id=>id===c.target).length>1)c.target="";
  return choices;
}

export function rowsForChecks(items:AssetLine[],choices:Choices,existing:RecordAsset[]){
  const selected=items.filter(r=>!choices[r.ref]?.skip);
  return selected.map(r=>{
    const choice=choices[r.ref];
    if(!choice||!isComponent(r))return {...r,includedIn:undefined};
    const parent=choice.parent||existing.find(a=>a.id===choice.target)?.parentId;
    const includedIn=parent?.startsWith("row:")?parent.slice(4):
      parent?selected.find(a=>a.kind==="total" && choices[a.ref]?.target===parent)?.ref:undefined;
    return {...r,includedIn};
  });
}

export function validParent(b:RecordAsset){
  return b.scope==="account" && b.assetInfo?.kind==="total";
}

export function relationshipError(r:AssetLine,rows:AssetLine[],choices:Choices,existing:RecordAsset[]){
  if(!isComponent(r))return;
  const {target,parent}=choices[r.ref];
  const old=existing.find(a=>a.id===target);
  const prior=old?.parentId;
  const total=parent.startsWith("row:")?rows.find(p=>p.ref===parent.slice(4)&&p.kind==="total"&&!choices[p.ref].skip):undefined;
  const parentTarget=total?choices[total.ref].target:parent;
  if(prior && !existing.some(a=>a.id===prior && a.scope==="account" && a.assetInfo?.kind!=="balance"))
    return "기존 연결 계좌를 자산 관리에서 확인";
  if(!parent){
    if(!old)return "포함 관계 미설정";
    if(!prior && rows.find(p=>p.ref===r.ref)?.includedIn)return "새 포함 관계 확인";
    if(!prior && rows.some(p=>p.kind==="total"&&!choices[p.ref].skip&&choices[p.ref].target==="new"&&
      (!r.institution||!p.institution||p.institution===r.institution)))return "신규 전체액과 중복 확인";
    return;
  }
  if(prior && parentTarget!==prior)return "기존 포함 관계 충돌";
  if(total && parentTarget && (parentTarget==="new"||existing.some(a=>a.id===parentTarget&&compatible(total,a))))return;
  if(parent==="independent")return;
  if(!existing.some(a=>a.id===parent && validParent(a)))return "포함 계좌 확인";
}

export type Issue={label:string;ref:string;field:string};
export type InvalidEdits=Record<string,string>;
export function reviewIssues(draft:AssetDocument,choices:Choices,existing:RecordAsset[],invalid:InvalidEdits={}){
  const rows=rowsForChecks(draft.payload.items,choices,existing);
  const issues:Issue[]=[];
  const today=calendarDay(new Date());
  const day=z.iso.date();
  function issue(label:string,ref:string,field:string){
    if(!issues.some(i=>i.ref===ref&&i.field===field))issues.push({label,ref,field});
  }
  for(const r of rows){
    const c=choices[r.ref],old=existing.find(a=>a.id===c?.target);
    const add=(label:string,k:string)=>issue(label,r.ref,k);
    const when=r.asOf??draft.asOf;
    if(invalid[r.ref+":asOf"])add("유효한 기준일 필요","asOf");
    if(!when||!day.safeParse(when).success||when>today)
      issue(!when?"평가 기준일 확인 필요":"유효한 기준일 필요",r.asOf?r.ref:"","asOf");
    if(!c?.target||c.target!=="new"&&(!old||!compatible(r,old)))add("기존 기록 대응 미완료","target");
    else if(old&&rows.some(x=>x!==r&&choices[x.ref]?.target===old.id))add("중복 대응","target");
    if(old && r.kind==="balance" && existing.some(a=>a.parentId===old.id))add("연결 계좌 전체액 확인","target");
    const category=r.category??old?.category;
    if(!category||r.view==="pensions"&&r.kind!=="holding"&&category!=="연금")add("자산 유형 확인","category");
    if(c){
      const problem=relationshipError(r,draft.payload.items,choices,existing);
      if(problem)add(problem,"parent");
    }
    for(const k of ["amount","profit","purchase"])if(invalid[r.ref+":"+k]!=null)add("금액 입력 오류",k);
    if(r.amount==null)add("평가액 미확인","amount");
    const result=assetLine.safeParse(r);
    if(!result.success)for(const e of result.error.issues){
      const k=String(e.path[0]);
      add(["amount","profit","purchase"].includes(k)?"금액 입력 오류":
          k==="institution"?"금융기관 확인":k==="name"?"자산명 확인":"상세 정보 확인",k);
    }
    const currency=r.currency||old?.assetInfo?.currency;
    if((r.foreignAmount!=null && (!currency||currency==="KRW"||!!(old&&when&&when<old.asOf&&!old.assetInfo?.currency))) ||
       (r.currency && old?.assetInfo?.currency && r.currency!==old.assetInfo.currency))add("원래 통화 확인","currency");
    const start=r.openedOn||old?.assetInfo?.openedOn,end=r.maturesOn||old?.assetInfo?.maturesOn;
    if(start&&end&&start>end)add("가입일·만기일 확인","maturesOn");
  }
  assetChecks(draft,rows).forEach((m,i)=>{if(m.mismatch)issue("전체 목록 검산 오류","","check"+i);});
  return issues;
}
