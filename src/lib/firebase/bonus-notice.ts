import { type Bonus, type Payment, isCash } from "../finance/bonuses";
import { bonusChanges, mergeBonusNotice, type BonusPatch } from "../finance/bonus-import";
import { importId } from "../finance/import-format";
import { hasChange } from "../finance/payroll-comparison";
import { payrollTotals } from "../finance/payroll";
import { readFinancialLedgers } from "./snapshot";
import { writeBonus } from "./bonuses";

export async function bonusNoticeRecords(uid:string, patch:BonusPatch) {
  const {ledger}=await readFinancialLedgers(uid);
  return {awards:ledger.bonuses.filter(b=>b.kind===patch.kind && b.performanceYear===patch.performanceYear),
    allAwards:ledger.bonuses, payroll:ledger.payroll};
}
export type NoticeRecords=Awaited<ReturnType<typeof bonusNoticeRecords>>;

function sameReceipt(p:Payment,other:Payment) {
  if(!p.paidOn || p.paidOn!==other.paidOn || p.form!==other.form)return false;
  if(p.form==="DC")return p.dcContribution!=null && p.dcContribution===other.dcContribution;
  if(isCash(p.form) && p.net!=null)return p.net===other.net;
  return p.gross!=null && p.gross===other.gross;
}

export function bonusOverlapWarnings(after:Bonus,previousId:string|undefined,records:Pick<NoticeRecords,"allAwards"|"payroll">){
  const warnings:string[]=[];
  for(const [index,p] of after.payments.entries()) {
    if(p.state!=="지급")continue;
    if(after.payments.slice(0,index).some(other=>sameReceipt(p,other))){
      warnings.push("지급일·형태·금액이 같은 회차가 있습니다. 중복 입력인지 확인하세요.");
    }
    if(p.incomeId && records.allAwards.some(b=>b.id!==previousId && b.payments.some(other=>other.incomeId===p.incomeId))){
      warnings.push("다른 성과급에도 같은 입금 거래가 연결되어 있습니다. 현금흐름에는 거래 한 건만 반영됩니다.");
    }
    if(records.allAwards.some(b=>b.id!==previousId && b.payments.some(other=>sameReceipt(p,other)))){
      warnings.push("다른 성과급에 지급일·형태·금액이 같은 회차가 있습니다. 별도 지급 건인지 확인하세요.");
    }
    if(records.payroll.some(s=>(p.incomeId && s.incomeId===p.incomeId) ||
      (isCash(p.form) && p.net!=null && p.paidOn===(s.paidOn??s.scheduledOn) &&
        (p.net===s.deposit || BigInt(p.net)===payrollTotals(s.lines).net)))){
      warnings.push("급여명세서와 입금 거래 또는 지급일·수령액이 겹칩니다. 동일 지급인지 확인하세요.");
    }
  }
  return [...new Set(warnings)];
}

export async function previewBonusNotice(uid:string,patch:BonusPatch,records:NoticeRecords,target:string,matches:string[],ids:string[]) {
  const previous=records.awards.find(b=>b.id===target)??null;
  if(!previous && records.awards.length && target!=="new")throw new Error("기존 성과급 또는 별도 신규 등록을 선택하세요.");
  if(target && target!=="new" && !previous)throw new Error("기존 성과급을 다시 선택하세요.");
  const after=mergeBonusNotice(patch,previous,matches,ids);
  const items=bonusChanges(previous,after);
  const warnings=bonusOverlapWarnings(after,previous?.id,records);
  // Same notice in simultaneous first-time imports competes for the same document.
  const payments=after.payments.map(p=>JSON.stringify({...p,id:"",dcContribution:p.dcContribution??null})).sort();
  const createId=previous?.id ?? await importId("bonus","notice/"+JSON.stringify({...after,payments}));
  if(!previous && records.awards.some(b=>b.id===createId)){
    throw new Error("같은 안내로 등록한 성과급이 있습니다. 기존 성과급을 선택해 비교하세요.");
  }
  const signature=JSON.stringify([records.awards.map(b=>[b.id,b.updatedAt]),after,warnings,target]);
  const changed=items.some(hasChange);
  return {items,warnings,changed,signature,
    save:async()=>{
      const fresh=await bonusNoticeRecords(uid,patch);
      const again=await previewBonusNotice(uid,patch,fresh,target,matches,ids);
      if(signature!==again.signature)throw new Error("기존 성과급이 변경되었습니다. 다시 비교하고 승인하세요.");
      if(!changed)throw new Error("변경할 정보가 없습니다.");
      return writeBonus(uid,previous,after,previous?undefined:createId);
    }};
}
