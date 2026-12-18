# FinanPT 가져오기 양식 v1

모든 항목은 가상 예제입니다. 새 파일에 필요한 행만 남기고 항목별 고유 key와 값을 직접 확인하세요. 날짜는 YYYY-MM-DD, 금액은 정수 원화로 입력합니다. 지원 필드와 수정 예시는 README의 자료 가져오기 튜토리얼에 있습니다.

```json
{
  "format": "FinanPT_Import",
  "version": 1,
  "records": [
    {
      "type": "balance",
      "key": "demo-account",
      "action": "create",
      "data": {
        "scope": "account",
        "category": "예금",
        "name": "가상 예제 계좌",
        "amount": 1600,
        "asOf": "2030-04-01"
      }
    },
    {
      "type": "balance",
      "key": "demo-holding",
      "parentKey": "demo-account",
      "action": "create",
      "data": {
        "scope": "holding",
        "category": "ETF",
        "name": "가상 예제 종목",
        "amount": 400,
        "asOf": "2030-04-01"
      }
    },
    {
      "type": "balance",
      "key": "demo-debt",
      "action": "create",
      "data": {
        "scope": "debt",
        "category": "대출",
        "name": "가상 예제 대출",
        "amount": 200,
        "asOf": "2030-04-01"
      }
    },
    {
      "type": "payroll",
      "key": "demo-slip-april",
      "action": "create",
      "data": {
        "period": "2030-04",
        "paidOn": "2030-04-30",
        "lines": [
          {
            "group": "earnings",
            "label": "기본급",
            "amount": 120
          },
          {
            "group": "deductions",
            "label": "소득세",
            "amount": 15
          },
          {
            "group": "separate",
            "label": "저축",
            "amount": 5
          }
        ]
      }
    },
    {
      "type": "bonus",
      "key": "demo-ps",
      "action": "create",
      "data": {
        "kind": "PS",
        "performanceYear": 2030,
        "status": "예상",
        "form": "현금",
        "estimated": null
      }
    },
    {
      "type": "goal",
      "key": "demo-goal",
      "action": "create",
      "data": {
        "type": "결혼 자금",
        "name": "가상 예제 목표",
        "treatment": "expense",
        "priority": "보통",
        "status": "확인",
        "amount": 900,
        "targetOn": "2031-12-31"
      }
    }
  ]
}
```
