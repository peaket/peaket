# 작업 계획: FIX-integrate-2026-12-14 — 통합 가지에서 낡은 시험 기대 둘을 맞춘다

- **묶음**: FIX-integrate-2026-12-14(시험만, `Batch-Kind: test-only`, INF-010). 통합 가지 `integrate/2026-12-14-r2`에 BOT-080-t1과 F-01-12-sentry를 올린 뒤 `tools/ci` 시험 두 개가 빨갛다. 제품과 검사 도구는 옳고, 시험이 적어 둔 저장소의 지금 모습이 낡았다.
- **바탕·차례**: 기준 `origin/develop` = `f30ca04da` 위 통합 가지. 차례는 계획 → 시험 → 시험 리뷰이고 구현 커밋은 없다(`docs/architecture.md` §8.6 '시험만 기능').
- **정본**: `docs/observability.md` §5(경보), `docs/devops.md`의 '설정이 기대는 최소 판', `docs/verification.md` V-T39 ③.
- **말 풀이**: '잠금 파일'은 설치할 패키지의 정확한 판을 적은 `pnpm-lock.yaml`, '경보 수 시험'은 저장소의 경보 규칙 수를 정확한 숫자로 견주는 시험이다.

## 목표

1. `F0410P ③`이 BOT-080-t1이 더한 규칙 파일 하나(`deploy/platform/observability/alerts/bot-review.yaml`)까지 정확한 수로 본다: 규칙 파일 21, 묶음 41, 경보 141, 규칙 시험 파일 14.
2. `V-T39 ③`의 실제 저장소 단언이 F-01-12-sentry가 더한 브라우저 SDK까지 본다: Sentry 줄에 `@sentry/core@`와 `@sentry/browser@`가 함께 있다.

## 비목표

- 제품 코드, 경보 규칙, 검사 도구(`tools/ci/alert-check.mjs`·`tools/ci/min-versions.mjs`), 최소 판 값을 고치지 않는다.
- 단언을 느슨하게 하지 않는다. 경보 수는 범위나 정규식 숫자 꼴(`\d+`)로 바꾸지 않고 정확한 수로 두고, Sentry 단언은 있던 `@sentry/core@` 확인을 지우지 않는다.
- `skip`·`only`·재시도를 쓰지 않는다.

## 원인

| 시험 | 낡은 기대 | 지금 모습 | 까닭 |
| --- | --- | --- | --- |
| `tools/ci/alert-check.test.mjs` `F0410P ③` | 파일 20·묶음 40·경보 140 | 파일 21·묶음 41·경보 141 | BOT-080-t1이 `bot_sample_ingest_lag_high`를 새 파일로 더했다. 그 가지가 갈라질 때는 이 시험이 없었다 |
| `tools/ci/min-versions.test.mjs` `V-T39 ③ 최소 판 줄이나 잠금 파일을…` | Sentry 줄이 `@sentry/core@`로 시작 | `@sentry/browser-utils@11.15.0, @sentry/browser@11.15.0, @sentry/core@11.15.0, …`(이름 차례) | F-01-12-sentry가 `@sentry/browser`를 더했다. 도구는 0으로 통과하고, 판은 모두 11.15.0으로 같다 |

## 시험 계획

- 손댈 파일: `tools/ci/alert-check.test.mjs`(F0410P ③의 주석·이름·정규식 숫자), `tools/ci/min-versions.test.mjs`(실제 저장소 단언 한 곳).
- 시험 이름의 ID(`F0410P ③`, `V-T39 ③`)는 그대로 둔다. 장부와 대조 스크립트가 그 이름으로 찾는다.
- 실패 확인: 고치기 전 두 시험이 위 '원인' 표대로 실패하는 것, 그리고 고친 뒤에도 단언이 살아 있는 것(경보 하나를 잠깐 빼면 `F0410P ③`이 실패하고, `@sentry/browser`를 기대에서 어긋나게 하면 실패)을 본다. 잠깐 바꾼 것은 커밋하지 않는다.
- 게이트: `node --test tools/ci/alert-check.test.mjs tools/ci/min-versions.test.mjs`, `node tools/ci/alert-check.mjs`, `node tools/ci/min-versions.mjs`, 문서 점검, 역할 확인.

## 실패 확인

시험 담당이 적는다.

## 리뷰

### 시험 리뷰

시험 리뷰 담당이 적는다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | integrate-2026-12-14-r2-plan | claude-opus-5-5 | 2026-12-14T10:44+09:00 | 2026-12-14T10:48+09:00 |
