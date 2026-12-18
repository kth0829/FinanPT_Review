import {z} from "zod";
import {assets} from "./balances";
import {assetInfoSchema, assetText, assetViews, figuresSchema, krw, signedDecimal} from "./asset-fields";
import {readFinancialDocument} from "./financial-data-import";

// Short keys reference only rows in this document, never a Firestore path.
const ref=z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,15}$/);
const view=z.enum(["accounts","investments","pensions","other"]);
export const assetLine=assetInfoSchema.extend({
  ...figuresSchema.shape, ref, view, name:assetText, institution:assetText.optional(),
  accountName:assetText.optional(), category:z.enum(assets).optional(),
  amount:krw.nullish(), asOf:z.iso.date().nullish(), includedIn:ref.optional()
});
const check=z.strictObject({
  view, group:assetText.optional(), coverage:z.enum(["full","partial","unknown"]),
  amount:krw.optional(), profit:z.number().int().optional(),returnPct:signedDecimal.optional()
});
export const assetDocument=z.strictObject({
  schemaVersion:z.literal(2),documentType:z.literal("Financial_Data_Import"),financialType:z.literal("assets"),
  source:z.enum(["banksalad","statement"]),currency:z.literal("KRW"),unit:z.literal("원"),asOf:z.iso.date().nullish(),
  payload:z.strictObject({items:z.array(assetLine).max(100),checks:z.array(check).max(100).optional()}),
  reviewItems:z.array(z.string().trim().min(1).max(240)).max(100).optional()
});
export type AssetDocument=z.infer<typeof assetDocument>;
export type AssetLine=z.infer<typeof assetLine>;
export const isComponent=(item:AssetLine)=>item.kind==="cash"||item.kind==="holding";

export function readAssetDocument(input:string):AssetDocument {
  const result=assetDocument.safeParse(readFinancialDocument(input));
  if(!result.success){
    const issue=result.error.issues[0];
    throw new Error((issue.path.join(".")||"금융자산 현황")+" 형식을 확인하세요. 규격 v2, 원화 정수, 날짜와 소수 문자열을 사용하고 개인정보를 제외하세요.");
  }
  const data=result.data;
  const {items,checks}=data.payload;
  if(!items.length&&!checks?.length)throw new Error("확인할 자산이나 원문 합계가 없습니다.");
  if(new Set(items.map(i=>i.ref)).size!==items.length)throw new Error("문서 안의 항목 기호가 중복됩니다.");
  for(const i of items)if(i.includedIn && (!isComponent(i)||!items.some(p=>p.ref===i.includedIn&&p.kind==="total")))
    throw new Error("포함 관계는 이 자료 안의 계좌 전체 평가액에만 지정하세요.");
  return data;
}

export function assetChecks(doc:AssetDocument, rows:AssetLine[]) {
  return (doc.payload.checks??[]).flatMap(c=>{
    const scope=rows.filter(r=>r.view===c.view && (!c.group||r.group===c.group));
    // A subtotal for products may exclude the parent, while a screen total includes it.
    const parents=new Set(scope.filter(r=>r.kind==="total").map(r=>r.ref));
    const members=scope.filter(r=>!r.includedIn||!parents.has(r.includedIn));
    const label=assetViews[c.view]+" · "+(c.group??"전체");
    return (["amount","profit","returnPct"] as const).flatMap(key=>{
      if(c[key]==null)return [];
      const source=String(c[key]);
      const calculated=key==="returnPct" || !members.length || members.some(m=>!Number.isSafeInteger(m[key]))
        ? null : members.reduce((s,m)=>s+BigInt(m[key]!),BigInt(0));
      const delta=calculated===null?null:BigInt(source)-calculated;
      return [{label,key,source,calculated,delta,coverage:c.coverage,
        mismatch:c.coverage==="full" && delta!==null && delta!==BigInt(0)}];
    });
  });
}

export const assetExample:AssetDocument={
  schemaVersion:2,documentType:"Financial_Data_Import",financialType:"assets",source:"banksalad",
  currency:"KRW",unit:"원",asOf:"2025-04-03",payload:{items:[
    {ref:"a",view:"accounts",kind:"balance",group:"입출금",institution:"가상은행",name:"생활 통장",category:"현금",amount:1000},
    {ref:"b",view:"other",kind:"total",institution:"가상증권",name:"종합 계좌",category:"기타",amount:500},
    {ref:"c",view:"accounts",kind:"cash",group:"증권",name:"예수금",category:"현금",amount:200,includedIn:"b"},
    {ref:"d",view:"investments",kind:"holding",name:"가상 ETF",category:"ETF",amount:300,profit:-5,returnPct:"-1.64",includedIn:"b"},
    {ref:"e",view:"pensions",kind:"total",name:"가상 IRP",category:"연금",amount:700}
  ],checks:[{view:"accounts",coverage:"full",amount:1200},{view:"investments",coverage:"partial",amount:300,profit:-5}]}
};
export function assetPrompt() {
  return [
    "금융자산 화면을 Financial_Data_Import v2 자산 현황 한 건으로 추출하세요. UTF-8 JSON 파일 또는 json 블록 하나를 담은 Markdown으로 반환하세요.",
    "보이는 사실만 기록하고 실명·사번·연락처·계좌번호·식별자·인증정보와 기밀을 제외하세요. 로고가 확실할 때만 institution을 기록하세요.",
    "스크롤 겹침은 주변 행과 순서로 동일 노출이 확실할 때만 한 번 전사하세요. 이름·금액이 같은 별개 계좌, 다른 계좌의 같은 종목은 모두 남기세요. 모호하면 reviewItems에 표시하세요.",
    "items 한 행에 하나의 평가액을 적고 문서 안에서만 쓰는 짧은 ref를 발급하세요. view는 원문 화면(accounts 계좌·현금, investments 투자, pensions 연금, other 별도 상세), group은 원문 소계 분류, name은 원문명, category는 확실한 경우에만 FinanPT 유형입니다.",
    "kind는 일반 잔액 balance, 계좌 전체 평가액 total, 증권·CMA·연금 내 현금만 cash, 종목·상품 holding입니다. 증권 현금을 전체로 처리하지 마세요. 연금은 연금으로 분류하고 납입 이력은 평가액으로 만들지 마세요.",
    "한 계좌의 전체와 현금·상품은 별도 행으로 두고 포함 근거가 확실할 때만 자식의 includedIn에 total의 ref를 적으세요. 증권사가 같아도 연결을 추측하지 마세요. 별도 상세와 화면 합계를 중복 전사하지 마세요.",
    "amount는 원화 평가액 정수, profit은 부호 있는 원화 손익, purchase는 원문 매입금액만, quantity·foreignAmount·interestRate·returnPct는 소수 문자열(비율은 % 단위)입니다. 원래 통화 currency, code, market, 가입일 openedOn, 만기일 maturesOn은 확인할 때만 적으세요. 환산·역산 금지.",
    "확인된 공통 평가일만 asOf로 쓰고 서로 다르면 행별 asOf를 사용하세요. 캡처일·오늘을 동기화 날짜로 추측하지 마세요. 판독 불가 금액은 생략하거나 null, 실제 0은 0입니다. 미확인 선택 필드는 생략하세요.",
    "checks에는 원문에 보이는 화면 합계와 소계(group 지정)만 적으세요. coverage는 해당 목록 전체가 확인되면 full, 일부면 partial, 불명확하면 unknown입니다. 소계만 보이면 items는 빈 배열로 두세요. 직접 합산한 값은 쓰지 마세요. 같은 범위의 전체 계좌와 구성 상품은 포함 관계를 명시하세요. 항목 ref는 영문자로 시작하는 16자 이내의 영문·숫자·하이픈·밑줄입니다. 다른 문서의 키를 식별자로 사용하지 마세요.",
    "다음 JSON Schema를 준수하세요.", JSON.stringify(z.toJSONSchema(assetDocument)), "가상 예시 · 예시 값을 복사하지 마세요.",JSON.stringify(assetExample)
  ].join("\n\n");
}
