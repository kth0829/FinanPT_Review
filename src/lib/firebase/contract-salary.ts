import {collection,doc,getDocFromServer,getDocsFromServer,runTransaction,serverTimestamp,Timestamp,type QueryDocumentSnapshot} from "firebase/firestore";
import {contractSchema,planContract,type Contract} from "../finance/contract-salary";
import {getFirebaseClient} from "./client";

function refs(uid:string){
  const {auth,db}=getFirebaseClient();
  if(auth.currentUser?.uid!==uid)throw new Error("로그인 상태를 확인하세요.");
  const root=doc(db,"users",uid);
  return {db,list:collection(root,"salaryContracts"),revision:doc(root,"financeSettings","salaryRevision")};
}
export function readContract(row:QueryDocumentSnapshot){
  const {createdAt,updatedAt,...fields}=row.data();
  if(!(createdAt instanceof Timestamp)||!(updatedAt instanceof Timestamp)||fields.startOn!==row.id)
    throw new Error("계약연봉 기록을 확인하세요.");
  return contractSchema.parse(fields);
}
const stale="계약연봉 이력이 변경됐습니다. 화면을 다시 열고 비교하세요.";
function same(a:Timestamp|null,b:Timestamp|null){
  return a===null?b===null:b!==null&&a.isEqual(b);
}
export async function salaryBook(uid:string){
  const {revision,list}=refs(uid);
  const version=async()=>((await getDocFromServer(revision)).get("updatedAt")??null) as Timestamp|null;
  const stamp=await version();
  const rows=await getDocsFromServer(list);
  if(!same(stamp,await version())||rows.metadata.hasPendingWrites)throw new Error(stale);
  return {uid,stamp,records:rows.docs.map(readContract)};
}
export type SalaryBook=Awaited<ReturnType<typeof salaryBook>>;
export type SalaryAction={mode:"new"|"edit"|"import"|"delete";input:Contract|null;original?:string};
export function previewSalary(book:SalaryBook,action:SalaryAction){
  return planContract(book.records,action.input,action.mode,action.original);
}
export async function commitSalary(uid:string,book:SalaryBook,action:SalaryAction,approved:boolean){
  if(!approved||book.uid!==uid)throw new Error("변경 내역을 확인하고 승인하세요.");
  const {db,revision,list}=refs(uid);
  const {old,value,changed}=previewSalary(book,action);
  if(!changed)throw new Error("변경 사항이 없습니다.");
  await runTransaction(db,async tx=>{
    const stamp=(await tx.get(revision)).get("updatedAt")??null;
    if(!same(book.stamp,stamp))throw new Error(stale);
    const previous=old?await tx.get(doc(list,old.startOn)):null;
    if(previous&&!previous.exists())throw new Error(stale);
    const sameDay=old&&old.startOn===value?.startOn;
    if(value&&!sameDay&&(await tx.get(doc(list,value.startOn))).exists())throw new Error(stale);
    if(previous&&!sameDay)tx.delete(previous.ref);
    if(value)tx.set(doc(list,value.startOn),{...value,
      createdAt:sameDay?previous!.get("createdAt"):serverTimestamp(),updatedAt:serverTimestamp()});
    tx.set(revision,{updatedAt:serverTimestamp()});
  });
}
