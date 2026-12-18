import { z } from "zod";
import { maxImportBytes, parseImportJson } from "./import-json";
import type { ImportRow } from "./import-format";
import { groups, maxLines, payrollSchema, payrollTotals, type PayrollLine } from "./payroll";

const money = z.union([z.number().int().nonnegative(), z.string().regex(/^(0|[1-9]\d{0,19})$/)]).nullable();
const date = z.iso.date().nullable();
const notes = z.array(z.string().min(1).max(240)).max(120);
export const classifications = [...groups, "hiwell", "farm", "unclassified"] as const;
export const classificationLabels = { earnings:"지급", deductions:"공제", separate:"별도 저축·상환",
  hiwell:"과표 · 하이웰포인트", farm:"과표 · 농산물 포인트", unclassified:"미분류" };
export const totalLabels = { earnings:"총지급액", deductions:"공제계", separate:"저축·상환 합계", net:"차인지급액" };
const totalsSchema = z.strictObject({ earnings:money, deductions:money, separate:money, net:money });
const documentFields={
  schemaVersion:z.literal(1), documentType:z.literal("Financial_Data_Import"), asOf:date,
  currency:z.literal("KRW"), unit:z.literal("원"), unknownItems:notes, reviewItems:notes,
};
export const financialImportSchema = z.strictObject({
  ...documentFields, financialType:z.literal("payroll"), source:z.literal("payroll_statement"),
  payload:z.strictObject({
    status:z.enum(["confirmed","estimated","unknown"]),
    period:z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).nullable(), scheduledOn:date, paidOn:date,
    deposit:money, taxYear:z.number().int().min(1000).max(9999).nullable(),
    lines:z.array(z.strictObject({ label:z.string().trim().min(1).max(80), amount:money, group:z.enum(classifications) })).max(maxLines+2),
    totals:totalsSchema,
  }),
});
const draftSchema=financialImportSchema.extend({payload:financialImportSchema.shape.payload.extend({cumulativePay:money.optional()})});
export type FinancialDraft=z.infer<typeof draftSchema>;
const compactPayload=draftSchema.shape.payload.omit({paidOn:true,deposit:true,taxYear:true}).extend({
  status:draftSchema.shape.payload.shape.status.optional(),
});
export const payrollImportV2=financialImportSchema.omit({asOf:true}).extend({schemaVersion:z.literal(2),payload:compactPayload});
export const aggregateSavingsLabel="저축/상환 (세부 미확인)";
export function normalizePayrollV2(payload:z.infer<typeof compactPayload>,unknownItems:string[]=[],reviewItems:string[]=[]):FinancialDraft {
  const lines=[...payload.lines];
  if(!lines.some(line=>line.group==="separate") && payload.totals.separate!==null)
    lines.push({label:aggregateSavingsLabel,group:"separate",amount:payload.totals.separate});
  return {schemaVersion:1,documentType:"Financial_Data_Import",financialType:"payroll",source:"payroll_statement",
    currency:"KRW",unit:"원",asOf:null,unknownItems,reviewItems,
    payload:{...payload,lines,status:payload.status??"confirmed",paidOn:null,deposit:null,taxYear:null}};
}
type TotalsKey = keyof typeof totalLabels;
export const totalKeys = Object.keys(totalLabels) as TotalsKey[];

export function readFinancialDocument(input:string):unknown {
  if(new TextEncoder().encode(input).length>maxImportBytes) throw new Error("파일은 1 MiB 이하로 나누세요.");
  let body=input.trim();
  // Peel a whole-document Markdown wrapper before examining its inner JSON fence.
  const wrapper=/^(`{3,}|~{3,})(?:md|markdown)?[ \t]*\r?\n([\s\S]*)\r?\n\1$/i.exec(body);
  if(wrapper) body=wrapper[2].trim();
  if(!body.startsWith("{")){
    const fences=/^[ \t]*(`{3,}|~{3,})([\w-]*)[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*\1[ \t]*\r?$/gim;
    const blocks=[...body.matchAll(fences)].filter(block=>
      block[2].toLowerCase()==="json" || (!block[2] && block[3].trimStart().startsWith("{")));
    if(blocks.length!==1)throw new Error("순수 JSON 객체 또는 JSON 코드 블록 한 개가 필요합니다.");
    body=blocks[0][3];
  }
  return parseImportJson(body);
}

export function readFinancialDraft(input:string):FinancialDraft {
  const value=readFinancialDocument(input);
  const header=z.object({documentType:z.string(),schemaVersion:z.number(),financialType:z.string()}).safeParse(value);
  if(!header.success)throw new Error("문서 유형, 자료 유형과 스키마 버전을 확인하세요.");
  if(header.data.documentType!=="Financial_Data_Import")throw new Error("금융자료 입력 문서만 사용할 수 있습니다. 상담·보고서 문서는 저장할 수 없습니다.");
  if(![1,2].includes(header.data.schemaVersion))throw new Error("지원하지 않는 스키마 버전입니다.");
  if(header.data.financialType!=="payroll")throw new Error("현재 지원하는 자료 유형은 급여명세서입니다. 입력 원본에서 내용을 확인하세요.");
  if(header.data.schemaVersion===2){
    const parsed=payrollImportV2.safeParse(value);
    if(!parsed.success)throw new Error(parsed.error.issues.map(i=>i.path.join(".")+" · "+i.message).join("\n"));
    return normalizePayrollV2(parsed.data.payload,parsed.data.unknownItems,parsed.data.reviewItems);
  }
  const parsed=financialImportSchema.safeParse(value);
  if(!parsed.success)throw new Error(parsed.error.issues.map(i=>i.path.join(".")+" · "+i.message).join("\n"));
  return parsed.data;
}

export function validateFinancialDraft(draft:FinancialDraft) {
  const errors:string[]=[], warnings:string[]=[];
  const checked=draftSchema.safeParse(draft);
  const rowProblems=new Map<number,string[]>();
  if(!checked.success){
    const errors=checked.error.issues.map(issue=>{
      const [root,key,index]=issue.path;
      if(root==="payload" && key==="lines" && typeof index==="number"){
        const message=(index+1)+"행 · "+issue.message;
        rowProblems.set(index,[...(rowProblems.get(index)??[]),message]);
        return message;
      }
      return issue.path.join(".")+" · "+issue.message;
    });
    return {errors,warnings,rowProblems,checkedLines:false,calculated:null,record:null,totals:null};
  }
  const {payload:p}=checked.data;
  if(p.status!=="confirmed")errors.push("예상 또는 미확인 명세입니다. 확정 자료를 확인하세요.");
  if(!p.period)errors.push("급여 대상 연월을 확인하세요.");
  if(!p.paidOn && !p.scheduledOn)errors.push("급여 지급일을 확인하세요.");
  const removedFieldNote=/^(?:실제\s*(?:(?:계좌\s*)?입금(?:액|금액)?|지급일)|세법상\s*(?:소득\s*)?귀속연도|자료\s*기준일)\s*(?:미확인|미기재|확인 필요|정보 없음)[.!]?$/;
  warnings.push(...draft.unknownItems.filter(v=>!removedFieldNote.test(v.trim())).map(v=>"미확인 · "+v),
    ...draft.reviewItems.filter(v=>!removedFieldNote.test(v.trim())).map(v=>"검토 · "+v));
  const lines:PayrollLine[]=[];
  const references:Partial<Record<"hiwell"|"farm",number>>={};
  for(const [i,line] of p.lines.entries()){
    const prefix=(i+1)+"행 "+line.label;
    function flag(detail:string){
      const message=prefix+" · "+detail;
      rowProblems.set(i,[...(rowProblems.get(i)??[]),message]);
      errors.push(message);
    }
    if(line.group==="unclassified")flag("확인 필요 · 분류를 지정하세요.");
    if(line.amount===null){flag("금액 미확인");continue;}
    const value=Number(line.amount);
    if(!Number.isSafeInteger(value)){flag("저장 가능한 금액 범위를 초과합니다.");continue;}
    if(line.group==="hiwell" || line.group==="farm"){
      if(Object.hasOwn(references,line.group))flag("중복 과표 참고 항목");
      const canonical=line.group==="hiwell"?"하이웰포인트":"농산물포인트";
      if(line.label.normalize("NFKC").replace(/\s/g,"").replace("(과표)","")!==canonical)flag("저장 형식에서 지원하지 않는 과표 종류입니다.");
      references[line.group]=value;
    }else if(line.group!=="unclassified"){
      if(/과표|비현금|현물/.test(line.label))flag("과표는 현금 항목에 포함할 수 없습니다.");
      lines.push({group:line.group,label:line.label,amount:value});
    }
  }
  const totals=payrollTotals(lines);
  for(const key of totalKeys){
    const reported=p.totals[key];
    if(reported===null)warnings.push(totalLabels[key]+" 원문 합계 미확인");
    else if(BigInt(reported)!==totals[key])errors.push(totalLabels[key]+" 불일치 · 상세 계산 "+totals[key]+"원 / 개요 "+reported+"원 / 차이 "+(totals[key]-BigInt(reported))+"원");
  }
  const deposit=p.deposit===null?null:Number(p.deposit);
  if(deposit!==null && Number.isSafeInteger(deposit) && BigInt(deposit)!==totals.net)
    warnings.push("실제 입금액과 계산 실수령액 차이 "+(BigInt(deposit)-totals.net)+"원");
  // Omitted source facts must not erase an existing deposit, tax year, date, memo or transaction link.
  const data={ period:p.period, ...(p.cumulativePay!=null && {cumulativePay:Number(p.cumulativePay)}), statement:{source:checked.data.source,asOf:checked.data.asOf}, lines, ...(p.scheduledOn && {scheduledOn:p.scheduledOn}), ...(p.paidOn && {paidOn:p.paidOn}),
    ...(deposit!==null && {deposit}), ...(p.taxYear!==null && {taxYear:p.taxYear}),
    ...(Object.keys(references).length && {taxReferences:references}) };
  const ledgerCheck=payrollSchema.safeParse({memo:"",incomeId:"",paidOn:null,deposit:null,taxYear:null,...data});
  if(p.cumulativePay!=null && !Number.isSafeInteger(Number(p.cumulativePay)))errors.push("현재누계 급여의 저장 가능한 금액 범위를 확인하세요.");
  if(!ledgerCheck.success)errors.push(...ledgerCheck.error.issues.map(i=>i.message));
  const record:ImportRow|null=errors.length?null:{type:"payroll",action:"create",key:"slip-"+p.period+"-"+(p.scheduledOn??p.paidOn),data};
  const calculated=!rowProblems.size && lines.some(l=>l.group==="earnings")?totals:null;
  return {errors,warnings,rowProblems,checkedLines:true,calculated,record,totals:errors.length?null:totals};
}
export const sampleFinancialDraft:FinancialDraft={
  schemaVersion:1, documentType:"Financial_Data_Import", financialType:"payroll", source:"payroll_statement", asOf:"2032-04-20",
  currency:"KRW",unit:"원",unknownItems:["실제 입금 미확인"],reviewItems:[],
  payload:{status:"confirmed",period:"2032-04",scheduledOn:"2032-04-25",paidOn:null,deposit:null,taxYear:null,
    lines:[{label:"기본급",group:"earnings",amount:800},{label:"가상 수당",group:"earnings",amount:50},
      {label:"가상 공제",group:"deductions",amount:20},{label:"저축",group:"separate",amount:30},
      {label:"(과표)하이웰포인트",group:"hiwell",amount:10}], totals:{earnings:850,deductions:20,separate:30,net:800}},
};
export function payrollExtractionPrompt(){
  const example:z.infer<typeof payrollImportV2>={schemaVersion:2,documentType:"Financial_Data_Import",financialType:"payroll",
    source:"payroll_statement",currency:"KRW",unit:"원",unknownItems:[],reviewItems:[],
    payload:{period:"2032-04",scheduledOn:"2032-04-25",lines:sampleFinancialDraft.payload.lines,totals:sampleFinancialDraft.payload.totals,cumulativePay:2400}};
  return [
    "급여명세서에서 사실을 추출해 FinanPT Financial_Data_Import JSON 한 건을 반환하세요. 순수 JSON 또는 Markdown의 json 블록 하나를 사용하세요.",
    "원본 항목명과 모든 지급·공제·저축 항목을 보존하세요. 모르는 분류도 lines에 group=unclassified로 남기세요. 새로운 비현금 항목을 지급액으로 분류하지 마세요.",
    "문서에 없는 값은 null, 검토할 근거는 unknownItems 또는 reviewItems에 기록하세요. 누락과 0원은 다릅니다. 통화·단위를 확인할 수 없으면 변환을 중단하고 확인을 요청하세요.",
    "발행된 확정 명세는 status를 생략합니다. 예상·미확인 명세에는 estimated 또는 unknown을 명시합니다. scheduledOn은 명세서에 기재된 급여 지급일입니다. 은행 입금, 세법상 귀속연도, 자료 기준일을 추출하거나 이에 대한 미확인 메모를 작성하지 마세요. 현재누계 급여는 cumulativePay에만 기록하세요. 저축/상환이 합계뿐이면 totals.separate에만 기록하고 상세를 추정하지 마세요.",
    "원문의 총액만 totals에 전사하세요. 없는 합계를 직접 계산해 채우지 마세요. 과표 참고액은 hiwell/farm으로 따로 보존하며 현금에 더하지 마세요.",
    "이름, 사번, 계좌번호, 전화번호, 인증정보와 원문을 출력하지 마세요. 아래 예시는 가상 자료이며 입력값으로 사용하지 마세요.",
    "JSON Schema", JSON.stringify(z.toJSONSchema(payrollImportV2),null,2),"가상 예시", JSON.stringify(example,null,2),
  ].join("\n\n");
}
