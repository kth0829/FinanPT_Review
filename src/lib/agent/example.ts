import type { FinanceReader } from "./tools";

// Public, isolated examples. This reader has no Firebase dependency.
export function exampleReader(today:string): FinanceReader {
  return {
    async balances() { return [
      {id:"example",scope:"account",category:"예금",amount:73000,asOf:today,name:"예제",institution:"",accountName:"",memo:"",parentId:""},
      {id:"debt",scope:"debt",category:"대출",amount:11000,asOf:today,name:"예제",institution:"",accountName:"",memo:"",parentId:""},
    ]; },
    async noDebt() { return false; },
    async transactions() { return [{id:"example-income",kind:"income",category:"기타 수입",day:today,amount:1700,title:"예제",memo:"",accountId:"",destinationId:""}]; },
    async bonuses() { return [{
      kind:"PI", performanceYear:Number(today.slice(0,4))-1, taxYear:null, form:"현금",
      status:"예상", plannedOn:today, estimated:9000, confirmed:null, memo:"", payments:[],
    }]; },
  };
}
