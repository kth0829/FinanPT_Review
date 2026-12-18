# Firestore 스키마 초안

사용자 소유 데이터는 `users/{uid}`를 기준으로 구분한다. 사용자 루트 문서 자체는 접근을 차단한다. 구현된 문서만 보안 규칙에 명시하고, 아래의 계획 경로는 기능 도입 시 조회 패턴과 권한을 검증한다.

### 구현된 수동 평가액

`users/{uid}/balances/{id}`에는 현재 평가액 한 건을 저장한다. 문서 ID는 자동 생성하며 사용자 UID는 인증 세션에서 얻는다.

| 필드 | 형식과 의미 |
| --- | --- |
| `scope`, `category` | 계좌 전체액(account), 개별 자산(holding), 부채(debt) 및 구분에 맞는 자산·부채 유형 |
| `name`, `amount`, `asOf` | 필수 이름, 0 이상 안전 정수 범위의 원화 금액, 유효한 YYYY-MM-DD 평가 기준일 |
| `institution`, `accountName`, `memo` | 선택 입력. 미입력 값은 빈 문자열 |
| `parentId` | 개별 자산이 포함된 계좌 전체액 문서 ID. 독립 항목은 빈 문자열 |
| `debtInfo` | 부채 전용 선택 맵. 최초 대출액(originalAmount)·월 상환 예정액(monthlyPayment)은 0 이상 원화 안전 정수, 적용 금리(interestRate)는 음수가 아닌 % 십진 문자열, 상환 방식(repayment)은 100자 이하, 실행일(openedOn)과 만기일(maturesOn)은 선택 날짜다. 실행일이 만기일을 초과할 수 없다. |
| `source`, `status` | 수동 입력(manual), 사용자가 확인한 평가액(confirmed) |
| `createdAt`, `updatedAt` | 서버 타임스탬프. 수정할 때 최초 생성일 보존 |

보관 시 `balances/{id}.archivedAt`에 서버 시각을 기록한다. 현재 합계에는 보관 전 항목만 들어간다. 기존 문서에 이 필드가 없으면 활성 항목이다.

| 사용자별 추가 경로 | 저장 내용 |
| --- | --- |
| `valuations/{balanceId}_{YYYY-MM-DD}` | 항목 ID, 평가일(asOf), 원화 금액, 해당 평가의 집계 구분(scope)과 연결 계좌(parentId), 수동 출처(source), 최초 이력 생성 및 최종 수정 서버 시각(createdAt, updatedAt) |
| `financeSettings/debt` | 사용자의 현재 무부채 확인(none)과 상태 갱신 시각(updatedAt). 문서가 없거나 none이 false이고 등록된 부채도 없으면 부채 미확인 |

같은 항목·날짜에는 한 문서만 존재한다. 같은 날짜를 정정하면 생성 시각은 보존되고 금액과 수정 시각이 갱신된다. 현재 평가액, 이력, 필요한 부채 확인 상태 변경은 한 트랜잭션으로 반영한다. 기존 항목은 조회만으로 이력을 생성하지 않는다. 사용자가 새 날짜를 저장하거나 항목을 보관할 때 이전 평가일의 원본 금액도 같이 보존한다.

가져오기로 사용자가 확인한 잔액도 기존 manual / confirmed 정책을 따른다. 부채의 선택 조건은 최신 balances에만 저장하며 과거 valuations에는 원화 잔액만 기록한다. 기존 문서에는 debtInfo가 없어도 된다. 자료에서 빠진 기존 조건은 유지한다. 현재 부채 변경 시 financeSettings/debt.none을 false로 저장한다. 과거 평가만 저장하면 설정을 건드리지 않는다.

### 수동 거래 원장

`users/{uid}/transactions/{id}`에 실제 거래 한 건을 저장한다. ID는 자동 생성한다. 이체는 출발·도착 계좌를 하나의 문서에 연결한다.

| 필드 | 저장값 |
| --- | --- |
| `kind`, `category` | income은 급여·성과급·이자·배당·기타 수입, expense는 생활비·주거비·식비·교통비·여가비·기타 지출, transfer는 계좌 간 이체·저축·투자계좌 이체·자산 매수·자산 매도 |
| `day`, `amount` | 달력상의 거래일 YYYY-MM-DD, 양의 안전 정수인 원화 금액. 방향은 거래 유형으로 판단 |
| `title`, `memo` | 필수 거래명 최대 100자, 선택 메모 최대 500자 |
| `accountId`, `destinationId` | 사용자 소유 자산 ID. 수입·지출에서는 연결 자산, 이체에서는 출발·도착 자산. 빈 문자열은 미연결 |
| `source`, `status`, `schemaVersion` | manual, actual, 1 |
| `createdAt`, `updatedAt` | 최초 입력 및 최종 수정 서버 시각 |

이미 연결된 계좌를 보관해도 거래 내역은 유지한다. 급여 원장의 금액은 실제 입금액이다. 월별 현금흐름은 거래 문서에서 계산한다.

### 급여 명세와 연결

| 경로 (`users/{uid}` 기준) | 저장값 |
| --- | --- |
| `payslips/{id}` | 명세 헤더. 자동 ID, `recordType=slip`, 대상 연월(period), 실제 지급일(paidOn), 확인한 세법상 귀속연도(taxYear, 미입력 시 null), 실제 입금액(deposit, 미입력 시 null), 연결 수입 ID(incomeId, 미연결 시 빈 문자열), 메모, 항목 수(lineCount), 지급 항목 하나의 위치(earningsIndex) |
| `payslips/{id}_{index}` | 명세 원본 항목. `recordType=line`, payslipId, 0부터 시작하는 index, 지급(earnings)·법정 및 기타 공제(deductions)·별도 저축 및 급여공제(separate) 구분(group), 항목명(label), 원화 금액(amount) |
| `payrollLinks/{incomeId}` | 이 수입 거래에 연결된 payslipId. 연결·교체·해제 및 명세 삭제 시 명세와 함께 갱신 |

입력 순서대로 항목을 저장하고 헤더의 `earningsIndex`가 가리키는 행이 지급 항목인지 규칙에서 확인한다. 이 필드가 없는 기존 헤더는 0번 행을 사용한다.

헤더에 schemaVersion 1, 수동 출처(manual), 사용자 확인 상태(confirmed), 생성·수정 서버 시각을 보존한다. 명세 한 건에 최대 120개 항목을 입력할 수 있다. 같은 대상 월에 여러 명세를 저장할 수 있으며 한 수입 거래에는 명세 하나만 연결할 수 있다. 계산 결과는 원본과 별도로 저장하지 않고 표시 시 계산한다.

### PS·PI 성과급과 지급 회차

| 사용자별 경로 | 주요 원본 필드 |
| --- | --- |
| `bonuses/{bonusId}` | 유형(kind), 실적 귀속연도(performanceYear), 사용자가 확인한 소득 귀속연도(taxYear), 대표 지급 형태(form)와 예정일(plannedOn), 예상 세전 총액(estimated), 확정 세전 총액(confirmed), 지급 상태(status), 메모, 지급 회차 ID 목록(paymentIds), schemaVersion |
| `bonuses/{bonusId}/payments/{paymentId}` | 지급 형태(form), 예정·지급·취소 상태(state), 예정·실제 지급일(plannedOn, paidOn), 회차 예정액(planned), 실제 세전 지급액(gross), 원천징수(withholding), 기타 공제(deductions)와 설명(deductionNote), 실제 수령액(net), 연결 수입 ID(incomeId) |
| 같은 지급 회차의 DC 필드 | form=DC일 때 plannedOn·planned는 예정일·예정액, paidOn은 실제 납입일, 선택 필드 dcContribution은 확인한 납입액이다. state=지급에서만 0 이상의 원화 안전 정수를 허용한다. net은 null, incomeId는 빈 문자열이다. |
| 같은 지급 회차의 배분·주식 필드 | 사용자 입력 비율(ratioBps, 1 단위가 0.01%), 종목(security), 주식 수량(quantity, 소수 8자리까지 문자열 보존), 실제 교부 시점 평가액(receiptValue) |

1.1.5에서도 저장 문서 버전은 1이다. 지급 형태에 DC와 미확인을 추가했다. 과거 문서에 dcContribution이 없으면 미확인으로 읽는다. 안내 출처 bonus_notice는 추출 문서의 구분값이며 사용자 승인 후 저장하는 source는 manual이다.

원화 금액은 0 이상의 안전 정수로 저장하고 미확인 금액·날짜·귀속연도·비율은 null로 보존한다. 두 경로 모두 수동 출처(source), 최초 생성 및 수정 서버 시각(createdAt, updatedAt)을 기록한다. 지급연도는 각 회차의 실제 지급일에서 조회한다. 취소되지 않은 회차의 입력 비율 합은 100% 이하이며 남은 비율과 세후 금액을 자동 배분하지 않는다. 한 성과급에 최대 100회차를 보관한다.

### 후속 모델 초안

| 경로 (`users/{uid}` 기준) | 저장 대상 |
| --- | --- |
| 사용자 문서 또는 프로필 경로 | 통화, 타임존, 목표 기간, 위험 성향 등 프로필 |
| `accounts/{accountId}` | 기관, 계좌 유형, 잔액, 기준일 |
| `assets/{assetId}` | 유형, 종목, 수량, 취득원가, 평가가격, 기준일 |
| `income/{incomeId}` | 소득과 원천징수 정보 |
| `taxRecords/{taxRecordId}` | 실제 세금 기록과 기준연도 |
| `portfolioSnapshots/{snapshotId}` | 기준일별 파생 포트폴리오 집계 |
| `documents/{documentId}`, `reports/{reportId}` | 원본 파일 메타데이터와 보고서 |
| `conversations/{conversationId}/messages/{messageId}` | 대화 메시지 |
| `auditLogs/{logId}` | 재무 데이터와 보안 관련 변경 이력 |

- `DataProvenance`에는 `sourceType`, `status`, `asOf`, `verifiedAt`을 둔다. 예상·확정·실제 상태를 구분하며 실제로 지급된 성과급을 실현 자산에 반영한다.
- 원화는 가능한 한 원 단위 정수로 저장한다. 외화와 소수 수량은 저장 정밀도와 반올림 규칙을 별도로 정의한다.
- 원본 거래 내역과 파생 집계를 분리한다. 클라이언트 규칙과 서버 소유권 검사를 각각 검증한다.
- 프로필을 사용자 문서 필드로 둘지 별도 문서로 둘지는 조회 패턴에 따라 확정한다.

## 금융 Snapshot v1

읽기 전용 보고서는 브라우저 메모리에서 생성한다. 저장용 컬렉션이나 추가 권한은 필요하지 않다. `balances`, `financeSettings/debt`, `transactions`, `payslips`, `bonuses`와 연결된 `payments`가 원본이다. 현재 잔액 문서의 기준일을 사용하며 과거 평가 이력을 복제하지 않는다.

내보낸 JSON은 `version`, `source`, `currency`, 생성 시각(`generatedAt`, UTC), 계산 기준일(`asOf`, 한국), `empty`, `balances`, `transactionDates`, `monthly`, `payroll`, `bonuses`, `warnings`를 제공한다. 모든 원화 필드는 부호 있는 10진 정수 문자열 또는 null이다. 월별 표는 기준월 포함 최근 12개월, JSON은 기준일까지 기록된 전체 수입·지출 월을 포함한다. 미등록 항목은 null, 명시적으로 확인한 0원은 "0", 기록이 없는 목록은 빈 배열로 표현한다. 지급 회차와 계좌 연결 ID는 대조 계산에만 사용한다.

## AI Agent의 파생 출력

Agent는 컬렉션, 보안 규칙, 저장 문서를 추가하지 않는다. 가상 원장에서 필요한 부분으로 Snapshot을 계산하고 `get_financial_summary`, `get_asset_breakdown`, `get_monthly_cashflow`, `get_bonus_schedule`, `calculate_net_worth`가 검증된 부분 결과를 반환한다. 미확인 금액은 null, 확인된 0원은 문자열 `"0"`이다. 도구 기록에는 이름, 성공 여부, 한국 기준일, 모델, 가상 출처, 계산 근거와 확인 상태가 포함된다. 채팅과 실행 기록은 화면을 닫을 때 폐기한다.

## 재무 목표

`users/{uid}/goals/{goalId}`의 문서 ID가 목표 식별자다. `type`은 결혼 자금·주택 구입 자금·목표 금융자산·기타 재무 목표, `name`은 사용자 입력 이름이다. `treatment`는 결혼·주택의 경우 `expense`, 금융자산은 `assetTarget`, 기타는 사용자가 선택한다.

| 필드 | 의미와 제약 |
| --- | --- |
| amount, targetOn | 양의 안전한 정수 원화와 달력 날짜 YYYY-MM-DD. 미확인 목표는 각 필드를 null로 둘 수 있다. |
| priority, status, memo | 높음·보통·낮음, 미확인·확인, 최대 500자의 선택 메모. 확인 상태는 금액과 날짜가 모두 필요하다. |
| source, createdAt, updatedAt | manual 및 서버 생성·수정 시각. 생성 시각은 불변이다. |
| previousUpdatedAt | 생성 시 null. 수정·보관 요청은 읽었던 버전의 수정 시각을 제출한다. |
| archived, archivedAt | 생성 시 false 및 null. 보관 시 true 및 서버 시각. 보관본은 읽기 전용이다. |

소유자에게만 문서 조회·등록·수정·보관을 허용한다. Firestore 규칙은 허용 필드·타입·조합·날짜·버전을 검증하며 삭제와 하위 컬렉션 접근을 차단한다. 클라이언트 트랜잭션은 편집을 시작한 시각의 버전과 비교한다. 목표 배정 자금이나 달성률은 저장하지 않는다.

## 저장 시나리오 v1·v2

`users/{uid}/scenarios/{preset}` 헤더는 세 프리셋 중 하나를 ID로 사용한다. source, startOn, endYear, manualAssets/manualDebt, cash/investment/locked, 세 구분의 연 수익률(bp), monthlyCash/monthlyInvestment, includesBonus, itemCount와 서버 버전 정보를 저장한다. 실제 원장 방식에서는 manualAssets와 manualDebt가 null이다.

같은 컬렉션의 `{preset}_{index}` 행은 지정일 자금(종류·날짜·금액·배분) 또는 목표 선택(사용자 범위 내 목표 ID·선택 당시 용도·평가 범위)이다. 최대 100개 행으로 한 번의 트랜잭션에서 저장한다. 원장의 잔액, 목표 이름·금액, 계산 결과는 복제하지 않는다. 보안 규칙은 소유자, 헤더와 행의 허용 필드·값과 서버 시각을 검증한다. 헤더 변경 시 이전 수정 시각이 일치해야 하고 행 변경은 같은 커밋의 헤더 갱신을 요구한다. 조회 시 누락·고아 행 및 잘못된 조합은 거부한다.

시나리오 헤더 v2에는 shortagePolicy가 필수다. defer는 자금 부족 시 목표 지출 전액 보류, partial은 가용액만 차감한다. 기존 v1은 읽을 때 partial로 해석하며 원본은 사용자 저장 시에만 v2로 변경한다. v2를 v1로 되돌리는 쓰기는 규칙에서 거부한다.

Review Report v2의 simulation 섹션 v3은 결과의 engineVersion, assumptions의 shortagePolicy와 목표별 beforeBalances, available, shortfall, spent, met, outcome을 기록한다. localAnalysis에는 기준일·규칙 버전·출처와 표시 근거가 있다. 선택하지 않으면 null이다. agent.turns는 선택된 가상 대화·도구만 담는다. 금액은 소수점 없는 10진 문자열이며 미확인은 null이다.

## 금융 자료 가져오기 v1

가져오기는 기존 balances/valuations, payslips/payrollLinks, bonuses/payments, goals를 사용한다. 기존 원장 문서의 ID를 유지하므로 거래 및 시나리오 참조를 보존한다. 가져오기 전용 컬렉션 및 Storage 업로드는 없다. 필드 예제와 부분 수정 방법은 README 및 public/FinanPT_Import_v1.md에서 확인할 수 있다.

급여 명세에는 선택 필드 scheduledOn(문자 지급 예정일), taxReferences(하이웰포인트 hiwell, 농산물 포인트 farm의 원화 정수)를 저장할 수 있다. paidOn은 scheduledOn이 있을 때만 null을 허용한다. 기존 v1 문서는 실제 지급일을 그대로 사용한다. 과표 참고액은 지급·공제·별도 저축 행과 분리한다. 실제 지급일 미확인 명세는 지급 실적에 합산하지 않는다.

1.1.4 외부 자료를 승인한 급여 헤더에는 선택 필드 `statement: { source: "payroll_statement", asOf: "YYYY-MM-DD" | null }`를 추가한다. asOf는 가져온 명세의 금융 기준일이고 createdAt·updatedAt은 서버 기록 시각이다. 기존 헤더에 이 필드는 필요하지 않다. 승인 입력 방식(source=manual)과 명세 상태(status=confirmed)는 기존 의미를 유지한다. 실입금 확인은 paidOn과 deposit을 개별 확인한다.

## 급여 문자와 누계 참고액

기존 payslip 헤더의 선택 필드 cumulativePay는 현재누계 급여의 원화 안전 정수(0 이상)이다. 필드가 없는 이전 문서는 그대로 읽는다. scheduledOn은 명세서상의 급여 지급일이다. paidOn·deposit은 독립적으로 확인된 기존 값이며 누락된 입력으로 지우지 않는다. 과표와 누계는 당월 지급 행에 넣지 않는다. 저축·상환 합계만 온 경우 같은 합계의 기존 상세 행을 보존한다. 별도의 원장, 수입 거래, 일괄 마이그레이션은 필요하지 않다.

## 1.1.5 금융자산의 선택 정보

- `users/{uid}/balances/{id}`의 선택 맵 `assetInfo`는 금액 범위 kind를 저장한다. balance·total은 account, cash·holding은 holding에 대응한다. group(원문 분류), code, market, currency, openedOn, maturesOn, interestRate는 확인한 경우에만 저장한다.
- `users/{uid}/valuations/{id}_{asOf}`의 선택 맵 `figures`에는 해당 날짜의 profit(부호 있는 원화 손익), purchase(원문 매입금액), returnPct, quantity, foreignAmount를 둘 수 있다. 원화는 안전 정수, 수량·외화액·백분율은 소수 문자열이다. 외화 평가액은 원래 통화와 원화 평가액이 있어야 반영한다.
- 기존 문서는 두 맵 없이 읽는다. 같은 날에는 누락된 확인값을 보존하고 새 날짜에는 이전 수량 등을 복제하지 않는다. 과거 날짜를 추가해도 현재 상품 정보와 최신 금액은 유지한다. source=manual, status=confirmed는 기존 사용자 승인 의미다. 원본 파일, 화면별 검산 합계, 검토 메모 및 문서 내 임시 참조는 저장하지 않는다. 신규 컬렉션이나 일괄 변환이 없다.

### 계약연봉 · 선택적 신규 이력

`users/{uid}/salaryContracts/{YYYY-MM-DD}`에 시작일별 계약 한 건을 기록한다. 문서 ID는 startOn과 같다. annualGross는 1 이상 안전 정수 원화, endOn은 시작일 이후 또는 같은 날이다. source, memo(최대 500자), endOn, components는 선택이다. components는 최대 8개의 label·unit(월/연)·amount(0 이상 정수 원화) 맵이다. 생성·수정 시각은 서버 시각이며 동일 시작일 정정 시 createdAt은 유지한다. 시작일 정정은 새 키 생성 및 이전 키 삭제를 같은 트랜잭션에 묶는다.

`users/{uid}/financeSettings/salaryRevision`에 updatedAt만 둔다. 계약 문서 변경과 같은 서버 시각이어야 한다. 별도 소득 거래, 금액 사본, 사용자 원문은 만들지 않는다. 급여·성과급·부채 문서에는 변경이 없다.

### 1.1.5 기존 문서와의 호환성

부채의 debtInfo와 계약연봉 이력은 이전 버전의 금융 문서에 없어도 된다. 현재 등록된 부채가 없으면 financeSettings/debt의 명시적인 확인만 무부채로 사용한다. salaryRevision은 계약연봉 동시 수정 검사에만 사용한다. 설정 문서, 급여 헤더·항목, 계약연봉 이력을 각각 보존하며 평가·계약·DC 납입은 수입 거래를 생성하지 않는다. 연결 검증에서는 부모 문서가 없는 사용자 루트와 실제 연결 대상이 누락된 금융 문서를 구별한다.
