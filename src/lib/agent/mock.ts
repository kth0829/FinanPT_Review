import type { Provider } from "./orchestrator";
import { classifyQuestion } from "./questions";

export const mockProvider: Provider = {
  model:"local-mock",
  async start(question,today) {
    const {calls} = classifyQuestion(question,today);
    return {calls, async finish(results) {
      return results.map(r => r.response.resultRef).join("\n");
    }};
  },
};
