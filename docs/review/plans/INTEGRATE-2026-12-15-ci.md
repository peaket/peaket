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

### 더한 고침: 월렛 첫 JS(2026-12-15)

통합 담당이 이 묶음에 함께 올리며 적었다. 구현은 가지 `integrate/2026-12-15-wallet`(`f604d9ba5`)에서 먼저 했다.

- **무엇**: 실제 월렛 화면 둘(`/my/tickets`, 티켓 펼침)이 서버 셸 `WalletLiveShell`을 새 공개 입구 `apps/web/src/widgets/ticket-wallet/server/index.ts`에서 가져온다. 동작과 예산 값은 바꾸지 않는다.
- **왜**: 위젯의 `index.ts`가 미리보기 본문도 함께 내서, 미리보기 부품과 기기 키 등록 코드가 실제 화면의 첫 JS에 실렸다. CI에서 165.6kB라 시작 조각 몫 0.5kB를 더하면 한도 166kB(정본 `docs/frontend.md` §5.8)를 넘는다.
- **확인**: 새 시험은 쓰지 않는다. 이미 고정된 예산 시험 `F0112L ⑥ web /my/tickets`(`tools/web-checks/budgets/js.spec.mjs`, FIX-sentry-lazy-2026-12-14)가 이 결함을 잡았다. PR #128 CI(실행 49333998001, web / budgets)에서 실패했고, 고친 뒤 로컬에서 164.0kB로 통과한다.

## 비목표

- 저장소 마감 1.5초, 부르는 쪽 1.9초, 함수 메모리 512MB를 바꾸지 않는다. 실제 첫 기동 시간은 T4에서 잰다.
- 화면 예산(web / budgets)은 다른 담당이 고쳤다('더한 고침: 월렛 첫 JS').

## 시험 계획

- `services/edge-flag-writer/test/lambda.test.ts`: 진입점을 읽는 동안 서명이 한 번 끝나고 저장소 요청과 이름 풀기가 0이며, 실제 요청은 환경의 자격 증명으로 서명한다(Q-T71 ⑦).
- `tools/ci/scan-tools.test.mjs`: 차트 `fail` 조건 표와 수.
- `tools/web-checks/seed-css/apps.test.mjs`: Playwright 설정을 읽어 `next start`의 작업 폴더가 그 앱 폴더인지, 포트 말고 다른 인자가 없는지 본다.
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

RV-01을 고친 뒤의 `apps.test.mjs`는 구현 전 설정, reflow의 `cwd`만 뺀 것, partner-account-security의 `cwd`만 뺀 것, 앱 폴더를 포트 뒤에 적은 것에서 모두 실패하고, 고친 설정에서 통과한다. 줄 수 하한(RV-02)은 설정 두 파일의 이름을 찾는 것으로 바꿨다.

### 고친 뒤

| 확인 | 결과 |
| --- | --- |
| edge-flag-writer 단위 시험 | 154 통과. 새 프로세스의 첫 호출이 100ms 안팎에서 35ms로 줄었다(이 PC) |
| `scan-tools.test.mjs`, `ci-split.test.mjs` | 46 통과(Windows라 1 건너뜀), 22 통과 |
| `notification-deliveries-core.int.test.ts`(Docker) | 무리 c의 새 빌드 명령 뒤 2 통과 |
| `tools/web-checks` 단위 시험, partner-account-security 브라우저 검사 | 200 통과, 1 통과(서버가 뜬다) |
| gitleaks 8.30.1 전체 이력(`scan-tools.mjs gitleaks`) | 0건. 미끼 비밀은 찾았다 |

### 두 번째 CI: 결제사 흉내 서버 시험의 시간 경주

머리 `2438e00c3`의 node 잡에서 `services/pg-simulator/test/simulator.test.ts`의 '금액을 생략한 전액 취소는 기다린 뒤의 남은 금액을 취소한다'가 실패했다. 전부터 있던 시험이고 제품은 맞다. 40ms 기다리는 전액 취소 사이에 10ms 뒤 부분 취소가 끝난다고 짐작해, 바쁜 러너에서 차례가 뒤집혔다.

- 고침: 시간 대신 문(`gatedSleep`)으로 차례를 정한다. 기다림이 시작된 것을 보고 다음 일을 하고, 끝나면 문을 연다. 기대 값은 그대로다.
- 같은 파일의 둘도 고쳤다. '처리 중인 같은 멱등키'는 20ms 짐작에 기댔고, '같은 주문의 두 결제'는 둘이 정말 함께 기다렸는지 보지 않았다.

| 확인 | 결과 |
| --- | --- |
| 고친 시험 6번 되풀이 | 매번 33 통과 |
| 틀린 구현: 기다리기 전에 읽은 금액으로 취소 | 전액 취소 시험만 실패(200 기대에 400) |
| 틀린 구현: 기다린 뒤 주문의 승인을 다시 보지 않음 | 두 결제 시험만 실패(200이 둘) |

## 리뷰

### 시험 리뷰

시험 커밋 `27d36874f`의 시험 세 파일과 이 계획을 정본(Q-T71, ADR-0456 결정 5, ADR-0459 결정 8, 공용 차트의 `fail` 조건)에 맞춰 보았다. 구현은 리뷰하지 않았다.

**실행**(커밋하지 않은 구현이 있는 작업 트리)

| 시험 | 결과 |
| --- | --- |
| `lambda.test.ts` | 6개 통과. 패키지 전체(154개)를 다섯 번 돌려도 모두 통과했다 |
| `scan-tools.test.mjs` | 46개 통과, 1개 건너뜀(Windows에서는 뜻이 없는 시험, 있던 것) |
| `apps.test.mjs` | 4개 통과. 구현 전 설정 파일 둘의 `next start` 줄은 이 시험의 식에 걸린다 |

**틀린 구현을 넣어 보기**(작업 폴더 밖 사본)

| 시험 | 틀린 구현 | 결과 |
| --- | --- | --- |
| `lambda.test.ts` | 준비 없음, 준비를 기다리지 않음, 첫 호출에서 준비, 준비의 서명이 실패 | 넷 모두 실패한다 |
| `lambda.test.ts` | 준비가 기본 주소로 요청을 보냄, 환경 값의 저장소 주소로 보냄 | 둘 다 실패한다 |
| `lambda.test.ts` | 가짜 자격 증명이 실제 요청에 섞임 | 실패한다 |
| `apps.test.mjs` | `cwd`를 뺌(설정 둘 각각), `cwd` 없이 `../../apps/partner/…/next start -p`로 부름, 앱 폴더를 포트 뒤에 적음 | **모두 통과한다**(RV-01) |

차트의 환경별 조건이 빠지는 경우는 `scan-tools.test.mjs`가 아니라 있던 `tools/local/chart.test.mjs` MSR-040 ⑮가 본다. 환경 다섯과 값을 두는 자리 셋을 실제로 렌더한다(코드로만 확인하고 돌리지 않았다).

**지적**

- **RV-01 (중간, 고침 필요)** `apps.test.mjs`의 새 시험은 이름이 '앱 폴더에서 띄운다'인데 실제로는 `next start` 바로 뒤가 `-p`인지만 본다. 작업 폴더를 정하는 `cwd`를 지워도 통과한다. 특히 partner-account-security 설정은 CI 워크플로가 돌리지 않아 이 시험 말고는 잡을 곳이 없다. 고칠 방향: 설정을 실제로 가져와(`ci-split.test.mjs`의 `reflowProjects`처럼 `@playwright/test`만 빈 값으로 잇는다) `next start`를 부르는 `webServer`마다 `cwd`나 `pnpm --dir`가 가리키는 폴더가 `apps/partner`이고, 명령에 폴더 인자가 없는지 본다.
- **RV-02 (낮음, 고치지 않아도 된다)** 같은 시험의 '`next start` 줄 4개 이상'은 지금 개수와 똑같다. 설정 하나가 `serverCommand`를 쓰게 바뀌면 결함이 없어도 실패한다. RV-01을 고칠 때 꼭 있어야 할 설정의 이름으로 바꾸면 없어진다.
- **RV-03 (낮음, 고치지 않아도 된다)** 정본 Q-T71 ⑦은 '시작 환경 값을 여러 꼴로 준다'뿐이고 첫 서명 준비는 ADR-0456에도 없다. 시험은 결정 5의 마감을 바꾸지 않아 어긋나지는 않는다. 정본에 한 줄을 더할지는 구현 담당이 정한다.
- **RV-04 (낮음, 기록)** 담당 표의 시험 끝 시각(01:48)과 계획 끝 시각(01:46)이 시험 커밋 시각(01:45:31)보다 늦다. 실제 값으로 바로잡는다.

느슨해진 단언은 없다. 차트 수는 78에서 79로 정확히 맞췄고 조건 표에 새 조건이 들어갔다. 서명 시험은 시간을 재지 않아 러너 속도에 흔들리지 않는다. 서명 횟수를 정확히 1번으로 본 것은 계획의 '한 번'과 같다.

**판정: 고침 필요**(RV-01). `lambda.test.ts`와 `scan-tools.test.mjs`는 그대로 고정해도 된다.

### 시험 리뷰 다시 보기

고친 커밋 `fa2865a4a`만 보았다(`apps.test.mjs`, 이 계획의 '실패 확인'과 담당 표).

**실행**: `apps.test.mjs` 4개 통과(작업 트리, 저장소 뿌리와 `tools/web-checks` 두 곳에서). 검사 도구를 설치하지 않은 작업 폴더 밖 사본에서도 통과한다.

**틀린 설정을 넣어 보기**(사본): 아래 여덟 가지에서 모두 실패한다.

- partner-account-security: `cwd`를 뺌, `cwd`를 빼고 `../../apps/partner/…/next start -p`로 부름, `cwd`가 다른 폴더, 앱 폴더를 포트 뒤에 적음, 앱 폴더를 포트 앞에 적음
- reflow: `cwd`를 적지 않음, 적었지만 서버 항목에 넘기지 않음
- rich-text: `pnpm --dir`을 뺌

**지적의 결과**

- **RV-01** 닫음. 설정을 실제로 읽어 작업 폴더와 명령 인자를 본다.
- **RV-02** 닫음. 개수 대신 설정 두 파일의 이름을 찾는다. reflow가 `serverCommand`를 쓰게 바꾼 올바른 설정도 통과한다.
- **RV-03** 구현 커밋에서 ADR-0456에 한 줄을 적기로 했다. 시험 고정을 막지 않는다.
- **RV-04** 닫음. 담당 표의 계획·시험 끝 시각이 시험 커밋 시각과 맞는다.

새 지적은 없다.

**판정: 시험 고정**

## 담당 표

계획·시험·구현은 통합 담당 에이전트 하나가 차례로 맡았다(세션 이름만 역할별로 나눴다). 시험 리뷰는 다른 에이전트가 맡았다.

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | integrate-2026-12-15-ci-plan | claude-opus-5-5 | 2026-12-15T01:33+09:00 | 2026-12-15T01:45+09:00 |
| test | integrate-2026-12-15-ci-test | claude-opus-5-5 | 2026-12-15T01:41+09:00 | 2026-12-15T01:45+09:00 |
| review | integrate-2026-12-15-ci-review | claude-opus-5-5 | 2026-12-15T01:45+09:00 | 2026-12-15T01:49+09:00 |
| review | integrate-2026-12-15-ci-review | claude-opus-5-5 | 2026-12-15T01:52+09:00 | 2026-12-15T01:53+09:00 |
| impl | integrate-2026-12-15-ci-impl | claude-opus-5-5 | 2026-12-15T01:43+09:00 | 2026-12-15T01:59+09:00 |
| impl | integrate-2026-12-15-wallet-impl | claude-opus-5-5 | 2026-12-15T01:39+09:00 | 2026-12-15T01:55+09:00 |
| plan | integrate-2026-12-15-r3-plan | claude-opus-5-5 | 2026-12-15T02:05+09:00 | 2026-12-15T02:05+09:00 |
| test | integrate-2026-12-15-ci-test | claude-opus-5-5 | 2026-12-15T02:12+09:00 | 2026-12-15T02:34+09:00 |
