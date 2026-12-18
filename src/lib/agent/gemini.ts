import { GoogleGenAI, FunctionCallingConfigMode } from "@google/genai";
import { z } from "zod";
import { toolSpecs } from "./tools";
import type { Provider } from "./orchestrator";
import { AgentError } from "./source";

const supported = ["gemini-3.8-flash","gemini-3.5-flash-lite","gemini-4-hydrogen"];
export function configuredModel() {
  const model = process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite";
  if (!supported.includes(model)) throw new AgentError(503,"무료 티어 사용을 확인한 모델을 설정하세요.");
  return model;
}

export function providerError(error:unknown) {
  const e = (error ?? {}) as {status?:number; name?:string; message?:string};
  if (e.status === 401 || (e.status === 400 && /API_KEY_INVALID|API key not valid/i.test(e.message ?? ""))) return new AgentError(401,"Gemini API 키 인증에 실패했습니다.");
  if (e.status === 403) return new AgentError(403,"Gemini 프로젝트 또는 모델 사용 권한을 확인하세요.");
  if (e.status === 429) return new AgentError(429,"Gemini 사용량 한도에 도달했습니다. 할당량을 확인한 뒤 다시 시도하세요.");
  if (e.status === 408 || e.status === 504 || /abort|timeout|timed out|deadline/i.test((e.name ?? "")+" "+(e.message ?? ""))) return new AgentError(504,"Gemini 응답 시간이 초과되었습니다.");
  if (e.status === 503) return new AgentError(503,"Gemini 모델이 일시적으로 혼잡합니다. 잠시 후 다시 시도하세요.");
  if (!e.status) return new AgentError(503,"Gemini 네트워크 연결에 실패했습니다.");
  return new AgentError(502,"Gemini가 요청을 처리하지 못했습니다.");
}
export function geminiProvider(): Provider {
  const apiKey=process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) throw new AgentError(503,"서버에 GEMINI_API_KEY가 설정되지 않았습니다.");
  const model=configuredModel();
  let usedModel=model;
  const ai=new GoogleGenAI({apiKey,vertexai:false,httpOptions:{baseUrl:"https://generativelanguage.googleapis.com",timeout:30000,retryOptions:{attempts:1}}});
  const declarations=Object.entries(toolSpecs).map(([name,t])=>{
    const schema=z.toJSONSchema(t.input);
    delete schema.$schema;
    return {name,description:t.description,parametersJsonSchema:schema};
  });
  return {get model() {return usedModel;}, async start(question,today,allowedNames) {
    const config={maxOutputTokens:1024,systemInstruction:
      "FinanPT의 한국어 금융 조회 도우미입니다. 오늘은 "+today+"입니다. 질문에 필요한 최소 도구만 호출하세요. 월 또는 연도가 생략되면 현재 월 또는 연도를 사용하세요. 금액을 계산하거나 추측하지 마세요. 최종 답변은 확인한 결과입니다. 다음 줄에 도구의 resultRef를 모두 그대로 출력하고, 질문에 맞는 observation을 선택해 해설하세요. 수치와 날짜를 직접 쓰지 마세요. 개인 정보나 후속 질문을 요청하지 마세요."};
    const chat=ai.chats.create({model});
    const first=await chat.sendMessage({message:question,config:{...config,tools:[{functionDeclarations:declarations}],
      toolConfig:{functionCallingConfig:{mode:FunctionCallingConfigMode.ANY,allowedFunctionNames:allowedNames}}}}).catch(e=>{throw providerError(e);});
    usedModel=first.modelVersion || model;
    const calls=first.functionCalls ?? [];
    return {calls:calls.map(c=>({name:c.name??"",args:c.args??{}})),async finish(results){
      const final=await chat.sendMessage({message:results.map((r,i)=>({functionResponse:{name:r.name,id:calls[i].id,response:r.response}})),
        config:{...config, tools:[], responseMimeType:"application/json",
          responseJsonSchema:{type:"object",properties:{
            lead:{type:"string",enum:["확인한 결과입니다.","가상 데이터 기준입니다."]},
            references:{type:"array",items:{type:"string",enum:results.map(r=>r.response.resultRef)}},
            observations:{type:"array",items:{type:"string",enum:[...new Set(results.map(r=>r.response.observation))]}},
          },required:["lead","references","observations"]}}}).catch(e=>{throw providerError(e);});
      usedModel=final.modelVersion || usedModel;
      let body:unknown;
      try { body=JSON.parse(final.text ?? ""); } catch { throw new AgentError(502,"Gemini 답변 형식을 확인하지 못했습니다."); }
      const output=z.object({lead:z.enum(["확인한 결과입니다.","가상 데이터 기준입니다."]),references:z.array(z.string()).max(5),observations:z.array(z.string()).max(5)})
        .safeParse(body);
      if (!output.success) throw new AgentError(502,"Gemini 답변 형식을 확인하지 못했습니다.");
      return [output.data.lead,...output.data.references,...output.data.observations].join("\n");
    }};
  }};
}
