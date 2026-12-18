import { expect, it } from "vitest";
import { answerQuestion } from "../../src/lib/agent/orchestrator";
import { geminiProvider } from "../../src/lib/agent/gemini";

it.skipIf(process.env.FINANPT_LIVE_GEMINI !== "1")("receives a final Gemini answer after a synthetic net-worth tool call", async () => {
  const result = await answerQuestion(geminiProvider(), {
    provider:"gemini", source:"example", consent:true, question:"가상 데이터의 순자산을 알려주세요.",
  });
  expect(result.model).toMatch(/^gemini-/);
  expect(result.evidence.some(e => e.name === "calculate_net_worth" && e.success)).toBe(true);
  expect(result.format).toBe("모델 답변");
  expect(result.answer).toContain("62,000원");
  console.info("Gemini integration", result.model, result.evidence.map(e=>e.name).join(", "), result.format);
}, 75000);

it.skipIf(process.env.FINANPT_LIVE_GEMINI !== "1")("explains a synthetic simulated housing shortfall through Gemini function calling",async()=>{
  const result=await answerQuestion(geminiProvider(),{provider:"gemini",source:"example",consent:true,question:"기준 시나리오 주택 목표 자금은 얼마나 부족한가요?"});
  expect(result.evidence).toMatchObject([{name:"get_goal_funding",success:true,source:"가상 데이터"}]);
  expect(result.answer).toContain(result.evidence[0].text);
  expect(result.answer).toContain("지출 보류");
  expect(result.format).toBe("모델 답변");
},75000);
