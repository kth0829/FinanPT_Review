import { z } from "zod";

export const assetKinds = {balance:"계좌 잔액",total:"계좌 전체",cash:"계좌 내 현금",holding:"보유 상품"};
export const assetViews = {accounts:"계좌·현금", investments:"투자", pensions:"연금", other:"기타"};
export const assetText = z.string().trim().min(1).max(100)
  .regex(/^(?!.*(?:@|\d[\d -]{8,}\d))[^<>\r\n]+$/, "식별정보나 계좌번호를 제외하세요.");
const positiveDecimal = z.string().regex(/^(?:0|[1-9]\d{0,23})(?:\.\d{1,18})?$/);
export const signedDecimal = z.string().regex(/^[+-]?(?:0|[1-9]\d{0,23})(?:\.\d{1,18})?$/);
export const krw = z.number().int().nonnegative();
export const assetInfoSchema = z.strictObject({
  kind:z.enum(["balance","total","cash","holding"]),
  group:assetText.optional(), code:z.string().regex(/^[\w.-]{1,24}$/).optional(),
  market:assetText.optional(), currency:z.string().regex(/^[A-Z]{3}$/).optional(),
  openedOn:z.iso.date().optional(), maturesOn:z.iso.date().optional(),
  interestRate:signedDecimal.optional()
});
export const figuresSchema = z.strictObject({
  profit:z.number().int().optional(), returnPct:signedDecimal.optional(), purchase:krw.optional(),
  quantity:positiveDecimal.optional(), foreignAmount:positiveDecimal.optional()
});
export type AssetInfo = z.infer<typeof assetInfoSchema>;
export type Figures = z.infer<typeof figuresSchema>;
export const detailLabels = {
  group:"원문 분류",code:"종목 코드",market:"거래 시장",currency:"원래 통화",
  openedOn:"가입일",maturesOn:"만기일",interestRate:"금리 (%)",profit:"평가손익",
  returnPct:"수익률 (%)",purchase:"확인된 매입금액",quantity:"보유 수량",foreignAmount:"외화 평가액"
};
