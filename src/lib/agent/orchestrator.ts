import { z } from "zod";
import { executeTool, toolSpecs, loadToolSnapshot, type ToolName, type Evidence } from "./tools";
import { AgentError } from "./source";

import { exampleSimulations,simulationTools } from "./simulation-tools";
import { exampleReader } from "./example";
import { classifyQuestion } from "./questions";
import { calendarDay } from "../finance/valuation-history";

export const requestSchema = z.strictObject({
  question:z.string().trim().min(1).max(600), source:z.literal("example"), provider:z.enum(["mock","gemini"]), consent:z.boolean(),
});
export interface Provider {
  readonly model: string;
  start(question:string,today:string,allowedNames?:ToolName[]):Promise<{
    calls:{name:string;args:unknown}[];
    finish(results:{name:ToolName;response:Record<string,unknown>}[]):Promise<string>;
  }>;
}
export type ToolTrace = { name:string; success:boolean; asOf:string; model:string; source:"가상 데이터"; status:string; basis:string; text:string };
export class RunError extends AgentError {
  constructor(error:AgentError, public evidence:ToolTrace[]) { super(error.status,error.message); }
}
export async function answerQuestion(provider:Provider, input:z.infer<typeof requestSchema>, generated = new Date(), reserve?:()=>void) {
  requestSchema.parse(input);
  if (input.provider === "gemini" && !input.consent) throw new AgentError(400,"Google 전송 범위를 먼저 확인하세요.");
  const today = calendarDay(generated);
  const intent = classifyQuestion(input.question,today);
  reserve?.();
  const session = await provider.start(intent.prompt,today,intent.calls.map(c=>c.name));
  if (!session.calls.length) throw new AgentError(502,"모델이 금융 도구를 선택하지 않았습니다.");
  if (session.calls.length>5) throw new RunError(new AgentError(502,"한 요청에서 최대 다섯 도구를 실행할 수 있습니다."),
    [{ name:"도구 호출 한도", success:false, asOf:today, model:provider.model, source:"가상 데이터", status:"전체 실행 거부", basis:"", text:"" }]);
  const snapshot = await loadToolSnapshot(exampleReader(today),generated);
  const example=intent.calls.some(c=>Object.hasOwn(simulationTools,c.name))?exampleSimulations(snapshot):undefined;
  const evidence:Evidence[]=[];
  const trace:ToolTrace[]=[];
  const seen = new Set<string>();
  for (const call of session.calls) {
    const allowed = Object.hasOwn(toolSpecs,call.name);
    const name = call.name as ToolName;
    const row:ToolTrace = {name:allowed ? name : "허용되지 않은 도구", success:false, asOf:today,
      model:provider.model, source:"가상 데이터", status:"실행 거부", basis:"", text:""};
    trace.push(row);
    if (!allowed || seen.has(name)) throw new RunError(new AgentError(502,"허용되지 않거나 반복된 도구 호출입니다."), trace);
    const args=toolSpecs[name].input.safeParse(call.args);
    const wanted = intent.calls.find(t=>t.name===name);
    if (!args.success || !wanted || Object.entries(wanted.args).some(([k,v])=>Reflect.get(args.data,k)!==v)) throw new RunError(new AgentError(502,"도구 입력 형식을 확인할 수 없습니다."),trace);
    try {
      const result = executeTool(name,args.data,snapshot,example);
      evidence.push(result);
      Object.assign(row,{success:true,status:result.status,basis:result.basis,text:result.text});
      seen.add(name);
    } catch {
      throw new RunError(new AgentError(502,"도구 결과를 검증하지 못했습니다."),trace);
    }
  }
  if (seen.size !== intent.calls.length) throw new RunError(new AgentError(502,"요청한 주제 중 일부 도구가 빠졌습니다. 다시 시도하세요."),trace);
  // The model can select explanations supported by this specific calculation.
  // Numeric facts always enter the displayed response through the evidence references.
  const observations = evidence.map(e => {
    if ("facts" in e.value) return "가상 시나리오의 입력 가정과 계산 근거에 따른 조건부 결과입니다.";
    if ("net" in e.value) {
      const net = e.value.net;
      if (net === null) return "확인된 자료가 부족해 순액을 확정할 수 없습니다.";
      const sign = BigInt(net);
      if (e.name === "get_monthly_cashflow") return sign > 0 ? "기록된 수입이 지출보다 많습니다." : sign < 0 ? "기록된 지출이 수입보다 많습니다." : "기록된 수입과 지출이 같습니다.";
      return sign > 0 ? "등록 자산이 확인 부채보다 많습니다." : sign < 0 ? "확인 부채가 등록 자산보다 많습니다." : "등록 자산과 확인 부채가 같습니다.";
    }
    return e.name === "get_bonus_schedule" ? "지급 일정은 현재 자산에 합산하지 않습니다." : "계좌 전체액에 포함된 종목은 합계에서 한 번만 반영합니다.";
  });
  const responses=evidence.map((e,i)=>({name:e.name,response:{
    resultRef:"[[근거"+(i+1)+"]]",method:e.basis,asOf:e.asOf,source:"가상 데이터",status:e.status,observation:observations[i],syntheticResult:e.value,
  }}));
  let prose: string;
  try {
    prose=(await session.finish(responses)).trim();
    if (!prose) throw new AgentError(502,"답변을 받지 못했습니다. 다시 시도하세요.");
  } catch (error) {
    throw new RunError(error instanceof AgentError ? error : new AgentError(502,"답변 생성에 실패했습니다."),trace);
  }
  // Render only validated evidence and neutral framing, including on malformed replies.
  const refs=responses.map(r=>r.response.resultRef);
  const clean=[...refs,...observations].reduce((s,ref)=>s.replaceAll(ref,""),prose);
  const useTemplate=refs.every(ref=>prose.includes(ref)) && /^(?:확인한 결과입니다\.|가상 데이터 기준입니다\.|\s)*$/u.test(clean);
  const answer=useTemplate ? refs.reduce((s,ref,i)=>s.replaceAll(ref,evidence[i].text),prose) : evidence.map(e=>e.text).join("\n");
  return {answer, model:provider.model, evidence:trace, format:useTemplate ? "모델 답변" : "검증된 도구 결과"};
}
