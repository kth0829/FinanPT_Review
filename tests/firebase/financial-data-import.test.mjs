import { describe, expect, it } from "vitest";
import { payrollImportV2, payrollExtractionPrompt, readFinancialDraft, sampleFinancialDraft, validateFinancialDraft } from "../../src/lib/finance/financial-data-import";

const sample=()=>structuredClone(sampleFinancialDraft);
const json=JSON.stringify(sampleFinancialDraft);
const fence="\x60\x60\x60";
const block=fence+"json\n"+json+"\n"+fence;
describe("Financial_Data_Import v1",()=>{
  it.each([json,block,"# 추출 결과\n\n"+block+"\n\n확인 필요",
    fence+"markdown\n# 급여\n"+block+"\n"+fence,"~~~~md\r\n"+block.replaceAll("\n","\r\n")+"\r\n~~~~",
    fence+"\n"+json+"\n"+fence,"표 아래의 자료\n"+fence+"\n"+json+"\n"+fence])("accepts structured input %#",input=>{
    expect(readFinancialDraft(input)).toEqual(sample());
  });
  it.each([["{",/JSON/],[block+"\n"+block,/한 개/],["# no data",/JSON/],
    [json.replace('"schemaVersion":1','"schemaVersion":99'),/버전/],
    [json.replace("Financial_Data_Import","Consultation_Result"),/상담/],
    [json.replace("Financial_Data_Import","Consultation_Context"),/상담/],
    [json.replace('"financialType":"payroll"','"financialType":"bank"'),/자료 유형/],
    [json.replace('"unit":"원"','"unit":"만원"'),/unit/],
    [json.replace('"currency":"KRW"','"currency":"USD"'),/currency/],
    [json.replace('"period":"2032-04",',''),/period/],
    [json.replace("2032-04-25","2032-04-31"),/scheduledOn/],
    [json.replace('"amount":800','"amount":1,"amount":800'),/중복/],
    [json.replace('"amount":800','"amount":9007199254740993'),/정수/],
  ])("rejects malformed or unsupported input %#",(input,expected)=>expect(()=>readFinancialDraft(input)).toThrow(expected));
  it("keeps novel labels, excludes taxable points, and preserves unknowns",()=>{
    const d=sample();d.payload.lines[1].label="해외근무수당";
    const review=validateFinancialDraft(d);
    expect(review.errors).toEqual([]);expect(review.totals.net).toBe(800n);
    expect(review.record.data.lines[1]).toEqual(d.payload.lines[1]);
    expect(review.record.data.taxReferences).toEqual({hiwell:10});
    expect(review.record.data).not.toHaveProperty("deposit");
    d.payload.deposit=0;expect(validateFinancialDraft(d).record.data.deposit).toBe(0);
  });
  it("requires explicit classification and amount, then revalidates every edit",()=>{
    const d=sample();d.payload.lines[1].group="unclassified";d.payload.lines[1].amount=null;
    expect(validateFinancialDraft(d).errors.join()).toMatch(/분류.*금액 미확인/);
    d.payload.lines[1].group="earnings";d.payload.lines[1].amount="0";
    expect(validateFinancialDraft(d).record).toBeNull();
    d.payload.lines[1].amount="50";expect(validateFinancialDraft(d).errors).toEqual([]);
    d.payload.totals.net="801";expect(validateFinancialDraft(d).errors.join()).toContain("차인지급액 불일치");
  });
  it("keeps estimates and unsupported noncash benefits out of the ledger",()=>{
    const d=sample();d.payload.status="estimated";d.payload.lines[4].label="(과표)새로운 포인트";
    expect(validateFinancialDraft(d).errors.join()).toMatch(/확정 자료.*과표 종류/);
    d.payload.lines[4].group="earnings";expect(validateFinancialDraft(d).errors.join()).toContain("현금 항목");
  });
  it("retains exact large totals and distinguishes absent source totals",()=>{
    const d=sample();d.payload.lines=[1,2].map(i=>({group:"earnings",label:"항목 "+i,amount:"9007199254740991"}));
    d.payload.totals={earnings:"18014398509481982",deductions:null,separate:0,net:"18014398509481982"};
    const r=validateFinancialDraft(d);expect(r.errors).toEqual([]);expect(r.totals.net).toBe(18014398509481982n);
    expect(r.warnings).toContain("공제계 원문 합계 미확인");
  });
  it("copies the validator's current schema and a conforming fictional example",()=>{
    const prompt=payrollExtractionPrompt();
    expect(prompt).toContain('"additionalProperties": false');
    const example=JSON.parse(prompt.split("가상 예시\n\n")[1]);expect(payrollImportV2.parse(example)).toEqual(example);
    expect(validateFinancialDraft(readFinancialDraft(JSON.stringify(example))).totals.net).toBe(800n);
  });
});
