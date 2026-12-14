# F-07-9-audit 계획 — 판매자 정보 변경 결정을 ops 감사 체인에 넣는다(LCH-170)

- **무엇**: 기능 F-07-9(정산·커머스·파트너, A등급, 단계 줄 LCH-130·LCH-170)의 목표 안 남은 T1/T2 몫을 다시 가르고, 코드가 필요한 몫 하나(판매자 정보 변경 결정의 ops 감사 체인 편입)를 계획한다. 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다.
- **등급·차례**: A등급(`Batch-Grade: A`). F-07-9 기능 표 등급이 A이고(`docs/BUILD_ORDER.md` F-07-9 행), 이 조각은 그 행의 '남은 것'(`docs/review/plans/F-07-9.md` '남은 T2 운영자 검토 구현' 절 남은 위험 4)을 닫는다. 차례는 ADR-0372·ADR-0381의 A 차례다: **계획 → 시험 → 시험 리뷰(새 세션) → 시험 고정 → 구현 → 구현 리뷰(새 세션) → 지적 반영 → 고친 곳 다시 보기 → 기록**. 이 커밋은 계획과 정본 빈칸만 바꾼다.
- **작업 자리**: 워크트리 `D:/ticketpass-lane-cs-d`, 가지 `claude/lane-cs-d`, 출발 `origin/develop` `bb2cfca1d`(2026-12-08).
- **목표 등급**: F-07-9는 `docs/planning/05-portfolio-scope.md` §7 표에 없어 §1 기본 배정 T1+T2다. 이 조각은 서버 몫이고 기능 문서가 약속한 화면이 없으므로 T1(단위·HTTP·Docker PostgreSQL 통합)로 끝난다(§7 '완료로 바꾸는 법'의 "약속이 없는 서버 몫은 T1 통합 시험으로 끝난다").
- **정본**: `docs/features/settlement.md` §6(판매자 정보 재확인)·§8(로그 이벤트 표)·§11·§12·§13 J-T43·§14·§15, `docs/data.md` `seller_profile_change`·§5, `docs/api/guidelines.md` §8.1 외부 호출 표, `docs/security/asvs/settlement.md` v5.0.0-16.1.1·16.3.3, `docs/features/control-tower.md` §7(감사 체인), ADR-0341 결정 7(감사 기록 받기), ADR-0370 결정 5(ops 받기 재전송 꼴), ADR-0066 결정 12, ADR-0418.

## 0. 맡은 두 몫을 다시 가른 결과

감독이 맡긴 몫은 ① SCR-063 `.stepper` 휴대폰 넘침 고침 ② 파트너 알림·ops 감사 체인 편입이다. 코드를 읽고 정본을 대조한 결과 셋으로 갈렸다.

| 몫 | 판정 | 근거 | 이 계획에서 |
| --- | --- | --- | --- |
| ① SCR-063 `.stepper` 휴대폰 넘침 | **이미 닫힘(T1 끝). 새 코드 묶음 없음** | §0.1 | T2 다시 보기 시나리오만 적는다 |
| ②-가 ops 감사 체인 편입 | **이 묶음(F-07-9-audit)** | 정본 빈칸이 작고 기존 꼴(ADR-0341 결정 7 받기, ADR-0370 결정 5 재전송)을 그대로 따른다 | §1~§7 |
| ②-나 파트너에게 결정 결과 알림 | **범위 밖, 소유자 결정 대기** | §0.2. 파트너 알림 채널 자체가 없고, 무엇을 보일지가 제품 결정이다 | '열린 질문·막는 것' Q-1, settlement §14에 한계로 적음 |

### 0.1 SCR-063 `.stepper` — 이미 닫힘

- **고친 커밋**: `6e43bd215 fix(partner,ds): stepper 줄바꿈과 파트너 360/768 배치를 바로잡는다 (F-07-12)`(2026-12-02, `origin/develop`의 조상). `packages/ds/src/styles/kit.css`의 `.stepper`에 `flex-wrap:wrap`을 더했고, `apps/partner/src/_pages/event-overview/ui/live-view.ts`가 진행 단계 일곱을 휴대폰 세로·태블릿 7칸 격자·데스크톱 가로로 그린다(정본: `docs/design/d5-screen-blueprint.md` §3.9의 SCR-063 행과 §6.3, `docs/frontend.md` §3.9·§5.17 FE-T31).
- **시험**: `packages/ds/test/stepper.test.mjs`(F-07-12 FE-T31, `.stepper` 줄바꿈·간격 = `space.2` 토큰·`.step` 낱말 유지·`.step-line` 축소)와 `tools/web-checks/reflow/partner-mobile.spec.mjs`의 'FE-T31 파트너 라이브 개요' 성공 시험(일곱 단계의 360 한 열·768 한 줄, stepper 상자 `scrollWidth ≤ clientWidth + 1`, 문서 가로 스크롤 0).
- **이 계획 단계에서 다시 돌린 것(2026-12-08, `bb2cfca1d`)**: `node --test packages/ds/test/stepper.test.mjs` **1/1 통과**. 2026-12-02 기록(`docs/review/plans/F-07-12.md` §10)은 실제 Chromium으로 `partner-mobile.spec.mjs` **61/61**이다. 이 Playwright 시험은 CI 작업 흐름에 걸려 있지 않아(`.github/workflows`에 `playwright.reflow.config`·`partner-mobile` 0건) 그 뒤로 다시 돌지 않았다.
- **그래서 남은 것**: `docs/BUILD_ORDER.md` LCH-130 줄 꼬리의 'T1 — SCR-063 `.stepper` 휴대폰 넘침 고침'은 낡은 문장이다(2026-12-04 RECLASS가 F-07-9 비고의 2026-12-02 '남은 것'을 옮겼고, 같은 날 F-07-12가 닫은 것을 반영하지 못했다). 꼬리를 고치는 일은 감독의 기록 커밋 몫이다(이 커밋은 BUILD_ORDER를 바꾸지 않는다). 남은 몫은 아래 T2 다시 보기뿐이다.
- **T2 다시 보기 시나리오(LCH-130·LCH-170 T2, 감독이 `peaket-browser-check`로)**: 무대는 LCH-080과 같은 데모 kind(`docs/review/browser-check/F-07-9/` 기록의 무대)다. 결과는 `docs/review/browser-check/F-07-9/`에 남긴다.
  1. 360×640·768×1024에서 SCR-063 라이브 개요(`/events/{실제 공연 UUID}`): 진행 단계 일곱이 360 한 열·768 한 줄이고, 단계 상자와 문서에 가로 스크롤이 없다.
  2. 같은 두 폭에서 SCR-021 등록 위저드(`/events/new`·`/events/{id}/edit`)의 단계 표시(공용 `.stepper`)가 줄을 바꾸고 문서를 넓히지 않는다.
  3. 같은 두 폭에서 SCR-020 판매자 정보(`/settings/seller`): 7항목·법정 고지·'중개자 지위와 정산' 5행이 360 1열·768 2열, 관리자 [변경 요청]·실무자 이유 글(LCH-170 T2).
  4. 같은 두 폭에서 공연 상세(SCR-002 판매자 줄·[판매자 정보] 모달)와 결제 직전(SCR-011 7항목·고지 본문)의 판매자 표시(LCH-170 T2, 정본 `docs/features/transfer-refund.md` §2.2 표).
  5. 자동 근거: `tools/web-checks`에서 `pnpm install --frozen-lockfile` 뒤 파트너 운영 빌드를 띄우고 `pnpm exec playwright test -c playwright.reflow.config.mjs reflow/partner-mobile.spec.mjs --project=chromium-768 --project=chromium-320`(프로젝트 이름과 제목 `grep`은 그 설정의 `SIZES` 표를 따른다)를 돌려 2026-12-02의 61/61이 지금도 같은지 적는다.

### 0.2 파트너에게 결정 결과 알림 — 범위 밖

- **정본 상태**: d5 §9.1 알림 목록의 파트너 줄(판매 승인·반려, 정산서 통지 등)은 채널이 '콘솔 알림함·이메일†'이지만 파트너 콘솔 알림함과 파트너 이메일 발송은 아무 기능에도 없다(notify §9 GAT-270 '운영 전', settlement §6 정산 계좌 변경 알림도 '운영 전'). 판매자 정보 변경 결과는 그 목록에 줄이 없고, SCR-020 상태 표(d5 §6.1)에는 '변경 검토 중'만 있고 '반려' 상태가 없다.
- **지금 동작**: 반려되면 파트너 `GET /v1/partner/seller-profile`의 `pendingChange`가 null이 되고 값은 그대로라, 파트너는 반려와 사유를 알 수 없다.
- **왜 이 묶음에서 하지 않나**: 알림 채널을 새로 만드는 일은 모든 파트너 알림에 걸리는 별도 기능이다. 화면 안에서만 보이는 최소안(파트너 응답에 마지막 결정·사유를 싣고 SCR-020에 '반려' 상태를 더함)도 운영자가 쓴 사유를 파트너에게 그대로 보일지라는 제품 결정이 필요하다(§8.6 4의 2 '방향을 바꾸는 결정은 멈추고 묻는다'). 그래서 이 커밋은 settlement §14에 한계로만 적고 '열린 질문' Q-1로 넘긴다.

## 1. 지금 있는 것과 빈칸

| 항목 | 지금 있는 것 | 지금 통과하는 시험 | 빈칸(이 묶음) |
| --- | --- | --- | --- |
| 결정 쓰기 | `Promoters.decideSellerChange`(`services/core-svc/src/modules/catalog/application/promoters.ts`)가 `PromoterStore.decideSellerChange`를 부른다. Drizzle 저장소는 `promoter`·`seller_profile_change`를 `FOR UPDATE`로 잠그고 순수 함수 `planSellerChangeDecision`으로 결정한 뒤 `status`·`decided_at`·`decided_by`·`decision_reason`(0068)과 APPLIED면 7항목을 한 트랜잭션에 쓴다 | `seller-change-decision.test.ts` 13, `seller-review.http.test.ts` 10, `f079-seller-profile-review.int.test.ts` 3(Docker) | 결정 뒤 감사 기록을 보낼 상태 칸이 없다 |
| 감사 | 구조화 로그 `seller_profile_change_decided`(결정자·역할·사유·바뀐 칸 전후 값)만 남긴다 | 같은 HTTP 시험의 로그 단언 | 불변 감사 체인(ops-svc `audit_chain`)에 남지 않는다. 로그는 바꿀 수 있고 보존이 짧다 |
| ops 받기 | `POST /internal/v1/ops/audit-records`(ADR-0341 결정 7)가 허용 목록 `AUDIT_INTAKE_PAYLOADS`(`services/ops-svc/src/modules/audit/audit-intake.ts`)의 종류만 받는다: `SHUFFLE_COMMIT_DISCLOSED`·`ADMIN_ACCESS_LOG`·`ACCESS_LOG_PARTITION_PURGE`·`PAYOUT_ACCOUNT_CHANGED` | `audit-intake-http.test.ts`, `audit-intake-payout-account.test.ts` | 판매자 정보 결정 종류가 없다 |
| core → ops 내부 HTTP | `PEAKET_OPS_HTTP_URL`·`PEAKET_INTERNAL_TOKEN`으로 승인 업무·CS 건을 부르는 어댑터가 있다(`http-ops-approvals.ts`, `notify/adapters/http-notify-cs-cases.ts`) | 각 어댑터 시험 | 감사 받기 어댑터가 없다 |
| 재전송 꼴 | payment-svc `payout_account_change.audit_sent_at`·`audit_refused_count`·`audit_failed_at`과 30분 [가정] 재전송(guidelines §8.1 'ops-svc 받기 내부 HTTP' 행) | J-T40 ⑦ | core에는 같은 꼴이 없다 |

- **`admin_data_access`를 쓰지 않는 까닭**: 그 표는 관리 계정의 개인정보 열람·내려받기 접속기록(예매자 명단, settlement §9·ASVS 16.2.1)이다. 판매자 정보 결정은 열람이 아니라 상태를 바꾸는 관리 행위라 감사 기록(감사 체인 한 줄)이 맞다. 관리자가 SCR-065를 연 요청 자체는 게이트웨이 접속기록이 매일 `ADMIN_ACCESS_LOG`로 감사 체인에 복사한다(F-02-4). 판매자 7항목은 공연 상세에 공개하는 법정 표시 정보다(전자상거래법 §13, transfer-refund §2.2).

## 2. 범위와 비목표

**범위**

1. ops-svc 감사 받기에 종류 `SELLER_PROFILE_CHANGE_DECIDED`와 그 payload 허용 칸(`.strict()`).
2. core-svc: 결정 기록을 감사 본문으로 바꾸는 순수 함수, 감사 보내기 포트·HTTP 어댑터, 결정 커밋 직후 한 번 보내기, relay의 재전송 고리, 미전송·거절·영구 실패 저장소 메서드, 지표·로그.
3. core 마이그레이션 하나: `seller_profile_change`에 `audit_sent_at`·`audit_refused_count`·`audit_failed_at`과 미전송 부분 인덱스.
4. 시험(§6)과 정본 빈칸(§3, 이 커밋).

**비목표**

- 파트너 알림(§0.2), SCR-020·SCR-065 화면, openapi·asyncapi·생성물. 공개 계약은 바뀌지 않는다(내부 경로의 본문 모양만 ops 허용 목록에 더한다).
- 결정 규칙(역할·사유·멱등·409)과 7항목 반영. `planSellerChangeDecision`·`decideSellerChange`의 결정 의미는 그대로다.
- 구조화 로그 `seller_profile_change_decided`의 칸(전후 값 포함)은 그대로 둔다. 로그의 개인정보 칸 정리는 '열린 질문' Q-3.
- 2인 승인·재인증(F-07-9 계획 '2인 승인·재인증 판단' 그대로).
- 실기기·실제 cloud(T4), 경보 규칙 파일 배포(§3의 경보는 정본 문장까지, 규칙 파일은 '열린 질문' Q-4).

## 3. 정본 빈칸과 이 커밋에서 채운 것(추천 적용 2026-12-08)

빈칸: settlement §8 로그 이벤트 표·ASVS 16.1.1 로그 목록·16.3.3 보안 이벤트 목록에 판매자 정보 결정이 없고, 결정이 어디에 남는지(로그만)와 ops 받기 실패 때 동작이 정해지지 않았다. 아래를 이 계획 커밋에서 정본에 적었다. 값(시간·횟수)은 정본 위치만 가리킨다.

| 정본 | 더한 것 |
| --- | --- |
| `docs/features/settlement.md` §6 | 판매자 정보 재확인 문단 끝: 결정마다 ops 감사 기록을 남긴다, 파트너 알림은 아직 없다(§14) |
| settlement §8 로그 이벤트 표 | '판매자 정보 변경 결정' 행: 기록 위치·남기는 칸·남기지 않는 칸 |
| settlement §11 | 지표 셋과 경보 |
| settlement §12 | ops 받기 무응답·거절 때 처리 |
| settlement §13 | **J-T43** ①~⑦(이 묶음의 판정 기준) |
| settlement §14 | 판매자 정보 변경 결과 알림 한계 |
| settlement §15 | 운영 확인 행 |
| `docs/data.md` `seller_profile_change` | 감사 칸 셋 |
| data.md §5 | 결정 겹침·감사 두 번 보내기 행 |
| `docs/api/guidelines.md` §8.1 | core-svc → ops 감사 받기 행(§8.7 '외부 호출과 실패 시 동작' 목록) |
| `docs/security/asvs/settlement.md` | 16.1.1 로그 목록, 16.3.3 보안 이벤트 목록 |

- **payload에 결정자 역할을 싣지 않는 까닭**: `seller_profile_change`에는 결정자 ID(`decided_by`)만 있고 역할 칸이 없다. 역할을 싣으려면 칸을 더해야 하고 0068 뒤에 이미 결정된 행은 역할을 모른다. 계약 조건 변경 감사(ASVS 16.3.3, ADR-0320)도 '행위자'만 남기고, 관리 계정의 역할 이력은 ops 감사 체인의 계정 권한 변경 기록(control-tower §7)이 이미 갖는다. 그래서 결정자 계정 ID만 싣는다.
- **사유를 원문이 아니라 SHA-256으로 싣는 까닭**: 사유는 운영자가 쓴 자유 글(1~500자)이라 개인정보가 섞일 수 있고, ops 받기는 사람을 가리키는 칸을 받지 않는다(`audit-intake.ts` 머리 주석). 원문은 core 행(`decision_reason`)에 있고, 감사 체인의 해시로 그 행이 뒤에 고쳐졌는지 대조할 수 있다.
- **이미 결정된 옛 행**: 마이그레이션 뒤 결정된 행(데모 무대의 `seller_profile_change` APPLIED 1건 등)은 보낸 시각이 비어 있으므로 재전송 고리가 한 번 보낸다. 일어난 시각은 그 행의 `decided_at`이다. 일부러 막지 않는다(감사 체인에 빠진 결정이 남지 않게).

## 4. 설계

### 4.1 흐름

1. 운영자가 `POST /v1/ops/promoters/{promoterId}/seller-profile-change-decisions/{requestId}`를 부른다. 결정 트랜잭션은 지금 그대로다. 새 칸은 기본값(보낸 시각·영구 실패 시각 null, 거절 수 0)이라 결정 트랜잭션에 쓸 것이 늘지 않는다. **미전송 = `decided_at IS NOT NULL AND audit_sent_at IS NULL AND audit_failed_at IS NULL`**.
2. `Promoters.decideSellerChange`는 저장소 결과가 `kind: 'decided'`일 때만(같은 결정 재요청 `already`는 빼고) 커밋 뒤 감사를 한 번 보낸다. 보내기의 성공·실패와 상관없이 응답은 지금과 같은 200 본문이다. 보내기는 2초 [가정] 상한이고 어떤 예외도 응답을 바꾸지 않는다(로그만).
3. core relay(`services/core-svc/src/relay.ts`)의 리더 고리 `seller-change-audit-send`가 30분 [가정]마다(정본 guidelines §8.1 새 행) 미전송 행을 결정 시각 차례로 묶음(50건 [가정])씩 읽어 보낸다. relay에 `PEAKET_OPS_DATABASE_URL`(core_ops)이 없으면 고리를 등록하지 않고 경고 한 줄을 남긴다. `PEAKET_OPS_HTTP_URL`·`PEAKET_INTERNAL_TOKEN`이 없으면 보내기 어댑터가 늘 일시 실패를 던진다(행은 미전송으로 남는다).
4. 응답 분류(payment `OpsIntakeHttp`와 같은 뜻, guidelines §8.1): 2xx이고 `accepted: true` → 보낸 시각 채움(`WHERE audit_sent_at IS NULL`). 202 `accepted: false`·400·422 → 거절: 거절 수 +1, 3번 [가정]째면 영구 실패 시각 채움, 로그 `ops_intake_refused`(target `audit`, 사건 키, 까닭 `NOT_ACCEPTED`·`HTTP_400`·`HTTP_422`, 횟수)와 지표. 무응답·연결 실패·401·429·5xx → 일시 실패: 아무 칸도 바꾸지 않는다.

### 4.2 보내는 본문

`POST /internal/v1/ops/audit-records`, 머리 `x-peaket-internal-token`.

```text
eventKey   = "seller-profile-change:{requestId}:decided"
recordType = "SELLER_PROFILE_CHANGE_DECIDED"
recordId   = requestId(uuid)
occurredAt = decided_at(ISO 8601, Z)
payload    = {
  promoterId: uuid,
  actorAccountId: uuid,                 // decided_by
  decision: "APPLIED" | "REJECTED",
  fields: ("legalName"|"representative"|"address"|"phone"|"email"|"businessRegNo"|"mailOrderReportNo")[],  // 요청한 칸 이름, 1~7개, 겹침 없음
  identityReviewRequired: boolean,      // 상호·대표자를 바꾸는 요청인가(기존 도메인 규칙)
  reasonSha256: /^[0-9a-f]{64}$/        // trim한 decision_reason의 UTF-8 SHA-256
}
```

- `fields`는 요청에 든 칸 이름이다(반려여도 무엇을 반려했는지 남긴다). 칸 이름 목록은 `SELLER_PROFILE_FIELDS`(`domain/seller-profile.ts`)와 같아야 하고, ops 쪽 허용 값은 그 이름을 글자로 적는다(서비스끼리 가져오지 않는다).
- ops 허용 칸은 위 여섯뿐이다(`.strict()`). 7항목 값·`reason`·`evidenceRef`·`changes`·계좌 칸은 목록 밖이라 400이다.

### 4.3 마이그레이션(core 다음 번호, 계획 시점 `0079`)

- `ALTER TABLE seller_profile_change ADD COLUMN audit_sent_at timestamptz`, `audit_refused_count integer NOT NULL DEFAULT 0`(CHECK ≥ 0), `audit_failed_at timestamptz`.
- 부분 인덱스 `seller_profile_change_audit_unsent_idx ON (decided_at) WHERE decided_at IS NOT NULL AND audit_sent_at IS NULL AND audit_failed_at IS NULL`.
- 권한은 더하지 않는다: `core_ops`가 0066에서 표 전체 `SELECT, INSERT, UPDATE`와 RLS 정책 `seller_profile_change_ops`(FOR ALL)를 이미 갖는다. `core_app`은 0066에서 회수됐다. `core_partner`는 자기 행 SELECT가 있으나 파트너 응답은 칸을 골라 읽으므로 새 칸이 나가지 않는다(시험 §6 ⑦이 응답 키를 본다).
- 번호는 커밋 직전 `services/core-svc/migrations/`의 마지막 번호 + 1로 정한다(다른 갈래가 0079를 먼저 쓸 수 있다). `meta/_journal.json`과 스냅숏은 생성기로 만든다.

## 5. 바꿀 파일·공개 인터페이스

| 곳 | 파일 | 무엇 |
| --- | --- | --- |
| ops 받기 | `services/ops-svc/src/modules/audit/audit-intake.ts` | `AUDIT_INTAKE_PAYLOADS.SELLER_PROFILE_CHANGE_DECIDED`(§4.2), 머리 주석 |
| core 도메인 | 새 `services/core-svc/src/modules/catalog/domain/seller-change-audit.ts` | 순수 함수와 상수(아래) |
| core 포트 | `services/core-svc/src/modules/catalog/domain/promoter-ports.ts` | `SellerChangeAuditSink`, 저장소 메서드 셋 |
| core 응용 | `services/core-svc/src/modules/catalog/application/promoters.ts`, 새 `application/seller-change-audits.ts` | 커밋 뒤 한 번 보내기, 재전송 `tick` |
| core 어댑터 | 새 `adapters/http-seller-change-audit.ts`, `adapters/db/drizzle-promoter-store.ts`, `adapters/memory-promoter-store.ts`, `adapters/db/schema.ts` | HTTP 보내기·미설정 어댑터, 저장소 메서드(DB·메모리 짝) |
| core 조립 | `catalog.module.ts`, `index.ts`, `src/main.ts`, `src/relay.ts` | 싱크 주입, 리더 고리 `seller-change-audit-send` |
| core 마이그레이션 | 새 `services/core-svc/migrations/00NN_seller_profile_change_audit.sql`, `meta/` | §4.3 |
| 정본(이 커밋) | §3 표 | — |
| 배포 | `deploy/workloads/core-svc`·`deploy/envs/local/demo/core-svc.yaml` | relay에 `PEAKET_OPS_HTTP_URL`·`PEAKET_INTERNAL_TOKEN`·`PEAKET_OPS_DATABASE_URL`이 이미 가는지 구현 담당이 확인하고, 없으면 값만 더한다 |

**공개 인터페이스(이름은 시험과 구현이 함께 쓴다)**

```ts
// domain/seller-change-audit.ts (순수. node:crypto의 createHash만 쓴다)
export const SELLER_CHANGE_AUDIT_RECORD_TYPE = 'SELLER_PROFILE_CHANGE_DECIDED';
export const SELLER_CHANGE_AUDIT_MAX_REFUSALS = 3; // [가정], settlement §12·guidelines §8.1
export function sellerChangeAuditEventKey(requestId: string): string; // "seller-profile-change:{requestId}:decided"
export interface DecidedSellerChange {
  requestId: string; promoterId: string; status: 'APPLIED' | 'REJECTED';
  changes: unknown;            // seller_profile_change.changes 원본(jsonb)
  decidedAt: Date; decidedBy: string; decisionReason: string;
}
export interface SellerChangeAuditRecord {
  eventKey: string; recordType: typeof SELLER_CHANGE_AUDIT_RECORD_TYPE; recordId: string; occurredAt: Date;
  payload: { promoterId: string; actorAccountId: string; decision: 'APPLIED' | 'REJECTED'; fields: SellerProfileField[]; identityReviewRequired: boolean; reasonSha256: string };
}
/** 저장된 결정 하나를 감사 본문으로. 칸 이름이 없거나 모르면 SellerProfileProblem(422 seller-change-invalid)을 던진다 */
export function sellerChangeAuditRecord(row: DecidedSellerChange): SellerChangeAuditRecord;
/** 거절 한 번 뒤의 거절 수와 영구 실패 여부 */
export function nextSellerChangeAuditRefusal(refusedCount: number): { refusedCount: number; failed: boolean };

// domain/promoter-ports.ts
export type SellerChangeAuditRefusal = 'NOT_ACCEPTED' | 'HTTP_400' | 'HTTP_422';
export class SellerChangeAuditRefused extends Error { readonly refusal: SellerChangeAuditRefusal }
export interface SellerChangeAuditSink {
  /** 202 accepted:true면 끝. 거절은 SellerChangeAuditRefused, 그 밖(무응답·401·429·5xx·연결)은 다른 Error */
  send(record: SellerChangeAuditRecord): Promise<void>;
}
// PromoterStore에 더함
listUnsentSellerChangeAudits(limit: number): Promise<DecidedSellerChange[]>;             // 결정 시각·ID 차례
markSellerChangeAuditSent(requestId: string, at: Date): Promise<void>;                   // audit_sent_at IS NULL일 때만
recordSellerChangeAuditRefusal(requestId: string, at: Date): Promise<{ refusedCount: number; failed: boolean }>;

// application/seller-change-audits.ts
export class SellerChangeAudits {
  /** 결정 하나를 바로 보낸다(Promoters가 커밋 뒤 부름). 예외를 밖으로 던지지 않는다 */
  sendOne(requestId: string): Promise<'sent' | 'refused' | 'failed' | 'deferred'>;
  /** 재전송 고리 한 차례. 미전송을 limit개 읽어 보낸다 */
  tick(limit?: number): Promise<{ sent: number; refused: number; failed: number; deferred: number }>;
}
```

- `sendOne`의 `requestId`로 행을 다시 읽을지, 결정 결과에서 바로 본문을 만들지는 구현 담당이 정한다. 다만 본문은 `tick`과 바이트까지 같아야 한다(같은 사건 키에 다른 본문이 가면 ops는 첫 본문만 남긴다).
- 지표(core relay·API 등록부): `seller_change_audit_refused_total`(카운터, 거절마다), `seller_change_audit_failed`(게이지, 영구 실패 행 수), `seller_change_audit_unsent_oldest_seconds`(게이지, 가장 오래된 미전송 결정의 나이, 없으면 0). 이름·경보는 settlement §11.

## 6. 시험 계획

시험 이름은 `J-T43 ①` 꼴로 정본 세부 번호를 단다(장부가 이름으로 찾는다). 보안 시험에는 `[ASVS v5.0.0-16.3.3]`(결정이 보안 이벤트로 남는다)·`[ASVS v5.0.0-16.2.5]`(감사 본문에 민감 값 없음)를 더 단다. 기준 트리(이 계획 커밋)에서 새 동작 시험은 아래 까닭으로 실패해야 한다.

| 층 | 파일 | 시험 | 기준 트리 실패 까닭 |
| --- | --- | --- | --- |
| ops 받기 | 새 `services/ops-svc/test/audit-intake-seller-change.test.ts` | **J-T43 ⑤**: 바른 본문 202·`accepted: true`·SYSTEM 행위자 감사 기록 하나(payload 여섯 칸 + 사건 키·일어난 시각), 같은 사건 키 두 번째는 같은 seq·`duplicate: true`, 목록 밖 칸(`legalName`·`phone`·`email`·`reason`·`evidenceRef`·`changes`) 하나씩 400, `decision: 'IN_REVIEW'` 400, 모르는 칸 이름·빈 `fields`·8개 `fields` 400, 63자·대문자 16진 `reasonSha256` 400, uuid 아닌 `actorAccountId` 400. 400마다 체인 행 0. 끝에 바른 본문 202 대조(거절 시험이 '종류 모름 400'으로 새지 않게, F-07-7 J-T40 ⑦ 선례) | 종류가 허용 목록에 없어 바른 본문도 400 |
| core 도메인 | 새 `services/core-svc/test/seller-change-audit.test.ts` | **J-T43 ②**: `sellerChangeAuditRecord`가 사건 키·종류·기록 ID·일어난 시각과 여섯 칸만 만들고(JSON 키 정확히 여섯), `fields`는 요청 칸 차례, `identityReviewRequired`는 상호·대표자에서만 참, `reasonSha256`은 앞뒤 공백을 뺀 사유의 SHA-256(시험이 `node:crypto`로 실행 중에 계산, 글자 그대로 적지 않음), 7항목 값·사유 원문·근거 서류 문자열이 본문 JSON에 0건. 반려도 `fields`를 싣는다. 칸 없는 `changes`는 422. **J-T43 ④**: `nextSellerChangeAuditRefusal` 0→1·false, 1→2·false, 2→3·true | 모듈이 없어 import 실패 |
| core 응용·HTTP | 새 `services/core-svc/test/seller-change-audit.http.test.ts`(메모리 저장소 + 실제 Nest HTTP + 짝 가짜 싱크) | **J-T43 ①**: 승인·반려 결정 뒤 그 행이 미전송이고, 같은 결정 재요청·다른 결정 409·역할 403·없는 요청 404는 싱크 호출 0이고 미전송 목록이 늘지 않는다. **J-T43 ②**: 싱크가 202면 결정 응답 200과 함께 싱크 호출 1번·보낸 시각 채움·미전송 0. **J-T43 ③**: 싱크가 일시 실패(던짐·2초 넘김)면 응답이 실패 없는 경우와 같은 200 본문(같은 `decidedAt`·`seller`)이고 행은 미전송, 다음 `tick`이 같은 본문으로 보내 채운다. **J-T43 ④**: 싱크가 거절이면 거절 수 1, 세 번째 `tick` 뒤 영구 실패 시각이 차고 네 번째 `tick`은 싱크를 부르지 않으며 로그 `ops_intake_refused`(사건 키·까닭·횟수, 사유 원문·7항목 값 없음)와 `seller_change_audit_refused_total` 3, `seller_change_audit_failed` 1. **J-T43 ⑥**: `sendOne`과 `tick`이 같은 행을 겹쳐 보내도 보낸 시각은 처음 값 그대로이고 싱크가 받은 본문은 바이트까지 같다 | 저장소 메서드·`SellerChangeAudits`·싱크 주입이 없어 실패 |
| core HTTP 어댑터 | 같은 파일 또는 새 `test/http-seller-change-audit.test.ts`(실제 `node:http` 서버) | **J-T43 ②③④**: 경로 `/internal/v1/ops/audit-records`·내부 토큰 머리·본문 다섯 칸, 202 `accepted:true` 성공, 202 `accepted:false`→`NOT_ACCEPTED`, 400→`HTTP_400`, 422→`HTTP_422`, 401·429·500·연결 거부·시간 초과는 거절이 아닌 오류. 주소·토큰이 없으면 미설정 어댑터가 늘 일시 실패 | 어댑터가 없어 실패 |
| Docker 통합 | 새 `services/core-svc/test-int/f079-seller-change-audit.int.test.ts` | **J-T43 ⑦**: 새 마이그레이션 적용 뒤 칸·기본값·CHECK·부분 인덱스가 있고, `core_ops` 연결로 결정 → 미전송 목록(검토 중 행 제외, 결정 시각 차례) → 보낸 시각·거절 수·영구 실패 시각 갱신이 된다. `core_partner`로 파트너 판매자 정보 응답 키에 `audit*` 칸이 없다. **J-T43 ⑥**: 실제 PostgreSQL에서 `markSellerChangeAuditSent` 두 번이 겹쳐도(두 연결) 처음 값이 남는다 | 칸이 없어 SQL 오류·목록 메서드 없음 |
| 회귀 | `seller-change-decision.test.ts`, `seller-review.http.test.ts`, `partner-home.http.test.ts`, `f079-seller-profile-review.int.test.ts`, `audit-intake-http.test.ts`, `audit-intake-payout-account.test.ts` | 결정 의미·응답·권한·기존 받기 종류가 그대로다 | 기준 트리에서 통과 |

- **A등급 실패 상황(시험 리뷰가 대조)**:
  - 경계값: 거절 2번(아직 보냄)·3번(영구 실패), `fields` 1개·7개·8개, 사유 1자·500자의 해시, 결정 시각이 같은 두 행의 차례(ID로 가름).
  - 되돌림: 감사 보내기가 실패해도 결정과 7항목 반영은 되돌리지 않는다(③). 영구 실패 행은 다시 보내지 않는다(④).
  - 장애 주입: ops 무응답·5xx·401·429·연결 거부(③), 202 `accepted:false`·400·422(④), relay와 API가 같은 행을 함께 보냄(⑥).
  - 보안: 본문·로그에 7항목 값·사유 원문·근거 서류·계좌번호 0건(②④), ops가 목록 밖 칸을 400으로 막음(⑤).
- **틀린 구현 후보**(시험 리뷰가 시험이 잡는지 대조): ① 감사 보내기 실패를 503으로 운영자에게 돌려줌 ② 보내기를 결정 트랜잭션 안에서 해 ops 장애가 결정을 막음 ③ 같은 결정 재요청(`already`)에도 보내 체인이 두 줄 ④ 거절을 일시 실패로 세어 영원히 다시 보냄 ⑤ 일시 실패를 거절로 세어 ops 재시작 세 번에 영구 실패 ⑥ 사유 원문이나 7항목 값을 payload에 실음 ⑦ `markSent`가 조건 없이 덮어 보낸 시각이 바뀜 ⑧ 미전송 목록이 검토 중 행까지 줌 ⑨ `fields`를 바뀐 칸(`patch`)으로 만들어 반려가 빈 목록이 됨 ⑩ ops `.strict()`를 빼 목록 밖 칸을 받음.
- **Docker 필요**: 통합 시험 J-T43 ⑥⑦은 Docker PostgreSQL이 필요하다. 시험·구현 담당은 공용 잠금(`D:/ticketpass-locks/lock.sh take docker lane-cs-F-07-9-audit`)을 잡고, 끝나면 반드시 놓는다. 통합 전 `pnpm exec turbo run build --filter=@peaket/core-svc^...`.
- **브라우저 확인**: 이 묶음은 화면을 바꾸지 않아 없다. LCH-130·LCH-170의 T2는 §0.1 시나리오다.

## 7. 게이트(구현 단계)

```bash
pnpm --filter @peaket/ops-svc test test/audit-intake-seller-change.test.ts test/audit-intake-http.test.ts test/audit-intake-payout-account.test.ts
pnpm --filter @peaket/core-svc test test/seller-change-audit.test.ts test/seller-change-audit.http.test.ts test/seller-change-decision.test.ts test/seller-review.http.test.ts test/partner-home.http.test.ts
pnpm exec turbo run build --filter=@peaket/core-svc^...
pnpm --filter @peaket/core-svc test:integration test-int/f079-seller-change-audit.int.test.ts test-int/f079-seller-profile-review.int.test.ts   # Docker 잠금 안에서
pnpm exec turbo run typecheck --filter=@peaket/core-svc --filter=@peaket/ops-svc
pnpm lint
node tools/ci/migration-check.mjs check
python -X utf8 tools/doc-check/check_all.py
node tools/ci/ledger.mjs --scope "J-T43"
node tools/ci/ledger.mjs --batch F-07-9 --require
node tools/ci/roles-check.mjs --base bb2cfca1d --head HEAD
```

- `ledger --scope "J-T43"`은 일곱 세부가 모두 '자동 시험'이어야 한다. F-07-9 행의 장부 범위에 J-T43을 더할지는 감독의 기록 몫이다('기록과 다음').
- 공개 계약(openapi·asyncapi)이 바뀌지 않으므로 `contracts`·`api-client` `gen:check`는 회귀로만 돈다(바뀌면 그 자체가 결함).
- ops-svc는 CLAUDE.md의 '의존 선언 밖 가져오기' 목록에 core-svc 원본을 통합 시험으로 읽는다. 감독은 합치기 전에 ops-svc 통합(F-02-1·F-02-2·F-03-8)도 회귀로 본다.

## 실패 확인

계획 단계에서는 새 시험을 쓰지 않았다. 아래는 기준 트리(`bb2cfca1d`)에서 코드로 확인한 실패 지점이다. 실제 실패 수는 시험 담당이 시험을 쓴 뒤 이 표의 마지막 칸에 채운다.

| 대상 | 기준 트리에서 확인한 것 | 새 시험의 기대 | 실제 수(시험 담당) |
| --- | --- | --- | --- |
| ops 받기 종류 | `AUDIT_INTAKE_PAYLOADS`에 `SELLER_PROFILE_CHANGE_DECIDED`가 없다(`git grep` 0건). `AuditRecordIntakeBody.recordType` enum이 목록에서 만들어지므로 그 종류는 400이다 | J-T43 ⑤의 바른 본문 202 단언이 400으로 실패, 거절 단언은 회귀 대조(끝의 202)에서 실패 | `audit-intake-seller-change.test.ts` **3/3 실패**. 셋 다 바른 본문이 `400 invalid-body`(종류 모름)라서다: 받기·중복 시험은 첫 202 단언, 경계값 시험은 1개 칸 202 단언, 거절 시험은 끝의 대조 202 단언에서 멈춘다(거절 24건 자체는 400이라 통과해 버리므로 대조가 있어야 실패가 보인다) |
| core 도메인 | `domain/seller-change-audit.ts`가 없다 | import 실패로 파일째 실패 | `seller-change-audit.test.ts` **15건 모두 실패**(파일째: `Cannot find module '../src/modules/catalog/domain/seller-change-audit.js'`) |
| core 응용·저장소 | `PromoterStore`에 `listUnsentSellerChangeAudits`·`markSellerChangeAuditSent`·`recordSellerChangeAuditRefusal`가 없고(`promoter-ports.ts`), `Promoters.decideSellerChange`는 결정 뒤 로그만 남긴다(`promoters.ts` 213~250행) | 싱크 호출 1번·미전송 상태 단언이 실패 | `seller-change-audit.http.test.ts` **23건 모두 실패**(파일째: 첫 import `Cannot find module '../src/modules/catalog/adapters/http-seller-change-audit.js'`. 같은 파일이 `application/seller-change-audits.js`·`domain/seller-change-audit.js`와 포트의 새 이름도 가져온다). 응용 10건(J-T43 ① 3·② 1·③ 2·④ 3·⑥ 1) |
| core HTTP 어댑터 | core-svc에 `/internal/v1/ops/audit-records`를 부르는 코드가 0건이다(payment·queue에만 있다) | import 실패 | 같은 파일의 어댑터 13건(② 2·④ 3·③ 8, 위 23건에 듦) |
| 마이그레이션 | `seller_profile_change`에 감사 칸이 없다(0066·0068, data.md ERD) | 통합 시험의 칸·인덱스 단언과 `core_ops` 갱신이 SQL 오류로 실패 | `f079-seller-change-audit.int.test.ts` 4건(⑦ 3·⑥ 1) **미실행(측정 창)**: 09:28부터 Docker 줄에 섰으나 09:43~약 10:53 측정 창(감독 멈춤 파일)으로 잡기가 막혔고 앞 줄이 넷 남아, 감독 지시(2026-12-08)대로 돌리지 않고 커밋한다. 기준 트리에서의 실패 까닭은 타입 검사로만 확인했다: `DrizzlePromoterStore`에 `listUnsentSellerChangeAudits`·`markSellerChangeAuditSent`·`recordSellerChangeAuditRefusal`이 없다(TS2339 11건). 실행하면 칸 시험은 `audit%` 칸 0행으로, 나머지 셋은 없는 메서드 호출로 실패할 것이다. 구현 담당이 §7 게이트에서 Docker 잠금 안에 처음 돈다 |
| 회귀 | 결정 규칙·응답·권한 시험은 기준 트리에서 통과한다 | 구현 뒤에도 통과 | 시험 담당은 회귀를 다시 돌리지 않았다(제품 코드를 바꾸지 않았다). 구현 담당이 §7 게이트에서 본다 |

**시험 담당 기록(2026-12-08, `claude-lanecs-f079-test`, 기준 트리 `c284432bf`)**

- 새 시험 4파일 45건: ops `services/ops-svc/test/audit-intake-seller-change.test.ts` 3(J-T43 ⑤), core `services/core-svc/test/seller-change-audit.test.ts` 15(J-T43 ②④), `services/core-svc/test/seller-change-audit.http.test.ts` 23(J-T43 ①②③④⑥, 어댑터 13 포함), Docker `services/core-svc/test-int/f079-seller-change-audit.int.test.ts` 4(J-T43 ⑥⑦). 계획 §6 'core HTTP 어댑터' 행은 '같은 파일'을 골라 HTTP 시험 파일 끝 묶음에 두었다.
- 돌린 명령: `pnpm exec turbo run build --filter=@peaket/core-svc^... --filter=@peaket/ops-svc^...`(7/7, 캐시), `pnpm --filter @peaket/ops-svc exec vitest run test/audit-intake-seller-change.test.ts`, `pnpm --filter @peaket/core-svc exec vitest run test/seller-change-audit.test.ts test/seller-change-audit.http.test.ts`, 통합(`pnpm exec vitest run --config vitest.integration.config.mjs test-int/f079-seller-change-audit.int.test.ts`, core-svc 폴더)은 측정 창으로 Docker 잠금을 잡지 못해 미실행이다(위 표 마이그레이션 행). `python -X utf8 tools/doc-check/check_all.py` 오류 0·경고 13. `pnpm lint` 통과(뿌리 ESLint는 시험 파일을 보지 않는다). 타입 검사(`tsc --noEmit -p tsconfig.json`): ops-svc 통과, core-svc는 새 시험 세 파일에서만 오류 33건이고 모두 아직 없는 이름 때문이다(새 모듈 셋, 포트의 `SellerChangeAuditSink`·`SellerChangeAuditRefused`·`SellerChangeAuditRefusal`, 저장소 메서드 셋, `AppModule.register`의 `sellerChangeAuditSink`, 메모리 행 감사 칸 셋, 그 형을 따라 생긴 암시 any). 구현이 위 인터페이스를 만들면 사라져야 한다
- 단언 값의 출처: 종류·사건 키 꼴·여섯 칸·남기지 않는 칸은 settlement §8 행과 §13 J-T43, 거절 3번·재전송 30분은 guidelines §8.1 행의 [가정], 칸 이름·기본값·부분 인덱스는 data.md와 이 계획 §4.3. 사유 SHA-256은 시험이 `node:crypto`로 실행 중에 계산한다(글자 그대로 적은 해시 없음).
- **인터페이스 빈칸(§5에 없어 시험이 고른 이름. 구현 담당은 이 이름으로 만들거나 '시험 이의'에 적는다)**: `AppModule.register({ memory: true, …, sellerChangeAuditSink })` 칸 이름, `SellerChangeAudits`는 Nest 공급자(`svc.app.get`)이고 저장소는 `PROMOTER_STORE`로 꺼냄, 메모리 저장소 행(`MemoryCatalogRepository.sellerChanges` 원소)의 감사 칸 `auditSentAt`·`auditRefusedCount`·`auditFailedAt`, `new SellerChangeAuditRefused(refusal)`, `new HttpSellerChangeAuditSink(opsBaseUrl, internalToken)`·`new UnconfiguredSellerChangeAuditSink()`, 로그 `ops_intake_refused`의 칸 `target: 'audit'`·`eventKey`·`refusal`·`count`(payment `settlement-approval-log.ts`와 같은 이름), `tick()`의 답 `{ sent, refused, failed, deferred }`에서 일시 실패는 `deferred`, 영구 실패 뒤 차례는 모두 0, 지표는 관리 포트 `/metrics`에 보인다(API 조립에도 등록).
- **짝 대역**: HTTP 시험의 `ScriptedAuditSink`는 `SellerChangeAuditSink`를 `implements`한다. 대역의 세 결과(끝·`SellerChangeAuditRefused`·그 밖의 Error)가 진짜 어댑터가 내는 셋과 같은지는 같은 파일의 어댑터 묶음이 로컬 `node:http` 대역 서버로 본다(`// real-time:` 표기, `http-payout-registration.test.ts` 선례). 시간 초과 시험은 어댑터의 2초 [가정] 상한을 실제로 기다린다(시험 하나 10초 한도).
- **⑥의 겹침 시험**: 대역 `gate` 모드로 `sendOne`과 `tick`을 ops 앞에서 세운 뒤 하나를 풀어 보낸 시각을 채우고, 시계를 옮긴 뒤 나머지를 푼다. 겹침을 막아 한쪽만 보내는 구현도 통과한다(본문 같음·보낸 시각 처음 값만 본다). 저장소 포트의 조건부 갱신은 같은 시험 끝과 통합 시험 ⑥이 따로 본다.

**시험 리뷰 1차 지적 반영(2026-12-08, `claude-lanecs-f079-test`, `Role: review-fix`·`Fix-By: test`)**

- RV-01: `seller-change-audit.http.test.ts` ③(두 경우)에 `seller_change_audit_unsent_oldest_seconds` 단언 둘을 더했다. 미룬 차례(결정 뒤 30분) 다음에 `RETRY_EVERY_MS / 1000`, 같은 본문으로 보내 채운 차례 뒤에 0이다(settlement §11·§15).
- RV-02: 어댑터 시간 초과 시험이 걸린 시간을 `performance.now()`로 재어 1.5초 이상·2.9초 미만인지 본다(정본 2초 [가정], 3초 상한과 갈림). 기다림은 어댑터 자신의 상한이고 고정 대기는 없다(`// real-time:` 표기에 RV-02를 적음). 시험 한도 10초는 그대로다.
- RV-03: ③(일시 실패 직후와 미룬 차례 뒤)과 ④(3번째 거절로 영구 실패한 뒤)에서 메모리 저장소를 다시 읽어 요청 상태 `APPLIED`와 promoter 7항목(③은 새 값 일곱, ④는 바꾼 전화·이메일과 그대로인 다섯)을 `toEqual`로 본다. 응답 본문이 아니라 저장된 값이다.
- 기준 트리(`803665510` + 이 고침, 측정 창 중이라 단일 파일 vitest만): `pnpm exec vitest run test/seller-change-audit.http.test.ts`(core-svc 폴더) → **파일째 실패**(`Cannot find module '../src/modules/catalog/adapters/http-seller-change-audit.js'`), 시험 수는 그대로 23건(③ 2건과 어댑터 시간 초과 1건에 단언만 더함). 새 단언은 import 실패에 가려 기준 트리에서 따로 실패를 보일 수 없다. 그래서 무엇이 잡히는지는 읽어서 확인했다: RV-01은 지표를 등록하지 않거나(`/metrics에 없다` 단언) 0만 내는 구현에서, RV-02는 상한 3초 이상이거나 1.5초 전에 포기하는 어댑터에서, RV-03은 보내기 실패·거절 뒤 상태나 7항목을 되돌리는 구현에서 실패한다. 다른 시험 파일은 바꾸지 않았다.

## 시험 결과

구현 담당 `claude-lanecs-f079-impl`(2026-12-08, 시험 고정 `c7f61ed59` 위). 시험 파일은 더하거나 고치지 않았다. ops-svc 통합 회귀(F-02-1·F-02-2·F-03-8, 감사 받기와 닿는 파일)도 같은 까닭(Docker 잠금)으로 미실행이다.

**새 시험(J-T43)**

| 시험 | 명령 | 결과 |
| --- | --- | --- |
| ops ⑤ | `pnpm --filter @peaket/ops-svc exec vitest run test/audit-intake-seller-change.test.ts` | 3/3 통과 |
| core 도메인 ②④ | `pnpm --filter @peaket/core-svc exec vitest run test/seller-change-audit.test.ts` | 15/15 통과 |
| core 응용·HTTP·어댑터 ①②③④⑥ | `pnpm --filter @peaket/core-svc exec vitest run test/seller-change-audit.http.test.ts` | 23/23 통과(혼자 돌림 두 번, 패키지 전체 안에서는 부하로 1건 시간 초과 → 다시 23/23) |
| Docker 통합 ⑥⑦ | `pnpm --filter @peaket/core-svc test:integration test-int/f079-seller-change-audit.int.test.ts` | **미실행(잠금)**: 10:57부터 Docker 줄에 섰으나 한 자리 운용(`single`)에서 앞 잠금(lane-obs, 11:25~)이 끝나지 않아 120분 상한(12:57)까지 5번째에 머물렀다. 기준 트리·구현 모두 아직 한 번도 돌지 않았다. 감독 합치기 전 Docker 잠금 안에서 `pnpm exec turbo run build --filter=@peaket/core-svc^...` 뒤 이 파일과 `f079-seller-profile-review.int.test.ts`를 돌려야 한다 |

**회귀·검사**

| 검사 | 명령 | 결과 |
| --- | --- | --- |
| ops 전체 단위 | `pnpm --filter @peaket/ops-svc exec vitest run` | 1977/1977 통과(감사 받기 `audit-intake-http`·`audit-intake-payout-account` 포함) |
| core 전체 단위 | `pnpm --filter @peaket/core-svc exec vitest run` + `node --test "test/migration-*.test.ts"` | vitest 1559건 중 18건 실패 → 실패 파일 아홉을 시험 한도 180초로 혼자 다시 돌려 8파일 통과. 남은 1건 `notify-provider-sms-fallback.test.ts` N-T29 ⑥-f는 `tools/local/e2e/solapi-sim.mjs`의 로컬 설정 값(`webhookKeyHex`) 없음으로 이 변경과 무관(이 묶음이 건드리지 않은 파일). 나머지 17건은 측정 창 뒤 여러 갈래가 함께 돈 부하의 시간 초과(5초·70초)였다. node --test 24/24 |
| core 회귀 셋(계획 §7) | `seller-change-decision.test.ts`·`seller-review.http.test.ts`·`partner-home.http.test.ts` | 13/13·10/10·17/17 |
| platform | `packages/platform` `vitest run test/metrics.test.ts test/metric-rules.test.ts` | 26/26(metric-rules 둘은 부하로 5초 초과 → 한도 120초로 10/10). `METRICS_REGISTRY`가 든 서비스 조립은 core·ops 전체 단위가 함께 본다 |
| 빌드·타입 | `pnpm exec turbo run build --filter=@peaket/platform`, `turbo run build --filter=@peaket/core-svc^...`, `turbo run typecheck --filter=@peaket/core-svc --filter=@peaket/ops-svc` | 통과(16/16) |
| lint | `pnpm lint` | 통과 |
| 마이그레이션 | `node tools/ci/migration-check.mjs check`·`roles`, `n1 --files 0079,0080` | 통과. Squawk(`migration-check.mjs squawk`, 컨테이너)는 Docker 잠금을 잡지 못해 미실행 |
| 문서 | `python -X utf8 tools/doc-check/check_all.py` | 오류 0·경고 13 |
| 장부 | `node tools/ci/ledger.mjs --scope "J-T43"`, `--batch F-07-9 --require` | J-T43 7항목 모두 자동 시험(A 7). F-07-9 8항목 통과(J-T43을 F-07-9 범위에 더할지는 감독 기록 몫, Q-2) |

**마이그레이션 번호**: `0079_seller_profile_change_audit.sql`(칸 셋, 거절 수 CHECK를 `NOT VALID`로 더하고 같은 파일에서 `VALIDATE`, 0071과 같은 꼴), `0080_seller_profile_change_audit_unsent_idx.sql`(`-- peaket:no-transaction`, 부분 인덱스 CONCURRENTLY, 0076·0077과 같은 꼴). 커밋 직전 `git fetch` 뒤 origin/develop의 마지막은 0078이었고 다른 가지·워크트리에 0079~0081이 없었다. SQL과 `_journal.json`은 손으로 썼다: drizzle 스냅숏이 0055에서 끊겨 생성기를 돌리면 0056 뒤 전부가 다시 나온다(0056 뒤 모든 마이그레이션이 같은 관례). `schema.ts`에는 칸 셋·CHECK·부분 인덱스를 같은 이름으로 적었다.

**계획과 다른 곳(구현 리뷰가 볼 곳)**

1. **platform 토큰 `METRICS_REGISTRY`**: HTTP 시험이 `register` 부르기 없이 관리 포트 `/metrics`에서 지표 셋을 읽는다(시험이 고른 '지표는 관리 포트에 보인다'). 모듈 공급자가 서비스 레지스트리를 받을 길이 없어 `packages/platform/src/metrics.ts`에 토큰을 두고 `platformRoot`가 선택 매개변수로 받아 `createService`가 `metrics.registry`를 넘긴다. 더하기만 한 변경이고 openapi 조립에서는 undefined다. `SellerChangeAudits`가 `@Optional()`로 받아 스스로 붙이고, relay는 `register(relay.registry)`를 부른다. 공용 뼈대의 새 약속이라 ADR로 남길지는 감독이 정한다.
2. **저장소 메서드 둘을 더했다**: `findSellerChangeAudit(requestId)`(`sendOne`이 저장된 행으로 본문을 만들어 `tick`과 바이트까지 같게), `sellerChangeAuditBacklog()`(게이지 둘의 원천. 긁을 때 한 번 읽고 실패하면 직전 값을 둔다, ops access-review 지표와 같은 꼴. 그래서 relay 차례 사이에도 미전송 나이가 자란다). 영구 실패 수 읽기는 작은 표를 센다(못 잼: EXPLAIN 없음, 판매자 정보 변경 요청은 파트너당 몇 건이라 표가 작다).
3. **ops 허용 칸 `fields`에 겹침 거절**(refine)을 더했다. 계획 §4.2 '겹침 없음'. core도 본문을 만들 때 칸 이름의 겹침을 없앤다.
4. **로그 `ops_intake_refused`는 거절마다** 남기고 `failed` 칸을 더한다(payment는 영구 실패 때만). 칸은 사건 키·까닭·횟수·종류뿐이다. 일시 실패는 `seller_change_audit_deferred`(사건 키·오류 이름)로 남긴다.
5. **배포 값은 고치지 않았다**: core의 outboxRelay가 워크로드·데모 값 모두 꺼져 있다. 데모 core 값에 `PEAKET_OPS_HTTP_URL`은 있다. relay는 `PEAKET_OPS_DATABASE_URL`(core_ops)이 없으면 고리를 걸지 않고 경고, 주소·토큰이 없으면 늘 일시 실패(행이 미전송으로 남아 경보로 보인다).
6. 결정자·사유가 빈 옛 결정 행은 빈 값으로 보내 ops 400 → 3번째에 영구 실패로 둔다(조용히 감사에서 빠지지 않게). 결정 경로(0068)는 둘을 늘 쓰므로 실제로는 없다.

**시험 이의**: 없음.

- **감독 통합 실행(2026-12-08T14:25~14:27+09:00, Docker 잠금 `lane-cs-F-07-9-audit`)**: `pnpm exec turbo run build --filter=@peaket/core-svc^...` 뒤 `vitest run --config vitest.integration.config.mjs test-int/f079-seller-change-audit.int.test.ts test-int/f079-seller-profile-review.int.test.ts` → 2파일 **7/7 통과**(J-T43 ⑥⑦ 4건 포함, 0079·0080 실제 PostgreSQL 적용). develop 위로 다시 쌓을 때 platform `index.ts`·`metrics.ts`(F-01-11-s4 `DB_POOL_METRICS`)와 core `relay.ts`(F-07-16-g3 멈춤 포트)가 겹쳐 양쪽 줄을 모두 살려 풀었고, platform 빌드 뒤 core·ops·platform typecheck 16/16, core 51·ops 6·platform metrics 16 다시 통과. Squawk는 이 PC에 실행 파일이 없어 CI(migration-check)가 본다. ops-svc 통합 회귀(F-02-1·F-02-2·F-03-8)는 감사 받기에 종류 하나를 더한 변경이라 CI ci-node가 본다.

## 리뷰

### 계획 자체 점검

| 항목 | 판정 | 근거 |
| --- | --- | --- |
| 맡은 두 몫을 코드로 다시 확인했는가 | 통과 | §0. stepper는 `6e43bd215`로 닫혀 있고 지금 트리에서 ds 시험 1/1, 감사는 코드 0건, 알림은 채널 0건 |
| 정본 빈칸을 구현 전에 채웠는가 | 통과 | §3 표의 열한 곳. 값은 [가정] 표시와 함께 정본에만 두고 이 계획은 위치를 가리킨다(§4의 숫자는 정본 문장을 되풀이한 것) |
| 방향을 바꾸는 결정을 스스로 정하지 않았는가 | 통과 | 파트너 알림·화면 반려 상태는 Q-1로 넘겼다. 감사 편입은 기존 받기·재전송 꼴을 그대로 따른다 |
| 감사 본문에 민감 값이 없는가 | 통과 | §4.2. 7항목 값·사유 원문·근거 서류·계좌 없음, 결정자는 계정 ID만 |
| 결정 응답·트랜잭션을 바꾸지 않는가 | 통과 | §4.1. 보내기는 커밋 뒤, 실패해도 같은 200 |
| A등급 실패 상황(경계·되돌림·장애 주입)을 시험에 넣었는가 | 통과(계획) | §6 'A등급 실패 상황'과 틀린 구현 후보 열 |
| 정본 값을 옮겨 적지 않았는가 | 통과 | 30분·3번·2초·50건은 정본(guidelines §8.1·settlement §12)의 [가정]이고 구현 상수는 그 위치를 주석으로 가리킨다 |
| Docker·브라우저 필요를 밝혔는가 | 통과 | §6 끝. Docker는 통합 시험만, 브라우저는 이 묶음에 없음 |
| A 표시 | 통과 | 기능 표 등급 A, 계획 커밋에 `Batch-Grade: A`. 이 조각만 보면 §8.6 3의 A 대상(돈·좌석·순번)이 아니고 감사·권한이라 B 성격이지만, F-07-9 행 등급을 따라 구현 리뷰까지 한다 |

### 시험 리뷰

- **상태**: 1차 끝(2026-12-08, `claude-lanecs-f079-test-review`). 받은 것: `git diff c284432bf 803665510 -- services`(새 시험 4파일), 이 계획 §1~§6·'실패 확인', 정본(settlement §6·§8 '판매자 정보 변경 결정' 행·§11·§12·§13 J-T43·§15, data.md `seller_profile_change`·§5 행, guidelines §8.1 core → ops 감사 받기 행, ASVS settlement 16.1.1·16.3.3), ADR-0370 결정 5 선례(payment `ops-intake-http.ts`의 분류), 장부. 시험 담당 요약은 받지 않았다.

#### 판정

- **판정: 시험 고칠 것(지적 3: 중간 1·낮음 2). 시험 고정 아님.** 높음·보안 지적은 없다. 판정 기준 ①~⑦의 핵심 단언과 A등급 실패 상황(거절 2·3번 경계 양쪽, 일시 실패와 거절 가르기, 바로 보내기·재전송 겹침, ops 실패·거절에도 같은 200, 본문·로그의 사유 원문·7항목 값 0건)은 실패할 수 있는 단언으로 덮였다. 남은 것은 정본이 경보를 거는 지표 하나가 시험에 없고(RV-01), 정본 값 2초와 '되돌리지 않는다'가 구별되지 않는 것(RV-02·RV-03)이다. 시험 담당이 고친 뒤(`Role: review-fix`·`Fix-By: test`·`Finding: RV-NN`) 이 절에서 다시 보고 고정한다.
- **장부**: `node tools/ci/ledger.mjs --scope "J-T43"` → 항목 7, 자동 시험 7, 빈칸·ID만 0, 등급 A 7.
- **기준 트리에서 직접 돌린 것(2026-12-08, `803665510` 작업 폴더, 측정 창 중이라 단일 파일 vitest만 하나씩)**: ops `test/audit-intake-seller-change.test.ts` **3/3 실패**, 셋 다 바른 본문의 `400`(종류 모름)이 첫 202 단언·1개 칸 202 단언·끝 대조 202 단언에서 걸림(계획 '실패 확인'과 같다). core `test/seller-change-audit.test.ts` **파일째 실패**(`Cannot find module '../src/modules/catalog/domain/seller-change-audit.js'`). core `test/seller-change-audit.http.test.ts` **파일째 실패**(`Cannot find module '../src/modules/catalog/adapters/http-seller-change-audit.js'`). 셋 다 의도한 까닭이다. 통합 시험 `test-int/f079-seller-change-audit.int.test.ts`는 측정 창(`D:/ticketpass-locks/pause`)으로 Docker를 쓰지 않아 **읽기로만** 봤다: 심는 SQL의 칸 이름(`promoter`·`promoter_contract`·`seller_profile_change`)이 0066·0068·`schema.ts`와 맞고, `core_ops`는 0066의 `seller_profile_change_ops`(FOR ALL) 정책과 `SELECT, INSERT, UPDATE` 권한이 있으며, 파트너 응답 키 `pendingSellerChange.requestId`는 openapi `SellerProfile`·`sellerChangeSummary`와 맞다. 구현 뒤 실패해도 시험 쪽 까닭이 될 자리는 찾지 못했다.

#### 판정 기준 대조(J-T43)

| 세부 | 덮는 시험(단언) | 판정 |
| --- | --- | --- |
| ① | http ① 셋: commander 승인 뒤 감사 칸 `{null,0,null}`·미전송 목록 원소 전체 `toEqual`(사유 trim 포함), 같은 결정 재요청 200·다른 결정 409·`cs_agent`·`cs_lead`·`viewer` 403·없는 요청 404 둘 뒤 싱크 본문 수 1 그대로·미전송 `[reqA]` 그대로, 결정 시각·ID 차례와 검토 중 제외·limit | 덮임 |
| ② | 도메인: 본문 전체 `toEqual`, JSON 키 정확히 다섯·여섯, 요청 칸 차례, `identityReviewRequired` 다섯 경우, 사유 trim·1자·500자 해시(실행 중 계산), 반려도 칸 이름, 저장 값 이상 422. http ②: 승인 본문 전체 `toEqual`·보낸 시각 채움·반려 본문·새는 값 0건. 어댑터: 경로·토큰 머리·`content-type`·본문 다섯 칸, `duplicate:true`도 끝 | 덮임 |
| ③ | http ③(연결 거부·시간 초과 대역): 같은 200 본문(ID만 뺀 전체 비교)·`decidedAt`·`seller`, 거절 수 0, 미룬 차례 `deferred:1`, 다음 차례 `sent:1`·같은 본문 3개 바이트 같음·일어난 시각 = 결정 시각. 어댑터: 401·403·429·500·503·연결 거부·응답 없음·미설정이 거절 아닌 오류 | 덮임(RV-02·RV-03 보강) |
| ④ | 도메인 0→1·1→2 false, 2→3 true. http ④(`NOT_ACCEPTED`·`HTTP_400`·`HTTP_422` 각각): 결정 200, 거절 1·2 뒤 영구 실패 없음·미전송 남음, 3번째에 영구 실패 시각 = 그 차례 시각·목록에서 빠짐, 네 번째 차례 싱크 호출 0·`{0,0,0,0}`, 로그 칸·새는 값 0건, 지표 3·1. 어댑터: 202 `accepted:false`·400·422 → 각 거절 값 | 덮임 |
| ⑤ | ops: 승인·반려 202·seq·`duplicate`, 체인 payload 전체 `toEqual`(행위자 SYSTEM), 1개·7개 받음, 거절 24경우 각 400(목록 밖 칸 여덟, 결정 둘, 칸 이름 넷, 해시 넷, ID 둘, 형 하나, 빠진 칸 셋)·토큰 없음 403·체인 0행, 끝 대조 202 | 덮임 |
| ⑥ | http ⑥: `gate`로 `sendOne`·`tick`을 ops 앞에 세우고 하나를 푼 뒤 시계를 옮겨 나머지를 풂 → 보낸 시각 처음 값·본문 바이트 같음, 저장소 포트 직접 두 번째 표시도 처음 값. 통합 ⑥: 차례로 두 번·두 연결 겹쳐 쓰기 | 덮임 |
| ⑦ | 통합 ⑦: 칸 셋 형·NULL·기본값, CHECK `23514`, 부분 인덱스 정의, `core_ops` 저장소로 목록(검토 중 제외·시각·ID 차례)·원소 전체·보낸 시각·거절 1·2·3과 영구 실패, 파트너 응답에 `audit` 0건(검토 중 요청이 실린 것 먼저 확인) | 덮임(미실행, 읽기) |

- **틀린 구현 후보 열(§6)**: ① 503 반환 → http ③·④의 200 단언 ② 결정 트랜잭션 안 보내기로 결정이 막힘 → ③의 같은 200(메모리 저장소라 트랜잭션 경계 자체는 구현 리뷰 관점) ③ `already`에도 보냄 → ① 본문 수 1 ④ 거절을 일시 실패로 → ④ 거절 수·영구 실패 ⑤ 일시 실패를 거절로 → ③ 거절 수 0·`deferred` ⑥ 사유 원문·7항목 값 → ②·④ 새는 값 0건, ops ⑤ ⑦ 조건 없는 덮어쓰기 → ⑥ 단위·통합 ⑧ 검토 중 행까지 → ① 차례 시험·통합 ⑦ ⑨ 반려에 빈 `fields` → 도메인·http ② 반려 칸 이름 ⑩ `.strict()` 빠짐 → ops ⑤ 목록 밖 칸 여덟. 열 모두 잡힌다.
- **모킹 경계**: 가짜는 ops-svc(다른 서비스) 받기 포트 `SellerChangeAuditSink`의 대역 하나뿐이고 `implements`로 형을 맞췄다. 대역의 세 결과가 진짜 어댑터의 세 결과와 같은지는 같은 파일의 어댑터 묶음이 로컬 `node:http` 서버로 본다(`// real-time:` 표기). 결정 규칙·저장소·`SellerChangeAudits`는 진짜를 쓴다. 문제 없음.
- **고정 대기**: 없다. ⑥의 `setImmediate` 한 차례는 다른 쪽을 ops 앞까지 오게 하는 양보이고, 오지 않아도 단언이 맞게 짜였다(겹침을 막는 구현도 통과). 시간은 가짜 시계로 옮긴다. 어댑터 시간 초과 시험만 실제 2초를 기다리며 `// real-time:` 표기가 있다.
- **시험이 고른 이름('실패 확인'의 인터페이스 빈칸)**: `sellerChangeAuditSink` 등록 칸(같은 자리의 `opsApprovals`·`payoutRegistration` 선례), Nest 공급자 `SellerChangeAudits`, 메모리 행 `auditSentAt`·`auditRefusedCount`·`auditFailedAt`(data.md 칸의 camelCase), 어댑터 생성자 둘, 로그 칸 `target`·`eventKey`·`refusal`·`count`(payment 선례), `tick` 답 네 칸과 영구 실패 뒤 0, 지표의 API 관리 포트 노출. 모두 계획 §5의 공개 인터페이스를 넓히는 이름이고 정본과 어긋나지 않으며 구현을 다른 설계로 몰지 않는다. 403을 일시 실패로 본 것은 정본(guidelines §8.1은 401만 적음)에 없는 값이지만 payment `OpsIntakeHttp`(400·422 밖의 비 2xx는 일시 실패) 선례와 같고, ops 받기가 토큰 틀림에 403을 주므로(ops ⑤ 시험) 설정 고침으로 풀리는 일시 실패가 맞다. 문제 없음.
- **타입·조립상 막는 결함**: 찾지 못했다. 시험이 쓰는 기존 이름(`MemoryCatalogRepository.sellerChanges`·`PROMOTER_STORE`·`DrizzlePromoterStore(db, clock)`·`decideSellerChange` 입력·`SellerProfileProblem.type/status`·`FakeIdentity.ops`·`logSinkUnit`·`svc.management`)은 기준 트리에 그대로 있다. 메모리 행 형에 감사 칸이 아직 없는 것은 구현이 더할 몫이고 시험은 `?? null`·`?? 0`으로 읽는다.

#### 지적

| RV-NN | 위치 | 문제 | 기대 | 고칠 곳 |
| --- | --- | --- | --- | --- |
| RV-01 (중간) | `services/core-svc/test/seller-change-audit.http.test.ts` J-T43 ③ | 정본 지표 셋 가운데 `seller_change_audit_unsent_oldest_seconds`가 어느 시험에도 없다. settlement §11은 이 값으로 '미전송 1시간 넘음 SEV3' 경보를 걸고 §15 운영 확인은 "J-T43으로 ops 503·거절을 주입해 미전송·영구 실패와 지표를 보고"라 적는다. 이 지표를 아예 만들지 않거나 0만 내는 구현이 모든 시험을 통과한다(지표 이름은 계획 §5에도 있다) | ③ 시험에서 일시 실패 뒤 시계를 30분 옮긴 미룬 차례 다음에 `metric('seller_change_audit_unsent_oldest_seconds')`가 `RETRY_EVERY_MS / 1000`(가장 오래된 미전송 결정의 나이)이고, 같은 본문으로 보내 채운 차례 뒤에는 0인 단언. 두 시점의 값은 긁을 때 계산하는 구현과 차례마다 갱신하는 구현에 같게 나온다 | 시험 담당(`Fix-By: test`) |
| RV-02 (낮음) | 같은 파일 'HTTP 어댑터' 묶음 `J-T43 ③ 2초 [가정] 안에 답하지 않으면 …` | 정본 상한(guidelines §8.1·settlement §12 "2초 [가정]")과 다른 상한을 가르지 못한다. 시험 한도가 10초라 상한 3초(payment `OPS_TIMEOUT_MS` 선례를 그대로 옮긴 경우)나 9초 어댑터도 통과하고, 그만큼 운영자의 결정 응답이 늦어진다(바로 보내기는 응답 전에 끝난다) | 응답 없는 ops에 대해 어댑터가 정본 2초 무렵에 끝나는지 가르는 단언. 예: 이미 있는 `// real-time:` 표기 아래 걸린 시간이 1.5초 이상·2.9초 미만(3초 선례와 갈림). 다른 방법(주입한 `fetch`가 받은 `AbortSignal`·span 속성 `peaket.timeout_ms` 등)으로 2초를 직접 보여도 된다 | 시험 담당(`Fix-By: test`) |
| RV-03 (낮음) | 같은 파일 J-T43 ③·④ | 계획 §6 A등급 '되돌림'("감사 보내기가 실패해도 결정과 7항목 반영은 되돌리지 않는다")과 settlement §12 "되돌리지 않고"를 응답 본문으로만 본다. 응답의 `seller`는 저장소가 결정 때 돌려준 값이라, 보내기 실패·거절 뒤 7항목을 되돌리거나 상태를 IN_REVIEW로 되돌리는 구현도 ③·④를 통과할 수 있다(③의 미전송 목록 단언은 상태만 보고 7항목 값은 보지 않으며, ④는 상태·값 모두 다시 읽지 않는다) | ③(일시 실패)과 ④(3번째 거절로 영구 실패 뒤)에서 결정을 다시 읽어 7항목이 새 값이고 요청 상태가 APPLIED인 단언. 예: `repo.promoters.get(id)`의 새 값과 `repo.sellerChanges` 행 `status`, 또는 관제 파트너 상세 `GET`의 `seller` | 시험 담당(`Fix-By: test`) |

#### 확인했으나 지적하지 않은 것

- ops ⑤에 같은 칸 이름이 겹친 `fields`(예 `['phone','phone']`, 7개 이하) 400 경우가 없다. 계획 §4.2는 '겹침 없음'을 적었지만 정본 J-T43 ⑤ 목록에는 없고, core는 요청 단계에서 겹침을 받지 않는다(SellerChangeRequest). 고치면 좋으나 지적으로 두지 않는다.
- ④에서 거절 차례의 `tick` 답(`refused`·`failed` 수)은 보지 않는다. 정본에 없는 값이고 상태·로그·지표로 결과를 이미 본다.
- 도메인 '모르는 칸 이름' 422는 모르는 칸만 든 경우다. 아는 칸과 섞인 저장 값은 정본이 정하지 않았고 저장 값은 core가 검사해 쓴 것이다.
- 통합 ⑦의 인덱스 단언 `USING btree (decided_at)`은 계획 §4.3이 정한 모양을 그대로 묶는다(결정 시각·ID 차례 읽기는 인덱스 없이도 맞다).

#### 재리뷰(2026-12-08, 고친 곳만)

- **받은 것**: `git diff e302b6ec2 c7f61ed59 -- services`(`seller-change-audit.http.test.ts` 한 파일)와 '실패 확인' 절의 반영 기록. 다른 시험 파일은 바뀌지 않았다.
- **RV-01 닫힘**: ③(연결 거부·시간 초과 두 경우)에서 미룬 차례(결정 뒤 30분) 다음 `seller_change_audit_unsent_oldest_seconds` = `RETRY_EVERY_MS / 1000`, 같은 본문으로 보내 채운 차례 뒤 0. 그 시점의 미전송은 `reqDown` 하나(결정 시각 `NOW_MS`)뿐이라 기대값이 맞다. `metric()`은 이름이 `/metrics`에 없으면 실패하므로 지표를 만들지 않는 구현과 0만 내는 구현을 모두 잡는다.
- **RV-02 닫힘**: 응답 없는 ops에 대해 걸린 시간이 1.5초 이상·2.9초 미만인지 본다. 3초 상한과 조기 포기를 가른다. 실제 시계는 `// real-time:` 표기(까닭·RV-02)가 있고 고정 대기가 아니라 어댑터 자신의 상한을 기다린다(스킬 §5 예외 표기). 위쪽 0.9초 여유는 단일 시험의 이벤트 고리 지연에 충분하다고 본다.
- **RV-03 닫힘**: ③은 일시 실패 직후와 미룬 차례 뒤, ④는 3번째 거절로 영구 실패한 뒤 메모리 저장소를 다시 읽어 요청 상태 `APPLIED`와 promoter 7항목 전체를 `toEqual`로 본다. ④의 기대값(바꾼 전화·이메일과 `createPromoter`가 채운 다섯 그대로)이 준비 값과 맞다. 응답이 아니라 저장된 값이므로 보내기 실패·거절 뒤 상태나 값을 되돌리는 구현이 잡힌다.
- **기준 트리 다시 돌림(`c7f61ed59`, 측정 창 중이라 단일 파일 vitest)**: `pnpm --filter @peaket/core-svc exec vitest run test/seller-change-audit.http.test.ts` → **파일째 실패**(`Cannot find module '../src/modules/catalog/adapters/http-seller-change-audit.js'`), 의도한 까닭 그대로다. 새 단언은 import 실패에 가려 따로 실패를 보일 수 없어 읽기로 확인했다.
- **새 지적**: 없다.
- **판정: 시험 고정(고정 커밋 `c7f61ed59`)**. 통합 시험 `test-int/f079-seller-change-audit.int.test.ts` 4건(⑦ 3·⑥ 1)은 측정 창으로 기준 트리 실행을 보지 못했다(시험 담당·시험 리뷰 모두 읽기와 타입 검사로만 확인). **통합 시험은 구현 게이트(§7)에서 Docker 잠금 안에 처음 실행한다.** 그때 시험 쪽 까닭(심는 SQL·권한·응답 키)으로 실패하면 구현 담당은 시험을 고치지 않고 '시험 이의'에 적는다.

### 구현 리뷰

- **상태**: 1차 끝(2026-12-08, `claude-lanecs-f079-impl-review`, 시험·구현·시험 리뷰를 맡지 않은 새 세션). 받은 것: `git diff ac1ed7fe2 bd34b2379`(제품 코드·마이그레이션 0079·0080·`_journal.json` 21파일과 이 계획 '시험 결과' 절, 시험 파일 0개), 이 계획 전체, 정본(settlement §6·§8 '판매자 정보 변경 결정' 행·§11·§12·§13 J-T43·§15, data.md `seller_profile_change`·§5, guidelines §8.1 'ops-svc 감사 기록 받기(core-svc …)' 행, ASVS settlement 16.1.1·16.3.3, ADR-0370 결정 5), ADR-0381. 구현 담당 요약은 받지 않았다. 코드·시험을 고치지 않았다.
- **직접 돌린 것(`bd34b2379`, 단일 파일)**: core `test/seller-change-audit.test.ts` **15/15**, core `test/seller-change-audit.http.test.ts` **23/23**(79초), ops `test/audit-intake-seller-change.test.ts` **3/3**, `node tools/ci/migration-check.mjs check` 통과. **Docker 통합(J-T43 ⑥⑦)은 미실행(잠금)**: 13:00~13:05 `lock.sh take docker lane-cs-F-07-9-audit-ir`가 세 번 모두 '줄 섬 8번째'(한 자리 운용)라 지시대로 돌리지 않고 줄에서 빠졌다(drop). 그래서 `test-int/f079-seller-change-audit.int.test.ts`·`f079-seller-profile-review.int.test.ts`와 Squawk(`migration-check.mjs squawk`)는 기준 트리·구현 어느 쪽에서도 아직 한 번도 돌지 않았다. 아래 마이그레이션·저장소 SQL 판단은 읽기로만 했다.

#### 지적

| IR-NN | 위치 | 문제 | 기대 | 심각도(종류) | 고칠 곳 |
| --- | --- | --- | --- | --- | --- |
| IR-01 | `services/core-svc/src/modules/catalog/application/seller-change-audits.ts` `sendOne`·`tick`의 `catch`, `domain/seller-change-audit.ts` `sellerChangeAuditRecord` | 본문을 만들 수 없는 결정 행(저장된 `changes`에 아는 칸 이름이 없어 `SellerProfileProblem`)은 두 길 모두 `deferred`로만 센다. 거절 수가 오르지 않아 영구 실패가 되지 않고, 결정 시각 차례 맨 앞에 영원히 남아 30분 [가정]마다 경고만 남긴다. 그런 행이 한 차례 묶음(50건 [가정]) 이상이면 뒤의 결정이 다시 보내지지 않는다(머리 막힘). 계획과 다른 곳 6(결정자·사유가 빈 행은 ops 400으로 3번째에 영구 실패, "조용히 빠지지 않게")과도 갈린다. 결정 경로(F-07-3 요청 검사·0068)는 칸 없는 요청을 만들지 않아 실제로 생길 길은 찾지 못했다 | 본문 만들기 실패를 거절 한 번으로 세어(예 `recordSellerChangeAuditRefusal`) 3번째에 영구 실패로 두거나, 그 자리에서 영구 실패로 둔다. 어느 쪽이든 `seller_change_audit_failed`로 사람이 보게 한다 | 낮음(그 밖) | impl(ADR-0381 결정 6: 낮음이라 갈래 정리 목록으로 넘긴다). **IR-01 시험 없음: 정본(settlement §12·guidelines §8.1)은 ops 응답의 거절만 정하고 core가 본문을 못 만드는 경우의 동작을 정하지 않아 단언 값을 정본에서 가져올 수 없다. 정본에 한 줄 더한 뒤라면 메모리 저장소 행으로 재현할 수 있다** |
| IR-02 | `packages/platform/src/metrics.ts` `METRICS_REGISTRY`, `packages/platform/src/service.ts` `platformRoot`·`createService` | 모든 서비스의 뿌리 모듈에 전역 공급자 하나를 더하는 공용 뼈대의 새 약속인데 결정 기록(ADR·`docs/observability.md` 지표 등록 방법)이 없다. 지금까지의 꼴은 시작 파일이 `service.app.get(X).register(service.metrics.registry)`로 붙이는 것이고(core `main.ts` 443~464행), 이제 공급자가 생성자에서 스스로 붙이는 둘째 꼴이 생겼다. 동작 결함은 아니다: 더하기만 했고, `platformRoot` 호출처 둘(`createService`·`openapi.ts`)이 그대로 돌며, Nest 12는 `useValue: undefined`를 값 공급자로 받는다(`Object.hasOwn`). 고정된 HTTP 시험이 `register` 호출 없이 관리 포트 `/metrics`를 읽으므로 이 길이 가장 작은 변경이라는 판단(계획과 다른 곳 1)은 타당하다 | 감독이 ADR(또는 관측 정본 한 줄)로 '언제 토큰, 언제 시작 파일 등록'을 정한다. 다른 서비스가 같은 꼴을 따라 쓰기 전에 둔다 | 낮음(그 밖) | impl 아님: 감독 기록(ADR). **IR-02 시험 없음: 결정 기록의 빠짐이라 시험으로 재현할 동작이 없다** |

#### 확인했으나 문제 없음(ADR-0381 결정 5 관점별)

- **(1) 판정 기준 대조(J-T43 ①~⑦)**: ① `Promoters.decideSellerChange`가 `result.kind === 'decided'`일 때만 `sendOne`을 부르고 `already`·409·403·404는 부르지 않는다. 새 칸은 기본값이라 결정 트랜잭션이 쓰는 칸이 늘지 않았다. ② 본문은 사건 키 `seller-profile-change:{요청 ID}:decided`·종류·기록 ID·일어난 시각 = `decided_at`과 payload 여섯 칸뿐이고, `fields`는 요청한 칸 이름(반려도), `identityReviewRequired`는 도메인의 `IDENTITY_REVIEW_FIELDS`, 사유는 trim 뒤 UTF-8 SHA-256이다. 2xx이고 `accepted: true`일 때만 보낸 시각을 채운다(`duplicate: true`도 끝). ③ 연결 실패·시간 초과·401·403·429·5xx·읽지 못한 2xx 본문은 일시 실패이고 아무 칸도 바꾸지 않으며 응답은 같은 200이다. ④ 202 `accepted:false`·400·422만 `SellerChangeAuditRefused`이고 `nextSellerChangeAuditRefusal`이 3번째에 영구 실패, 영구 실패 행은 미전송 목록에서 빠진다. 로그 `ops_intake_refused`는 사건 키·종류·까닭·횟수·`failed`만, 지표 셋 이름이 settlement §11과 같다. ⑤ ops `.strict()` 여섯 칸, 결정 둘, 칸 이름 일곱 글자 목록(core `SELLER_PROFILE_FIELDS`와 같음), 1~7개·겹침 거절, 소문자 64자 16진, uuid. ⑥ 두 길이 같은 저장 행으로 본문을 만들어 바이트가 같고 `markSellerChangeAuditSent`는 `audit_sent_at is null` 조건부 갱신이다. ⑦ 칸 셋·CHECK·부분 인덱스가 계획 §4.3·data.md와 같다(실행은 못 봄).
- **(2) A 대상 불변식**: 이 조각은 좌석·결제·순번을 건드리지 않는다. 결정과 7항목 반영(`DrizzlePromoterStore.decideSellerChange`의 `FOR UPDATE` 트랜잭션)은 바뀌지 않았고 보내기 실패·거절 뒤에도 되돌리지 않는다. `invariant-checker`가 세는 항목과 닿지 않는다.
- **(3) 동시 실행·되돌림·장애 경로**: 보내기는 결정 트랜잭션이 커밋된 뒤(`this.db.transaction` 반환 뒤) 응용 층에서 하고, `sendOne`은 모든 예외를 잡아 응답을 바꾸지 않는다(`guard` 밖으로 새지 않음). 상한은 `createExternalHttpClient`의 `timeoutCapMs` 2초 [가정]이고 재시도가 없으며 받은 요청의 남은 시간이 더 짧으면 그 값이다. 커밋 뒤·보내기 전에 죽어도 행이 미전송으로 남아 relay가 보낸다. `recordSellerChangeAuditRefusal`은 `FOR UPDATE`로 잠그고 보냄·영구 실패를 다시 본 뒤 세므로, 바로 보내기와 재전송이 겹쳐도 보낸 행을 거절로 세지 않는다(둘이 모두 거절을 받으면 두 번 센다: 정본 '거절마다 1'과 같다). relay 고리는 `intervalLoop`가 리더일 때만 돌고 core_ops 연결(`assertDatabaseRole`)이 없으면 걸지 않는다. 리더가 바뀌는 틈의 겹침은 ops 사건 키와 조건부 갱신이 막는다.
- **(4) 멱등**: ops `audit_record_intake` 기본 키(사건 키)가 체인 한 줄을 보장하고, core는 보낸 시각 처음 값만 남긴다. 같은 결정 재요청은 보내지 않는다.
- **(5) 시험이 덮지 않는 곳**: 권한·RLS — 0066이 `core_ops`에 표 단위 `SELECT, INSERT, UPDATE`와 `FOR ALL` 정책을, `core_partner`에 표 단위 `SELECT, INSERT`를 주므로 새 칸에 권한을 더할 필요가 없다. 파트너 읽기(`drizzle-catalog-repository.ts` 696행)와 관제 읽기(`drizzle-promoter-store.ts` 211행)는 칸을 골라 읽어 `audit_*`가 나가지 않는다. 마이그레이션 — 0079는 NULL 칸 둘과 상수 기본값 칸(PG 11+ 표 다시 쓰기 없음), CHECK `NOT VALID` 뒤 같은 파일 `VALIDATE`(0071과 같은 꼴. 같은 트랜잭션이라 잠금 이득은 없으나 표가 작고 새 칸이 모두 0이다), 0080은 `-- peaket:no-transaction` + `CREATE INDEX CONCURRENTLY IF NOT EXISTS`와 INVALID 인덱스 처리 주석. 쿼리 — 미전송 목록·가장 오래된 미전송은 부분 인덱스 조건과 같고, 영구 실패 수는 작은 표를 센다(EXPLAIN은 Docker가 없어 못 봄). 로그 개인정보(POL-023) — 새 로그 셋(`ops_intake_refused`·`seller_change_audit_deferred`·`seller_change_audit_metrics_failed`)은 사건 키(요청 UUID)·종류·까닭·횟수·오류 이름뿐이다. 기존 `seller_profile_change_decided` 로그의 사유·전후 값은 이 diff 밖이고 열린 질문 Q-3 그대로다. ASVS 16.3.3(결정이 보안 이벤트로 감사 체인에 남음)·16.2.5(본문에 7항목 값·사유 원문·근거 서류 없음)를 지킨다.
- **(6) 자주 놓친 결함**: 상수 넷(2초·30분·50건·3번)이 guidelines §8.1 행의 [가정]과 같고 정본 위치를 주석으로 가리킨다. 시작 파일 조립 — `main.ts`는 database 조립에 `sellerChangeAuditSinkFromEnv`를 넘기고 주소·토큰이 없으면 경고, `relay.ts`는 같은 함수와 core_ops 저장소로 고리를 걸고 `register(relay.registry)`를 부른다(시험 조립과 따로 읽어 확인). 겹친 가드 — 조건부 갱신(SQL `where audit_sent_at is null`)과 응용의 `found.sent` 확인이 겹치나 통합 ⑥이 SQL 쪽만 따로 본다(실행은 아직). 계층 — 도메인은 `node:crypto`만, 응용은 포트·플랫폼 지표만, 어댑터만 HTTP·DB를 쓰고 다른 컨텍스트는 `shop` `index.ts`의 `intervalLoop`만 가져온다.
- **계획과 다른 곳 1~6**: 1은 IR-02. 2(`findSellerChangeAudit`·`sellerChangeAuditBacklog`)는 바이트 같은 본문과 긁을 때 나이 계산에 필요하고 메모리·DB 짝이 같다. 3(겹침 거절)은 계획 §4.2 '겹침 없음' 그대로다. 4(거절마다 로그, `failed` 칸, 일시 실패 로그)는 정본 칸(사건 키·까닭·횟수)을 다 싣고 더한 칸에 개인정보가 없다. 5(배포 값 그대로)는 데모의 relay가 꺼져 있어 재전송이 데모에서 돌지 않는다는 뜻이다. 데모 API는 `PEAKET_OPS_HTTP_URL`(값 파일)과 `PEAKET_INTERNAL_TOKEN`(`demo-core` Secret, `tools/local/demo-objects.mjs`)을 받으므로 settlement §15의 '데모 kind에서 승인 한 건이 한 줄' 확인은 바로 보내기로 된다. 6은 IR-01과 함께 본다.
- **지적으로 두지 않은 운영 메모(감독 참고)**: ① 게이지 둘은 API 파드마다와 relay가 같은 값을 내고 긁을 때마다 core_ops에 쿼리 하나를 보낸다(고정 시험이 API `/metrics`를 요구). 경보 규칙 파일(Q-4)은 `sum`이 아니라 `max`로 써야 한다. ② 400은 정본상 거절이라, ops가 `SELLER_PROFILE_CHANGE_DECIDED`를 모르는 옛 판인 채로 core가 먼저 배포되어 60분 넘게 이어지면 그 사이 결정이 영구 실패로 남는다(되살리는 도구는 없다). ops-svc를 먼저 또는 함께 배포한다. ③ `PEAKET_INTERNAL_TOKEN`을 비운 로컬(ops 검사 끔)에서는 core가 미설정 어댑터를 골라 보내지 않는다(경고 한 줄). 다른 core → ops 어댑터는 토큰 없이도 부른다.

#### 판정

- **판정: 합쳐도 된다(높음·보안·통과 기준 지적 0, 낮음 2 — IR-01은 갈래 정리 목록, IR-02는 감독 ADR 기록). 다만 §7 게이트의 Docker 통합 두 파일(J-T43 ⑥⑦ 포함)과 Squawk가 아직 한 번도 돌지 않았으므로, 감독은 합치기 전에 Docker 잠금 안에서 `pnpm exec turbo run build --filter=@peaket/core-svc^...` 뒤 그 둘을 돌려 통과를 본다. 거기서 실패하면 이 판정은 서지 않는다.**

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | claude-lanecs-f079-plan | claude-opus-5-5 | 2026-12-08T08:40+09:00 | 2026-12-08T09:10+09:00 |
| test | claude-lanecs-f079-test | claude-opus-5-5 | 2026-12-08T09:13+09:00 | 2026-12-08T10:05+09:00 |
| review | claude-lanecs-f079-test-review | claude-opus-5-5 | 2026-12-08T10:06+09:00 | 2026-12-08T10:40+09:00 |
| test | claude-lanecs-f079-test | claude-opus-5-5 | 2026-12-08T10:20+09:00 | 2026-12-08T10:32+09:00 |
| review | claude-lanecs-f079-test-review | claude-opus-5-5 | 2026-12-08T10:33+09:00 | 2026-12-08T10:45+09:00 |
| impl | claude-lanecs-f079-impl | claude-opus-5-5 | 2026-12-08T10:32+09:00 | 2026-12-08T12:57+09:00 |
| review | claude-lanecs-f079-impl-review | claude-opus-5-5 | 2026-12-08T12:58+09:00 | 2026-12-08T13:15+09:00 |

## 열린 질문·막는 것

1. **Q-1 파트너에게 결정 결과를 알릴지·어디에(소유자 결정)**: (가) 이번 목표 밖으로 둔다(settlement §14 한계 그대로) (나) 화면 안 최소안: 파트너 `SellerProfile`에 마지막 결정(상태·시각·사유)을 싣고 SCR-020에 '반려' 상태를 더한다. 계약·생성물·화면·d5 §6.1 상태 표가 바뀌고, 운영자 사유를 파트너에게 그대로 보일지 정해야 한다 (다) 파트너 콘솔 알림함·이메일 채널을 만든다. 모든 파트너 알림(d5 §9.1 파트너 줄)에 걸리는 별도 기능이고 실발송은 T4다. **추천: (가)**, 필요하면 (나)를 새 조각으로. 이 묶음을 막지 않는다. → **소유자 결정 2026-12-14**: (나). '반려' 상태·결정 시각·정해 둔 사유 범주를 보이고 운영자가 쓴 글은 보이지 않는다. 알림함·이메일은 만들지 않는다. 계획은 `F-07-9-partner-result.md`, 결정은 ADR-0460.
2. **Q-2 장부 범위**: F-07-9 행의 장부 범위(8항목)에 J-T43을 더할지, 단계 줄 LCH-170 꼬리에 이 몫을 적을지는 감독의 기록 몫이다. ADR-0418의 LCH-130·LCH-170 꼬리에는 이 몫이 없었다(RECLASS가 F-07-9 비고의 '파트너 알림·ops 감사 체인 편입'을 꼬리로 옮기지 않았다). 감독이 이 세션에 맡겼으므로 T1으로 계획했다.
3. **Q-3 구조화 로그의 전후 값**: `seller_profile_change_decided` 로그는 바뀐 칸의 전후 값(대표자·전화·이메일 포함)을 싣는다. 감사 체인에 결정이 남은 뒤에도 로그에 값을 둘지는 POL-023 로그 표 판단이다. 이 묶음은 로그를 바꾸지 않는다. 구현 리뷰가 관점 (5)로 볼 수 있게 적어 둔다.
4. **Q-4 경보 규칙 파일**: settlement §11의 두 경보(영구 실패 1 이상, 미전송 1시간 넘음)는 정본 문장이다. payment의 `settlement_ops_intake_failed`도 규칙 파일이 아직 없다. 규칙 파일을 만들지는 관측 묶음 몫이고, 이 묶음은 지표를 내는 데까지 한다.
5. **LCH-130 꼬리가 낡음**: §0.1. 감독이 기록 커밋에서 'T1 — SCR-063 `.stepper`'를 '끝(`6e43bd215`, F-07-12)'으로 고치고 T2 다시 보기만 남기면 된다.

## 기록과 다음

- 이 커밋: `docs(plan): F-07-9-audit — 판매자 정보 변경 결정의 ops 감사 체인 편입 계획과 정본 빈칸 (F-07-9-audit, J-T43)`. 문서 점검 오류 0·경고 13(2026-12-08). 바꾼 파일: 이 계획, `docs/features/settlement.md`, `docs/data.md`, `docs/api/guidelines.md`, `docs/security/asvs/settlement.md`.
- 트레일러: `Role: plan`, `Batch-Grade: A`, `Agent-Session: claude-lanecs-f079-plan`, `Agent-Model: claude-opus-5-5`, `Batch: F-07-9-audit`, `Batch-Order: test-first`.
- 다음: 시험 담당이 §6 시험을 쓰고 기준 트리에서 실패를 본다(Docker 잠금 안에서 통합 포함). 시험 리뷰가 고정하면 구현 담당이 §4·§5를 구현하고, 구현 리뷰(새 세션)가 본다.
- 끝나도 F-07-9 행은 LCH-130·LCH-170 T2(§0.1 시나리오)가 남아 `완료`가 아니다.
