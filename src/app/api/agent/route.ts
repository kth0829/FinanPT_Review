import { authenticatedReader, AgentError } from "../../../lib/agent/source";
import { answerQuestion, requestSchema, RunError } from "../../../lib/agent/orchestrator";
import { configuredModel, geminiProvider } from "../../../lib/agent/gemini";
import { mockProvider } from "../../../lib/agent/mock";

export const runtime = "nodejs";
const headers = { "Cache-Control":"no-store" };
const recent = new Map<string,number>();
let day = "";
let requests = 0;

function reserveRequest(uid:string) {
  const now = Date.now();
  const today = new Date(now).toISOString().slice(0,10);
  if (today !== day) { day = today; requests = 0; recent.clear(); }
  for (const [user, end] of recent) if (end <= now) recent.delete(user);
  if (requests >= 20 || recent.has(uid)) throw new AgentError(429,"로컬 Gemini 요청 한도에 도달했습니다. 잠시 후 또는 다음 UTC 날짜에 다시 시도하세요.");
  recent.set(uid,now+15000);
  requests++;
}

async function session(request: Request) {
  const token = /^Bearer ([^\s]+)$/.exec(request.headers.get("authorization") ?? "")?.[1] ?? "";
  return authenticatedReader(token);
}
function failure(error:unknown) {
  const known = error instanceof AgentError;
  return Response.json({error:known ? error.message : "Agent 서버에 연결할 수 없습니다.",
    evidence:error instanceof RunError ? error.evidence : []}, {status:known ? error.status : 503,headers});
}

export async function GET(request:Request) {
  try {
    await session(request);
    return Response.json({model:configuredModel()}, {headers});
  } catch (e) { return failure(e); }
}

export async function POST(request:Request) {
  try {
    const {uid} = await session(request);
    if (!request.headers.get("content-type")?.startsWith("application/json")) throw new AgentError(415,"JSON 요청을 사용하세요.");
    const input = requestSchema.safeParse(await request.json().catch(()=>null));
    if (!input.success) throw new AgentError(400,"가상 데이터 질문과 전송 설정을 확인하세요.");
    let provider = mockProvider;
    if (input.data.provider === "gemini") {
      if (!input.data.consent) throw new AgentError(400,"Google 전송 범위를 확인하세요.");
      provider = geminiProvider();
    }
    const result = await answerQuestion(provider,input.data,new Date(),()=>{ if (input.data.provider === "gemini") reserveRequest(uid); });
    return Response.json(result,{headers});
  } catch (e) { return failure(e); }
}
