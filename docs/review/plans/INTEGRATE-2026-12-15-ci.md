# 작업 계획: INTEGRATE-2026-12-15-ci — 통합 PR의 CI 실패를 고친다

- **묶음**: INTEGRATE-2026-12-15-ci(코드, INF-010). 묶음 열다섯을 모은 통합 PR #128(머리 `ccc9271e7`)의 CI에서 나온 실패를 고친다.
- **바탕·차례**: `ccc9271e7` 위 가지 `integrate/2026-12-15-ci`. 계획 → 시험 → 시험 리뷰 → 구현(ADR-0372).
- **정본**: `docs/devops.md` §4.4 '외부 보안 검사 게이트'·§8.1·§8.4, ADR-0263 결정 2, ADR-0456 결정 5·7, ADR-0459 결정 8, `docs/features/queue-admission.md` Q-T71.
- **말 풀이**: '콜드 스타트'는 쉬던 함수가 새로 떠서 첫 일을 하는 때, '오탐'은 비밀이 아닌 글을 비밀로 잘못 짚은 것, 'dist'는 패키지를 빌드해 나온 폴더다.

## 원인과 고침

| CI 잡 | 원인 | 고침 |
| --- | --- | --- |
| node | 엣지 쓰기 함수의 첫 서명이 곡선 표를 순수 자바스크립트로 만든다. 이 계산이 첫 호출의 저장소 마감 1.5초 [가정] 안에서 돌아, 시험 파일 여럿이 함께 도는 러너에서 `timeout`이 됐다. 시험만의 문제가 아니다: 512MB 함수는 CPU가 적어 콜드 스타트의 첫 매진 켬·끔도 같은 마감을 먹는다 | 어댑터 모듈을 읽는 동안 서명을 한 번 계산해 둔다. 마감과 메모리 값은 그대로다 |
| tools, node / integration (c) | F-06-3-ir02-impl 등이 더한 ops-svc 통합 시험이 core-svc 원본을 거쳐 `@peaket/search-normalize`의 dist를 읽는데, 무리 c의 앞 단계가 만들지 않는다 | 무리 c의 의존 빌드에 그 패키지를 더한다 |
| tools | 공용 차트에 순수 선착순 시험 값을 막는 `fail` 하나가 늘었다(F-08-4-t1-2026-12-14). 시험의 수와 조건 표가 옛것이다 | 조건 표에 그 조건을 더해 CI 값이 걸리지 않는 것을 보고, 수를 79로 맞춘다 |
| web / reflow | Next.js는 `next.config.ts`의 상대 경로를 앱 폴더가 아니라 작업 폴더에서 찾는다. 재배치 검사는 `tools/web-checks`에서 파트너를 띄우는데, FIX-sentry-lazy-2026-12-14가 파트너 설정에 첫 상대 경로 가져오기를 더해 서버가 뜨지 않는다 | 검사 설정 둘(reflow·partner-account-security)이 앱 폴더에서 띄운다 |
| security-scan / secrets | 시험의 표식 자격 증명, 시험의 JWT 모양 글, 측정 실행 표식 `runToken`이 걸렸다. 모두 오탐이다 | `tools/ci/gitleaks.toml`에 까닭과 좁은 값 꼴·경로로 더한다 |
| gitops-check / static | `infra/`와 `deploy/gateways/`를 바꾼 PR이고 기준 가지에 동결 달력이 없다 | 고치지 않는다. 검사를 느슨하게 하거나 빈 달력을 두지 않는다(소유자 결정 OD-02, 2026-12-06) |

소비자 웹은 운영처럼 `server/start.mjs`가 standalone 서버를 띄워 설정 파일을 다시 읽지 않으므로 이 실패가 없다. `pnpm --dir`로 띄우는 나머지 검사도 작업 폴더가 앱 폴더다.

## 비목표

- 저장소 마감 1.5초, 부르는 쪽 1.9초, 함수 메모리 512MB를 바꾸지 않는다. 실제 첫 기동 시간은 T4에서 잰다.
- 화면 예산(web / budgets)은 다른 담당이 고친다.

## 시험 계획

- `services/edge-flag-writer/test/lambda.test.ts`: 진입점을 읽는 동안 서명이 한 번 끝나고 저장소 요청과 이름 풀기가 0이며, 실제 요청은 환경의 자격 증명으로 서명한다(Q-T71 ⑦).
- `tools/ci/scan-tools.test.mjs`: 차트 `fail` 조건 표와 수.
- `tools/web-checks/seed-css/apps.test.mjs`: Playwright 설정이 `next start`에 앱 폴더를 넘기지 않는다.
- `tools/ci/ci-split.test.mjs` CIS ① ⓓ는 있는 시험이 이미 빨갛다. gitleaks 설정은 `tools/ci/scan-tools.mjs`로 전체 이력을 돌려 본다.

## 실패 확인

구현 전 트리(`ccc9271e7`)에서 본 빨강이다.

| 시험 | 결과 |
| --- | --- |
| `lambda.test.ts` 새 Q-T71 ⑦(진입점을 읽는 동안 서명) | 실패. 서명 1번을 기대했는데 0번이다 |
| `lambda.test.ts` 있던 Q-T71 ⑦(실제로 쓴다) | CI에서 실패(`UNAVAILABLE`·`timeout`). 이 PC에서는 통과한다 |
| `apps.test.mjs` 새 시험 | 실패. reflow와 partner-account-security 설정 둘이 나온다 |
| `scan-tools.test.mjs` 차트 `fail` 조건 | 실패. `fail` 79개인데 78을 기대했다 |
| `ci-split.test.mjs` CIS ① ⓓ | 실패. ops-svc 무리 c가 `@peaket/search-normalize`의 dist를 만들지 않는다 |

새 프로세스에서 잰 함수의 첫 호출은 100ms 안팎이고 둘째부터 10ms 안팎이다(이 PC, 흉내 저장소). CPU 기록에서 첫 호출의 대부분은 곡선 표 만들기(`getPrecomputes`)다.
차트 수를 세는 시험은 조건 표에 새 조건을 더해, 운영·스테이징·데모에서는 값이 `0`이어도 걸리고 `ci`에서는 걸리지 않는 것까지 본다.

## 리뷰

(시험 리뷰 담당이 적는다.)

## 담당 표

계획·시험·구현은 통합 담당 에이전트 하나가 차례로 맡았다(세션 이름만 역할별로 나눴다). 시험 리뷰는 다른 에이전트가 맡았다.

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | integrate-2026-12-15-ci-plan | claude-opus-5-5 | 2026-12-15T01:33+09:00 | 2026-12-15T01:46+09:00 |
| test | integrate-2026-12-15-ci-test | claude-opus-5-5 | 2026-12-15T01:41+09:00 | 2026-12-15T01:48+09:00 |
