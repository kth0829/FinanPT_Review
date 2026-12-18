import { describe, it, expect } from "vitest";
import { comparePayroll, hasChange } from "../../src/lib/finance/payroll-comparison";

const slip={period:"2032-04",scheduledOn:"2032-04-28",paidOn:null,deposit:null,memo:"",incomeId:"",taxYear:null};
const line=(label,amount,group="earnings")=>({label,amount,group});
const rows=(a,b)=>comparePayroll({...slip,lines:a},{...slip,lines:b}).filter(hasChange);

describe("payroll comparison",()=>{
  it("ignores order and internal IDs while keeping duplicate occurrences",()=>{
    const a=[line("수당",10),line("수당",20),line("수당",20)];
    expect(rows(a,[...a].reverse().map((l,i)=>({...l,id:"test"+i})))).toEqual([]);
    expect(rows(a,a.slice(0,2))).toMatchObject([{label:"수당",changes:["삭제"],delta:"-20원"}]);
  });
  it("shows only the rename when the matching class and amount are unique",()=>{
    expect(rows([line("항목 A",15)],[line("항목 B",15)])).toMatchObject([{changes:["항목명 변경"],delta:"0원"}]);
  });
  it("preserves ambiguous duplicates individually without guessing which one changed",()=>{
    expect(rows([line("수당",10),line("수당",20)],[line("수당",30),line("수당",40)]).map(r=>r.changes))
      .toEqual([["신규 추가"],["신규 추가"],["삭제"],["삭제"]]);
  });
  it("distinguishes amount edits, classification edits and a newly added line",()=>{
    expect(rows([line("수당",20),line("공제",10,"deductions")],
      [line("수당",25),line("공제",10,"separate"),line("추가",3)])).toMatchObject([
      {changes:["금액 변경"],delta:"+5원"},{changes:["분류 변경"],delta:"0원"},{changes:["신규 추가"],delta:"+3원"}]);
  });
  it("distinguishes unknown from a confirmed zero and compares metadata individually",()=>{
    const a={...slip,lines:[line("수당",12)]};
    const b={...a,deposit:0,taxYear:2032};
    expect(comparePayroll(a,b).filter(hasChange)).toMatchObject([
      {label:"실제 입금액",before:"미확인",after:"0원",changes:["금액 변경"]},
      {label:"세법상 귀속연도",before:"미확인",after:"2032",changes:["메타데이터 변경"]}]);
  });
});
