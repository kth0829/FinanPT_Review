import {collection,doc,getDocFromServer,getDocsFromServer,runTransaction,serverTimestamp,type Timestamp} from "firebase/firestore";
import {debtState,entries,prepareBalanceWrite,readBalance,readValuation} from "./balances";
import {balanceSchema,type Balance} from "../finance/balances";
import {debtDocument,describeDebtInfo,debtIssues,debtLabels,detailKeys,type DebtChoice,type DebtDocument,type DebtInfo} from "../finance/debt-import";
import {importId} from "../finance/import-format";
import {financialSnapshot} from "../finance/snapshot";

export async function debtRecords(uid:string){
  const list=entries(uid);
  const [balances,history,state]=await Promise.all([getDocsFromServer(list),
    getDocsFromServer(collection(list.parent!,"valuations")),getDocFromServer(debtState(uid))]);
  const active=balances.docs.map(readBalance).filter(b=>!b.archivedOn);
  return {active,debts:active.filter(b=>b.scope==="debt"),history:history.docs.map(readValuation).filter(h=>h.scope==="debt"),
    none:state.get("none")===true,stamp:state.get("updatedAt") as Timestamp|undefined};
}
export type DebtRecords=Awaited<ReturnType<typeof debtRecords>>;
const version=(v?:Timestamp)=>v?[v.seconds,v.nanoseconds]:null;
export function debtRevision(r:DebtRecords){
  return JSON.stringify([version(r.stamp),r.active.map(a=>[a.id,version(a.updatedAt)]),
    r.history.map(p=>[p.balanceId,p.asOf,version(p.updatedAt)])]);
}
function totals(balances:Balance[],noDebt:boolean,now:Date){
  return financialSnapshot({balances,noDebt,noDebtConfirmedOn:null,transactions:[],payroll:[],bonuses:[]},now).balances;
}
const stale="기존 기록이 변경되었습니다. 자료를 다시 열고 비교하세요.";
export async function previewDebts(uid:string,input:DebtDocument,choices:DebtChoice[],records:DebtRecords){
  if(choices.length!==input.payload.items.length)throw new Error("반영 대상을 확인하세요.");
  const selected=choices.filter(c=>!c.skip);
  const parsed=debtDocument.safeParse({...input,payload:{...input.payload,items:input.payload.items.filter((_,i)=>!choices[i].skip)}});
  if(!parsed.success||!selected.length)throw new Error("반영할 부채의 금액과 날짜, 필수 정보를 확인하세요.");
  const draft=parsed.data;
  const errors=debtIssues(draft,selected,records.debts);
  if(errors.length)throw new Error(errors[0].label);
  const warnings=new Set<string>();
  const plans=[];
  const occurrences=new Map<string,number>();
  const now=new Date();
  for(const [i,r] of draft.payload.items.entries()){
    const old=records.debts.find(a=>a.id===selected[i].target)??null;
    const day=(r.asOf??draft.asOf)!;
    const past=!!old&&day<old.asOf;
    const identity=JSON.stringify([r.institution??"",r.name,r.category,r.openedOn??""]);
    const seq=occurrences.get(identity)??0;
    occurrences.set(identity,seq+1);
    const id=old?.id??await importId("balance","debts/"+identity+"/"+seq);
    if(!old&&records.active.some(d=>d.id===id||(d.scope==="debt"&&d.institution===(r.institution??"")&&d.name===r.name&&d.category===r.category&&r.openedOn&&d.debtInfo?.openedOn===r.openedOn)))throw new Error(r.name+" · 이미 등록된 부채입니다. 기존 기록을 선택하세요.");
    if(!old&&records.history.some(h=>h.balanceId===id))throw new Error(r.name+" · 보관 기록과 겹칩니다. 부채명과 기존 이력을 확인하세요.");
    if(!old&&(records.debts.some(d=>d.name===r.name)||draft.payload.items.some(d=>d!==r&&d.name===r.name)))
      warnings.add(r.name+" · 동명 부채입니다. 서로 다른 계약인지 확인하세요.");
    if(old&&old.name!==r.name)warnings.add(r.name+" → "+old.name+" · 기존 이름을 유지합니다. 같은 계약인지 확인하세요.");
    const point=records.history.find(h=>h.balanceId===id&&h.asOf===day);
    if(old&&records.history.some(h=>h.balanceId===id&&h.asOf>old.asOf))throw new Error("최신 평가 이력을 먼저 확인하세요.");
    const info:DebtInfo={...old?.debtInfo};
    const notes:string[]=[],kept:string[]=[];
    for(const k of detailKeys){
      const a=info[k],b=r[k];
      const show=(v:number|string)=>describeDebtInfo(k,v);
      if(a!=null&&b==null)kept.push(debtLabels[k]+" "+show(a));
      if(b==null||a===b)continue;
      if(past){
        warnings.add(r.name+" · 과거 잔액만 반영합니다. "+debtLabels[k]+" "+show(b)+"은 현재 계약 정보에 덮어쓰지 않습니다.");
        continue;
      }
      Object.assign(info,{[k]:b});
      notes.push(debtLabels[k]+" "+(a==null?"":show(a)+" → ")+show(b));
    }
    const institution=old?.institution||(!past&&r.institution)||"";
    if(old&&institution!==old.institution)notes.push("금융기관 "+institution);
    const value=balanceSchema.parse({scope:"debt",name:old?.name??r.name,institution,category:r.category,
      amount:r.amount,asOf:day,parentId:"",accountName:old?.accountName??"",memo:old?.memo??""});
    const changed=!point||point.amount!==value.amount||notes.length>0;
    const status=!old?"신규 부채":!changed?"변경 없음":!point?"평가 이력 추가":point.amount!==value.amount?"같은 날 잔액 정정":"상세 정보 변경";
    plans.push({id,old,point,value,past,info,notes,kept,status,changed});
  }
  if(new Set(plans.map(p=>p.id)).size!==plans.length)throw new Error("같은 부채에 여러 행을 반영할 수 없습니다.");
  const changes=plans.filter(p=>p.changed);
  const projected=new Map<string,Balance>(records.active.map(a=>[a.id,a]));
  const current=changes.filter(p=>!p.past);
  for(const p of current)projected.set(p.id,{...p.value,id:p.id});
  if(current.length&&records.none)warnings.add("현재 부채를 등록하면 기존 무부채 확인이 해제됩니다. 과거에만 존재한 계약은 신규 등록하지 마세요.");
  const stamp=debtRevision(records);
  return {plans,changed:!!changes.length,warnings:[...warnings],before:totals(records.active,records.none,now),
    after:totals([...projected.values()],records.none&&!current.length,now),
    save:async()=>{
      if(!changes.length)throw new Error("변경할 항목이 없습니다.");
      if(stamp!==debtRevision(await debtRecords(uid)))throw new Error(stale);
      const list=entries(uid);
      await runTransaction(list.firestore,async tx=>{
        const state=await tx.get(debtState(uid));
        if(state.exists()!==!!records.stamp||records.stamp&&!records.stamp.isEqual(state.get("updatedAt")))throw new Error(stale);
        await Promise.all(records.active.filter(a=>!changes.some(p=>p.id===a.id)).map(async row=>{
          const live=await tx.get(doc(list,row.id));
          if(!live.exists()||!row.updatedAt.isEqual(live.get("updatedAt")))throw new Error(stale);
        }));
        const writes=await Promise.all(changes.map(p=>prepareBalanceWrite(tx,uid,p.id,p.old,p.value,
          {expected:p.point?.updatedAt??null,scope:"debt",parentId:""},
          {newParents:new Set(),debtStateHandled:true,debtInfo:Object.keys(p.info).length?p.info:undefined})));
        for(const apply of writes)apply();
        if(current.length)tx.set(debtState(uid),{none:false,updatedAt:serverTimestamp()});
      });
    }};
}
