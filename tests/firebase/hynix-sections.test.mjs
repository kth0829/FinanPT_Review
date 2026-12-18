import { expect, it } from "vitest";
import { syntheticSms, sectionTotalsSms } from "../fixtures/hynix-sms.mjs";
import { parsePayrollText } from "../../src/lib/finance/import-format";
import { payrollTotals } from "../../src/lib/finance/payroll";

it("classifies previously unseen names by section and retains the parenthesized deduction label",()=>{
  const {data}=parsePayrollText(sectionTotalsSms);
  expect(data.lines).toContainEqual({group:"earnings",label:"가상 교대수당(실습)",amount:1234567});
  expect(data.lines.filter(line=>line.group==="deductions")).toEqual([
    {group:"deductions",label:"가상 공제 A",amount:111111},
    {group:"deductions",label:"가상 공제 B",amount:222222},
    {group:"deductions",label:"운동복 대여비(이천)",amount:7890},
  ]);
  expect(payrollTotals(data.lines)).toMatchObject({earnings:2234567n,deductions:341223n,separate:444444n,net:1448900n});
  expect(data.taxReferences).toEqual({hiwell:21,farm:8});
});
it("reproduces the reported location suffix independent of the other new names",()=>{
  const sms=syntheticSms.replace("운동복 대여비 6","운동복 대여비(이천) : 6");
  expect(parsePayrollText(sms).data.lines).toContainEqual({label:"운동복 대여비(이천)",amount:6,group:"deductions"});
});
it.each([
  ["first heading","별도 금액 : 300원\n"+syntheticSms],
  ["unknown section after a footer",syntheticSms+"\n■ 별첨\n별도 금액 300"],
  ["unknown section after deductions",syntheticSms.replace("■ 연차내역","■ 별첨\n새 항목 : 0\n■ 연차내역")],
  ["unexpected summary field",syntheticSms.replace("■ 지급내역","추가 금액 : 50\n■ 지급내역")],
  ["unmapped taxable reference",syntheticSms.replace("기본급   1,300","새 항목(과표): 0\n기본급   1,300")],
  ["identifier in a detail label",syntheticSms.replace("소득세 71","수당(사번 000000) : 71")],
  ["phone number in a detail label",syntheticSms.replace("소득세 71","수당(000-0000-0000) : 71")],
  ["invalid grouping",syntheticSms.replace("공조회비, 4","가상 공제 1,00,4")],
])("requires review for %s",(_,sms)=>expect(()=>parsePayrollText(sms)).toThrow(/확인 필요/));

it("filters personal metadata inside financial sections and excludes cumulative and leave values",()=>{
  const text=sectionTotalsSms.replace("가상 공제 A","사 번 : 000000\n사원번호 : 000001\n성명 : 가상수신표식\n전화번호 : 000-0000-0000\n가상 공제 A");
  expect(parsePayrollText(text)).toEqual(parsePayrollText(sectionTotalsSms));
});
