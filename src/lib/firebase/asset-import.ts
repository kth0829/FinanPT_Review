import {collection,doc,getDocsFromServer,runTransaction} from "firebase/firestore";
import {entries,prepareBalanceWrite,readBalance,readValuation,type Entry,type StoredValuation} from "./balances";
import {assetChecks,assetDocument,isComponent,type AssetDocument} from "../finance/asset-import";
import {assetInfoSchema,assetKinds,detailLabels,figuresSchema} from "../finance/asset-fields";
import {balanceSchema,won} from "../finance/balances";
import {calendarDay} from "../finance/valuation-history";
import {importId} from "../finance/import-format";

import {compatible,relationshipError,rowsForChecks,type Choices} from "../finance/asset-review";

export type AssetRecords={assets:Entry[];history:StoredValuation[]};
export {compatible,proposedChoices,rowsForChecks,type Choice,type Choices} from "../finance/asset-review";
export async function assetRecords(uid:string):Promise<AssetRecords>{
  const list=entries(uid);
  const [assets,history]=await Promise.all([getDocsFromServer(list),getDocsFromServer(collection(list.parent!,"valuations"))]);
  return {assets:assets.docs.map(readBalance).filter(a=>!a.archivedOn&&a.scope!=="debt"),
    history:history.docs.map(readValuation).filter(p=>p.scope!=="debt")};
}
export const entryLabel=(a:Entry)=>[a.institution,a.name,a.accountName,a.category,a.asOf,won(a.amount)].filter(Boolean).join(" · ");
const version=(r:Entry|StoredValuation)=>[r.updatedAt.seconds,r.updatedAt.nanoseconds];
const signature=({assets,history}:AssetRecords)=>JSON.stringify([
  assets.map(e=>[e.id,version(e)]),history.map(p=>[p.balanceId,p.asOf,version(p)])]);
const defined=<T extends object>(data:T)=>Object.fromEntries(Object.entries(data).filter(([,v])=>v!==undefined));

export async function previewAssets(uid:string,input:AssetDocument,choices:Choices,records:AssetRecords){
  const parsed=assetDocument.safeParse({...input,payload:{...input.payload,items:input.payload.items.filter(r=>!choices[r.ref]?.skip)}});
  if(!parsed.success)throw new Error("항목명과 원화 정수, 날짜, 소수 형식 및 개인정보 포함 여부를 확인하세요.");
  const draft=parsed.data, {assets,history}=records;
  const rows=rowsForChecks(draft.payload.items,choices,assets);
  if(!rows.length)throw new Error("저장할 개별 자산을 선택하세요. 소계는 검산용입니다.");
  if(new Set(rows.map(r=>r.ref)).size!==rows.length)throw new Error("자료 안의 항목 기호를 확인하세요.");
  if(assetChecks(draft,rows).some(check=>check.mismatch))throw new Error("전체로 표시한 목록의 원문 합계와 선택한 행이 다릅니다. 금액이나 자료 범위를 확인하세요.");
  const today=calendarDay(new Date());
  const ids=new Map<string,string>();
  const warnings=new Set<string>();
  const occurrences=new Map<string,number>();
  for(const r of [...rows].sort((a,b)=>Number(isComponent(a))-Number(isComponent(b)))){
    const choice=choices[r.ref];
    if(!choice?.target)throw new Error(r.name+" · 기존 기록 또는 신규 등록을 선택하세요.");
    const old=assets.find(a=>a.id===choice.target);
    if(choice.target!=="new" && (!old||!compatible(r,old)))throw new Error(r.name+" · 평가 구분이 다른 기록을 덮어쓸 수 없습니다.");
    const conflict=relationshipError(r,draft.payload.items,choices,assets);
    if(conflict)throw new Error(r.name+" · "+conflict);
    // A document-local ref is not a durable identity. Keep a deterministic
    // collision guard for concurrent first imports, including same-name rows.
    const container=choice.parent.startsWith("row:")?ids.get(choice.parent.slice(4)):choice.parent;
    const key=JSON.stringify([r.kind,r.institution,r.name,r.accountName,r.market,r.code,container]);
    const occurrence=occurrences.get(key)??0;
    occurrences.set(key,occurrence+1);
    const id=old?.id??await importId("balance","assets/"+key+"/"+occurrence);
    if(!old&&assets.some(a=>a.id===id))throw new Error(r.name+" · 이 자료로 생성된 기록이 있습니다. 기존 기록을 확인하세요.");
    if([...ids.values()].includes(id))throw new Error("여러 행이 한 기록에 대응합니다. 중복 노출은 제외하고 별도 자산은 구분하세요.");
    ids.set(r.ref,id);
    if(!old && (assets.some(a=>a.name===r.name)||rows.some(other=>other!==r&&other.name===r.name)))
      warnings.add(r.name+" · 동명 항목이 있습니다. 다른 계좌 또는 별개 보유분인지 확인하세요.");
  }
  const plans=rows.map(r=>{
    const id=ids.get(r.ref)!;
    const old=assets.find(e=>e.id===id)??null;
    const day=r.asOf??draft.asOf;
    if(!day||day>today)throw new Error(r.name+" · 기준일을 확인하세요. 미래 평가는 가져올 수 없습니다.");
    if(r.amount==null)throw new Error(r.name+" · 미확인 평가액을 입력하거나 제외하세요.");
    const past=!!old && day<old.asOf;
    const timeline=history.filter(p=>p.balanceId===id).sort((a,b)=>b.asOf.localeCompare(a.asOf));
    const point=timeline.find(p=>p.asOf===day);
    const basis=past?(timeline.find(p=>p.asOf<=day)??timeline.at(-1)??old):old;
    const route=choices[r.ref].parent;
    let parentId="";
    if(isComponent(r)){
      if(!route && !old)throw new Error(r.name+" · 다른 계좌에 포함되는지 확인하세요. 독립 합산은 중복되지 않을 때만 선택하세요.");
      const parentRow=route.startsWith("row:")?rows.find(p=>p.ref===route.slice(4)&&p.kind==="total"):undefined;
      if(route.startsWith("row:")&&!parentRow)throw new Error(r.name+" · 포함 계좌가 제외됐거나 전체 평가액이 아닙니다.");
      parentId=parentRow?ids.get(parentRow.ref)!:route==="independent"?"":route||basis?.parentId||"";
      if(parentId&&!parentRow&&!assets.some(a=>a.id===parentId&&a.scope==="account"&&a.assetInfo?.kind!=="balance"))
        throw new Error(r.name+" · 연결 계좌 전체액을 확인하세요.");
      if(basis?.parentId && parentId!==basis.parentId || past && parentId!==basis?.parentId)
        throw new Error(r.name+" · 기존 포함 관계를 바꾸려면 자산 관리에서 확인하세요.");
      if(parentId){
        const parent=assets.find(e=>e.id===parentId);
        const parentDay=parentRow?(parentRow.asOf??draft.asOf):parent?.asOf;
        if(parentDay!==day)warnings.add(r.name+" · 계좌 전체와 평가일이 다릅니다. 합산에는 계좌 전체액을 사용합니다.");
      }
      if(!parentId)warnings.add("독립 합산하는 현금·상품이 계좌 전체 평가액과 겹치지 않는지 확인하세요.");
    }
    if(r.kind==="balance" && old && assets.some(a=>a.parentId===old.id))
      throw new Error(r.name+" · 보유 상품이 연결된 계좌입니다. 계좌 전체 평가액을 확인하세요.");
    if(r.kind==="total")warnings.add("전체 평가액에 이미 포함된 별도 현금·상품은 연결 여부를 확인하세요. 미제공 자산은 그대로 남습니다.");
    const category=r.category??old?.category;
    if(!category || (r.view==="pensions"&&r.kind!=="holding"&&category!=="연금"))
      throw new Error(r.name+" · 자산 유형을 확인하세요. 연금 계좌·잔액은 연금으로 지정하세요.");
    if(past && basis?.scope!==(isComponent(r)?"holding":"account"))throw new Error(r.name+" · 과거 평가 구분이 다릅니다.");
    const info=assetInfoSchema.parse({...old?.assetInfo,...defined(assetInfoSchema.strip().parse(r))});
    const figures=figuresSchema.parse({...point?.figures,...defined(figuresSchema.strip().parse(r))});
    if(old?.assetInfo?.currency && r.currency && old.assetInfo.currency!==r.currency)
      throw new Error(r.name+" · 기존 통화와 다릅니다. 다른 상품이거나 원문 통화를 잘못 읽었는지 확인하세요.");
    if(past && figures.foreignAmount!=null && !old.assetInfo?.currency)
      throw new Error(r.name+" · 과거 외화 평가액은 현재 기록의 통화를 먼저 확인하세요.");
    if(info.openedOn && info.maturesOn && info.openedOn>info.maturesOn)throw new Error(r.name+" · 가입일과 만기일을 확인하세요.");
    if(figures.foreignAmount!=null && (!info.currency||info.currency==="KRW"))throw new Error(r.name+" · 외화 평가액의 통화를 확인하세요.");
    const value=balanceSchema.parse({name:old?.name??r.name,scope:isComponent(r)?"holding":"account",
      category:past?old.category:category,asOf:day,amount:r.amount,parentId,memo:old?.memo??"",
      institution:old?.institution||r.institution||"",accountName:old?.accountName||r.accountName||""});
    if(old && (old.name!==r.name || (old.institution && r.institution && old.institution!==r.institution)
      || (old.accountName&&r.accountName&&old.accountName!==r.accountName)))
      warnings.add(r.name+" · 선택한 기존 이름과 기관을 유지합니다. 같은 자산인지 확인하세요.");
    if(past)warnings.add("과거 기준일은 해당 날짜의 평가 정보만 반영합니다. 현재 상품 정보와 최신 금액은 유지합니다.");
    const prev=point?.amount??old?.amount;
    const notes:string[]=[],kept:string[]=[];
    const compare=(label:string,a:unknown,b:unknown,provided:boolean)=>{
      if(b==null||b==="")return;
      if(a!==b)notes.push(label+" "+(a==null||a===""?"":String(a)+" → ")+String(b));
      else if(!provided)kept.push(label+" "+String(b));
    };
    if(!past){
      if(old&&!old.assetInfo)notes.push("평가 구분 확인 · "+assetKinds[r.kind]);
      if(old)compare("유형",old.category,value.category,!!r.category);
      compare("금융기관",old?.institution,value.institution,!!r.institution);
      compare("계좌명",old?.accountName,value.accountName,!!r.accountName);
    }
    for(const key of Object.keys(detailLabels) as (keyof typeof detailLabels)[]){
      const dynamic=key in figuresSchema.shape;
      if(past&&!dynamic)continue;
      const prior=timeline.find(x=>x.asOf<=day && x.figures?.[key as keyof typeof figures]!=null);
      const before=dynamic?prior?.figures:old?.assetInfo;
      const after=dynamic?figures:info;
      const a=before&&Reflect.get(before,key),b=Reflect.get(after,key);
      const fmt=(v:unknown)=>typeof v==="number"?won(v):v;
      compare(detailLabels[key],fmt(a),fmt(b),r[key]!=null);
      if(dynamic&&a!=null&&b==null)kept.push(detailLabels[key]+" "+fmt(a)+" ("+prior?.asOf+" 기록)");
    }
    const parentName=parentId?(assets.find(a=>a.id===parentId)?.name??rows.find(t=>ids.get(t.ref)===parentId)?.name):undefined;
    if(old && parentName && parentId!==basis?.parentId)notes.push(parentName+" 전체액에 포함");
    const changed=!old||!point||point.amount!==value.amount||notes.length>0||
      JSON.stringify(point.figures??{})!==JSON.stringify(figures)||(!past && !old.assetInfo);
    const status=!old?(r.kind==="holding"?"신규 보유 자산":"신규 계좌"+(r.kind==="cash"?" 내 현금":"")):
      !changed?"변경 없음":!point?"평가 이력 추가":prev!==r.amount?"같은 날 평가 수정":"상세 정보 변경";
    return {id,old,value,day,info,figures,point,changed,status,notes,kept,parentName,
      kind:assetKinds[r.kind],prev,previousDay:point?.asOf??old?.asOf};
  });
  const changes=plans.filter(p=>p.changed);
  const newParents=new Set(plans.filter(p=>!p.old&&p.info.kind==="total").map(p=>p.id));
  // An omitted position stays in the book. Flag possible overlaps without guessing
  // ownership or silently relinking existing balances.
  const omitted=assets.filter(a=>a.scope==="holding"&&!a.parentId&&!plans.some(p=>p.id===a.id));
  const overlaps=omitted.filter(a=>plans.some(p=>newParents.has(p.id)&&
    (!p.value.institution||!a.institution||a.institution===p.value.institution)));
  const stamp=signature(records);
  return {plans,overlaps,warnings:[...warnings],changed:changes.length>0,save:async()=>{
    if(!changes.length)throw new Error("변경할 항목이 없습니다.");
    if(stamp!==signature(await assetRecords(uid)))throw new Error("기존 기록이 변경되었습니다. 다시 비교하세요.");
    const list=entries(uid);
    await runTransaction(list.firestore,async tx=>{
      // Protect even unchanged matched rows and existing parents between comparison and commit.
      for(const entry of assets.filter(a=>plans.some(p=>p.value.parentId===a.id||(!p.changed&&p.id===a.id)))){
        const current=await tx.get(doc(list,entry.id));
        if(!current.exists()||!entry.updatedAt.isEqual(current.data().updatedAt))throw new Error("기존 기록이 변경되었습니다. 다시 비교하세요.");
      }
      const writes=await Promise.all(changes.map(p=>prepareBalanceWrite(tx,uid,p.id,p.old,p.value,
        {expected:p.point?.updatedAt??null,scope:p.value.scope,parentId:p.value.parentId},
        {assetInfo:p.info,figures:Object.keys(p.figures).length?p.figures:undefined,newParents})));
      for(const write of writes)write();
    });
  }};
}
