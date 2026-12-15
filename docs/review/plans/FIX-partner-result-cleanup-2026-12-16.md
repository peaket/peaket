# 작업 계획: FIX-partner-result-cleanup-2026-12-16 — 판매자 정보 검토 뒤 다시 읽기 실패와 파트너 전환 알림을 맞춘다

- **묶음**: FIX-partner-result-cleanup-2026-12-16. `docs/lanes/lane5-cleanup.md`의 `F-07-9-partner-result(2026-12-14, 구현 리뷰)`가 남긴 낮음 지적 IR-04·IR-05를 고친다. 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다.
- **등급·차례**: B(낮음 지적 정리). 시험 먼저: 계획 → 시험 → 시험 리뷰 → 구현 → 검증. `Batch-Grade`는 달지 않는다.
- **바탕**: 작업 폴더 `D:/ticketpass/.claude/worktrees/lane11-partner-cleanup-2026-12-16`, 가지 `feature/lane11-FIX-partner-cleanup-2026-12-16`, 통합 가지 `integrate/2026-12-16-fixes` 위. 기준 `origin/develop`.
- **정본·근거**: `docs/review/plans/F-07-9-partner-result.md` 구현 리뷰 IR-04·IR-05, `docs/lanes/lane5-cleanup.md`의 같은 절, `docs/features/settlement.md` SCR-065(판매자 정보 탭 검토 구획), `docs/design/d5-screen-blueprint.md` §7.13.
- **자리**: 둘 다 `apps/console-host/src/pages/partners/ui/ConnectedPage.tsx`. 다른 화면·서버·계약·정본 문서는 건드리지 않는다. `docs/PROGRESS.md`·`docs/BUILD_ORDER.md`·`docs/lanes/*cleanup.md`·`docs/progress-archive.md`·`docs/review/consistency-review.md`·`docs/00-summary.md`도 기록 담당 몫이라 건드리지 않는다.

## 1. 목표

1. **IR-04**: 승인·반려가 저장된 뒤 상세를 다시 읽다가 실패(503 등)하면, 그 요청의 `pendingSellerChange`만 비우고 기존 결정 알림 글은 유지한 채 "바뀐 정보를 다시 읽지 못했습니다" 같은 글을 알림에 붙인다. 화면 아래에 옛 '검토 중인 변경 요청'과 [승인]·[반려]가 남지 않게 한다.
2. **IR-05**: 다른 파트너를 고르면 앞 파트너의 알림을 비운다. 다만 파트너사 등록 성공 글은 새로 만든 파트너를 고르며 나오므로 남긴다.

## 2. 비목표

- 화면 구조·문구 체계·`Notice` 표시 방식의 큰 변경, 알림함·이력.
- [새로 고침]이 상세까지 다시 읽도록 바꾸는 일(IR-04는 실패한 그 요청을 비우는 최소 고침만 한다).
- 서버·계약·다른 화면 수정, 기존 시험 파일의 단언 약화.
- 구현 커밋에서 시험 파일 수정(시험 담당이 먼저 고정한 시험은 그대로 둔다).

## 3. 원인

- **IR-04**: `closeSellerReview`의 `catch`가 비어 있다. 결정 저장 뒤 상세 다시 읽기(`getOpsPromoter`)가 실패하면 이미 저장한 결정 알림만 남고, 앞서 읽어 둔 `detailState`의 `pendingSellerChange`는 그대로라 '검토 중인 변경 요청' 카드와 [승인]·[반려] 단추가 계속 보인다. [새로 고침]은 파트너 목록만 읽으므로 이 상세를 고치지 못한다.
- **IR-05**: `selectedId`가 바뀌는 효과가 `detailState`·`terms`·검토 초안은 비우지만 `notice`는 비우지 않는다. 그래서 앞 파트너에서 남은 결정 알림·오류 알림이 다른 파트너 화면 위에 그대로 남아 그 파트너의 일처럼 읽힌다. 반면 파트너사 등록은 `setNotice` 뒤 목록을 다시 읽고 새 파트너를 고르므로, 효과가 무조건 알림을 비우면 등록 성공 글까지 사라진다.

## 4. 고칠 방향

- **IR-04**: `closeSellerReview`가 결정 대상 `requestId`를 함께 들고, 다시 읽기 `catch`에서 아직 같은 파트너를 보고 있을 때만 `detailState`의 그 `requestId`에 해당하는 `pendingSellerChange`를 `null`로 바꾼다(다른 파트너·새 요청은 건드리지 않는다). 알림은 기존 결정 알림 글(`result.text`)을 유지하고 뒤에 `바뀐 정보를 다시 읽지 못했습니다.` 안내 글을 붙여 `setNotice`한다. 늦게 끝난 다시 읽기 실패가 다른 파트너 화면을 덮지 않게 기존 `selectedRef` 확인을 `catch`에도 둔다.
- **IR-05**: `selectedId` 효과에서 파트너를 바꿀 때 `notice`를 비운다. 파트너사 등록 성공 직후 새 파트너를 고르는 전환에서만 등록 성공 알림을 남기도록, 등록 성공 때 새 `promoterId`를 표시해 두고 그 파트너가 선택되는 동안에는 알림을 비우지 않는다. 선택이 끝나면 표시를 지워 이후 수동 전환에서는 등록 성공 글도 비운다.

## 5. 시험 목록(시험 먼저, ADR-0372)

새 시험 파일 `apps/console-host/src/pages/partners/ui/connected-notice.test.mjs`. `apps/console-host`의 `node --test`에서 `ConnectedPage.tsx`를 실제로 불러와, 시험용 최소 React 훅 실행기와 관제 API 대역으로 화면 상태·알림을 확인한다(브라우저·Docker 없이 도는 단위 시험). 기존 `wiring.test.mjs`·모델 시험은 깨지지 않는지 함께 본다.

| ID | 시험(파일) | 지킬 것 | 기준 트리(고침 전)에서 기대 |
| --- | --- | --- | --- |
| IR-04 | `connected-notice.test.mjs` — `F-07-9 IR-04 승인 뒤 상세 다시 읽기가 503이어도 그 요청을 비우고 알림에 다시 읽기 실패 글을 붙인다` | 결정 200 뒤 상세 재조회 503이면 알림에 `승인했습니다.` 글과 `바뀐 정보를 다시 읽지 못했습니다` 글이 함께 남고, '검토 중인 변경 요청'·[승인]·[반려]가 사라지며 '검토할 판매자 정보 변경 요청이 없습니다.'가 보인다. 같은 파트너의 다른 상세(판매자 값)는 남는다 | 실패(알림에 다시 읽기 실패 글이 없고, 옛 `pendingSellerChange` 카드·[승인]·[반려]가 남는다) |
| IR-04 | 같은 파일 — `F-07-9 IR-04 다른 사람이 먼저 결정한 409 알림 뒤 상세 다시 읽기가 503이어도 그 알림을 유지하고 다시 읽기 실패 글을 붙인다` | 409 `seller-change-decided` 저장 결정 알림 뒤 재조회 503이면 저장 결정 알림 글이 유지되고 뒤에 다시 읽기 실패 글이 붙으며, 옛 `pendingSellerChange` 카드가 사라진다 | 실패(다시 읽기 실패 글이 붙지 않고 옛 카드가 남는다) |
| IR-05 | 같은 파일 — `F-07-9 IR-05 다른 파트너를 고르면 앞 파트너의 알림을 비운다` | 파트너 가의 결정 알림 뒤 파트너 나를 고르면 가의 알림 글이 사라지고 나의 상세가 보인다 | 실패(파트너를 고른 뒤에도 가의 알림이 남는다) |
| IR-05 | 같은 파일 — `F-07-9 IR-05 파트너사 등록 성공 글은 새 파트너를 고를 때 남긴다` | 파트너사 등록 성공 뒤 새 파트너로 선택이 옮겨질 때는 `파트너사와 첫 계약을 등록했습니다.` 글이 남고 새 파트너 상세가 보인다 | 통과(지금 동작을 지키는 시험. 고침이 등록 성공 글까지 비우면 실패해야 한다) |

- 틀린 구현이 모두 실패해야 한다: 503 `catch`에서 아무것도 비우지 않음(기준 트리), 알림을 덮어써 기존 결정 글을 지움, 다른 요청까지 빼 버림, 파트너 전환에서 알림을 아예 안 비움, 파트너 전환에서 등록 성공 글까지 비움.
- 시험 커밋은 새 시험 파일과 이 계획 파일만 바꾼다.

## 6. 게이트와 명령

모두 작업 폴더 `D:/ticketpass/.claude/worktrees/lane11-partner-cleanup-2026-12-16`에서 돌린다. Docker·브라우저는 쓰지 않는다.

1. 관계 시험: `pnpm --filter @peaket/console-host test`에서 새 `connected-notice.test.mjs`와 기존 `partners` 시험(모델·wiring) 통과. 고치기 전 새 시험 실패를 `## 실패 확인`에 적는다.
2. 형 검사: `pnpm --filter @peaket/console-host typecheck`(가능하면 그대로).
3. 문서 점검: `python -X utf8 tools/doc-check/check_all.py`.
4. 역할 확인: `node tools/ci/roles-check.mjs --base origin/develop --head HEAD`.
5. `git status --short`가 깨끗해야 한다.

## 7. 차례

1. **계획**(이 커밋): `Role: plan`, 세션 `f079-partner-20261216-plan`.
2. **시험**: 새 재현 시험을 쓰고 구현 전 실패를 확인해 `## 실패 확인`에 적는다. `Role: test`, 세션 `f079-partner-20261216-test`. 시험 파일과 계획 파일만 바꾼다.
3. **시험 리뷰**: 계획 `## 리뷰` 절에 리뷰 결과를 적는다. `Role: review`, 세션 `f079-partner-20261216-review`. 계획 파일만 바꾼다.
4. **구현**: `ConnectedPage.tsx`만 고치고 `## 시험 결과`와 담당 표 impl 줄을 채운다. `Role: impl`, 세션 `f079-partner-20261216-impl`. 시험 파일은 고치지 않는다.
5. **검증**: 6절 명령을 돌리고 깨끗한 작업 트리를 확인한다(감독).

## 실패 확인

2026-12-16, 계획 커밋 `66ff5d0f6`의 트리(구현 전), 세션 `f079-partner-20261216-test`.

- `corepack pnpm --filter @peaket/console-host exec node --test src/pages/partners/ui/connected-notice.test.mjs` → 시험 4개 중 1개 통과·3개 실패.
  - `F-07-9 IR-04 승인 뒤 상세 다시 읽기가 503이어도 그 요청을 비우고 알림에 다시 읽기 실패 글을 붙인다` 실패: 알림에는 `판매자 정보 변경 요청을 승인했습니다.`만 있고 `바뀐 정보를 다시 읽지 못했습니다` 글이 없다. 아래에는 '검토 중인 변경 요청'·[승인]·[반려]가 그대로 남아 있다.
  - `F-07-9 IR-04 다른 사람이 먼저 결정한 409 알림 뒤 상세 다시 읽기가 503이어도 그 알림을 유지하고 다시 읽기 실패 글을 붙인다` 실패: 저장 결정 알림(`이미 반려된 요청입니다. 파트너에게 보이는 사유 범주: 등록 정보와 다름. …`)은 있으나 다시 읽기 실패 글이 없고 '검토 중인 변경 요청' 카드가 남아 있다.
  - `F-07-9 IR-05 다른 파트너를 고르면 앞 파트너의 알림을 비운다` 실패: '나 파트너'를 골라 상세가 나 파트너로 바뀐 뒤에도 위에 `판매자 정보 변경 요청을 승인했습니다.` 알림이 남아 있다.
  - `F-07-9 IR-05 파트너사 등록 성공 글은 새 파트너를 고를 때 남긴다` 통과(지금 동작을 지키는 시험). 고침이 등록 성공 글까지 비우면 실패한다.
- 기존 파트너 화면 시험: `corepack pnpm --filter @peaket/console-host exec node --test src/pages/partners/model/seller-review.test.mjs src/pages/partners/model/seller-review-switch.test.mjs src/pages/partners/ui/wiring.test.mjs` → 28개 모두 통과.

## 시험 결과

2026-12-16, 구현 담당(세션 `f079-partner-20261216-impl`)이 `apps/console-host/src/pages/partners/ui/ConnectedPage.tsx`만 고친 뒤 시험 파일은 고치지 않고 돌렸다.

- `corepack pnpm --filter @peaket/console-host exec node --test src/pages/partners/ui/connected-notice.test.mjs src/pages/partners/model/seller-review.test.mjs src/pages/partners/model/seller-review-switch.test.mjs src/pages/partners/ui/wiring.test.mjs` → 시험 32개 통과·0개 실패(새 재현 시험 4개 + 기존 파트너 시험 28개).
  - IR-04 200 승인 뒤 상세 재조회 503: `판매자 정보 변경 요청을 승인했습니다.` 글 유지 + `바뀐 정보를 다시 읽지 못했습니다.` 글 추가, `pendingSellerChange`만 비워 '검토 중인 변경 요청' 카드·[승인]·[반려] 제거, 같은 파트너 상세 유지.
  - IR-04 409 저장 결정 알림 뒤 상세 재조회 503: 저장 결정 알림 유지 + 다시 읽기 실패 글 추가, 옛 `pendingSellerChange` 제거.
  - IR-05 다른 파트너 선택 시 앞 파트너 알림 제거, 등록 성공 뒤 새 파트너 선택 시 등록 성공 알림 유지.
- `corepack pnpm exec turbo run build --filter=@peaket/console-host^...` 뒤 `corepack pnpm --filter @peaket/console-host typecheck` → 의존 패키지 build 4개 성공, typecheck 오류 0.
- `python -X utf8 tools/doc-check/check_all.py` → 통과(오류 0).
- `node tools/ci/roles-check.mjs --base origin/develop --head HEAD` → 구현 커밋 뒤 검증 단계에서 확인한다.

## 리뷰

### 시험 리뷰

- **일시**: 2026-12-16 (세션 `f079-partner-20261216-review`, 모델 `deepseek-v4.1-flash`).
- **본 것**: 계획 커밋 `66ff5d0f6`과 시험 커밋 `77c4dd215`, `apps/console-host/src/pages/partners/ui/ConnectedPage.tsx`의 `closeSellerReview`·`selectedId` 효과, 기존 `seller-review.test.mjs`·`seller-review-switch.test.mjs`·`wiring.test.mjs`를 대조했다. 시험 커밋은 새 `connected-notice.test.mjs`와 계획 파일만 바꿨다.
- **확인한 것**:
  - 새 시험은 브라우저·Docker 없이 `ConnectedPage.tsx` 실제 코드를 최소 React 훅 실행기와 관제 API 대역으로 불러 상태 전이를 본다. 시험 커밋 전 `## 실패 확인`의 구현 전 결과(3개 실패·1개 통과)는 지금 코드의 `closeSellerReview` `catch`가 비어 있는 것과 `selectedId` 효과가 `notice`를 비우지 않는 것에 맞다.
  - IR-04 두 시험은 200 승인과 409 저장 결정 알림 각각에서 기존 알림 글 유지·`바뀐 정보를 다시 읽지 못했습니다` 글 추가·'검토 중인 변경 요청' 카드와 [승인]·[반려] 제거·`검토할 판매자 정보 변경 요청이 없습니다.` 표시·같은 파트너 상세 유지를 본다. 알림을 덮어쓰거나 그 요청을 비우지 않는 구현은 실패한다.
  - IR-05 전환 시험은 앞 파트너 결정 알림이 새 파트너 상세에서 사라지는지 보고, 등록 성공 시험은 등록 뒤 새 파트너를 고를 때 성공 알림이 남는지 본다. 파트너 전환에서 알림을 전부 비우는 틀린 구현은 등록 성공 시험이 잡는다.
  - 기존 파트너 화면 시험 3파일 28개는 고침 전에도 통과한다.
- **판정**: 통과. 지적 없음. 시험을 고정한다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | f079-partner-20261216-plan | deepseek-v4.1-flash | 2026-12-16T02:12+09:00 | 2026-12-16T02:22+09:00 |
| test | f079-partner-20261216-test | deepseek-v4.1-flash | 2026-12-16T02:20+09:00 | 2026-12-16T02:24+09:00 |
| review | f079-partner-20261216-review | deepseek-v4.1-flash | 2026-12-16T02:24+09:00 | 2026-12-16T02:28+09:00 |
| impl | f079-partner-20261216-impl | deepseek-v4.1-flash | 2026-12-16T02:28+09:00 | 2026-12-16T02:36+09:00 |
