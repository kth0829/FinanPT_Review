import { simulationIntent } from "./simulation-tools";
import { AgentError } from "./source";
import type { ToolName } from "./tools";

const topics: { name: ToolName; words: RegExp; label: string }[] = [
  { name:"calculate_net_worth", words:/순자산|net worth/i, label:"순자산" },
  { name:"get_asset_breakdown", words:/구성|유형|자산 배분|breakdown/i, label:"자산 구성" },
  { name:"get_monthly_cashflow", words:/현금흐름|현금 흐름|수입|지출|cash\s?flow/i, label:"월별 현금흐름" },
  { name:"get_bonus_schedule", words:/성과급|보너스|\b(?:PS|PI|bonus)\b/i, label:"성과급 일정" },
  { name:"get_financial_summary", words:/요약|현황|총자산|부채|summary/i, label:"재무 요약" },
];

// Only enumerated topics and validated calendar periods cross the provider boundary.
export function classifyQuestion(question: string, today: string) {
  const simulation=simulationIntent(question,today);
  if(simulation)return simulation;
  const selected = topics.filter(topic => topic.words.test(question));
  if (!selected.length && /자산|빚|재산/.test(question)) selected.push(topics[4]);
  if (!selected.length) throw new AgentError(400,"재무 요약, 자산 구성, 순자산, 월별 현금흐름, 성과급 일정 또는 시나리오의 전망·비교·목표를 질문하세요.");
  const ym = /(?:^|[^\d])((?:19|20)\d{2})(?:-|년\s*)(0?[1-9]|1[0-2])(?:월|(?=[^\d]|$))/.exec(question);
  const year = ym?.[1] ?? /(?:^|[^\d])((?:19|20)\d{2})(?:년|(?=[^\d]|$))/.exec(question)?.[1] ?? String(Number(today.slice(0,4)) + (/작년|지난해/.test(question) ? -1 : /내년/.test(question) ? 1 : 0));
  const monthNumber = ym?.[2] ?? /(?:^|[^\d])(1[0-2]|0?[1-9])월/.exec(question)?.[1];
  const relative = /지난\s*달|전월/.test(question) ? -1 : /다음\s*달/.test(question) ? 1 : 0;
  const date = new Date(Date.UTC(Number(year),Number(today.slice(5,7))-1+relative,1));
  const month = monthNumber ? year+"-"+monthNumber.padStart(2,"0") : date.toISOString().slice(0,7);
  const calls = selected.map(t => ({name:t.name,args:t.name==="get_monthly_cashflow" ? {month} : t.name==="get_bonus_schedule" ? {year:Number(year)} : {}}));
  return { calls, prompt:selected.map((t,i) => t.label+" "+Object.values(calls[i].args).join(" ")).join(", ")+" 알려주세요." };
}
