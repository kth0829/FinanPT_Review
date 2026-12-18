import { expect, it } from "vitest";
import { annualIncome } from "../../src/lib/finance/annual-income";
import { financialSnapshot } from "../../src/lib/finance/snapshot";

const today = new Date("2031-03-01T00:00:00Z");
function report(ledger, year = 2030, basis = "paid") {
  const rows = { balances: [], noDebt: false, noDebtConfirmedOn: null, transactions: [], payroll: [], bonuses: [], ...ledger };
  return annualIncome(financialSnapshot(rows, today), rows.transactions, year, basis);
}
const slip = { period: "2029-12", paidOn: "2030-01-02", taxYear: null, incomeId: "a", deposit: 10,
  lines: [{ group:"earnings",amount:15 },{ group:"separate",amount:2 },{ group:"deductions",amount:3 }] };
const bank = { id:"a", kind:"income", category:"급여", day:slip.paidOn, amount:10 };
const cash = { form:"현금", state:"지급", paidOn:slip.paidOn, plannedOn:null, planned:null, gross:8, net:7,
  withholding:1, deductions:0, receiptValue:null, incomeId:"b" };
const stock = { ...cash, form:"주식", paidOn:"2031-01-01", receiptValue:20, gross:20, net:null, incomeId:"" };
const later = { ...cash, form:"이연 현금", state:"예정", paidOn:null, plannedOn:"2032-02-03", planned:5, gross:null, net:null, incomeId:"" };
const award = { kind:"PS", performanceYear:2029, taxYear:null, estimated:50, confirmed:33, status:"부분 지급",
  form:"현금", plannedOn:"2030-01-02", payments:[cash, stock, later] };

it("separates payroll period, actual payment and confirmed tax attribution", () => {
  const data = {payroll:[slip], transactions:[bank]};
  expect(report(data).payroll[0]).toMatchObject({period:"2029-12",paidOn:"2030-01-02",linked:{status:"일치"}});
  expect(report(data).salary).toMatchObject({gross:{amount:15n}, deductions:{amount:3n}, separate:{amount:2n}, net:{amount:10n}});
  expect(report(data,2030,"tax")).toMatchObject({payroll:[],unknownTax:{payroll:1},bank:{total:{amount:10n}}});
  expect(report({payroll:[{...slip,taxYear:2029}]},2029,"tax").salary.gross.amount).toBe(15n);
  expect(report(data,2029).payroll).toHaveLength(0);
});
it("counts income rows once and preserves link discrepancies after edits and deletion", () => {
  const data = {payroll:[slip], bonuses:[award], transactions:[bank,{...bank,id:"b",category:"성과급",amount:7},{...bank,id:"c",category:"배당",amount:4}]};
  expect(report(data).bank).toMatchObject({total:{amount:21n},salary:{amount:10n},bonus:{amount:7n},other:{amount:4n}});
  expect(report({...data,transactions:[{...bank,amount:12}]})).toMatchObject({
    payroll:[{linked:{status:"불일치",difference:2n}}],awards:[{actual:[{linked:{status:"연결 거래 없음"}}]}],bank:{total:{amount:12n}}});
});
it("attributes multi-year awards once and separates cash, shares and deferred installments", () => {
  const data = {bonuses:[award]};
  const paid = report(data);
  expect(paid.bonus).toMatchObject({gross:{amount:8n},cashNet:{amount:7n},stockValue:{amount:null},estimated:{records:0}});
  expect(report(data,2031).bonus).toMatchObject({gross:{amount:20n},cashNet:{amount:null},stockValue:{amount:20n}});
  expect(report(data,2032).awards[0].planned).toEqual([{form:"이연 현금",day:"2032-02-03",amount:5n,source:"회차 예정액"}]);
  const performance = report(data,2029,"performance");
  expect(performance.bonus).toMatchObject({estimated:{amount:50n},confirmed:{amount:33n},gross:{amount:28n}});
  expect(performance.deferred).toMatchObject([{day:"2032-02-03",amount:5n,kind:"PS"}]);
  expect(performance.bank.total.amount).toBeNull();
  const mixed = report({bonuses:[award,{...award,kind:"PI",estimated:3,confirmed:0,payments:[],status:"확정"}]},2029,"performance");
  expect(mixed.byKind).toMatchObject([{kind:"PS",estimated:{amount:50n},gross:{amount:28n}},
    {kind:"PI",estimated:{amount:3n},confirmed:{amount:0n},gross:{amount:null}}]);
  expect(report(data,2029,"tax")).toMatchObject({awards:[],unknownTax:{bonuses:1}});
});
it("keeps zero, missing installments, missing months and cancelled awards distinct", () => {
  expect(report({}).monthly.every(m => m.amount === null)).toBe(true);
  const a = {...award,payments:[{...cash,gross:0,net:0},{...cash,gross:null,net:null}]};
  const r = report({bonuses:[a,{...award,status:"취소"}],transactions:[{...bank,kind:"expense"}]});
  expect(r.bonus.gross).toEqual({amount:0n,missing:1,records:2});
  expect(r.monthly[0].amount).toBeNull();
});
it("uses only dated actuals by the cutoff and preserves integer precision", () => {
  const r = report({transactions:[{...bank,amount:Number.MAX_SAFE_INTEGER},{...bank,id:"c",amount:2},{...bank,id:"d",kind:"transfer"}]});
  expect(r.monthly[0].amount).toBe(9007199254740993n);
  expect(r.bank.total.amount).toBe(9007199254740993n);
  expect(report({bonuses:[{...award,payments:[{...cash,paidOn:"2031-12-01"}]}],transactions:[{...bank,day:"2031-12-01"}]},2031))
    .toMatchObject({awards:[],bank:{total:{amount:null}}});
});
it("uses a header for an undivided deferred award and never adds it to actual income", () => {
  const b = {...award,kind:"PI",status:"예상",taxYear:2029,payments:[],form:"이연 주식",confirmed:null};
  const r = report({bonuses:[b]},2029,"tax");
  expect(r.awards[0].planned).toMatchObject([{amount:50n,form:"이연 주식"}]);
  expect(r.bonus.gross.amount).toBeNull();
  expect(report({bonuses:[{...b,plannedOn:null}]}).undatedPlans).toBe(1);
});
