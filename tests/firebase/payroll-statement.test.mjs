import { describe, expect, it } from "vitest";
import { novemberStatement as sms } from "../fixtures/payroll-statement-2032.mjs";
import { readPayrollTextDraft } from "../../src/lib/finance/import-format";
import { PayrollDatesNeeded } from "../../src/lib/finance/hynix-payroll";
import { readFinancialDraft,validateFinancialDraft } from "../../src/lib/finance/financial-data-import";

const check=text=>validateFinancialDraft(readPayrollTextDraft(text));
const equivalentJson={
  schemaVersion:2,documentType:"Financial_Data_Import",financialType:"payroll",source:"payroll_statement",
  currency:"KRW",unit:"원",unknownItems:[],reviewItems:[],
  payload:{period:"2032-11",scheduledOn:"2032-11-25",cumulativePay:49500000,
    totals:{earnings:4500000,deductions:805000,separate:700000,net:2995000},
    lines:[["earnings","기본급",4000000],["earnings","고정시간외수당",350000],["earnings","연금보조",150000],
      ["hiwell","(과표)하이웰포인트",123456],["farm","(과표)농산물 포인트",12300],["deductions","소득세",350000],
      ["deductions","지방소득세",35000],["deductions","건강보험료",160000],["deductions","국민연금",200000],
      ["deductions","고용보험",45000],["deductions","공조회비",10000],["deductions","운동복 대여비(이천)",5000]]
      .map(([group,label,amount])=>({group,label,amount}))}
};
describe("국내 원화 급여명세서",()=>{
  it("produces the same validated statement from the complete SMS and independent v2 document",()=>{
    const draft=readPayrollTextDraft(sms),v=validateFinancialDraft(draft);
    expect(v.errors).toEqual([]);expect(v.warnings).toEqual([]);
    expect(v.record).toEqual(validateFinancialDraft(readFinancialDraft(JSON.stringify(equivalentJson))).record);
    expect(v.record.data).toMatchObject({period:"2032-11",scheduledOn:"2032-11-25",cumulativePay:49500000,taxReferences:{hiwell:123456,farm:12300}});
    expect(v.totals).toMatchObject({earnings:4500000n,deductions:805000n,separate:700000n,net:2995000n});
    expect(draft.payload.totals).toEqual(equivalentJson.payload.totals);
    expect(JSON.stringify(draft)).not.toMatch(/000-0000|가상사용자|0000000\)|연차|Talent Portal/);
  });
  it("accepts explicit KRW units and holds a statement explicitly marked preliminary",()=>{
    expect(check(sms.replace("■ 지급내역","통화: KRW\n단위: 원\n■ 지급내역")).errors).toEqual([]);
    expect(check(sms.replace("11월 급여명세서","예상 11월 급여명세서")).record).toBeNull();
  });
  it("retains new names, reordered lines, repeated deductions and explicit zero",()=>{
    const changed=sms.replace(/기본급 +:　4,000,000\n고정시간외수당 +:　350,000/,
      "직책수당\t：350,000\n해외근무수당：4,000,000\n특별격려금：0").replace("공조회비            :　10,000","정산 공제：4,000\n정산 공제：6,000")
      .replaceAll("\n","\r\n");
    const v=check(changed);expect(v.errors).toEqual([]);
    expect(v.record.data.lines.filter(l=>l.label==="정산 공제").map(l=>l.amount)).toEqual([4000,6000]);
    expect(v.record.data.lines).toContainEqual({group:"earnings",label:"특별격려금",amount:0});
    expect(v.record.data.lines.some(l=>l.label==="기본급")).toBe(false);
  });
  it.each(["(과표)신규 지원","현물 지원","복지포인트"])("retains unknown noncash item %s and blocks approval",label=>{
    const d=readPayrollTextDraft(sms.replace("■ 지급내역","■ 지급내역\n"+label+" : 12"));
    expect(d.payload.lines).toContainEqual({label,amount:12,group:"unclassified"});expect(validateFinancialDraft(d).record).toBeNull();
  });
  it("holds new financial sections and excludes leave, contacts and pay-to-date from monthly cash",()=>{
    const d=readPayrollTextDraft(sms.replace("■ 연차내역","■ 별도 지원\n교통 지원 : 900\n■ 연차내역"));
    expect(d.payload.lines).toContainEqual({group:"unclassified",label:"교통 지원",amount:900});expect(validateFinancialDraft(d).record).toBeNull();
  });
  it.each(["-2","1.5","1,23","9007199254740993","4 USD"])("rejects unsupported amount %s",amount=>{
    expect(()=>readPayrollTextDraft(sms.replace("4,000,000",amount))).toThrow(/금액/);
  });
  it("rejects unsupported units and never fills missing source totals from the monthly calculation",()=>{
    expect(()=>readPayrollTextDraft(sms.replace("■ 지급내역","■ 지급내역 (단위: 만원)"))).toThrow(/단위/);
    expect(()=>readPayrollTextDraft(sms.replace(/공제계 +:　805,000/,""))).toThrow(/누락/);
    expect(check(sms.replace("2,995,000","2,995,001")).record).toBeNull();
  });
  it("requires confirmed dates on a December to January boundary",()=>{
    const d=sms.replaceAll("11월","12월").replace("12월 25일","1월 25일");
    expect(()=>readPayrollTextDraft(d)).toThrow(PayrollDatesNeeded);
    expect(readPayrollTextDraft(d,{period:"2032-12",scheduledOn:"2033-01-25"}).payload.scheduledOn).toBe("2033-01-25");
  });
  it("uses the detailed savings section once and checks it against the independent printed total",()=>{
    const d=check(sms.replace("■ 연차내역","■ 저축/상환내역\n가상저축:500,000\n상환:200,000\n■ 연차내역"));
    expect(d.record.data.lines.filter(l=>l.group==="separate")).toHaveLength(2);expect(d.totals.separate).toBe(700000n);
  });
});
