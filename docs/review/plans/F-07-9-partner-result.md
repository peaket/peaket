# 작업 계획: F-07-9-partner-result — 판매자 정보 변경 요청의 결과를 파트너 화면에 보인다

- **묶음**: F-07-9-partner-result(LCH-170). 소유자 결정 2026-12-14(`F-07-9-audit.md` Q-1): SCR-020에 '반려' 상태·결정 시각·정해 둔 사유 범주를 보인다. 운영자가 쓴 글은 보이지 않는다. 알림함·이메일은 만들지 않는다.
- **등급·차례**: A(기능 표의 F-07-9가 A). 계획 → 시험 → 시험 리뷰 → 시험 고정 → 구현 → 구현 리뷰(새 세션) → 지적 반영 → 고친 곳 다시 보기 → 기록(ADR-0381).
- **바탕**: 가지 `feature/F-07-9-partner-result`, 기준 `origin/develop` `f30ca04da`.
- 검토 기록이고 규범이 아니다. 정본은 settlement §6·§13 J-T45, d5 §6.1·§7.13, [ADR-0460](../../adr/0460-seller-change-result-on-partner-screen.md)이다. 범주의 이름과 글은 여기 옮겨 적지 않는다.

## 1. 지금 있는 것(코드로 확인)

| 물음 | 답 |
| --- | --- |
| 운영자의 결정이 범주를 받나 | 아니다. 본문은 `decision`과 글 `reason`(1~500자)뿐이다(`inbound/ops-promoter.controller.ts` `SellerChangeDecisionBodySchema`, openapi `SellerChangeDecision`) |
| 저장 | `seller_profile_change`에 `status`·`decided_at`·`decided_by`·`decision_reason`이 있다. 범주 칸은 없다 |
| 파트너 조회 | `GET /v1/partner/seller-profile`이 검토 중(`IN_REVIEW`)만 찾아 준다. 결정된 요청은 응답에 없다. 판매자 값과 요청을 트랜잭션 둘로 따로 읽는다 |
| 다시 요청 | 검토 중이 없으면 새 행을 만든다. 파트너마다 검토 중은 하나다(`seller_profile_change_open_uq`). 상태는 검토 중 → 승인이나 반려로 한 번만 바뀐다 |
| 다른 테넌트 | 행 보안(0066)과 `promoter_id` 조건으로 자기 행만 읽는다. 다만 `core_partner`에 표 전체 읽기를 줘서 자기 행의 `decision_reason`은 DB에서 읽힌다. 지금은 조회 코드가 고르지 않을 뿐이다 |
| 옛 결정 | 글만 있다. 범주는 비운다(ADR-0460 결정 4) |

## 2. 이 커밋에서 고친 문서

settlement §6(범주 표·보이는 규칙)·§9·§13 J-T45·§14(한계)·§15(운영 확인), d5 §6.1(상태 둘)·§7.13, planning/04 SCR-020·SCR-065, data.md `seller_profile_change`, authz-matrix §5.3, ASVS settlement 2.2.1·8.2.3·8.4.1, `F-07-9-audit.md` Q-1, ADR-0460. J-T44는 같은 날 다른 갈래(F-06-3)가 쓰고 있어 J-T45를 썼다.

openapi와 생성물은 구현 담당이 한 커밋에 넣는다. 생성물 없이 계약만 먼저 바꾸면 `gen:check`가 깨진다.

## 3. 공개 인터페이스

### 3.1 계약(`docs/api/openapi.yaml`)

| 자리 | 바꾸는 것 |
| --- | --- |
| 새 스키마 `SellerRejectionCategory` | `type: string`, `enum: [EVIDENCE_MISSING, EVIDENCE_MISMATCH, REGISTRY_MISMATCH, DIFFERENT_BUSINESS, OTHER]`. 요청에만 쓴다 |
| `SellerChangeDecision` | `reasonCategory: { $ref: SellerRejectionCategory }`를 더한다. `required`는 `[decision, reason]` 그대로. 설명에 "REJECTED면 있어야 하고 APPLIED면 없어야 한다(어기면 422)"와 "`reason`은 파트너에게 보이지 않는다" |
| `SellerChangeDecisionResult` | `reasonCategory: { type: [string, 'null'], x-extensible-enum: [같은 다섯] }` |
| 새 스키마 `SellerChangeOutcome` | `required: [requestId, status, fields, requestedAt, decidedAt, reasonCategory]`. `status`는 `enum: [APPLIED, REJECTED]`, 시각 둘은 `date-time`, `fields`는 문자열 배열, `reasonCategory`는 위와 같다 |
| `SellerProfile` | `lastDecision: { oneOf: [SellerChangeOutcome, { type: 'null' }] }`. 설명 "가장 최근 요청의 결과. 검토 중인 요청이 있거나 결정된 요청이 없으면 null" |
| 오류 목록(`seller-change-*`가 있는 자리) | `seller-change-category-invalid: { status: 422, title: "반려에는 사유 범주를 하나 고르고, 승인에는 고르지 않습니다" }`. 결정 경로의 422 설명에도 더한다 |

그다음 `pnpm --filter @peaket/contracts gen`, `pnpm --filter @peaket/api-client gen`. `x-extensible-enum`은 이 계약에서 처음 쓰므로 생성된 형이 문자열인지 본다.

### 3.2 마이그레이션 `0081_seller_profile_decision_reason_category.sql`

번호는 합치기 직전 develop의 다음 번호로 다시 본다. 차례는 다음과 같고, 지금 있는 행을 고치는 문장은 없다.

1. `ADD COLUMN "decision_reason_category" text`(비울 수 있다).
2. CHECK `seller_profile_change_reason_category_check`: 비었거나, `status = 'REJECTED'`이면서 다섯 가운데 하나. `NOT VALID`로 더하고 같은 파일에서 검증한다(0079와 같은 꼴).
3. `REVOKE SELECT ON "seller_profile_change" FROM core_partner` 뒤 `GRANT SELECT ("id", "promoter_id", "changes", "status", "requested_at", "decided_at", "decision_reason_category")`. INSERT와 정책은 그대로 둔다. 이전 판 코드가 파트너 역할로 읽는 칸은 모두 이 안에 있어 배포 중에도 돈다.

### 3.3 core-svc(`services/core-svc/src/modules/catalog/`)

```ts
// domain/seller-profile.ts
export const SELLER_REJECTION_CATEGORIES = ['EVIDENCE_MISSING', 'EVIDENCE_MISMATCH', 'REGISTRY_MISMATCH', 'DIFFERENT_BUSINESS', 'OTHER'] as const;
export type SellerRejectionCategory = (typeof SELLER_REJECTION_CATEGORIES)[number];
export interface SellerChangeOutcome {
  requestId: string; status: SellerChangeDecision; fields: string[];
  requestedAt: string; decidedAt: string; reasonCategory: SellerRejectionCategory | null;
}
/** 저장된 결정 하나 → 파트너에게 보일 여섯 칸. 결정 시각이 없거나 검토 중이면 null */
export function sellerChangeOutcome(row: { id: string; changes: unknown; status: string; requestedAt: Date; decidedAt: Date | null; reasonCategory: string | null }): SellerChangeOutcome | null;
```

- `SellerChangeDecisionInput`에 `reasonCategory?: SellerRejectionCategory | null`, `decidedReasonCategory?: SellerRejectionCategory | null`. `SellerChangeDecisionResult`·`SellerChangeDecisionDone`에 `reasonCategory: SellerRejectionCategory | null`. `SellerChangeDecisionWrite`·`SellerChangeDecisionBody`에 `reasonCategory?`.
- `planSellerChangeDecision`의 검사 차례: 역할 → 글 → 항목 → **이미 결정됐는지**(같은 결정이면 저장된 범주, 다른 결정이면 409) → **범주**. 범주를 마지막에 보므로 이전 판 콘솔이 범주 없이 다시 보낸 같은 반려는 지금처럼 200이다.
- `PartnerSellerSource`에 `lastChange: { id; changes; status; requestedAt; decidedAt; reasonCategory } | null`. `PartnerSellerProfile`에 `lastDecision: SellerChangeOutcome | null`.
- `drizzle-catalog-repository.ts` `partnerSeller`: 판매자 값과 요청을 **같은 트랜잭션**(repeatable read)에서 읽는다. 따로 읽으면 승인 결과와 옛 상호가 한 응답에 섞일 수 있다. 요청은 한 질의로 하나만 읽는다: `order by (status = 'IN_REVIEW') desc, requested_at desc, id desc limit 1`. 검토 중이면 `pendingChange`, 아니면 `lastChange`다. 고르는 칸은 §3.2의 3에 있는 것뿐이다.
- 바꿀 다른 파일: `schema.ts`(칸·CHECK), `drizzle-promoter-store.ts`·`memory-promoter-store.ts`(쓰기·되읽기), `memory-catalog-repository.ts`(같은 규칙), `promoters.ts`(로그와 응답에 `reasonCategory`), `partner-home.ts`, `ops-promoter.controller.ts`(본문에 `z.enum(…).optional()`, 응답에 nullable), `domain/{partner-home,promoter-ports}.ts`.
- 감사 본문 `sellerChangeAuditRecord`와 ops-svc는 바꾸지 않는다.

### 3.4 파트너 콘솔(`apps/partner/src/`)

- `shared/api/partner-live.ts`: `SellerChangeOutcome`과 `PartnerSellerProfile.lastDecision?: SellerChangeOutcome | null`. 이전 판 서버는 칸을 주지 않으므로 선택 칸이다.
- `_pages/partner-settings/model/seller-live.ts`: `sellerRejectionText(category: string | null): string`과 `lastDecisionView(profile): { kind: 'rejected' | 'applied'; badgeText: string | null; decidedAtText: string; fieldsText: string; reasonText: string | null } | null`. 검토 중이거나 결과가 없으면 null이다. 시각은 `shared/lib/kst.ts`의 `kstStamp`, 배지는 `kstMonthDay`를 쓴다.
- `ui/seller-live-view.ts`: d5 §6.1의 '변경 요청 반려'·'변경 반영됨'을 그린다. 배지는 `badge badge-danger badge-lg`, 배너는 `banner banner-danger`·`role="status"`다. 관리자의 다시 요청 안내는 글 둘을 함께 그리고 `max-md:hidden`·`md:hidden`으로 하나만 보인다([변경 요청] 버튼을 숨기는 것과 같은 경계). 배너 안에 버튼을 두지 않는다(감독 결정 2026-12-14). 안내는 모델의 새 함수 `sellerRejectionRetryable(category: string | null): boolean`이 참일 때만 관리자·실무자에게 그린다: 고치면 풀리는 범주 셋과 `null`은 참, `DIFFERENT_BUSINESS`·`OTHER`·모르는 값은 거짓. `lastDecisionView`의 모양은 바꾸지 않는다.
- `ui/live/SellerLive.tsx`: 202 뒤 `pendingChange`를 넣을 때 `lastDecision`을 null로 바꾼다.
- `?state=` 미리보기 보드에는 상태를 더하지 않는다. 실제 판의 시험이 같은 그림을 본다.

### 3.5 관제 콘솔(`apps/console-host/src/pages/partners/`)

- `model/seller-review.ts`: `SellerReviewDraft.category: SellerRejectionCategory | null`(비움·새로 시작·파트너 바꿈에서 null), `SELLER_REJECTION_OPTIONS`(코드와 고르는 이름: 근거 서류 없음 · 근거 서류와 다름 · 등록 정보와 다름 · 다른 사업자 · 그 밖의 이유), `validateSellerDecision(decision, reason, category)`, `sellerDecisionBody(decision, reason, category)`(승인이면 칸을 빼고 보낸다). 오류 글은 `seller-change-category-invalid`를 따로 가른다.
- `ui/ConnectedPage.tsx`: 반려일 때만 선택 칸(`<select>`, 처음 값 없음)을 사유 위에 둔다. 칸 이름은 d5 §7.13대로다.

### 3.6 구현 리뷰 지적의 고침(감독 결정 2026-12-14)

**IR-01 오류를 칸에 잇는다(관제)**

- `model/seller-review.ts`: `validateSellerDecision`이 `SellerDecisionErrors = { category?: string; reason?: string }`를 돌려준다(빈 객체면 통과). 비운 칸이 둘이면 둘 다 담는다. 글은 지금 것을 그대로 쓴다. 초안에 `fieldErrors: SellerDecisionErrors`를 더하고(비움·새로 시작·파트너 바꿈에서 `{}`), `error`는 칸에 매이지 않는 서버 오류만 담는다.
- 새 함수 `sellerFieldErrorsOf(err): SellerDecisionErrors`: 422 `seller-change-category-invalid`는 `category`, 422 `seller-change-reason-required`는 `reason`, 그 밖은 `{}`. 글은 `sellerReviewProblemMessage`의 것이다.
- `ui/ConnectedPage.tsx`: 두 칸을 공용 부품 `Select`·`TextArea`(`@peaket/ds`, 속에서 `Field`를 쓴다)로 그린다(id `seller-review-category`·`seller-review-reason`). 오류 글은 칸 바로 아래 `error-msg`, 칸에는 `aria-invalid`·`aria-describedby`·`is-error`. 내부 사유의 도움말도 함께 이어 둔다. 보내기를 막았거나 서버가 칸 오류를 주면 오류를 그린 뒤 첫 오류 칸(범주 → 사유)으로 초점을 옮긴다. 한 칸을 고치면 그 칸의 오류만 지운다. 칸 오류에는 `role="alert"`를 두지 않는다(초점이 옮겨 가며 읽힌다). 칸에 매이지 않는 오류는 지금처럼 `role="alert"`로 두되 `error-msg`로 그린다.

**IR-02 먼저 저장된 결정을 알린다**

- **지금 보이는 것**: 같은 상태면 200을 받고 "반려했습니다"만 보인다(IR-02). 상태가 다르면(가가 승인, 나가 반려) 409를 받고 "이미 다른 사람이 결정했습니다. 목록을 새로 고친 뒤 확인해 주세요."가 나온다. 무엇으로 결정됐는지 알 수 없고, 검토 칸과 옛 '지금 값'이 그대로 남는다.
- **서버**: 409에는 저장된 결정이 없어 화면이 알릴 길이 없다. 공용 `Problem`의 확장 칸 둘을 더한다. `decidedStatus: { type: string, enum: [APPLIED, REJECTED] }`, `decidedReasonCategory: { type: [string, 'null'], x-extensible-enum: [같은 다섯] }`, 설명은 둘 다 "관제 판매자 정보 변경 결정의 409 seller-change-decided에만". 운영자가 쓴 글과 결정한 사람은 싣지 않는다. `SellerProfileProblem`이 확장 칸을 받고 `promoters.ts`의 `guard`가 옮긴다. 이 경로는 operator·commander만 부르므로 파트너에게 새지 않는다. 생성물 둘을 다시 만든다.
- **화면**: `storedDecisionNotice(sent, stored): string | null`이 d5 §7.13의 글을 만든다. `stored`는 `{ status, reasonCategory?, reason? }`이고 있는 칸만 견준다. 200이면 응답에서, 409면 `storedDecisionOf(err, sent)`가 확장 칸에서 만든다. 이전 판 서버의 409에는 칸이 없으므로 보낸 결정의 반대를 상태로 쓰고 범주는 비운다(상태는 둘뿐이다). 글이 있으면 `tone: 'bad'`로 알리고 초안을 비운 뒤 상세를 다시 읽는다. 다시 읽기가 실패해도 알림은 남는다.

**IR-03 저장된 범주를 그대로 싣는다(core-svc)**

- 계약과 어긋나지 않는다. 응답의 형은 문자열이나 null이고 다섯은 늘 수 있는 목록(`x-extensible-enum`)일 뿐이다. 요청의 `enum`(다섯만, 밖은 400)과 DB의 CHECK는 그대로다.
- `rejectionCategoryOf`를 없앤다. `SellerChangeOutcome`, 결정 결과(`already`)와 로그의 `reasonCategory`, `decidedReasonCategory`의 형은 `string | null`이고 새로 받는 값만 `SellerRejectionCategory`다.
- **관제 응답의 검사도 함께 연다**: `ops-promoter.controller.ts`의 `SellerChangeDecisionView.reasonCategory`가 지금 닫힌 `z.enum`이라, 그대로 두면 모르는 값에서 응답이 실패할 수 있다. `z.string().nullable()`로 바꾼다.

**배포**: 서버와 관제 어느 쪽이 먼저여도 된다. 마이그레이션은 없다.

## 4. 시험(시험 담당)

이름은 `J-T45 ①`처럼 달고, 보안을 보는 것에는 `[ASVS v5.0.0-8.2.3]`·`[ASVS v5.0.0-8.4.1]`·`[ASVS v5.0.0-2.2.1]`을 더한다.

| 세부 | 파일 | 단언 |
| --- | --- | --- |
| ① 범주 규칙 | `services/core-svc/test/seller-change-decision.test.ts` | 다섯 범주 각각 반려됨. 반려에 없음·승인에 있음 → `seller-change-category-invalid` 422. 검사 차례: 역할 403과 글 422가 먼저, 이미 다른 결정이면 범주가 없어도 409 |
| ① HTTP | `test/seller-review.http.test.ts` | 422 둘과 목록 밖 400(`reasonCategory: 'FRAUD'`, 소문자, 빈 글자). 그 뒤 상세의 `pendingSellerChange`가 그대로이고 감사 보내기 0건. 성공하면 응답과 로그에 `reasonCategory` |
| ② 여섯 칸 | `test/partner-home.http.test.ts` | 반려 뒤 `lastDecision`의 칸 이름이 정확히 여섯. 글에 넣은 표시 문자열과 결정자 ID가 **응답 전체 글**에 없다. 승인은 `reasonCategory` null이고 `seller`는 새 값. 관리자·실무자 응답이 같다. 결정된 적 없으면 null |
| ③ 되풀이·겹침 | `seller-change-decision.test.ts`, 통합 | 다른 범주로 다시 보내도 처음 범주·시각. 실제 PostgreSQL에서 서로 다른 범주의 반려 둘을 함께 보내면 저장된 범주가 하나이고 두 응답이 그 값으로 같다 |
| ④ 다시 요청 | `partner-home.http.test.ts`, 통합 | 반려 → 새 요청: `pendingChange`는 새 ID, `lastDecision` null. 새 요청 승인: `lastDecision`은 새 ID·`APPLIED`. 요청 시각이 같은 두 행은 ID가 큰 쪽 |
| ⑤ 테넌트·칸 권한 | 통합(새 파일 `test-int/f079-partner-result.int.test.ts`) | 파트너 B 응답의 `lastDecision` null. `core_partner`로 A의 행 조회: B 테넌트면 0행. `decision_reason`·`decided_by`·`audit_sent_at`을 고르면 42501, 파트너 칸은 읽힌다. 파트너 요청 넣기는 그대로 된다 |
| ⑥ 옛 반려·CHECK | 통합과 `test/`의 마이그레이션 글 시험 | 범주가 빈 반려 행은 `reasonCategory` null로 나온다. 목록 밖 값, 승인·검토 중 행의 범주는 23514. 0081에 행을 고치는 `UPDATE` 문이 없다 |
| ②④ 한 시점 읽기 | 통합 | 판매자 값을 읽은 뒤 요청을 읽기 전에 승인을 커밋시켜도 한 응답에 옛 상호와 `APPLIED`가 함께 나오지 않는다(잠금이나 두 연결로 차례를 정한다. 고정 대기 금지) |
| ⑦ 파트너 화면 | `apps/partner/src/_pages/partner-settings/model/seller-live.test.mjs`, 순수 렌더를 읽는 같은 폴더 시험, `tools/web-checks/reflow/partner-mobile.spec.mjs` | 다섯 범주·null·모르는 코드의 글이 settlement §6과 같다(코드 이름은 화면에 안 나옴). 검토 중과 결과가 함께 와도 검토 중만. 칸이 없는 옛 응답에서 깨지지 않음. 관리자·실무자의 안내가 다름. 360에서 반려 배너가 보이고 가로 넘침 없음. 768에서 반려 뒤 다시 요청하면 반려가 사라지고 검토 중이 보임 |
| ⑧ 관제 화면 | `apps/console-host/src/pages/partners/model/seller-review.test.mjs`·`seller-review-switch.test.mjs`·`ui/wiring.test.mjs` | 반려에 범주가 없으면 안내 글이 나오고 보내지 않음. 승인 본문에는 칸이 없음. 파트너 바꿈·다시 누름에서 범주가 비워짐. 글이 파트너에게 안 보인다는 칸 이름 |
| 계약 | `packages/api-client/test/seller-profile-review-contract.test.ts` | §3.1의 칸과 `required`, `SellerChangeOutcome`에 글·결정자·바꿀 값 칸이 없음 |

**r3에서 시험 담당이 고칠 단언(감독 결정 2026-12-14, d5 §6.1 '변경 요청 반려')**

| 시험 | 고칠 단언 |
| --- | --- |
| `seller-live-view.test.mjs` 'J-T45 ⑦ LCH-170 반려는 배지와 danger 배너로 …' | 관리자: 지금 글에 더해 "내용을 고쳐 태블릿이나 데스크톱에서 다시 요청할 수 있습니다."가 있고, 앞 글은 `max-md:hidden`, 뒤 글은 `md:hidden` 요소 안에 있다. 반려 배너 안에 `<button`이 없고 이름이 '변경 요청'인 버튼은 화면에 하나다. 실무자: 두 글 모두 없다 |
| `partner-mobile.spec.mjs` 'J-T45 ⑦ … 360에서 반려 배너의 …' | 배너에서 "내용을 고쳐 태블릿이나 데스크톱에서 다시 요청할 수 있습니다."가 보이고 "내용을 고쳐 다시 요청할 수 있습니다."는 숨는다. [변경 요청]도 숨는다 |
| `partner-mobile.spec.mjs` 'J-T45 ⑦ … 768에서 반려 뒤 다시 요청하면 …' | "내용을 고쳐 다시 요청할 수 있습니다."가 보이고 태블릿·데스크톱 글은 숨는다. `.page-head`로 좁히지 않고 이름이 '변경 요청'인 버튼이 하나인지 본 뒤 누른다. "배너 안에도 같은 이름의 단추를 둘 수 있다"는 주석은 지운다 |

**r5에서 시험 담당이 더할 단언(감독 결정 2026-12-14, settlement §6 '다시 요청 안내')**

| 시험 | 단언 |
| --- | --- |
| `seller-live.test.mjs`에 새로 'J-T45 ⑦ LCH-170 다시 요청 안내는 고치면 풀리는 범주와 옛 반려에만 붙는다' | `sellerRejectionRetryable`이 `EVIDENCE_MISSING`·`EVIDENCE_MISMATCH`·`REGISTRY_MISMATCH`·`null`에서 참, `DIFFERENT_BUSINESS`·`OTHER`·`NEW_CATEGORY`·`''`·`toString`·`__proto__`에서 거짓 |
| `seller-live-view.test.mjs`에 새로 'J-T45 ⑦ LCH-170 고쳐도 풀리지 않는 반려는 파트너 지원 문의만 안내하고 [변경 요청]은 막지 않는다' | `DIFFERENT_BUSINESS`·`OTHER`·`NEW_CATEGORY` 각각, 관리자: 넓은·좁은 화면 안내 글 둘이 모두 없고 범주의 글과 "지금 정보는 바뀌지 않았습니다."가 있으며, 이름이 '변경 요청'이고 `aria-disabled`가 없는 버튼이 하나다. 실무자: "다시 요청은 파트너 관리자가 할 수 있습니다."가 없고 범주의 글이 있다 |
| 같은 파일 '… 범주가 없는 옛 반려와 모르는 범주도 …' | 옛 반려(`null`)에는 관리자 안내 둘과 실무자 안내가 그대로 있다. 모르는 범주에는 없다 |
| `partner-mobile.spec.mjs` | 고칠 것이 없다. 두 시험의 범주는 `REGISTRY_MISMATCH`라 안내가 그대로 보인다 |

틀린 구현(모두 실패해야 한다): 관리자에게만 기준을 적용함, 모르는 범주에 안내를 붙임, 옛 반려에서 안내를 뺌, 안내와 함께 [변경 요청]까지 막음.

**r9에서 시험 담당이 할 일(구현 리뷰 IR-01~03, §3.6)**

| 지적 | 시험 | 단언 |
| --- | --- | --- |
| IR-01 | `seller-review.test.mjs` 'J-T45 ⑧ 비운 칸마다 오류가 있고 서버의 422도 그 칸의 오류다'(새로) | 반려에서 둘 다 비우면 두 칸의 오류, 하나만 비우면 그 칸만, 승인에는 범주 오류가 없음. 422 두 종류가 저마다 맞는 칸이고 403·409·500은 `{}` |
| IR-01 | `console-seller-review.spec.mjs` 'J-T45 ⑧ … 틀린 칸에 오류가 이어지고 첫 오류 칸으로 초점이 간다'(새로) | 둘 다 비우고 [반려하기]: 범주 칸에 초점, 두 칸 모두 `aria-invalid="true"`와 `is-error`, 접근 설명(`toHaveAccessibleDescription`)에 저마다의 오류 글, POST 0건. 범주를 고르면 범주의 오류만 사라지고 다시 보내면 사유 칸에 초점. 승인에서 사유를 비우면 사유 칸에 초점. 서버가 422 `seller-change-category-invalid`를 주면 범주 칸에 오류와 초점. 503이면 칸 오류 없이 `alert` 하나 |
| IR-02 | `seller-review.test.mjs` 'J-T45 ⑧ 저장된 결정이 보낸 것과 다르면 저장된 결정을 알린다'(새로) | d5 §7.13의 글 그대로: 저장 승인, 저장 반려(다섯 이름·null·모르는 코드·범주 칸 없음). 세 값이 모두 같으면(사유는 앞뒤 공백을 뺀 뒤) null. 범주만 다름, 사유만 다름, 상태가 다름은 모두 글이 있음. 글에 코드 이름과 저장된 내부 사유가 없음 |
| IR-02 | `console-seller-review.spec.mjs` 'J-T45 ⑧ … 다른 사람이 먼저 결정했으면 저장된 결정을 알리고 상세를 다시 읽는다'(새로) | ㉠ `OTHER`로 보냈는데 200의 범주가 `EVIDENCE_MISMATCH`: "근거 서류와 다름"이 든 알림, "반려했습니다" 없음 ㉡ 반려를 보냈는데 409(저장 승인): 승인 글, 검토 칸이 닫히고 새 '지금 값'이 보임 ㉢ 승인을 보냈는데 409(저장 반려와 범주) ㉣ 확장 칸이 없는 409: 반대 상태의 글, 범주 문장 없음 ㉤ 같은 값의 200: 평소의 성공 글 |
| IR-02 | `seller-review.http.test.ts` 'J-T45 ③ 다른 상태로 이미 결정된 409에는 저장된 상태와 범주만 실린다'(새로) | 승인 뒤 반려: `decidedStatus: 'APPLIED'`, `decidedReasonCategory: null`. 반려 뒤 승인: `'REJECTED'`와 처음 범주. 본문 글에 처음 내부 사유와 결정자 ID가 없음. 404·403·422에는 두 칸이 없음 |
| IR-02 | 계약 시험 | `Problem`의 두 칸과 설명 |
| IR-03 | `seller-change-decision.test.ts` 'J-T45 ②③ 저장된 범주는 모르는 값이어도 그대로 싣는다'(새로) | 저장 값 `NEW_CATEGORY`: `sellerChangeOutcome`과 같은 반려의 되풀이가 그 글자. null은 null |
| IR-03 | `seller-review.http.test.ts` 'J-T45 ②③ 서버가 모르는 저장 범주로도 조회와 되풀이가 200이다'(새로) | 메모리 저장소에 `NEW_CATEGORY` 반려를 넣고 파트너 조회 200·관제 되풀이 200·승인 시도 409가 모두 그 글자. 요청 본문의 `NEW_CATEGORY`는 여전히 400 |

- **고쳐야 하는 지금 시험**: `seller-review.test.mjs`의 'F-07-9 T1-07 사유는 …'과 'J-T45 ⑧ 반려에 범주를 고르지 않으면 …'(돌려주는 모양), `seller-review-switch.test.mjs`의 초안 비교(`fieldErrors`), `console-seller-review.spec.mjs` 첫 시험의 `alert` 단언(칸의 설명으로 바꾼다).
- **틀린 구현(모두 실패해야 한다)**: 오류 글만 칸 아래로 옮기고 잇지 않음, 늘 사유 칸으로 초점, 첫 오류만 표시, 서버 422를 칸에 잇지 않음, 한 칸을 고치면 오류를 모두 지움 / 응답을 읽지 않음, 범주만 견줌, 409에서 검토 칸이나 옛 값을 남김, 모르는 코드를 글에 그대로 보임, 이전 판 409에서 보낸 상태를 저장된 상태로 알림, 같은 값의 되풀이에도 경고함, 409에 내부 사유나 결정자를 실음 / 모르는 값을 null이나 `OTHER`로 바꿈, 조회만 고치고 관제 응답 검사는 닫아 둠, 요청까지 아무 글자나 받음.

**고쳐야 하는 지금 시험**(반려에 범주가 생겨 뜻이 바뀐다. 모두 시험 담당 몫): `seller-change-decision.test.ts` T2-05, `seller-review.http.test.ts` T1-03, `seller-change-audit.http.test.ts`의 검토 중 반려 셋(242·281·404줄), 통합 `f079-seller-change-audit`의 반려(140줄)·`f079-seller-profile-review` 193줄, `partner-home.http.test.ts`의 `ALLOWED_PROFILE`, 계약 시험의 본문 칸 목록, 콘솔 초안 비교(`seller-review-switch.test.mjs` 50줄). J-T43 ②의 감사 본문 여섯 칸 단언은 **바꾸지 않는다**.

**시험 담당이 더 찾아 고친 지금 시험(2026-12-14)**: 통합 `partner-home.int.test.ts` S-T42 ④(응답 전체를 견줘 `lastDecision: null`이 있어야 한다), 관제 콘솔 `seller-review.test.mjs` T1-07 '사유'(`validateSellerDecision`·`sellerDecisionBody`의 인자가 바뀐다)와 `ui/wiring.test.mjs` T1-08(같은 호출의 글).

**계획에 없어 시험이 고른 이름**(다르게 만들려면 '시험 이의'에 적는다):

- `SELLER_REJECTION_OPTIONS`의 칸은 `{ code, label }`이고 차례는 settlement §6 표와 같다.
- 관제 화면의 범주 칸은 이름이 이어진 선택 칸이고 처음 값이 빈 글자다. 소스의 모양(조건식·호출의 인자)은 묶지 않는다. 화면을 실제로 누르는 새 파일 `tools/web-checks/reflow/console-seller-review.spec.mjs`가 보기 때문이다(RV-01). 이 파일은 ci-web의 reflow 잡이 세 엔진에서 함께 돈다.
- `storedDecisionNotice(sent, stored)`의 `sent`는 `sellerDecisionBody`가 만든 보낸 본문(`{ decision, reason, reasonCategory? }`)이고, `storedDecisionOf(err, sent)`의 `sent`도 같다. 확장 칸은 화면이 받는 오류(`ApiError`)의 `extensions`에서 읽는다(§3.6).
- 공용 `TextArea`에는 `is-error` 이름이 없고 테두리만 위험 색이 된다. 그래서 §4 r9 표의 `is-error`는 두 칸 모두 '테두리가 위험 색인가'로 본다.
- 범주를 고르지 않았을 때와 422 `seller-change-category-invalid`의 안내 글에는 '사유 범주'라는 말이 들어간다. 나머지 글은 정하지 않았다.
- 마이그레이션 글 시험은 새 파일 `services/core-svc/test/seller-decision-category-migration.test.ts`에 두고, 번호가 아니라 `_seller_profile_decision_reason_category.sql`로 끝나는 이름으로 찾는다.

이 시험은 2026-12-14에 Docker 자리를 잡아 돌렸다. Docker가 꺼진 자리에서는 통합 시험을 쓰기만 하고 돌리지 않는다. 돌리지 못한 것은 '실패 확인'·'시험 결과'에 그대로 적고 초안 PR CI에서 확인한다.

## 5. 실패 상황

| 상황 | 결과 |
| --- | --- |
| 이전 판 콘솔이 범주 없이 반려한다(배포 중) | 422. 요청은 검토 중으로 남고 새로 고치면 새 화면이다 |
| 새 콘솔이 이전 판 core-svc에 범주를 보낸다 | 닫힌 본문이라 400. 그래서 core-svc를 먼저 배포한다 |
| 이전 판 core-svc가 반려를 저장한다(배포 중) | 범주가 빈 반려가 남고 옛 반려와 같은 글로 보인다 |
| 두 운영자가 함께 반려한다 | 먼저 커밋한 범주만 남는다. 뒤의 사람도 200이고 응답의 범주가 저장된 값이다 |
| 결정 커밋 뒤 ops 감사가 실패한다 | 지금과 같다(J-T43 ③). 파트너에게는 결과가 바로 보인다 |
| 운영자가 글에 개인정보나 내부 판단을 적는다 | 파트너 응답·DB 칸 권한 두 겹이 막는다. 범주 글은 정해 둔 것뿐이다 |

**배포 차례**: 마이그레이션 → core-svc → 두 콘솔. **되돌리기**: 콘솔과 core-svc를 이전 판으로 되돌리면 된다. 새 칸은 비울 수 있고 이전 판이 읽는 칸의 권한이 남아 있어 마이그레이션은 되돌리지 않는다.

## 6. 비목표

알림함·이메일, 지난 요청 목록, 화면의 자동 새로 고침, 운영자 글을 파트너에게 보이는 길, ops 감사 본문 바꾸기, 결정한 뒤 범주 고치기, `seller_profile_change_decided` 로그의 전후 값(F-07-9-audit Q-3).

## 7. 게이트(구현 단계)

- `pnpm --filter @peaket/contracts gen:check`, `pnpm --filter @peaket/api-client test`, 계약 차이 검사(깨짐 0)
- `pnpm exec turbo run typecheck test --filter=@peaket/core-svc --filter=@peaket/partner --filter=@peaket/console-host`(이름은 각 `package.json`에서 확인), `pnpm lint`
- core-svc 통합 시험 전체와 ops-svc 통합 시험(초안 PR CI. ops-svc가 core-svc 원본을 가져온다)
- `node tools/ci/migration-check.mjs check`, Squawk, 파트너 콘솔 첫 JS 예산, `tools/web-checks`의 reflow
- `python tools/doc-check/check_all.py`, `node tools/ci/roles-check.mjs`, 장부 `--require`. J-T45를 F-07-9 장부 범위에 넣는 것은 기록 담당이 한다.

## 8. 남은 위험

- 범주 다섯의 이름과 글은 추천안이다. 소유자가 바꾸면 settlement §6 표와 화면 글만 고치면 되고, 코드를 더하거나 빼면 계약과 CHECK도 고친다.
- 반려 글을 파트너 화면과 settlement가 따로 갖는다. ⑦ 시험이 둘을 견준다.
- 마이그레이션 번호와 J-T·ADR 번호는 다른 갈래와 겹칠 수 있다. 합치기 직전에 다시 본다.

## 실패 확인

2026-12-14, 기준 커밋 9c9824138(계획)의 트리. 이 PC의 메모리가 모자라 core-svc HTTP 시험은 준비 단계 10초를 넘겼다. 그래서 준비·시험 시간 한도만 240초로 늘린 일회용 설정으로 돌렸고 설정은 지웠다.

| 시험(돌린 파일) | 구현 전 결과와 까닭 |
| --- | --- |
| ①②③⑥ 판정 함수(`seller-change-decision.test.ts`, 25개) | 13개 실패: `sellerChangeOutcome`·`SELLER_REJECTION_CATEGORIES`가 없고, 범주 없는 반려가 그대로 되며, 결과에 `reasonCategory`가 없다. 고친 T2-05도 실패한다 |
| ①③ 관제 결정(`seller-review.http.test.ts`, 24개) | 15개 실패: 범주 없는 반려가 200, 범주를 실으면 닫힌 본문이라 400이다. 목록 밖 값 네 개는 400까지는 맞고, 그 뒤 바른 범주로 결정하는 단언에서 실패한다. 고친 T1-03도 실패한다 |
| ②④⑤⑥ 파트너 조회(`partner-home.http.test.ts`) | 새 5개 모두 실패: 응답에 `lastDecision`이 없거나 범주를 실은 결정이 400이다. 전부터 있던 시험은 모두 통과한다 |
| 고친 J-T43 ①②⑥(`seller-change-audit.http.test.ts`) | 3개 실패: 범주를 실은 반려가 400이다. 나머지는 통과한다 |
| ⑤⑥ 마이그레이션 글(`seller-decision-category-migration.test.ts`) | 2개 모두 실패: 그 이름의 파일이 없다 |
| 계약(`packages/api-client/test/seller-profile-review-contract.test.ts`, 7개) | 5개 실패: 새 스키마·칸·오류 종류가 없다 |
| ⑦ 파트너 모델·렌더(`seller-live.test.mjs`, `seller-live-view.test.mjs`, 26개) | 7개 실패: 함수 둘이 없고 화면에 결과가 없다. 새 시험 가운데 '검토 중만 보인다'와 '이전 판 응답에서 깨지지 않는다' 둘은 **통과**한다(지금 화면을 지키는 시험. 앞의 것은 틀린 구현 P1에서 실패하는 것을 봤다) |
| ⑦ 브라우저(`partner-mobile.spec.mjs`, 파트너 운영 빌드, Chromium) | 2개 모두 실패: 반려 배너와 배지가 없다 |
| ⑧ 관제 화면(`seller-review*.test.mjs`, `wiring.test.mjs`, 25개) | 9개 실패: 범주 칸·선택 목록이 없고 함수 인자가 옛 꼴이다 |
| ③④⑤⑥, 한 시점 읽기(통합 `f079-partner-result.int.test.ts` 9개, 실제 PostgreSQL 18, 14:06) | 8개 실패: ⑥ 둘은 `lastDecision`과 새 칸이 없고, ②④ 둘은 응답에 `lastDecision`이 없다. ③은 범주를 실은 두 결정이 400이라 행 잠금 앞에 하나도 오지 않고(기다리는 잠금 0), ⑤ 다른 파트너·칸 권한 둘은 준비의 반려가 400이다. 한 시점 읽기는 옛 상호인데 검토 중도 결과도 없는 응답이 나와, 지금 코드가 두 시점을 섞는 것이 실제로 보였다. **통과** 하나: ⑤ '권한을 줄인 뒤에도 요청을 넣는다'(지금 동작을 지키는 시험) |
| 고친 통합 셋(실제 PostgreSQL 18, 14:17, 하나씩) | `f079-seller-profile-review` 3개 중 1개 실패(T2-11: 범주를 실은 반려가 400), `partner-home` 7개 중 1개 실패(S-T42 ④: 응답에 `lastDecision`이 없다). `f079-seller-change-audit` 4개는 모두 **통과**한다: 저장소를 바로 불러 지금 코드가 범주 칸을 무시하기 때문이다. 이 고침은 구현 뒤 범주 없는 반려가 422로 막히지 않게 하려는 것이다. 올바른 임시 구현에서는 셋 모두 통과했다 |

- **올바른 임시 구현**(§3 그대로, 계약 생성물 포함)에서 위 단위·HTTP·계약·화면 시험이 모두 통과했고, 브라우저 시험은 SCR-020 아홉 개가 모두 통과했다(Chromium 360·768). 처음에 계약 시험 하나가 올바른 구현에서도 실패했는데, 시험의 응답 예가 계약의 필수 칸을 빠뜨린 탓이라 고쳤다. 통합 시험 9개도 올바른 임시 구현에서 모두 통과했다. 통합 시험은 첫 실행(13:02)에서 ③이 실패하며 열린 트랜잭션을 풀에 돌려줘 뒤의 넷이 404로 이어 실패했다. 시험 탓이라 되돌리고 놓게 고친 뒤 위 값을 다시 쟀다. 확인한 뒤 임시 구현은 모두 지웠다.
- **통합의 틀린 구현**: 결함 일곱을 한 번에 넣자 시험 일곱이 저마다 맡은 결함으로 실패했다. 옛 반려 행을 채움(⑥ 행 판이 바뀜), CHECK가 상태를 보지 않음(⑥), 같은 시각에 작은 ID(④), 이번에 보낸 범주로 답함(③), 행 보안을 끔(⑤), 표 전체 읽기를 거두지 않음(⑤ 글이 읽힘), 한 트랜잭션이지만 문장마다 새 시점으로 읽음(한 시점 읽기).
- **단위·화면의 틀린 구현 스물여덟이 모두 실패했다**: 판정(범주를 결정 여부보다 먼저 봄, 다시 보낸 범주로 답함, 승인의 범주를 막지 않음, 반려 항목을 빈 배열로 냄, 저장 행을 펼쳐 냄), 마이그레이션(옛 행을 `OTHER`로 채움, 표 전체 읽기를 거두지 않음, 글 칸도 읽게 함), 조회·결정(운영자 글이 샘, 검토 중에도 앞 결과를 줌, 가장 이른 결과, 같은 시각에 작은 ID, 로그에 범주 없음, 저장하지 않음, 감사 본문에 범주, 아무 글자 범주나 받음), 파트너 화면 일곱, 관제 화면 다섯.
- **r3에서 고친 단언 셋(d5 §6.1의 좁은 화면 안내, 14:17~14:21)**: 구현 전 트리에서 렌더 시험은 반려 배지가 없어, 브라우저 시험 둘은 배너와 배지가 없어 실패한다. 안내 글 둘을 경계마다 하나씩 보이는 임시 구현에서는 화면 시험 26개와 브라우저 SCR-020 아홉 개가 모두 통과했다. 틀린 구현 다섯(넓은 화면 글을 늘 보임, 경계가 뒤바뀜, 좁은 화면 글이 없음, 배너 안에 버튼, 실무자에게도 관리자 안내)은 렌더 시험이 모두 잡았고, 경계가 뒤바뀐 것은 브라우저 시험 둘도 잡았다. 임시 구현은 지웠다.
- **시험 리뷰 RV-01·RV-02를 고친 뒤(2026-12-14)**
  - RV-01: 관제 운영 빌드에서 관제 API만 대역으로 둔 브라우저 시험 2개를 더했다. 구현 전 빌드에서는 범주 칸과 내부 사유 칸이 없어 둘 다 실패하고(Chromium), 올바른 임시 구현에서는 세 엔진(Chromium·WebKit·Firefox) 모두 통과한다. 리뷰가 적은 틀린 구현 넷(본문에 늘 `OTHER`, 골라도 값이 바뀌지 않음, 승인 때도 칸을 그림, 이름이 칸에 이어지지 않음)과 '고르지 않아도 보냄'이 모두 실패했다. `wiring.test.mjs`에서는 이 시험이 대신 보는 글 모양 단언(조건식·인자 꼴)을 뺐다.
  - RV-02: 실무자의 반려 배너 안에 폭에 따라 숨는 요소와 버튼이 없고 안내가 한 번만 나오는지 본다. 틀린 구현 셋(넓은 화면 클래스를 그대로 씀, 숨는 요소로 감쌈, 안내를 두 번 그림)이 모두 실패했다.
- **r5에서 더한 단언(다시 요청 안내의 기준, 2026-12-14)**: 구현 전 트리에서 새 시험 둘은 `sellerRejectionRetryable`이 없거나 반려 배너가 없어 실패하고, 옛 반려의 안내를 더한 시험도 실패한다. §3.4의 올바른 임시 구현에서는 파트너·관제 화면 시험 53개가 모두 통과했다. 틀린 구현 여덟이 모두 실패했다: 관리자에게만 기준을 적용함, 실무자에게만 적용함, 모르는 범주에 안내를 붙임, 옛 반려에서 안내를 뺌(모델·화면 각각), 화면이 늘 안내를 붙임, 빈 글자를 참으로 봄, 안내와 함께 [변경 요청]까지 막음. 임시 구현은 지웠다.
- **r9에서 더한 시험(구현 리뷰 IR-01~03, 2026-12-14)**
  - 지금 구현에서의 실패: 관제 모델 28개 중 7개(돌려주는 모양·`fieldErrors`를 고친 넷과 새 셋), core-svc 53개 중 새 셋(409에 저장된 결정 칸이 없음, 모르는 범주가 null), 계약 8개 중 새 하나. 브라우저 시험 9개 중 7개(Chromium)가 실패한다. 오류가 칸에 이어지지 않고, 저장된 결정을 알리지 않는다.
  - 지금도 **통과**하는 새 시험 둘은 지금 동작을 지키는 것이다: 403·404·422에 저장된 결정 칸이 없음, 같은 값의 200은 평소의 성공 글(㉤). 앞의 '승인에는 사유 범주 칸이 없고 …'도 통과한다.
  - §3.6의 올바른 임시 고침에서는 모두 통과했다: 관제 모델·배선 28개, core-svc 네 파일 98개, 계약 8개, 브라우저 9개(Chromium·WebKit·Firefox). core-svc와 관제의 형 오류도 없었다. 지금 구현에서는 `NEW_CATEGORY`를 넣는 두 줄이 좁은 형 때문에 형 오류다(IR-03을 고치면 없어진다).
  - 틀린 구현이 모두 실패했다. 관제 모델 열둘, core-svc 여섯, 브라우저 열하나: 잇지 않고 글만 아래에 둠, 늘 사유 칸으로 초점, 첫 오류만 표시, 서버 422를 잇지 않음, 한 칸을 고치면 모두 지움, 200의 저장 값을 읽지 않음, 같은 값에도 경고, 409에서 검토 칸을 남김, 옛 '지금 값'을 남김, 다시 읽은 뒤에야 알림, 이전 판 409에서 보낸 상태로 알림. 관제 빌드는 한 번만 했다. 지금 화면과 틀린 구현을 한 빌드에 함께 넣고 표시 하나로 골랐다. 임시 고침은 모두 지웠다.
  - 통합 시험은 더하지 않았다. DB의 CHECK가 모르는 범주를 막아 실제 PostgreSQL에서는 그런 행을 만들 수 없다. 저장소 어댑터(`drizzle-promoter-store.ts`)가 값을 좁히지 않는지는 시험이 보지 못하므로 구현 리뷰가 읽는다.
- **구현이 없어 나는 형 오류**: core-svc 시험의 `SELLER_REJECTION_CATEGORIES`·`sellerChangeOutcome`·`reasonCategory`·`decidedReasonCategory`뿐이다. 임시 구현에서는 단위와 통합 시험 모두 형 오류가 없었다.

## 시험 이의

아직 없다.

## 시험 결과

2026-12-14, 구현 커밋 `4dd376f55`(계약)·`07fc5c6a6`(core)·`7013c64a6`(파트너)·`4dd797500`(관제)의 트리. 시험 파일은 고치지 않았다.

| 명령 | 결과 |
| --- | --- |
| core-svc `vitest run --maxWorkers=3`, `node --test "test/migration-*.test.ts"` | 239파일 1,641개, 24개 모두 통과. 앞서 브라우저 시험과 함께 돌린 실행은 32파일이 실패했다(준비 10초·시험 20초 시간 초과뿐). 따로 돌려 통과했다 |
| `pnpm --filter @peaket/partner test`, `@peaket/console-host test` | 426개, 792개 모두 통과 |
| core-svc 통합(실제 PostgreSQL 18, 한 파일씩): `f079-partner-result`·`f079-seller-profile-review`·`f079-seller-change-audit`·`partner-home`, 같은 표를 쓰는 `f073-seller-alias`·`promoter-contract` | 9·3·4·7개와 2·14개, 모두 통과. 나머지 core-svc 통합과 ops-svc 통합은 돌리지 않았다(§7대로 초안 PR CI) |
| 브라우저 `partner-mobile`·`console-seller-review`(파트너·관제 운영 빌드) | 세 엔진(Chromium·WebKit·Firefox) 195개 모두 통과, 다시 돌린 것 없음 |
| 계약: contracts `gen:check`·`test`, api-client `test`, 계약 깨짐 검사 | 생성물 같음, 69개·127개 통과, 깨짐 0 |
| `gateway-routes.mjs --check`, `migration-check.mjs check`·`roles`·`n1`, 두 도구의 시험 | 통과, 시험 80개 통과. **Squawk는 돌리지 못했다**(이 PC에 실행 파일이 없다. CI migration-check가 본다) |
| `turbo run typecheck build`(core·ops·partner·console-host·계약 둘), `pnpm lint`, 문서 점검 | 28개 작업 통과, 린트 오류 0, 문서 오류 0 |
| 첫 JS(gzip, `js.spec.mjs`와 같은 방법) | 파트너 설정 167.3kB(예산 250), 관제 첫 화면 7.5kB(예산 250), 파트너사 화면 덩어리 9kB(예산 80). 예산 시험 3개 통과 |

- **화면을 눌러 본 결과**(운영 빌드, API만 대역, Chromium 360·768·1440): 파트너는 반려(관리자·실무자)·`OTHER`·옛 반려·승인을 열었고 안내가 폭마다 하나씩만 보였다. 768·1440에서 다시 요청하면 반려가 사라지고 '검토 중'이 보였다. 관제는 범주 없이 보내면 안내만 나오고, 서버가 422로 거절하면 범주 안내 글이 나오며, 고른 범주가 본문에 실렸다. 가로 넘침과 화면 오류는 없었다.
- **계획과 다른 점**: 없다. 관제의 글자 수 안내('1~500자')는 칸 이름이 바뀌어 칸 아래 도움말로 옮겼다.

### 구현 리뷰 IR-01~03을 고친 뒤(2026-12-14)

커밋 `d628733d6`(계약)·`16c2e6177`(core)·`624f45540`(관제)의 트리. 시험 파일은 고치지 않았다.

| 명령 | 결과 |
| --- | --- |
| core-svc 단위 전체와 마이그레이션 시험 | 239파일 1,645개, 24개 모두 통과 |
| 관제·파트너 단위 전체 | 795개, 426개 모두 통과 |
| core-svc 통합 `f079-partner-result`·`f079-seller-profile-review`·`f079-seller-change-audit`·`partner-home` | 9·3·4·7개 모두 통과 |
| 브라우저(운영 빌드, 세 엔진) `console-seller-review`, `partner-mobile`의 SCR-020 | 27개, 27개 모두 통과. 파트너 화면 코드는 그대로라 나머지 화면은 다시 돌리지 않았다 |
| contracts `gen:check`·`test`, api-client `test`, `gateway-routes.mjs --check`, 계약 깨짐 검사 | 생성물 같음, 69개·128개 통과, 깨짐 0 |
| `turbo run typecheck build`(앞과 같은 여섯), `pnpm lint`, 문서 점검 | 28개 작업 통과, 오류 0 |
| 첫 JS(gzip) | 파트너사 화면 덩어리 10.8kB(예산 80, 고치기 전 9kB), 관제 첫 화면 7.5kB(예산 250) |

관제 화면을 1440에서 눌러 봤다: 두 칸을 비우면 저마다 칸 아래에 오류가 나오고 범주 칸으로 초점이 간다. 내부 사유 칸에는 도움말·오류·남은 글자 수가 함께 이어져 있다. 겹친 결정(200·409)은 저장된 결정을 알리고 검토 칸이 닫힌다. `drizzle-promoter-store.ts`는 저장된 범주를 그대로 넘긴다.

## 리뷰

### 시험 리뷰

시험 커밋 `1e3ac0c12`·`2ffb0293f`·`d33e7df83`을 정본·실제 코드와 견줘 읽고 판정했다(2026-12-14). 시험은 돌리지 않았다. 지적은 중간 2건이다.

**지적**

- **RV-01 (중간) 관제 화면에서 고른 범주가 실제로 서버에 가는지 아무 시험도 보지 않는다.**
  - 자리: `apps/console-host/src/pages/partners/ui/wiring.test.mjs` 54~70줄('J-T45 ⑧ 반려일 때만 …')과 47줄.
  - 까닭: ⑧의 화면 쪽은 소스 글만 본다. `validateSellerDecision(`·`sellerDecisionBody(`의 셋째 인자가 무엇인지, `<select>`의 값과 `onChange`가 초안의 `category`에 이어졌는지, 칸 이름이 `<select>`에 붙었는지를 보지 않는다. 반려 조건도 앞쪽에서 마지막으로 나온 `reviewDecision === 'REJECTED' ?`를 찾을 뿐이라 제목에 쓴 같은 식이 대신 맞을 수 있다. 여기서 고른 값이 그대로 파트너에게 보이는 사유가 된다.
  - 통과하는 틀린 구현: 셋째 인자에 늘 `'OTHER'`를 넘긴다(모든 반려가 '그 밖의 이유'로 보인다). 선택 칸에 `onChange`가 없다(반려를 아예 할 수 없다). 제목에만 조건을 쓰고 선택 칸은 승인 때도 그린다. 이름을 `<span>`으로만 두고 `<select>`와 잇지 않는다(화면 낭독기가 이름 없는 칸으로 읽는다).
  - 고치는 법: 화면을 실제로 누르는 시험을 하나 둔다. `tools/web-checks/reflow/reflow.spec.mjs`처럼 관제 API를 대역으로 두고 SCR-065를 열어, ① [반려]를 누르면 `getByLabel('사유 범주(파트너에게 보입니다)')`가 비어 있고 ② 고르지 않고 보내면 안내 글만 나오고 POST가 0건이며 ③ `EVIDENCE_MISMATCH`를 골라 보내면 POST 본문이 `{ decision, reason, reasonCategory: 'EVIDENCE_MISMATCH' }`이고 ④ [승인]에서는 그 칸이 없고 본문에도 없는지 본다. 이 시험이 있으면 54~70줄의 글 모양 단언(조건식, 인자 꼴)은 줄여도 된다.
- **RV-02 (중간) 실무자의 다시 요청 안내가 휴대폰에서 사라져도 통과한다.**
  - 자리: `apps/partner/src/_pages/partner-settings/ui/seller-live-view.test.mjs` 179~181줄.
  - 까닭: d5 §6.1은 실무자에게 '폭과 상관없이' 안내를 보이라고 정했다. 시험은 HTML 글에 그 문장이 있는지만 보고, 그것을 감싼 요소가 폭에 따라 숨는지는 보지 않는다. 브라우저 시험 둘은 모두 관리자 화면이다.
  - 통과하는 틀린 구현: 관리자의 넓은 화면 글 요소(`max-md:hidden`)를 그대로 쓰고 글만 실무자용으로 바꾼다. 같은 파일의 `MemberReason`이 바로 이 두 클래스를 쓰고 있어 나오기 쉽다.
  - 고치는 법: 실무자 HTML의 반려 배너 안에 `max-md:hidden`·`md:hidden` 요소가 하나도 없고 안내 글이 한 번만 나오는지 단언한다. 배너 안에 버튼이 없는 것도 함께 본다.

**문제없다고 확인한 것**

- 새는 길: 파트너 응답은 여섯 칸을 정확히 견주고(`toStrictEqual`), 응답 전체 글에서 운영자의 글·결정자 ID·근거 서류·바꿀 값을 찾는다. 조회 코드가 칸을 더 골라도 DB 칸 권한이 42501로 막는 것을 실제 PostgreSQL에서 본다(숨길 칸 다섯과 `*`, 준 칸 목록의 정확한 일치). 응답은 `no-store`이고(`partner-home.http.test.ts` PH-13), 화면의 조회는 저장소에 남기지 않는다(`useAsync`). 결정 로그의 글은 전부터 있던 관제 로그이고 계획 §6의 비목표다.
- 다른 테넌트: 응답과 행 보안을 따로 본다. `core_app`으로 읽는 구현은 권한이 없어 실패한다.
- 되풀이·겹침: 두 결정이 모두 잠금 앞에 온 것을 확인한 뒤 놓으므로 겹침이 실제로 생긴다. 응답 둘·저장 값·파트너 조회가 같은 범주인지 본다.
- 한 시점 읽기: 요청 표를 잠가 승인을 두 읽기 사이에 끼운다. 앞 시점과 뒤 시점을 모두 받으므로 구현 방법을 묶지 않는다.
- 옛 반려와 이전 판: 행 판(`xmin`)까지 견줘 마이그레이션이 행을 고치지 않는 것을 본다. 범주 없이 온 반려는 422이고 요청은 검토 중 그대로이며, 이미 반려된 요청이면 200이다. `lastDecision`이 없는 옛 서버 응답에서도 화면이 깨지지 않는다.
- 고친 지금 시험: 범주가 필요해진 본문과 늘어난 칸만 바뀌었고 약해진 단언은 없다. J-T43의 감사 본문 여섯 칸도 그대로다. `ops-svc`를 비롯한 다른 서비스의 시험은 이 결정 경로를 부르지 않는다.

**구현 담당 주의**

- `lastDecision`은 `sellerChangeOutcome`의 여섯 칸만 만들어 싣는다. 저장소 행을 펼쳐 넣지 않는다.
- 파트너 쪽 조회에서 고르는 칸은 §3.2의 일곱뿐이다. 하나라도 더 고르면 화면 전체가 5xx가 된다.
- 실무자 안내에는 폭 클래스를 쓰지 않는다. 관제의 선택 칸은 `<label>`로 감싸고, 고르면 지금의 사유 칸처럼 `error`도 지운다.
- `?state=` 미리보기와 `LiveEventOverview.tsx`(같은 조회를 쓰는 SCR-063)에는 결과를 그리지 않는다.

판정: 중간 2건(RV-01·RV-02)으로 **고침 필요**. 시험은 아직 고정하지 않는다. 시험 담당이 고치면 고친 곳만 다시 본다.

**고친 시험을 다시 봤다**(2026-12-14, 시험 커밋 `fdb0ce137`·`a62396f69`, 계획 `81c27dab3`). `c0775b638` 뒤에 바뀐 부분만 읽었고 시험은 돌리지 않았다.

- **RV-01 닫힘.** 새 `console-seller-review.spec.mjs`가 관제 운영 빌드를 실제로 누르고, 서버로 간 POST 본문 전체를 견준다. 뺀 소스 단언마다 대신 보는 것이 있다.

  | 뺀 글 모양 단언 | 대신 보는 것 |
  | --- | --- |
  | `reviewDecision === 'REJECTED' ?` | [승인]으로 바꾼 뒤 범주 칸이 0개. 바로 앞에서 같은 칸이 보이는 것을 확인한다 |
  | `<select`, 이름표 | 역할이 선택 칸이고 이름이 이어진 것만 찾는다 |
  | `<option value="">` | 처음 값이 빈 글자 |
  | `validateSellerDecision(…)`의 인자 | 고르지 않고 보내면 안내 글이 나오고, 끝까지 모은 본문이 하나뿐이다 |
  | `sellerDecisionBody(…)`의 인자 | 반려 본문에 고른 `EVIDENCE_MISMATCH`, 승인 본문에 범주 칸 없음 |

  범주 목록을 정해 둔 상수에서 그리는지와 두 칸의 차례는 소스 시험에 남아 있다. 이 파일은 제목의 폭 표시로 reflow 프로젝트가 고르므로 CI에서 세 엔진이 돈다.
- **마지막에 더한 `toBeVisible` 한 줄은 맞다.** 뒤의 '0개' 단언이 처음부터 칸이 없어서 통과하는 일을 막는다. 시간을 재거나 기다림을 늘리지 않는다.
- **RV-02 닫힘.** 실무자의 반려 배너 안에 폭에 따라 숨는 요소와 버튼이 없고 안내가 한 번만 나오는지 본다.
- **다시 요청 안내의 기준(r5)도 정본과 맞다.** 모델은 참 넷(고치면 풀리는 셋과 옛 반려)과 거짓 여섯을 보고, 화면은 풀리지 않는 범주 셋을 관리자·실무자 각각으로 본다. 관리자의 [변경 요청]이 막히지 않는 것과 옛 반려에 안내가 남는 것도 본다. 앞 리뷰에서 감독에게 알린 어색한 문구가 이것으로 풀렸다.

새 지적은 없다.

판정: **시험을 고정한다**.

**구현 리뷰 IR-01~03의 시험을 봤다**(2026-12-14, 시험 커밋 `5b49f0808`, 계획 `fd02928df`). 그 커밋이 바꾼 시험만 §3.6·§4 r9 표·d5 §7.13·ADR-0460 결정 5와 견줘 읽었고 시험은 돌리지 않았다.

- **409로 새는 길**: HTTP 시험이 응답의 칸 이름 전체를 공용 칸과 `decidedStatus`·`decidedReasonCategory`로 묶고, 본문 글에 처음 내부 사유와 결정자 ID가 없는지 본다. 이미 결정된 요청에 권한 없는 역할이 보내면 403이고 저장된 결정 칸이 없다. 화면의 알림도 저장된 내부 사유가 들 수 없게 글 전체를 견준다.
- **이전 판과 섞일 때**: 확장 칸이 없는 409는 모델과 브라우저 시험(㉣)이 함께 보고, 범주 문장이 없는 반대 상태의 글을 정확히 견준다. 서버가 주지 않은 칸은 견주지 않는 것도 모델이 본다. 화면이 모르는 범주는 코드를 보이지 않는다.
- **모르는 범주(IR-03)**: 파트너 조회·관제 되풀이·409가 모두 저장된 글자 그대로이고, 요청으로 받는 값은 여전히 400이다. 관제 응답 검사를 닫아 두면 되풀이 200이 실패한다.
- **접근성**: 실제 관제 빌드에서 `aria-invalid`, 이어진 설명 글, 초점, 위험 색 테두리를 두 칸에 모두 본다. 503은 칸에 잇지 않고 `alert` 하나다. `is-error`를 테두리 색으로 바꿔 본 것은 공용 `TextArea`에 그 이름이 없어 맞다.
- **기존 시험**: 약해진 것이 없다. 돌려주는 모양이 바뀐 단언은 글자까지 그대로 견주고, 첫 브라우저 시험의 `alert` 단언은 범주 칸의 설명으로 더 좁아졌다. 대역의 상세가 '보낸 횟수' 대신 '200이나 409를 받았는가'로 닫히는 것도 422·503 뒤에 다시 보내는 시험에 필요하다.

새 지적은 없다. 내부 사유 칸의 도움말(1~500자)이 계속 이어져 있는지는 시험이 보지 않는다. 공용 `TextArea`의 `hint`로 주면 저절로 이어지므로 구현 담당이 그렇게 한다.

판정: **시험을 고정한다**.

### 구현 리뷰

구현 커밋 `4dd376f55`(계약)·`07fc5c6a6`(core)·`7013c64a6`(파트너)·`4dd797500`(관제)을 정본·계획·이전 판 코드와 견줘 읽고 판정했다(2026-12-14). 시험은 돌리지 않았고 '시험 결과'의 해석은 근거로 쓰지 않았다. 돌린 것은 문서 점검과 `migration-check.mjs check`·`n1 --base f30ca04da`뿐이다. 지적은 낮음 3건이고 높음·중간은 없다.

**지적**

- **IR-01 (낮음) 관제에서 범주를 고르지 않고 반려하면, 고쳐야 할 선택 칸에는 오류 표시가 없다.**
  - 자리: `apps/console-host/src/pages/partners/ui/ConnectedPage.tsx` 544줄(선택 칸)·569줄(오류 글)·229~232줄(검사).
  - 까닭: 오류 글은 `role="alert"`라 낭독기가 한 번 읽고 어느 칸인지도 글에 있다. 그러나 선택 칸에 `aria-invalid`·`aria-describedby`·`is-error`가 없고 초점도 [반려하기]에 남는다. 글은 보통 글 색(`t-sm`)이다. d2 §3.1은 첫 오류 칸으로 초점을 옮기라 하고, 공용 입력 칸(`packages/ds` `Field`)은 오류 글을 칸에 잇고 `aria-invalid`를 붙인다. 관제의 다른 입력도 `FraudActionPanel.tsx` 451~459줄은 칸과 오류 글을 잇고, `ReceivableActionDialog.tsx` 79~99줄은 틀린 칸에 `aria-invalid`를 붙이고 글을 위험 색으로 그린다. 내부 사유 칸과 오류 글의 색은 이 묶음 전부터 이랬고, 새로 생긴 필수 칸이 같은 빈틈을 물려받았다.
  - 실패 시나리오: [반려] → 내부 사유만 적음 → [반려하기]. 안내는 버튼 위에 보통 색으로 나오고, 두 칸 위의 범주 칸은 멀쩡해 보인다. 낭독기 사용자가 범주 칸으로 가도 틀렸다는 말을 듣지 못한다. 잘못된 결정이 저장되지는 않는다.
  - 고치는 법: 오류가 어느 칸의 것인지 함께 들고(`category`·`reason`), 그 칸에 `aria-invalid`, 오류 글 id를 이은 `aria-describedby`, `is-error`를 준다(`.input`은 `aria-invalid`만으로는 테두리가 바뀌지 않는다, `kit.css` 330줄). 오류 글은 `error-msg`로 그려 그 칸 바로 아래에 두고, 보내기를 막았을 때 그 칸으로 초점을 옮긴다. 서버의 422 `seller-change-category-invalid`도 범주 칸의 오류다. 내부 사유 칸도 같이 고친다. 지금 시험은 글이 보이는지만 보므로, `console-seller-review.spec.mjs`의 첫 시험에 범주 칸의 `aria-invalid`·설명 글·초점 단언을 더한다.
- **IR-02 (낮음) 먼저 저장된 범주가 내가 고른 범주와 달라도 관제 화면은 알리지 않는다.**
  - 자리: `apps/console-host/src/pages/partners/ui/ConnectedPage.tsx` `decideSellerRequest`. 결정 응답을 읽지 않고 "반려했습니다"를 띄운다.
  - 까닭: 서버는 겹친 반려에 200과 처음 저장한 범주를 답한다(J-T45 ③, 계약 `SellerChangeDecisionResult.reasonCategory`). 화면이 그 값을 버린다. 글만 있던 때와 달리 이제 이 값이 파트너에게 보인다.
  - 실패 시나리오: 운영자 가·나가 같은 요청을 열어 둔다. 가가 `EVIDENCE_MISMATCH`로 반려한다. 나는 사기를 의심해 `OTHER`(파트너에게 바로 알리지 않는 범주)로 반려한다. 나의 화면은 "반려했습니다"인데 파트너에게는 근거 서류가 다르다는 글과 다시 요청 안내가 보인다. 나는 알 길이 없다. 저장 값과 파트너 화면은 정본대로 맞다.
  - 고치는 법: 응답의 `reasonCategory`가 보낸 것과 다르면 "다른 사람이 먼저 반려했습니다. 파트너에게 보이는 사유 범주: …"처럼 저장된 범주의 이름을 알린다. d5 §7.13에 없는 글이라 계획 담당이 한 줄 정한 뒤 고친다. 이 묶음에서 하지 않으면 남은 일로 적는다.
- **IR-03 (낮음, 지금은 생기지 않음) 서버가 모르는 범주를 null로 바꿔, 나중에 범주를 늘리는 배포 중에 옛 반려처럼 보인다.**
  - 자리: `services/core-svc/src/modules/catalog/domain/seller-profile.ts` 242·333줄(`rejectionCategoryOf`, `sellerChangeOutcome`).
  - 까닭: ADR-0460 결정 5는 모르는 값을 화면이 `OTHER`의 글로 보이게 하려고 응답을 늘 수 있는 열거로 뒀다. 그런데 서버가 먼저 null로 좁히므로 그 값이 화면에 닿지 않는다. null은 '범주를 두기 전의 옛 반려'라는 다른 뜻이다.
  - 실패 시나리오: 여섯째 범주를 더하는 배포에서 새 파드가 저장한 반려를 이전 판 파드가 조회한다. 파트너는 "사유 범주가 남아 있지 않습니다"와 다시 요청 안내를 보고, 새로 고치면 다른 글을 본다. 지금은 CHECK가 다섯만 받아 생기지 않는다.
  - 고치는 법: 파트너 조회는 저장된 글자를 그대로 싣는다(계약의 형이 이미 `string | null`이다). 급하지 않다. 범주를 늘리는 묶음에서 함께 고쳐도 된다.

**문제없다고 확인한 것**

- **새는 길**: 파트너 조회는 칸 여섯을 골라 읽고(`promoter_id`는 조건에만 쓴다) `sellerChangeOutcome`이 응답 칸을 하나씩 새로 만든다. 운영자가 쓴 글·결정한 사람·감사 칸은 이 길의 어느 값에도 없다. 파트너 화면은 브라우저에서 조회하고(`SellerLive`는 클라이언트 컴포넌트) 응답은 `no-store`라 HTML·RSC 페이로드·브라우저 저장소에 남지 않는다. 화면은 범주 코드를 그대로 그리지 않는다. 같은 조회를 쓰는 SCR-063에는 결과를 그리지 않는다. 오류 응답에는 보낸 글이 없다. 결정 로그의 글은 전부터 있던 관제 쪽 로그이고 계획 §6의 비목표다.
- **테넌트와 DB 칸 권한**: 조회는 `app.tenant_id`를 건 `core_partner` 트랜잭션과 `promoter_id` 조건 둘로 거른다. 표 전체 읽기를 거두고 일곱 칸만 주므로 나중에 더할 칸은 저절로 막힌다. 기본 권한은 `core_app`에만 걸려 있고 0066이 이 표에서 이미 거뒀다. 이 표를 읽는 뷰·함수는 없고, 매 실행 끝에 다시 도는 `db/roles.sql`도 이 권한을 되돌리지 않는다.
- **이전 판 core-svc와 줄인 권한**: 기준 커밋에서 `core_partner`가 이 표에 하는 일은 셋이다. 검토 중 요청 읽기(`id`·`changes`·`status`·`requested_at`, 조건 `promoter_id`·`status`), 요청 전 확인(`id`), `RETURNING`이 없는 넣기. 모두 남은 권한 안이라 42501이 나지 않는다. `decided_by`·`decision_reason`·`audit_*`를 읽는 곳은 모두 `core_ops` 연결이고 그 권한은 그대로다. 이전 판이 저장한 반려는 범주가 비어 CHECK를 지난다.
- **마이그레이션 0081**: 파일 하나가 한 트랜잭션이라 REVOKE와 GRANT 사이가 밖에서 보이지 않는다. 기본값 없는 칸 더하기는 표를 다시 쓰지 않고, 잠금은 실행기의 잠금 한도와 다시 시도가 묶는다. `VALIDATE`도 같은 잠금 안이지만 표가 작고 새 칸이 모두 비어 있다(0079와 같은 꼴). 행을 고치지 않고, 이전 판으로 되돌려도 마이그레이션을 되돌릴 일이 없다.
- **겹친 결정·되풀이·감사**: 파트너 행과 요청 행을 잠근 뒤 저장된 값으로 판정하므로 뒤의 결정은 늘 `already`다. 그때는 저장도, 로그도, 감사 보내기도 하지 않는다. 범주 검사는 그 뒤라 범주 없이 다시 보낸 옛 반려도 200이다. 감사 본문의 칸은 그대로다.
- **한 시점 읽기**: 두 읽기가 한 `repeatable read` 읽기 전용 트랜잭션 안에 있고, 그 시점은 테넌트를 거는 첫 문장에서 정해진다. 따로 읽는 `verifiedAt`은 승인이 바꾸지 않는 칸이라 섞일 수 없다.
- **계약**: 요청 칸은 선택이고 응답 칸은 더하기만 했다. `lastDecision`은 필수가 아니라 이전 판 서버의 응답도 맞고, 파트너 화면도 칸이 없는 응답을 받는다. 이전 판 관제의 범주 없는 반려가 422가 되는 것과 새 관제가 이전 판 서버에서 400을 받는 것은 계획 §5에 배포 차례와 함께 있다.
- **파트너 화면**: 다섯 글이 settlement §6 표와 글자까지 같다. 안내는 768을 경계로 하나만 보이고, 실무자 안내에는 폭 클래스가 없다. 모르는 값과 물려받은 이름(`toString` 등)은 `OTHER`의 글이고 다시 요청 안내가 없다. 다시 요청하면 앞 결과를 지운다.
- **관제 화면의 나머지**: 범주·사유 칸의 이름이 칸에 이어져 있다. 승인 본문에는 범주가 없고, 파트너를 바꾸거나 [승인]·[반려]를 다시 누르면 범주가 비워진다. 422의 두 까닭을 종류로 갈라 안내한다.

**합치기 전에 볼 것**: Squawk와 나머지 통합 시험(core-svc 전체·ops-svc)은 아직 돌지 않았다(계획 §7대로 초안 PR CI).

판정: 높음·중간이 없어 **통과**. 낮음 3건은 이 판정을 막지 않는다. IR-01은 이 묶음에서 고치기를 권하고, 시험 담당이 단언을 먼저 더한 뒤 구현한다(ADR-0381 결정 6).

**고친 곳을 다시 봤다**(2026-12-14, 고침 커밋 `d628733d6`·`16c2e6177`·`624f45540`, 끝 `1179288a0`). 그 커밋이 바꾼 코드만 계획 §3.6·d5 §7.13·ADR-0460 결정 5와 견줘 읽었고 시험은 돌리지 않았다.

- **IR-01 닫힘.** 두 칸이 공용 `Select`·`TextArea`라 오류 글이 칸 바로 아래에 있고 `aria-invalid`·`aria-describedby`·위험 색 테두리가 붙는다. 오류를 그린 뒤 첫 오류 칸으로 초점이 가고, 칸을 고칠 때는 옮기지 않는다. 서버의 422 둘도 저마다의 칸에 이어진다. 범주의 처음 선택지는 다시 고를 수 없어 빈 글자가 서버로 가지 않는다.
- **IR-02 닫힘.**
  - 409에 실리는 것은 저장된 상태와 범주 둘뿐이다. 던지는 곳이 두 칸을 직접 적고, 저장된 내부 사유와 결정한 사람은 그 자리에 넘기지 않는다. 화면의 글에도 내부 사유와 범주 코드가 없다.
  - 두 칸은 `planSellerChangeDecision`의 409 한 곳에서만 만든다. 확장 칸은 그 오류 객체에만 있고 공용 필터는 던져진 오류의 것만 싣는다. 공용 `Problem`에는 선택 칸으로 적혀 있을 뿐이라 다른 오류 응답에 실리지 않는다. 역할·글 검사가 먼저라 권한 없는 사람(403)은 저장된 결정을 알 수 없다.
  - 저장된 결정이 다르면 성공 글을 보이지 않는다. 칸이 없는 이전 판 서버의 409는 보낸 결정의 반대로 읽는데, 상태가 둘뿐이라 맞다.
- **IR-03 닫힘.** `drizzle-promoter-store.ts` 402줄은 읽은 칸을 그대로 넘기고, 파트너 조회와 결정 결과도 좁히지 않는다. 좁히던 함수는 없어졌다. 관제 응답 검사도 글자로 열렸다. 요청 본문은 여전히 다섯 값의 `z.enum`이고(밖이면 400) DB의 CHECK도 그대로다.

**새 지적**(둘 다 낮음. 저장 값과 파트너 화면은 맞고, 이 묶음 전부터 있던 빈틈이다)

- **IR-04 (낮음) 결정 뒤 다시 읽기가 실패하면 알림 아래에 '검토 중인 변경 요청'이 그대로 남는다.**
  - 자리: `apps/console-host/src/pages/partners/ui/ConnectedPage.tsx` `closeSellerReview`의 `catch`.
  - 실패 시나리오: 결정은 200이나 409로 끝났는데 이어진 상세 조회가 503이다. 위의 알림("반려했습니다", "이미 승인된 요청입니다")은 맞다. 그러나 아래에는 '검토 중인 변경 요청'과 [승인]·[반려], 승인이면 옛 '지금 값'이 남는다. [새로 고침]은 목록만 읽어 이 상세를 고치지 못하고, 다른 파트너를 골랐다 돌아와야 바뀐다. 다시 눌러도 서버가 저장된 결정을 답하므로 잘못 저장되지는 않는다.
  - 고치는 법: 실패하면 그 요청 ID의 `pendingSellerChange`만 null로 비우고, "바뀐 정보를 다시 읽지 못했습니다" 같은 글을 알림에 붙인다.
- **IR-05 (낮음) 알림이 파트너를 바꿔도 남아 다른 파트너의 일로 읽힌다.**
  - 자리: 같은 파일의 `selectedId` 효과. 상세와 초안은 비우지만 `notice`는 비우지 않는다.
  - 실패 시나리오: 파트너 가에서 "이미 승인된 요청입니다. …"를 본 뒤 검토 중 요청이 있는 파트너 나를 고른다. 나의 화면 위에 같은 글이 남는다. 글에 파트너 이름이 없다.
  - 고치는 법: 파트너를 바꿀 때 알림을 비운다. 등록 성공 글은 새 파트너를 고르며 나오므로 그 글은 남게 한다.

판정: 높음·중간이 없어 **통과**. IR-01~03은 닫혔다. IR-04·05는 합치기를 막지 않으며, 이 묶음에서 고치지 않으면 남은 일로 적는다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | partner-result-plan | claude-opus-5-5 | 2026-12-14T10:50+09:00 | 2026-12-14T11:04+09:00 |
| plan | partner-result-plan | claude-opus-5-5 | 2026-12-14T14:14+09:00 | 2026-12-14T14:16+09:00 |
| plan | partner-result-plan | claude-opus-5-5 | 2026-12-14T15:52+09:00 | 2026-12-14T15:52+09:00 |
| plan | partner-result-plan | claude-opus-5-5 | 2026-12-14T18:40+09:00 | 2026-12-14T18:43+09:00 |
| test | partner-result-test | claude-opus-5-5 | 2026-12-14T11:33+09:00 | 2026-12-14T14:12+09:00 |
| test | partner-result-test | claude-opus-5-5 | 2026-12-14T14:16+09:00 | 2026-12-14T14:26+09:00 |
| review | partner-result-review | claude-opus-5-5 | 2026-12-14T15:32+09:00 | 2026-12-14T15:37+09:00 |
| test | partner-result-test | claude-opus-5-5 | 2026-12-14T15:56+09:00 | 2026-12-14T16:22+09:00 |
| test | partner-result-test | claude-opus-5-5 | 2026-12-14T18:46+09:00 | 2026-12-14T19:21+09:00 |
| review | partner-result-review | claude-opus-5-5 | 2026-12-14T16:33+09:00 | 2026-12-14T16:37+09:00 |
| impl | partner-result-impl | claude-opus-5-5 | 2026-12-14T16:39+09:00 | 2026-12-14T18:18+09:00 |
| review | partner-result-impl-review | claude-opus-5-5 | 2026-12-14T18:23+09:00 | 2026-12-14T18:32+09:00 |
| review | partner-result-review | claude-opus-5-5 | 2026-12-14T19:25+09:00 | 2026-12-14T19:26+09:00 |
| impl | partner-result-impl | claude-opus-5-5 | 2026-12-14T19:28+09:00 | 2026-12-14T20:08+09:00 |
| review | partner-result-impl-review | claude-opus-5-5 | 2026-12-14T20:15+09:00 | 2026-12-14T20:17+09:00 |
