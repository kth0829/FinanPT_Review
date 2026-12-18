import {collection,doc,runTransaction,serverTimestamp,Timestamp,type QueryDocumentSnapshot} from "firebase/firestore";
import {presets,scenarioSchema,scenarioItem,type Scenario,type ScenarioItem} from "../finance/simulation";
import {getFirebaseClient} from "./client";

export type SavedScenario = Scenario & {updatedAt:Timestamp};
export function readScenarios(docs:QueryDocumentSnapshot[]):SavedScenario[] {
  const rows=new Map(docs.map(d=>[d.id,d.data()]));
  const result:SavedScenario[]=[];
  for(const preset of presets){
    const head=rows.get(preset);
    if(!head) continue;
    if(!(head.schemaVersion===1 && head.shortagePolicy===undefined || head.schemaVersion===2 && ["defer","partial"].includes(head.shortagePolicy)) ||
      head.recordType!=="header" || head.preset!==preset || !(head.updatedAt instanceof Timestamp) ||
      !Number.isInteger(head.itemCount) || head.itemCount<0 || head.itemCount>100) throw new Error("시나리오 형식을 확인하세요.");
    rows.delete(preset);
    const items:ScenarioItem[]=[];
    for(let index=0;index<head.itemCount;index++){
      const id=preset+"_"+index,row=rows.get(id);
      if(!row || row.index!==index || row.preset!==preset || row.recordType!=="item") throw new Error("시나리오 세부 가정 누락");
      items.push(scenarioItem.parse(row.item)); rows.delete(id);
    }
    result.push({...scenarioSchema.parse({...head,items}),updatedAt:head.updatedAt});
  }
  if(rows.size) throw new Error("시나리오 가정 구성이 일치하지 않습니다.");
  return result;
}
export async function saveScenario(uid:string, draft:Scenario, expected:Timestamp|null) {
  const {items,...header}=scenarioSchema.parse(draft);
  const {auth,db}=getFirebaseClient();
  if(auth.currentUser?.uid!==uid) throw new Error("로그인을 확인하세요.");
  const list=collection(db,"users",uid,"scenarios"),ref=doc(list,header.preset);
  await runTransaction(db,async tx=>{
    const old=await tx.get(ref);
    if(old.exists() ? !expected?.isEqual(old.get("updatedAt")) : expected!==null) throw new Error("다른 창에서 시나리오가 변경되었습니다. 다시 조회하세요.");
    const count=old.exists()?old.get("itemCount"):0;
    tx.set(ref,{...header,recordType:"header",schemaVersion:2,itemCount:items.length,previousUpdatedAt:expected,
      createdAt:old.exists()?old.get("createdAt"):serverTimestamp(),updatedAt:serverTimestamp()});
    items.forEach((item,index)=>tx.set(doc(list,header.preset+"_"+index),{recordType:"item",preset:header.preset,index,item,updatedAt:serverTimestamp()}));
    for(let i=items.length;i<count;i++) tx.delete(doc(list,header.preset+"_"+i));
  });
}
