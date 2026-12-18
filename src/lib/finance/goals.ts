import { z } from "zod";

export const goalTypes = ["결혼 자금", "주택 구입 자금", "목표 금융자산", "기타 재무 목표"] as const;
export const treatments = { expense: "목표 시점의 일시 지출", assetTarget: "목표 시점의 보유 자산" };
export const goalSchema = z.object({
  type: z.enum(goalTypes), name: z.string().trim().min(1).max(100),
  amount: z.number().int().positive().nullable(), targetOn: z.iso.date().nullable(),
  treatment: z.enum(["expense", "assetTarget"]), priority: z.enum(["높음", "보통", "낮음"]),
  status: z.enum(["미확인", "확인"]), memo: z.string().trim().max(500),
}).refine(g => g.status !== "확인" || (g.amount !== null && g.targetOn !== null),
  "확인한 목표에는 금액과 날짜를 입력하세요.")
  .refine(g => g.type === "기타 재무 목표" || g.treatment === (g.type === "목표 금융자산" ? "assetTarget" : "expense"),
    "목표 유형과 자금 용도를 확인하세요.");
export type Goal = z.infer<typeof goalSchema>;

export function remainingTime(day: string | null, today: string) {
  if (day === null) return "기한 미확인";
  const days = (Date.parse(day) - Date.parse(today)) / 86_400_000;
  if (days === 0) return "오늘이 목표일";
  return days > 0 ? days.toLocaleString("ko-KR") + "일 남음" : (-days).toLocaleString("ko-KR") + "일 경과";
}
