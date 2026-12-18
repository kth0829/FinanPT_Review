import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { readBonusNotice, bonusPrompt, mergeBonusNotice, unchangedPart, bonusChanges } from "../../src/lib/finance/bonus-import";
import { bonusOverlapWarnings } from "../../src/lib/firebase/bonus-notice";
import { annualIncome } from "../../src/lib/finance/annual-income";
import { makeReview, reviewMarkdown } from "../../src/lib/finance/review-report";
import { aiBriefMarkdown } from "../../src/lib/finance/ai-brief";

const notice = payload => ({schemaVersion:2, documentType:"Financial_Data_Import", financialType:"bonus",
  source:"bonus_notice", currency:"KRW", unit:"원", payload});
const estimate = {kind:"PS",performanceYear:2030,status:"예상",estimated:130};
const settled = {kind:"PS",performanceYear:2030,status:"부분 지급",confirmed:120, payments:[
  {form:"현금",state:"지급",paidOn:"2031-01-02",gross:45,net:40},
  {form:"주식",state:"지급",paidOn:"2031-02-02",gross:35,receiptValue:36},
  {form:"DC",state:"지급",planned:20,paidOn:"2031-03-02",gross:19,dcContribution:18},
  {form:"이연 현금",state:"예정",plannedOn:"2033-03-02",planned:21},
]};
const merge = (patch,old=null,matches=[]) => mergeBonusNotice(patch,old,matches,(patch.payments??[]).map(()=>randomUUID()));

it("extracts partial JSON and Markdown without requiring unknown facts or accepting foreign references",()=>{
  expect(readBonusNotice(JSON.stringify(notice(estimate)))).toEqual(estimate);
  expect(readBonusNotice("자료\n```json\n"+JSON.stringify(notice(estimate))+"\n```")).toEqual(estimate);
  for(const payload of [{...estimate, payments:[{id:randomUUID()}]},{...estimate, payments:[{incomeId:"x"}]},
    {...estimate,estimated:1.2},{...estimate,plannedOn:"2031-02-30"}]){
    expect(()=>readBonusNotice(JSON.stringify(notice(payload)))).toThrow();
  }
  expect(bonusPrompt()).toContain("dcContribution");
});
it("keeps estimates, final amounts, bank links, actual states and explicit zero on sparse updates",()=>{
  const old=merge(settled,merge(estimate));
  old.payments[0].incomeId="T".repeat(20);
  const revised=merge({...estimate,confirmed:null,estimated:0,form:"미확인",payments:[{form:"현금",state:"예정",planned:50}]},old,[old.payments[0].id]);
  expect(revised).toMatchObject({status:"부분 지급",estimated:0,confirmed:120});
  expect(revised.payments[0]).toMatchObject({...old.payments[0],planned:50});
  expect(revised.payments.slice(1)).toEqual(old.payments.slice(1));
  expect(merge({...estimate,estimated:null},revised).estimated).toBe(0);
});
it("treats reordered exact matches as unchanged and asks before pairing ambiguous installments",()=>{
  const old=merge(settled);
  const replay=merge({...settled,payments:[...settled.payments].reverse()},old);
  expect(replay).toEqual(old);
  expect(bonusChanges(old,replay).every(r=>r.changes.includes("변경 없음"))).toBe(true);
  expect(unchangedPart(settled.payments[0],[old.payments[0],{...old.payments[0],id:randomUUID()}])).toBeUndefined();
  expect(()=>merge({...settled,payments:[{form:"DC",dcContribution:0}]},old)).toThrow("어느 회차");
  expect(()=>merge({...settled,payments:[{form:"DC"},{form:"DC"}]},old,[old.payments[2].id,old.payments[2].id])).toThrow("같은 회차");
});
it("rejects unsupported DC receipt claims and inconsistent expected or canceled awards",()=>{
  for(const fields of [{state:"예정",dcContribution:0},{form:"현금",dcContribution:4},{net:3},{dcContribution:-1}]){
    expect(()=>merge({...settled,payments:[{...settled.payments[2],...fields}]})).toThrow();
  }
  expect(()=>merge({...estimate,confirmed:10})).toThrow();
  expect(()=>merge({...estimate,kind:"PI"},merge(estimate))).toThrow();
});
it("reconciles annual, snapshot and both reports without adding DC, share deliveries or awards to bank cash and assets",()=>{
  const data = {balances:[{id:"a".repeat(20),scope:"account",category:"연금",asOf:"2031-12-31",amount:80,parentId:""}],
    noDebt:true,noDebtConfirmedOn:"2031-12-31",transactions:[],payroll:[],bonuses:[merge(settled,merge(estimate))]};
  const review=makeReview(data,new Date("2031-12-31T03:00:00Z"),[]);
  const snapshot=review.snapshot.data;
  const actual=annualIncome(snapshot,[],2031,"paid");
  expect(actual.bonus).toMatchObject({estimated:{amount:null},confirmed:{amount:null},gross:{amount:99n},cashNet:{amount:40n},stockValue:{amount:36n},dcContribution:{amount:18n}});
  expect(actual.bank.total.amount).toBeNull();
  expect(snapshot.balances.assets).toBe(80n);
  expect(snapshot.bonuses[0]).toMatchObject({grossThroughDate:99n,confirmedLessReceived:21n});
  expect(annualIncome(snapshot,[],2033,"paid").deferred[0]).toMatchObject({amount:21n});
  const earlier=makeReview(data,new Date("2031-02-28T03:00:00Z"),[]).snapshot.data;
  expect(earlier.bonuses[0].grossThroughDate).toBe(80n);
  expect(annualIncome(earlier,[],2031,"paid").bonus.dcContribution.amount).toBeNull();
  for(const text of [reviewMarkdown(review),aiBriefMarkdown(review,"synthetic")]){
    expect(text).toContain("DC 납입");expect(text).toContain("18원");
  }
});

it("warns about shared salary transactions and comparable payslip deposits without linking by guess",()=>{
  const after=merge(settled);
  const slip={scheduledOn:"2031-01-02",paidOn:null,incomeId:"",deposit:null,lines:[{group:"earnings",amount:40}]};
  expect(bonusOverlapWarnings(after,null,{allAwards:[],payroll:[slip]}).join(" ")).toContain("급여명세서");
  expect(after.payments[0].incomeId).toBe("");
  const bank="A".repeat(20);
  after.payments[0].incomeId=bank;
  expect(bonusOverlapWarnings(after,null,{allAwards:[],payroll:[{...slip,incomeId:bank,scheduledOn:null}]})).toHaveLength(1);
});

it("keeps an undated DC allocation out of receipts, and requires explicit pairing before a correction",()=>{
  const first=merge({...estimate,payments:[{state:"예정",form:"DC",planned:55}]});
  expect(first.payments[0].dcContribution).toBeUndefined();
  expect(first.form).toBe("미확인");
  expect(()=>merge({...estimate,payments:[{planned:50}]},first)).toThrow("선택");
  const after=merge({...estimate,payments:[{planned:50}]},first,[first.payments[0].id]);
  expect(bonusChanges(first,after).filter(r=>r.delta)).toEqual([expect.objectContaining({delta:"-5원"})]);
  expect(bonusChanges(first,{...after,payments:[]}).find(r=>r.changes.includes("삭제")).before).toContain("55원");
});

it("uses the same estimate once when a later confirmation and deferred installments span years",()=>{
  const confirmed=merge({...estimate,status:"확정",confirmed:125,estimated:null,payments:[
    {form:"이연 현금",state:"예정",plannedOn:"2032-03-02",planned:25},
    {form:"이연 주식",state:"예정",plannedOn:"2033-03-02",planned:100}]},merge(estimate));
  const snapshot=makeReview({balances:[],payroll:[],transactions:[],bonuses:[confirmed],noDebt:false,noDebtConfirmedOn:null},
    new Date("2031-04-01T00:00:00Z"),[]).snapshot.data;
  expect(annualIncome(snapshot,[],2030,"performance").bonus).toMatchObject({estimated:{amount:130n},confirmed:{amount:125n}});
  for(const year of [2032,2033]){
    const result=annualIncome(snapshot,[],year,"paid");
    expect(result.bonus.confirmed.amount).toBeNull();
    expect(result.deferred).toHaveLength(1);
  }
  expect(snapshot.bonuses[0].futureCash.map(p=>p.amount)).toEqual([25n]);
});

it("does not turn a DC award headline into a scheduled contribution without an installment",()=>{
  const dc=merge({...estimate,form:"DC",plannedOn:"2031-02-10"});
  const snapshot=makeReview({balances:[],payroll:[],transactions:[],bonuses:[dc],noDebt:false,noDebtConfirmedOn:null},
    new Date("2031-01-01T00:00:00Z"),[]).snapshot.data;
  expect(snapshot.bonuses[0].futureCash).toEqual([]);
  const report=annualIncome(snapshot,[],2031,"paid");
  expect(report.awards[0].planned[0].amount).toBeNull();
  expect(report.bonus.dcContribution.amount).toBeNull();
});

const canceled={kind:"PS",performanceYear:2030,status:"취소"};
it.each(["예상","확정"])("allows an explicit cancellation of unpaid %s without dropping the estimate",status=>{
  const before=merge({...estimate,status});
  const after=merge(canceled,before);
  expect(after).toMatchObject({status:"취소",estimated:130});
  expect(merge(canceled,after)).toEqual(after);
});
it.each(["부분 지급","지급 완료"])("rejects cancellation of %s preserving cash and DC",status=>{
  const before=merge({...settled,status,payments:settled.payments.slice(0,3)});
  expect(()=>merge(canceled,before)).toThrow();
  expect(()=>merge({...canceled,payments:[{state:"취소"}]},before,[before.payments[2].id])).toThrow();
  expect(before.payments[2].dcContribution).toBe(18);
  expect(before.payments[0].net).toBe(40);
});
it("does not mix a later confirmation into a canceled award",()=>{
  const before=merge(canceled,merge(estimate));
  expect(()=>merge({...estimate,status:"확정",confirmed:80},before)).toThrow("취소");
});
it("allows regular progression and prevents old notices regressing paid status",()=>{
  const confirmed=merge({...estimate,status:"확정",confirmed:120},merge(estimate));
  const part=merge({...settled,payments:settled.payments.slice(0,3)},confirmed);
  const paid=merge({...estimate,status:"지급 완료"},part);
  expect(merge(estimate,paid)).toEqual(paid);
});
