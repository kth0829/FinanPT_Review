# FinanPT 작업 지침

## 프로젝트 목적

FinanPT는 본인 전용 웹 기반 개인 자산 관리 AI 에이전트다. 자산과 현금흐름을 파악하고 재무 목표와 시나리오를 검토할 수 있도록 돕는다. 데이터의 정확성, 계산의 정확성, AI 기능 순서로 검증한다.

## 기술 스택

- 현재 기반은 Next.js App Router, TypeScript, Tailwind CSS, ESLint, npm이다. 앱 진입점은 `src/app/`에 둔다.
- API는 Next.js Route Handlers를 사용한다. 인증, 문서 DB, 파일 저장에는 Firebase Authentication, Firestore, Firebase Storage를 사용한다.
- 차트는 Recharts, 입력 검증은 Zod, 테스트는 Vitest를 사용한다. 정기 작업에는 Cloud Functions와 Cloud Scheduler를 도입할 계획이다.
- AI는 서버 전용 Multi-LLM Gateway, 오케스트레이터, 제한된 도구 호출로 구성한다. 금융 계산은 별도의 결정론적 계산 엔진이 담당한다.

## 개발 규칙

- 작업 전 기존 파일, 사용자 변경, Git 상태를 확인한다. 작은 단위로 변경하고 `npm run lint`, `npm run build` 등 해당 변경에 맞는 검증을 실행한다. 변경 파일, 실행 명령, 결과, 남은 문제와 다음 단계를 한국어로 보고한다.
- `private/`, 인수인계 파일, `.env.local`, 서비스 계정 키는 로컬에 보관한다. 샘플과 테스트에는 가상값을 사용한다. 인수인계 문서의 재무 정보는 입력 후보로 취급하고 사용자 확인을 거쳐 저장한다.
- 데이터에 출처, 기준일, 검증 상태를 기록한다. 예상·확정·실제 데이터를 구분하고 원본과 파생 집계를 분리한다. 성과급은 귀속연도와 지급연도를 별도로 관리한다.
- 브라우저의 금융 데이터에는 Firebase 인증과 보안 규칙을 적용한다. Admin SDK를 쓰는 서버에서는 인증·UID·소유권을 직접 검증하고 테스트한다.
- LLM에는 제한된 서버 도구를 통해 최소한의 데이터만 제공한다. 외부 전송 전 사용자에게 제공자와 전송 범위를 알리고 승인을 받는다. LLM은 계산 결과를 해설한다.
- 재무 데이터 변경은 사용자 확인 후 적용한다. 자동 거래는 범위에서 제외한다. 외부 연동은 개발 단계와 사용자의 승인 범위에 맞춰 진행한다.
- 주요 기술 결정의 이유와 고려 사항을 `docs/ARCHITECTURE.md`에 기록한다. 최신 법률·세금·금융상품 정보는 공식 출처에서 확인한다.

## 중요 문서

- `README.md` — 로컬 개발 및 실행 명령
- `docs/ARCHITECTURE.md` — 기술 결정과 구성 요소의 책임
- `docs/DATABASE_SCHEMA.md` — Firestore 경로와 데이터 모델 초안
- `docs/DEVELOPMENT_PLAN.md` — 단계별 개발 순서
- `FinanPT_HANDOFF.md` — 로컬 인수인계 원본 및 초기 요구사항
- `private/` — 로컬 개인 금융 자료 보관 위치

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
