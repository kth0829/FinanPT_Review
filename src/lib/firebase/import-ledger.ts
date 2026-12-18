import { balanceSchema, type BalanceInput } from "../finance/balances";
import { bonusSchema } from "../finance/bonuses";
import { goalSchema } from "../finance/goals";
import { aggregateSavingsLabel } from "../finance/financial-data-import";
import { payrollSchema, payrollTotals } from "../finance/payroll";
import { comparePayroll, hasChange, type ComparisonItem } from "../finance/payroll-comparison";
import { importId, kindLabels, rowSchema, type ImportRow } from "../finance/import-format";
import { readFinancialLedgers } from "./snapshot";
import { writeBalance } from "./balances";
import { loadPayroll, writePayroll } from "./payroll";
import { writeBonus } from "./bonuses";
import { saveGoal } from "./goals";

type Status = "신규 등록"|"기존 항목 수정"|"변경 없음"|"중복"|"충돌"|"확인 필요";
type PreviewOptions = { payrollStatement?:boolean; distinctStatement?:boolean };
type Data = Record<string,unknown>;
export type PreviewRow = {
  index:number; label:string; key:string; status:Status; message:string;
  possibleDuplicate?:boolean; target?:string; parent?:string; before?:Data; after?:Data; totals?:string;
  payrollComparison?:ComparisonItem[];
  candidates?:{id:string;label:string}[]; save?:()=>Promise<unknown>;
};
const schemas={balance:balanceSchema,payroll:payrollSchema,bonus:bonusSchema,goal:goalSchema};
const defaults={
  balance:{memo:"",accountName:"",institution:"",parentId:""},
  payroll:{paidOn:null,memo:"",taxYear:null,incomeId:"",deposit:null},
  bonus:{memo:"",taxYear:null,plannedOn:null,estimated:null,confirmed:null,payments:[]},
  goal:{memo:"",amount:null,targetOn:null},
};
function identity(type:ImportRow["type"],data:Data) {
  switch(type){
    case "balance":return [data.scope,data.name];
    case "payroll":return [data.period,data.scheduledOn??data.paidOn];
    case "bonus":return [data.performanceYear,data.kind];
    case "goal":return [data.type,data.name];
  }
}
// A statement can have both a scheduled day and a subsequently confirmed bank day.
function identities(type:ImportRow["type"],data:Data):string[]{
  if(type==="payroll"){
    const dates=[...new Set([data.paidOn,data.scheduledOn].filter(day=>typeof day==="string"))];
    return dates.map(day=>JSON.stringify([data.period,day]));
  }
  return [JSON.stringify(identity(type,data))];
}
const printable=(e:unknown)=>e instanceof Error?e.message:"자료를 확인할 수 없습니다.";
type Ledgers = Awaited<ReturnType<typeof readFinancialLedgers>>;
type Collections = {
  balance:Ledgers["ledger"]["balances"]; payroll:Ledgers["ledger"]["payroll"];
  bonus:Ledgers["ledger"]["bonuses"]; goal:Ledgers["goals"];
};
function buildRow(input:ImportRow,id:string,collections:Collections,uid:string,row:PreviewRow,options:PreviewOptions={}):PreviewRow {
  const {type,data,action}=input;
  const rows=collections[type];
  const old=rows.find(v=>v.id===id);
  const schema=schemas[type];
  const previous=old && schema.parse(old);
  row.target=id;
  row.before=previous;
  const active=rows.filter(r=>!("archivedOn" in r && r.archivedOn) && !("archived" in r && r.archived));
  const describe=(r:typeof rows[number],index:number)=>{
    const fields=[...identity(type,r)];
    if("institution" in r)fields.push(r.institution,r.accountName,r.asOf,r.amount+"원");
    if("amount" in r && "targetOn" in r)fields.push(r.targetOn,r.amount===null?"미확인":r.amount+"원");
    if(type==="payroll" && "lines" in r)return {id:r.id,label:[...fields,"세전 "+payrollTotals(r.lines).earnings.toLocaleString("ko-KR")+"원","명세 "+(index+1)].join(" · ")};
    if(type==="bonus" && "payments" in r){
      const amount=r.confirmed??r.estimated;
      return {id:r.id,label:[...fields,r.status,r.form,amount==null?"금액 미확인":amount.toLocaleString("ko-KR")+"원","기록 "+(index+1)].join(" · ")};
    }
    return {id:r.id,label:[...fields.filter(Boolean),r.id].join(" · ")};
  };
  if(old && (("archived" in old && old.archived) || ("archivedOn" in old && old.archivedOn))){
    row.status="충돌";row.message="보관된 항목입니다.";return row;
  }
  if(!old && action==="update"){
    row.status="충돌";row.message="수정할 기록을 지정하세요.";row.candidates=active.map(describe);return row;
  }
  const merged:Data={...(previous??defaults[type]),...data};
  if(options.payrollStatement && type==="payroll" && previous && "taxReferences" in previous && data.taxReferences){
    merged.taxReferences={...previous.taxReferences,...(data.taxReferences as Record<string,number>)};
  }
  if(options.payrollStatement && previous && "statement" in previous && previous.statement?.asOf && data.statement){
    const statement=data.statement as {asOf:string|null};
    if(statement.asOf===null)merged.statement={...statement,asOf:previous.statement.asOf};
  }
  if(options.payrollStatement && previous && "lines" in previous){
    const incoming=payrollSchema.shape.lines.safeParse(data.lines);
    if(incoming.success){
      const detail=previous.lines.filter(l=>l.group==="separate");
      const next=incoming.data.filter(l=>l.group==="separate");
      if(detail.some(l=>l.label!==aggregateSavingsLabel) && (!next.length || (next.length===1 && next[0].label===aggregateSavingsLabel))){
        if(!next.length || payrollTotals(detail).separate!==BigInt(next[0].amount)){
          row.status="확인 필요";row.message="기존 저축·상환 상세와 새 합계를 대조할 수 없습니다. 검토 단계에서 확인한 상세 항목을 입력하세요.";return row;
        }
        merged.lines=[...incoming.data.filter(l=>l.group!=="separate"),...detail];
      }
    }
  }
  const parsed=schema.strict().safeParse(merged);
  if(!parsed.success){
    row.message=parsed.error.issues.map(i=>i.path.join(".")+" "+i.message).join(" / ");return row;
  }
  // The outer strict schema retains domain refinements. Reject fields silently stripped in nested rows too.
  if(type==="bonus" || type==="payroll"){
    const list=type==="bonus"?"payments":"lines";
    const nested=Reflect.get(parsed.data,list) as Data[];
    if((Reflect.get(merged,list) as Data[]).some((item,i)=>Object.keys(item).some(key=>!Object.hasOwn(nested[i],key)))){
      row.message="세부 항목에 미지원 필드가 있습니다.";return row;
    }
  }
  row.after=parsed.data;
  if(options.payrollStatement && type==="payroll")row.payrollComparison=comparePayroll(previous && payrollSchema.parse(previous),payrollSchema.parse(parsed.data),data);
  const ids=new Set(identities(type,parsed.data));
  row.label=kindLabels[type]+" · "+identity(type,parsed.data).join(" / ");
  const matches=active.filter(r=>identities(type,r).some(key=>ids.has(key)));
  row.candidates=matches.map(describe);
  if(options.payrollStatement && type==="payroll" && !matches.length){
    const samePeriod=collections.payroll.filter(slip=>slip.period===data.period);
    row.candidates=samePeriod.map(describe);
    if(!old && samePeriod.length){
      row.possibleDuplicate=true;
      if(!options.distinctStatement){
        row.status="확인 필요";
        row.message="같은 급여 대상 연월에 지급일이 다른 명세가 있습니다. 수정할 명세 또는 별도 지급 건을 선택하세요.";
        return row;
      }
    }
  }
  if(!old && matches.length){
    row.status=matches.length===1 && (type==="payroll" ? !comparePayroll(payrollSchema.parse(matches[0]),payrollSchema.parse(parsed.data)).some(hasChange) : JSON.stringify(schema.parse(matches[0]))===JSON.stringify(parsed.data))?"중복":"확인 필요";
    row.message="같은 식별 정보의 기존 항목이 있습니다. 수정하려면 대상을 직접 선택하세요.";return row;
  }
  if(type==="payroll"){
    const v=payrollSchema.parse(parsed.data), t=payrollTotals(v.lines);
    const groupTotal=(group:"deductions"|"separate")=>v.lines.some(line=>line.group===group)?t[group]+"원":"항목 없음";
    row.totals="입력 항목 기준 · 세전 "+t.earnings+"원 · 공제 "+groupTotal("deductions")+" · 별도 저축 "+groupTotal("separate")+" · 계산 실수령 "+t.net+"원"+
      (v.deposit===null?" · 실제 입금 미확인":" · 실제 입금 "+v.deposit+"원 · 차이 "+(BigInt(v.deposit)-t.net)+"원");
  }
  if(previous && (row.payrollComparison ? !row.payrollComparison.some(hasChange) : JSON.stringify(previous)===JSON.stringify(parsed.data))){row.status="변경 없음";row.message="기존 기록과 같습니다.";return row;}
  if(old && action==="create"){row.status="충돌";row.message="이미 등록된 내역과 가져온 자료가 다릅니다. 수정할 기존 내역을 선택하세요.";return row;}
  if(type==="balance"){
    const value=balanceSchema.parse(parsed.data), original=collections.balance.find(r=>r.id===id);
    if(!old && value.scope==="holding" && !Object.hasOwn(data,"parentId")){
      row.message="종목을 포함하는 계좌를 parentKey 또는 parentId로 지정하세요. 독립 보유가 확인되면 parentId에 빈 문자열을 입력하세요.";
      return row;
    }
    if(original && (original.scope!==value.scope || original.parentId!==value.parentId)){
      row.status="충돌";row.message="기존 평가 구분과 연결 계좌는 가져오기로 바꿀 수 없습니다.";return row;
    }
    if(original && (value.asOf<original.asOf || (original.amount!==value.amount && value.asOf===original.asOf))){
      row.status="충돌";row.message="새 금액에는 이후 평가일이 필요합니다. 같은 날 정정은 평가 이력에서 확인하세요.";return row;
    }
    row.parent=value.parentId;
    row.save=()=>writeBalance(uid,original??null,value,undefined,id);
  }else if(type==="payroll"){
    const value=payrollSchema.parse(parsed.data), original=collections.payroll.find(r=>r.id===id);
    row.save=()=>writePayroll(uid,original??null,value,id);
  }else if(type==="bonus"){
    const value=bonusSchema.parse(parsed.data), original=collections.bonus.find(r=>r.id===id);
    row.save=()=>writeBonus(uid,original??null,value,id);
  }else{
    const value=goalSchema.parse(parsed.data), original=collections.goal.find(r=>r.id===id);
    row.save=()=>saveGoal(uid,value,original,false,id);
  }
  row.status=old?"기존 항목 수정":"신규 등록";
  row.message=old?"승인 시 표시된 변경을 반영합니다.":"승인 시 새 항목을 만듭니다.";
  if(type==="bonus" && previous && "payments" in previous && Array.isArray(data.payments)){
    const ids=new Set(data.payments.map(p=>p.id));
    if(previous.payments.some(p=>!ids.has(p.id)))row.message+=" 범용 Markdown의 지급 회차는 전체 목록입니다. 승인하면 목록에서 빠진 기존 회차가 삭제됩니다.";
  }
  return row;
}

export async function previewPayrollStatement(uid:string,record:ImportRow,target?:string,distinctStatement=false) {
  const input=rowSchema.parse(record);
  if(input.type!=="payroll" || input.action!=="create" || input.targetId)throw new Error("급여 가져오기 후보를 확인하세요.");
  const collections:Collections={payroll:await loadPayroll(uid),balance:[],bonus:[],goal:[]};
  const empty=():PreviewRow=>({index:0,key:input.key,label:"급여",status:"확인 필요",message:""});
  const id=await importId("payroll",input.key);
  const options={payrollStatement:true,distinctStatement};
  const initial=buildRow(input,id,collections,uid,empty(),options);
  if(!target)return initial;
  if(!initial.candidates?.some(c=>c.id===target))throw new Error("비교 대상이 변경되었습니다. 기존 기록과 다시 비교하세요.");
  return buildRow({...input,action:"update"},target,collections,uid,empty(),options);
}

export async function previewImport(uid:string,records:unknown[],targets:Record<number,string>={}) {
  if(!records.length || records.length>100)throw new Error("한 번에 1~100건을 미리볼 수 있습니다.");
  const ledger=await readFinancialLedgers(uid,true,false,true);
  const collections={balance:ledger.ledger.balances,payroll:ledger.ledger.payroll,bonus:ledger.ledger.bonuses,goal:ledger.goals};
  const parsed=records.map(r=>rowSchema.safeParse(r));
  const keyed=await Promise.all(parsed.map(async (v,i)=>v.success?(targets[i]||v.data.targetId||await importId(v.data.type,v.data.key)):undefined));
  const accountKeys=new Map(parsed.flatMap((v,i)=>v.success && v.data.type==="balance"?[[v.data.key,keyed[i]!] as const]:[]));
  const preview:PreviewRow[]=[];
  for(const [index,result] of parsed.entries()){
    const row:PreviewRow={index,label:"항목 "+(index+1),key:"",status:"확인 필요",message:""};
    preview.push(row);
    if(!result.success){row.message=result.error.issues.map(i=>i.path.join(".")+" "+i.message).join(" / ");continue;}
    const input={...result.data,data:{...result.data.data}};
    row.key=input.key;row.label=kindLabels[input.type]+" · "+input.key;
    if(targets[index])input.action="update";
    if(input.parentKey)input.data.parentId=accountKeys.get(input.parentKey)??await importId("balance",input.parentKey);
    buildRow(input,keyed[index]!,collections,uid,row);
  }
  const groups=new Map<string,PreviewRow[]>();
  for(const row of preview){
    const input=parsed[row.index];
    if(!input.success)continue;
    const keys=["key/"+input.data.type+"/"+row.key,"id/"+input.data.type+"/"+keyed[row.index]];
    if(row.after && !row.before)for(const key of identities(input.data.type,row.after))keys.push("new/"+input.data.type+"/"+key);
    for(const key of keys){const group=groups.get(key)??[];group.push(row);groups.set(key,group);}
  }
  for(const group of groups.values())if(group.length>1)for(const row of group){
    row.status="중복";row.message="같은 기록을 가리키는 자료가 파일에 여러 건 있습니다. 중복을 확인하세요.";delete row.save;
  }
  for(const row of preview.filter(r=>r.save && r.parent)){
    const parent=preview.find(p=>p.target===row.parent && parsed[p.index].data?.type==="balance");
    const account=ledger.ledger.balances.some(b=>b.id===row.parent && b.scope==="account" && !b.archivedOn);
    if(parent ? (parent.after as BalanceInput|undefined)?.scope!=="account" || (!parent.save && parent.status!=="변경 없음") : !account){
      row.status="충돌";row.message="연결 계좌를 확인할 수 없습니다.";delete row.save;
    }
  }
  return preview;
}

export async function applyImport(rows:PreviewRow[],chosen:ReadonlySet<number>) {
  const results:Record<number,{ok:boolean;message:string}>={};
  const approved=rows.filter(r=>r.save && chosen.has(r.index)).sort((a,b)=>Number(!!a.parent)-Number(!!b.parent));
  for(const row of approved){
    try{
      const parent=row.parent && rows.find(p=>p.target===row.parent && p.after && "scope" in p.after);
      if(parent && parent.status!=="변경 없음" && !results[parent.index]?.ok)throw new Error("연결 계좌가 승인·저장되지 않았습니다.");
      await row.save!();
      results[row.index]={ok:true,message:"저장 완료"};
    } catch(e){results[row.index]={ok:false,message:"저장 실패 · "+printable(e)};}
  }
  return results;
}
