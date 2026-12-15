# 작업 계획: FIX-sentry-route-list-2026-12-16 — 소비자 웹 오류 수집의 경로 틀 목록을 실제 화면 경로에 맞춘다

- **묶음**: `FIX-sentry-route-list-2026-12-16`(F-01-12, OPS-070). B등급 코드 묶음이고 시험 먼저다(계획 → 시험 → 시험 리뷰 → 구현 → 검증, ADR-0372). `Batch-Grade`는 달지 않는다.
- **가지**: `feature/lane10-FIX-sentry-routes-2026-12-16`, 기준은 통합 가지 `integrate/2026-12-16-fixes`. push는 하지 않는다.
- **정본**: `docs/frontend.md` §5.16(오류 도구, `route`는 경로 템플릿), `docs/observability.md` §11('브라우저 사건은 허용 칸만으로 다시 만든다'), `docs/lanes/lane6-cleanup.md`의 `2026-12-14 FIX-sentry-frame-url-2026-12-14 계획(낮음)` 줄, `docs/review/plans/FIX-sentry-frame-url-2026-12-14.md`의 '남은 위험'.
- **말 풀이**: '경로 틀'은 값이 들어가는 자리를 이름으로 바꾼 주소(`/events/[id]`)다. '경로 묶음'은 Next.js 폴더 이름 `(cached)`·`(request)`처럼 주소에는 드러나지 않는 묶음이다. '오류 수집 경로 틀 목록'은 브라우저 오류 사건의 `route` 태그와 프레임 주소를 바꿀 때 쓰는 `WEB_ROUTES`다.

## 목표

1. `apps/web/src/_app/telemetry/config.ts`의 `WEB_ROUTES`를 `apps/web/app` 아래 실제 화면 경로 파일에서 나오는 경로 템플릿과 같게 한다.
2. 실제 화면 경로가 빠지거나 실제 라우트에 없는 경로가 들어오면 실패하도록, 실제 라우트 원천에서 유도한 시험을 둔다.
3. 경로 틀에 없던 화면(`/my/tickets`, `/booking/[eventId]/checkout`, 로케일 접두 `/[locale]/...` 등)의 오류가 `(unknown)`으로 묶이지 않게 한다.

## 비목표

- 오류 수집 동작(가림·DSN·late load·표본·터널)과 공용 `packages/telemetry`·`packages/platform`을 바꾸지 않는다.
- 다른 앱(`partner`·`console`·`scanner`·`queue-room`)의 경로 목록을 바꾸지 않는다.
- 라우트 파일, 라우팅 규칙, 화면 동작, 정본 문서를 바꾸지 않는다.
- `docs/PROGRESS.md`·`docs/BUILD_ORDER.md`·`docs/lanes/*cleanup.md`·`docs/progress-archive.md`·`docs/review/consistency-review.md`·`docs/00-summary.md` 같은 기록 문서는 손대지 않는다(기록 담당 몫).

## 원인

- `WEB_ROUTES`는 초기 예시 목록에서 손으로 적은 채 굳었다. 실제 화면은 `app/(cached)`·`app/(request)`와 로케일 접두 `app/(cached-intl)/[locale]`·`app/(request-intl)/[locale]` 아래에 있다. 목록에는 `/my/tickets`·`/booking/[eventId]/checkout` 등이 없고, 실제 라우트가 아닌 `/productions/[id]`·`/booking/[eventId]/payment`·`/my/wallet`·`/queue/[eventId]`가 들어 있다. 로케일 접두 화면(`/[locale]/...`)도 하나도 없다.
- `routeTemplate`은 목록에 맞는 틀이 없으면 `(unknown)`을 돌려준다. 그래서 목록에 없는 화면의 오류는 경로 틀 대신 `(unknown)`으로 모인다.
- 목록을 실제 경로 파일과 견주는 시험이 없어 화면이 늘 때 어긋남이 조용히 쌓였다.

## 고칠 방향

- `apps/web/src/_app/telemetry/config.ts`의 `WEB_ROUTES`만 실제 화면 경로 파일에서 나오는 템플릿 전체로 바꾼다. `browserErrorConfig`와 다른 파일은 바꾸지 않는다.
- 실제 화면 경로를 고르는 규칙은 `apps/web/app` 폴더와 `page` 파일이다.
  - `page.tsx`·`page.ts`·`page.jsx`·`page.js`가 있는 폴더만 브라우저 화면 경로다. 서버 처리기 `route.ts`(예 `/logout`·`/my/tickets/sw.js`)는 브라우저 화면이 아니므로 넣지 않는다. PoC 파일 `page.poc.tsx`도 Next.js 화면 파일 이름이 아니므로 넣지 않는다.
  - 경로 묶음 `(cached)`·`(request)`·`(cached-intl)`·`(request-intl)`은 주소에서 뺀다.
  - 동적 조각 `[이름]`은 그대로 둔다. 로케일 화면은 `/[locale]/...` 템플릿이고, 이 파일들은 `apps/web/scripts/locale-routes.mjs`가 만든 실제 화면 파일이다.
  - 비공개 폴더(`_이름`)와 병렬 폴더(`@이름`)는 화면 경로가 아니다.
- 2026-12-16 실제 파일 기준으로 유도되는 템플릿은 86개다(접두 없는 화면 47개, 로케일 접두 화면 39개). 시험은 이 수를 손으로 적지 않고 매번 폴더에서 유도한다.

## 시험 목록

새 파일 `apps/web/src/_app/telemetry/web-routes.test.mjs`를 `node --test`로 돌린다. 기존 `browser-error-reporting.test.mjs`의 단언은 그대로 통과해야 한다.

| 시험 | 파일 | 단언 |
| --- | --- | --- |
| `F0112U ⑧` 빠진 경로 | `apps/web/src/_app/telemetry/web-routes.test.mjs` | `apps/web/app`의 화면 경로 파일에서 유도한 템플릿마다 `WEB_ROUTES`에 있는지 본다. 빠진 템플릿 목록이 빈 배열이다(예 `/my/tickets`·`/booking/[eventId]/checkout`이 빠지면 실패). |
| `F0112U ⑨` 없는 경로 | 같은 파일 | `WEB_ROUTES`의 모든 항목이 실제 화면 템플릿인지 본다. 실제 라우트에 없는 항목 목록이 빈 배열이다(예 `/my/wallet`·`/booking/[eventId]/payment`가 남으면 실패). |
| `F0112U ⑩` 원천에서 유도·꼴·중복 | 같은 파일 | 목록을 손으로 베끼지 않고 `apps/web/app` 폴더를 걸어 유도한다. 유도 결과에 화면 틀이 있고(`/events/[id]`·`/[locale]/events/[id]`·`/my/tickets`·`/booking/[eventId]/checkout`), 서버 처리기(`/logout`)와 경로 묶음 이름(`(cached)`)은 없다. `WEB_ROUTES`에는 중복이 없고 모든 항목이 경로 틀 꼴(`/`로 시작, 공백·쿼리·조각 없음)이다. |

## 게이트

- 새 시험: 구현 전 실패(빠진 경로 80개·없는 경로 4개), 구현 뒤 통과.
- `pnpm --filter @peaket/web exec node --test src/_app/telemetry/web-routes.test.mjs src/_app/telemetry/browser-error-reporting.test.mjs`
- `pnpm --filter @peaket/web typecheck`(의존성이 없으면 `corepack pnpm install --frozen-lockfile` 뒤 실행)
- `python -X utf8 tools/doc-check/check_all.py`
- `node tools/ci/roles-check.mjs --base origin/develop --head HEAD`
- `git status --short`가 비었는지 확인한다. Docker·브라우저 검사는 쓰지 않는다.

## 차례

1. plan 커밋: 이 계획 파일.
2. test 커밋: 새 시험 파일과 계획 `## 실패 확인` 갱신(구현 전 실제 실패 기록).
3. review 커밋: 계획 `## 리뷰` 갱신(시험 리뷰, 시험 고정).
4. impl 커밋: `apps/web/src/_app/telemetry/config.ts`의 `WEB_ROUTES`만 고치고 계획 `## 시험 결과`와 담당 표 impl 행을 채운다. 시험 파일은 고치지 않는다.
5. 검증: 위 게이트 명령을 돌려 결과를 보고한다. 기록 문서는 고치지 않는다.

## 실패 확인

시험 담당이 구현 전(2026-12-16, 가지 `feature/lane10-FIX-sentry-routes-2026-12-16`)에 `apps/web`에서 `node --test src/_app/telemetry/web-routes.test.mjs`를 돌렸다. 시험 3개 가운데 2개 실패·1개 통과다.

- `F0112U ⑧` 실패: 실제 화면 경로 86개 가운데 80개가 `WEB_ROUTES`에 없다(예 `/my/tickets`·`/booking/[eventId]/checkout`·`/[locale]/events/[id]`).
- `F0112U ⑨` 실패: 실제 화면 경로 파일에 없는 4개(`/productions/[id]`·`/booking/[eventId]/payment`·`/my/wallet`·`/queue/[eventId]`)가 `WEB_ROUTES`에 있다.
- `F0112U ⑩` 통과: 실제 라우트 원천 유도·꼴·중복·설정 연결을 보는 짝 확인이다. 지금 목록의 꼴과 `browserErrorConfig` 연결은 맞아서 통과하고, 빠진 경로·없는 경로는 ⑧⑨가 잡는다.

## 리뷰

### 시험 리뷰

- **판정: 시험 고정.** 시험 커밋 `286413446`의 새 파일 `apps/web/src/_app/telemetry/web-routes.test.mjs`를 계획·정본·실제 경로 파일과 대조했다. 시험 파일은 고치지 않는다.
- **확인한 것**:
  - 기대 목록을 손으로 베끼지 않는다. `actualPageRoutes`가 `apps/web/app`을 걸어 화면 경로 파일(`page.tsx`·`page.ts`·`page.jsx`·`page.js`)만 모으고, 경로 묶음 `(...)`를 빼며 `[이름]`을 남긴다. PoC 파일 `page.poc.tsx`와 처리기 `route.ts`(예 `/logout`)는 들어오지 않는다.
  - ⑧이 빠진 경로를, ⑨가 실제 라우트에 없는 경로를 각각 찾는다. 구현 전 실행에서 ⑧은 80개 누락(`/my/tickets`·`/booking/[eventId]/checkout`·`/[locale]/events/[id]` 등), ⑨는 4개 초과(`/productions/[id]`·`/booking/[eventId]/payment`·`/my/wallet`·`/queue/[eventId]`)로 실패했다. 둘 다 빈 배열이어야 한다고 단언하면서 실패 목록을 모아 보여 준다.
  - ⑩이 빈 유도·처리기 혼입·묶음 이름 잔존·중복·꼴 틀림·`browserErrorConfig` 연결 끊김을 막는다. 실제 유도 결과에 한국어·로케일 화면 표본이 있고 `/logout`·`(cached)`가 없음을 본다.
  - `docs/frontend.md` §5.16의 `route`는 경로 템플릿이고, `docs/observability.md` §11의 화면 주소 변환은 `WEB_ROUTES`를 쓴다. 로케일 경로 파일은 `apps/web/scripts/locale-routes.mjs`가 만든 실제 화면 파일이므로 `/[locale]/...` 템플릿을 넣는 것이 실제 화면과 맞다.
- **안티패턴 없음**: 건너뛰기·고정 대기·업무 로직 모킹이 없고, 파일 읽기와 설정 함수 호출만 한다.
- **남은 위험**: 실제 화면에 없는 한 마디 주소(예 `/foo`)는 `/[locale]` 틀에 맞을 수 있으나, 이는 `[이름]` 틀 규칙의 성질이고 경로 속 ID를 싣지 않는다. 이 묶음에서는 `routeTemplate`을 바꾸지 않는다.

## 시험 결과

구현 담당이 2026-12-16에 이 작업 트리에서 돌렸다. 구현 커밋은 `apps/web/src/_app/telemetry/config.ts`의 `WEB_ROUTES`만 바꿨고 시험 파일은 고치지 않았다.

| 명령 | 결과 |
| --- | --- |
| `apps/web`에서 `node --test src/_app/telemetry/web-routes.test.mjs src/_app/telemetry/browser-error-reporting.test.mjs` | 12개 모두 통과(`F0112U ⑧~⑩` 3개와 기존 `F0112S ②`·`F0112L ⑤` 9개) |
| `corepack pnpm exec turbo run typecheck --filter=@peaket/web` | 13개 작업 모두 통과(의존 패키지 build로 새 작업 트리에 `dist`를 만든 뒤 `@peaket/web` 타입 검사 통과). `pnpm --filter @peaket/web typecheck` 단독 실행은 의존 패키지 `dist`가 없어 모듈을 찾지 못하므로 turbo로 먼저 build한다 |
| `python -X utf8 tools/doc-check/check_all.py` | 통과(오류 0, 경고 23 — 기존 경로·API·mermaid 경고) |

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | f0612-routes-20261216-plan | deepseek-v4.1-flash | 2026-12-16T02:15:44+09:00 | 2026-12-16T02:19:00+09:00 |
| test | f0612-routes-20261216-test | deepseek-v4.1-flash | 2026-12-16T02:19:32+09:00 | 2026-12-16T02:20:30+09:00 |
| review | f0612-routes-20261216-review | deepseek-v4.1-flash | 2026-12-16T02:20:35+09:00 | 2026-12-16T02:21:30+09:00 |
| impl | f0612-routes-20261216-impl | deepseek-v4.1-flash | 2026-12-16T02:21:34+09:00 | 2026-12-16T02:24:00+09:00 |
