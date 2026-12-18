# 급여·성과급·금융자산·부채·계약연봉 자료 가져오기 · Financial_Data_Import v2

## 계약연봉

- `Financial_Data_Import` v2의 `financialType`은 `contractSalary`, 통화는 KRW, 단위는 원이다. `source`는 근로계약서·연봉 통지서·기타 중 선택한다. `payload`에는 한 기간의 `annualGross`와 `startOn` 키가 필요하다. 판독 불가 시 null을 사용하며 저장 전에 확인한다. 실제 계약연봉은 양의 원화 안전 정수다. 실제 적용일은 YYYY-MM-DD로 적는다. 서명일을 대신 쓰지 않는다.
- 선택 종료일 `endOn`은 해당 날짜를 포함한다. 선택 구성 `components`의 각 행에는 명칭 `label`, 단위 `unit`(월 또는 연), 원화 정수 `amount`가 필요하다. 확인한 0원은 허용한다. 합계를 별도로 계산하지 않는다. 미확인 구성은 추측하지 않고 `reviewItems`에서 안내한다. 계약서 원문, 개인 식별정보, 자유 메모는 추출하지 않는다.
- 동일 시작일은 정정 후보다. 미기재 종료일·출처·구성과 기존 메모를 보존하고 같은 이름의 구성만 단위와 금액을 함께 갱신한다. 명칭이 다르면 별개로 다룬다. 중복 명칭은 구분이 필요하다. 구성은 기존 항목을 합쳐 최대 8개이며 초과분을 자르지 않는다. 변경이 없으면 쓰지 않는다. 실제 지급·성과급·입금 거래에 영향을 주지 않는다.

## 부채 현황

- Financial_Data_Import v2의 `financialType`은 `debts`, `source`는 `banksalad` 또는 `statement`다. 통화 KRW, 단위 원, UTF-8 1 MiB 이하. 독립 문서에 한 시점의 계약별 잔액을 담는다. 앱이 원본을 전송하지 않는다.
- `payload.items`는 최대 100행의 검토 초안이다. 각 행의 `name`은 필수다. 승인 전 `category`(대출 또는 기타 채무), `amount`(현재 원금 또는 실제 사용 잔액), 개별 또는 공통 `asOf`(YYYY-MM-DD)가 필요하다. 미래 평가는 차단한다. 기관 `institution`이 없으면 대응을 직접 결정한다. 실제 0원은 숫자 0으로 기록하고 미확인 금액은 생략하거나 null을 쓴다.
- 확인된 최초 대출액 `originalAmount`, 월 상환 예정액 `monthlyPayment`, 적용 금리 `interestRate`(% 십진 문자열), 상환 방식 `repayment`, 실행일 `openedOn`, 만기일 `maturesOn`만 선택 입력한다. 대출 한도, 실제 상환액, 이자, 일반 카드 결제 예정액은 잔액에 합치지 않는다. 카드론의 실제 채무는 대출로 구분한다. 식별정보와 계좌·계약번호는 입력하지 않는다.
- 선택 항목 `payload.checks`의 각 원문 합계 `amount`에 대해 `category`가 없으면 전체, 있으면 해당 유형의 선택 행만 BigInt로 합산한다. `coverage`가 full이면 미확인 또는 차이 발생 시 차단한다. partial과 unknown은 참고용이다. 원문 대조값, reviewItems와 원본은 검토에만 쓴다.
- 잔액은 대응 근거에서 제외한다. 기관·이름·유형이 같은 단일 후보이고 실행일과 최초 대출액에 충돌이 없을 때만 기존 기록을 자동 선택한다. 동명 중복, 기관 미확인 또는 조건 충돌은 직접 결정한다. 한 기록에 한 행만 허용한다. 새 계약을 기존 계약과 구분할 수 없다면 식별정보 없이 구별 가능한 명칭을 사용하고 다시 비교한다.

## 통합 금융자산 현황

공통 배포 문서는 [FinanPT_Import_Schema.md](../FinanPT_Import_Schema.md)다. `npm.cmd run schema:import`는 앱의 급여·성과급·자산·부채·계약연봉 프롬프트에서 Zod JSON Schema와 가상 예시를 추출한다. 규격 파일을 직접 편집하지 않는다. 변경 후 `npm.cmd run schema:import -- --check`와 가상 예시 파싱 테스트를 실행한다.

| 구분 | 입력 의미 |
|---|---|
| 문서 | `schemaVersion: 2`, `documentType: "Financial_Data_Import"`, `financialType: "assets"`, 출처 `banksalad` 또는 `statement`, `currency: "KRW"`, `unit: "원"` |
| 날짜 | 공통 asOf와 개별 asOf를 지원한다. 날짜를 확인할 수 없으면 비워 두고 앱에서 지정한다. |
| payload.items | 최대 100행. 문서 안에서 고유한 ref, 원문 화면 view, 금액 구분 kind, 표시명 name이 필요하다. ref는 DB 식별자가 아니다. |
| 원문과 분류 | view는 accounts, investments, pensions, other 중 하나다. group은 원문 소계 분류, category는 기존 FinanPT 자산 유형이다. 청약·출자금·ISA·IRP·DC 등의 원문 이름을 유지한다. |
| 금액 구분 | balance는 일반 계좌 잔액, total은 구성 항목을 포함한 계좌 전체액이다. cash는 증권·연금 등의 현금 부분, holding은 개별 상품이다. 포함이 확인된 경우에만 includedIn으로 같은 문서의 total을 참조한다. |
| 원화·소수 | amount, purchase는 0 이상 원화 안전 정수다. profit은 음수를 허용한다. quantity, foreignAmount는 부호 없는 소수 문자열, returnPct, interestRate는 부호를 허용하는 퍼센트 문자열이다. 정수부 최대 24자리, 소수부 최대 18자리다. 원래 통화는 항목별 currency에 기록한다. |
| payload.checks | 최대 100개. 원문 화면과 선택적 group별로 amount, profit, returnPct를 전사한다. full은 해당 목록 전체, partial은 일부, unknown은 범위를 모르는 경우다. 선택 행에서 같은 범위 안에 있는 계좌 전체와 구성 항목은 한 번만 집계한다. 수익률은 단순 합산하지 않는다. |
| reviewItems | 중복 노출·판독 모호성 등 확인할 사항이다. 원본과 함께 검토할 때만 사용하며 저장하지 않는다. |

기존 가져오기 기록의 기관·이름·유형·금액 구분과 확인된 상품 정보로 단일 후보인 계좌와 구성 자산을 대응한다. 명확한 부모 계좌는 같은 상품의 후보 범위를 제한한다. 기존 독립 합산과 포함 관계는 유지하되 새 전체액과 중복 가능성이 있으면 재확인한다. 계좌 내 현금과 상품은 로고만으로 계좌를 연결하지 않는다. 선택 항목이 같은 기존 문서를 두 번 가리킬 수 없다. 동일 자산의 여러 시점은 날짜별로 따로 가져온다. 새로운 날짜의 같은 금액도 새 평가다. 원문과 행 합계의 차이는 원문에서 계산값을 뺀 값이다. 일부 목록의 차액은 저장을 차단하지 않는다.

반영 제외 행은 필수 입력 오류에서 제외한다. 비교 시에는 전체 목록의 검산을 유지하고, 미제공·미확인·반영 제외 및 실제 0원을 구분한다. 신규 전체액과 겹칠 가능성이 있는 미반영 독립 구성 항목은 승인 화면에 안내한다. 미반영 항목은 임의로 연결하지 않으며, 불분명한 경우 반영 후 예상 총액을 보류한다.

범용 Markdown v1은 종전처럼 행별 처리한다. 이 전용 경로는 최종 승인한 변경을 단일 트랜잭션으로 반영한다. 같은 날 전체를 다시 읽어도 변동이 없으면 저장하지 않는다. 금융자산 가져오기에서는 부채, 연금 납입 이력, 거래 및 매매를 생성하지 않는다.

## 급여 입력 계약

외부 AI에서 추출한 급여명세서 한 건을 UTF-8 순수 JSON 또는 Markdown으로 전달한다. 최대 크기는 1 MiB이다. Markdown의 제목과 표는 자유이며 금융값은 하나의 구조화 JSON에서만 읽는다. `json` 코드 블록과 이를 감싼 Markdown 코드 펜스를 지원한다. 기존 FinanPT_Import v1 일괄 양식에는 대시보드의 별도 입력 방식이 있다.

| 필드 | 계약 |
|---|---|
| schemaVersion / documentType | 정수 2 / Financial_Data_Import |
| financialType / source | payroll / payroll_statement |
| currency / unit | KRW / 원 |
| unknownItems / reviewItems | 미확인·검토 사항을 적은 문자열 배열. 식별정보를 제외한다. |
| payload.status | confirmed, estimated, unknown. 일반 명세는 생략 시 confirmed. 예상·미확인 명세는 저장을 보류한다. |
| period / scheduledOn | 급여 대상 연월과 명세서상 급여 지급일. 알 수 없으면 null로 검토한다. |
| cumulativePay | 선택 항목. 해당 연월까지의 누계 급여(원). 당월 및 연간 지급 집계에서 제외한다. |
| lines | 원본 항목의 label, amount, group. 분류는 earnings, deductions, separate, hiwell, farm, unclassified 중 하나다. |
| totals | 원문에 인쇄된 earnings, deductions, separate, net. 인쇄되지 않은 값은 각각 null이다. |

금액은 음수 없는 안전한 JSON 정수 또는 10진 정수 문자열이며, null과 0을 구분한다. 항목별 원장 금액은 기존 안전 정수 범위, 합계 검산은 BigInt를 사용한다. JSON 중복 키, 지수·소수 표기, 알 수 없는 필드, 임의의 원장 ID·거래 연결 지시는 거부한다. 기존 v1 형식은 종전 검증기로 읽는다. 이미 확인된 paidOn, deposit, taxYear, asOf는 보존하며 신규 v2에서는 요청하지 않는다. 프로젝트 릴리스와 문서 규격 버전은 독립적이다.

## 가상 입력

```json
{
  "schemaVersion": 2, "documentType": "Financial_Data_Import",
  "financialType": "payroll", "source": "payroll_statement",
  "currency": "KRW", "unit": "원",
  "unknownItems": [], "reviewItems": [],
  "payload": {
    "status": "confirmed", "period": "2032-04", "scheduledOn": "2032-04-25",
    "cumulativePay": 2400,
    "lines": [
      {"label":"기본급","amount":800,"group":"earnings"},
      {"label":"가상 수당","amount":50,"group":"earnings"},
      {"label":"가상 공제","amount":20,"group":"deductions"},
      {"label":"저축","amount":30,"group":"separate"},
      {"label":"(과표)하이웰포인트","amount":10,"group":"hiwell"}
    ],
    "totals": {"earnings":850,"deductions":20,"separate":30,"net":800}
  }
}
```

## 추출 지침과 검토

대시보드에서 **자료 가져오기 → 외부 AI 금융자료 → 외부 AI 자료 추출 지침 복사**를 누른다. 복사한 텍스트에는 역할·개인정보 제외 지침, 현재 Zod 검증기로 생성한 JSON Schema, 가상 예시가 포함된다. 프롬프트는 `src/lib/finance/financial-data-import.ts`의 `payrollExtractionPrompt()`에서 생성한다. 프롬프트 자체에는 사용자 원장의 값이 없다.

추출자는 새로운 항목의 원본 명칭을 유지하고, 금액에 영향을 줄 수 있는 항목은 모두 lines에 남긴다. 분류할 근거가 없으면 unclassified, 금액을 확인할 수 없으면 null을 쓴다. 미분류 금융 항목을 설명용 메모로 옮기지 않는다. 과표 참고액은 비현금이며 계산에서 제외한다. 예시 결과는 지급 850원, 공제 20원, 별도 저축 30원, 계산 실수령 800원이고 실제 입금은 미확인이다.

## 저장 판단과 실패 사례

| 입력 또는 상태 | 처리와 다음 행동 |
|---|---|
| 잘 형성된 JSON, 설명이 섞인 Markdown, 새로운 지급 항목명 | 초안을 열고 지급·공제·저축 항목 및 원문 합계를 비교한다. |
| 잘못된 문법, 복수 JSON 블록, 누락된 필수 키, 다른 버전·통화·단위 | 입력 원본을 유지한다. 형식 오류를 수정하거나 추출을 다시 요청한다. |
| 금액 누락, 미분류, 지급일 전부 미확인, 개요와 항목 합계 불일치 | 저장을 막는다. 사용자가 원문에서 확인하고 수정하면 다시 검산한다. |
| JSON에 일부 원문 합계 미기재, 이전 양식의 확인된 입금액과 계산 차이 | 경고와 확인된 항목을 함께 표시한다. 적힌 합계와 계산값의 차이는 저장 차단 사유다. |
| 동일 대상·같은 값 / 기존 값 변경 | 변경 없음 또는 중복으로 처리한다. 변경은 대상 선택, 전후 비교, 최종 승인이 필요하다. |
| 같은 달, 서로 다른 지급일 | 명세 수정인지 별도 지급 건인지 사용자가 구분한다. |
| 다른 창에서 먼저 수정 | 기존 승인을 폐기하고 최신 원장과 다시 비교한다. 쓰기 시점에도 원장 트랜잭션이 변경을 검사한다. |
| 새로운 비현금 과표 종류, 연봉계약서·증권자료, 상담 결과 | 기존 기록에 자동 매핑할 수 없다. 원본을 확인하고 지원 유형의 확장을 기다린다. |

단위가 원인지 천 원인지, 복지 항목이 현금인지 과표인지, 출금 예정인지 실제 입금인지 불분명한 자료는 사용자 또는 원문 제공자의 확인이 필요하다. 자동 정규화 API 도입의 근거로 가상 실패 사례만 검토한다. 원본 장기 보관, 자동 재전송 또는 실제 금융자료에 대한 AI 보정은 적용하지 않는다.

## 저장 경계

초안과 원본은 가져오기 화면의 메모리에만 존재한다. 기존 원장에는 승인된 급여 필드와 기존 수동 입력 메타데이터만 기록한다. 선택 필드 statement에는 추출 자료의 종류와 기준일을 기록한다. 원문·검토 메모는 저장하지 않는다. 이미 확인된 입금액·지급일·귀속연도·거래 연결, 미제공 과표 값은 새 자료의 미확인 값으로 지워지지 않는다. 수정 제안의 지급·공제·저축 목록은 전체 명세를 대체하므로 사라지는 행도 전후 비교에서 확인한다. 원문 불명확, 원본과의 일치 및 실입금 확인은 산술 검산과 별도다.

## 급여 문자 직접 입력

국내 KRW 정수 원화 문자에서 대상 월과 현재누계액 제목의 연월을 대조하고 지급 안내의 월·일을 읽는다. 연도 충돌과 연도 경계 지급은 사용자가 확인한다. 지급·공제 구역은 각 행의 명칭과 금액을 읽으며, 중복 명칭과 명시적 0원도 보존한다. 연차·연락처는 제외한다. 미지원 금융 구역과 새 비현금 항목은 검토에 남긴다. 음수·소수·잘못된 단위는 위치와 함께 안내한다.

문자의 개요 네 합계가 모두 있어야 한다. 저축·상환 세부가 없으면 개요 합계를 한 줄로 표시한다. 기존 원장에 상세가 있고 합계가 다르면 사용자가 상세를 대조할 때까지 저장을 막는다. 직접 문자와 외부 JSON은 같은 편집·검산·비교·승인 경로를 거친다. 원문 합계는 초안에서 대조하고, 승인된 원장 상세로 합계를 다시 계산한다.

## 성과급 안내 한 건 · 앱 1.1.5

급여 v1·v2와 같은 문서 판독기를 사용한다. UTF-8 JSON 객체 한 개나 JSON 코드 블록 한 개를 포함한 Markdown을 1 MiB까지 받는다. 아래는 가상의 일부 납입 안내다. 성과급 유형과 실적연도가 같은 기존 건에서 회차를 선택해 보완하는 예시다.

```json
{
  "schemaVersion": 2,
  "documentType": "Financial_Data_Import",
  "financialType": "bonus",
  "source": "bonus_notice",
  "currency": "KRW",
  "unit": "원",
  "payload": {
    "kind": "PS",
    "performanceYear": 2031,
    "status": "부분 지급",
    "payments": [
      { "form": "DC", "state": "지급", "paidOn": "2032-04-02", "dcContribution": 3200 }
    ]
  }
}
```

- 위 문서 상단의 고정값과 payload.kind(PS/PI/기타), performanceYear(네 자리 정수)는 필수다. 확인한 status(예상/확정/부분 지급/지급 완료/취소), form, plannedOn, estimated, confirmed, taxYear, memo, payments만 더한다. 실적연도, 세법상 귀속연도와 실제 지급연도는 서로 독립적이다.
- 회차별 form은 현금, 이연 현금, 주식, 이연 주식, DC, 기타, 미확인을 지원한다. state는 예정, 지급, 취소 중에서 선택한다. 새 회차에는 형태와 상태, 지급 처리한 회차에는 실제 날짜가 필요하다. 날짜는 YYYY-MM-DD, 원화는 음수가 아닌 안전 정수다. 배분 비율 ratioBps는 정수이며 유효 회차의 합은 10000 이하이다.
- plannedOn·planned는 예정일과 예정액이다. paidOn·gross는 실제 지급일과 세전액이다. 현금 net, 주식 receiptValue·security·quantity(소수점 이하 최대 8자리 문자열), DC dcContribution을 구분한다. withholding·deductions·deductionNote는 확인된 원천징수·공제 금액과 설명이다. 세후 수령액을 추정하지 않는다.
- 없는 정보는 생략한다. 허용된 null 또는 빈 문자열로 기존 값을 지울 수 없다. 명시한 0원은 변경 대상이다. 외부 회차 ID와 연결 거래 ID는 거부한다. 실제 스키마는 `src/lib/finance/bonus-import.ts`의 bonusDocument에서 추출 지침 복사 시 생성한다.
- 한 건에 최대 100회차까지 저장한다. 기존 지급 완료 회차는 예정 안내로 되돌리지 않는다. 지급 취소나 정보 정정은 상태와 기존 실제 지급값이 모순되면 보류한다. 기존 회차 삭제는 직접 관리 화면에서 확인하고 처리한다.
- 범용 FinanPT_Import_v1은 별도 양식이다. payments를 생략하면 기존 목록을 유지하고 배열을 주면 전체를 교체한다. 누락 회차와 삭제 경고를 확인한다.

### 성과급 검토와 승인

검토 표에서는 배분 비율을 소수 둘째 자리까지 백분율로 편집한다. 예를 들어 12.34%는 JSON의 `ratioBps` 값 1234와 같다. 예정액과 비율은 초안의 취소되지 않은 회차만 각각 합산한다. 해당 값이 빠진 회차가 있으면 그 합계를 미확인으로 남긴다. 확정 세전 총액을 우선하고, 없으면 예상 세전 총액에서 예정액 합계를 뺀다. 총액이나 예정액 합계가 없으면 차액을 계산하지 않는다. 실제 지급액, 주식 교부 평가액, DC 납입액은 예정액 검산에 섞지 않는다.

전체 계획 여부를 나타내는 필드는 없다. 일부 안내의 차액은 참고용이며 차액만으로 승인을 막지 않는다. 신규 등록은 기본 정보와 회차별 표, 검산 결과를 보여 준다. 기존 건은 변경된 항목을 먼저 표시하고 새 회차를 회차별로 묶는다. 사용자가 검토 단계로 돌아가면 기존 승인과 비교 결과를 무효화한다.

## 1.1.5 공통 규격 검증

앱 버전 1.1.5와 추출 규격 버전 2를 구분한다. 금융자산(assets), 급여(payroll), 성과급(bonus), 부채(debts), 계약연봉(contractSalary)의 추출 지침, JSON Schema와 가상 예시는 각 유형의 검증 코드에서 생성한다. schema:import의 --check와 tests/firebase/asset-import.test.mjs에서 파일 일치 및 다섯 예시의 JSON·Markdown 파싱을 확인한다. 기존 급여 v1 및 FinanPT_Import v1 경로는 유지한다.

형식 일치는 문서 판독 정확도를 보증하지 않는다. 실제 부채 자료 검증은 생략했고 실제 계약서 및 성과급 안내문 추출은 검증하지 않았다. 확인되지 않은 값은 자료에서 추측하지 않고 검토 단계에서 확인한다.
