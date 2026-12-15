# 작업 계획: FIX-checkout-cold-pool-2026-12-15 — 결제창 준비 시험이 첫 DB 연결의 느림에 흔들리지 않게 한다

- **묶음**: FIX-checkout-cold-pool-2026-12-15(시험만, `Batch-Kind: test-only`, INF-010·P-T26·P-T43·P-T46). 제품 코드·정본은 바꾸지 않는다. 정본 빈칸은 없다.
- **차례**: 계획 → 시험 → 시험 리뷰 → 기록.
- **바탕**: `origin/develop` `b65607943`.

## 1. 무엇이 실패했나

develop 실행 49404557069의 첫 시도에서 `node / integration (d)`의 `services/payment-svc/test-int/payment-checkout.int.test.ts` 첫 gRPC 시험(P-T26_지정도 전환도 없으면 플랫폼 기본…)이 `4 DEADLINE_EXCEEDED: 시간 안에 처리하지 못했다`로 실패했다. 나머지 28개는 통과했고, 코드를 바꾸지 않고 다시 돌리니 통과했다.

이 시험은 221ms 만에 실패했고 글은 우리 서버의 것이다. 그래서 시험 호출의 5초 제한이 아니라 서버 안의 더 짧은 제한이 걸린 것이다.

## 2. 까닭

`PrepareCheckout`은 결제사 선택과 정지 행을 파드 캐시로 읽는다. 캐시는 저장소 읽기 하나에 고정 150ms [가정]를 주고(`PG_SELECTION_CACHE_READ_BUDGET_MS`·`ENTRY_PAUSE_CACHE_READ_BUDGET_MS`), 저장소는 그 시간에서 **연결을 얻는 데 쓴 시간**을 뺀다. 남은 시간이 50ms보다 모자라면 문장을 보내지 않고 `PaymentDeadlineError`를 낸다(`armStatementLimit`). 이것은 정한 동작이다(`docs/features/payment.md` §2.2 '선택기의 첫 구현').

이 시험 파일에서 핫패스 풀은 첫 호출 때 비어 있다. 그래서 첫 호출만 새 연결 둘을 맺고, 바쁜 러너에서 그 시간이 약 100ms를 넘으면 실패한다.

시험의 핫패스 풀 앞에 중계기를 두고 **새 연결만** 늦춰 확인했다(이 PC, PostgreSQL 18 컨테이너).

| 시험 파일 | 늦춘 시간 | 결과 |
| --- | --- | --- |
| payment-checkout | 0ms | 29개 통과 |
| payment-checkout | 90ms, 120ms(두 번), 160ms | 매번 위 첫 시험 하나만 CI와 같은 오류로 실패, 28개 통과 |
| payment-new-pause | 0ms / 120ms | 12개 통과 / P-T43 첫 시험 하나 실패 |
| payment-sub-provider | 0ms / 120ms | 15개 통과 / P-T46 ④ 하나 실패 |

(payment-checkout의 60ms 한 번과 120ms 한 번은 컨테이너를 띄우다 `connect EADDRINUSE`로 시작하지 못해 세지 않았다. 이 PC의 포트 문제이고 이 결함과 상관없다.)

DB의 CPU만 0.06개까지 줄였을 때는 실패하지 않았다. CI 러너에서 연결이 느려진 까닭(러너의 CPU, 디스크 등)은 재지 못했다.

## 3. 고치는 법

시험이 보려는 것은 결제사 선택 규칙이지 첫 연결의 빠르기가 아니다. 그래서 시험을 시작하기 전에 핫패스 풀의 연결을 맺어 둔다.

1. `services/payment-svc/test-int/support.ts`에 풀을 데우는 도우미를 둔다. 연결 몇 개를 **함께** 얻어 선택·정지 표(`event_pg_config`·`pg_switch`·`payment_entry_pause`)를 한 번씩 읽고 모두 돌려준다. 하나씩 얻고 돌려주면 연결이 하나만 생기므로 함께 얻어야 한다.
2. 캐시를 거쳐 결제창을 준비하는 시험 파일 다섯의 준비 단계에서 부른다: `payment-checkout`, `payment-new-pause`, `payment-sub-provider`, `purchase-path-e2e`, `merch-path-e2e`.

3. (시험 담당이 찾아 더함) `purchase-path-e2e`의 'V4 ① 정지 옮기기 도중 Redis가 끊겨도…'는 도중에 결제 DB를 약 12초 쓰지 않아 데운 연결이 닫힌다. 그 쉼 바로 뒤, 다음 결제 시도를 만들기 전에 같은 도우미를 한 번 더 부른다.

**지켜야 할 단언**: 모두 그대로다.

**하지 않는 것**: 실패하면 다시 부르기(진짜 시간 초과를 가린다), 시험 호출의 제한 시간 늘리기(원인이 아니다), 제품의 150ms·50ms·연결 대기 바꾸기.

**틀린 구현(시험 리뷰가 볼 것)**: 연결을 하나씩 얻어 하나만 생김, 얻은 연결을 돌려주지 않아 풀이 마름, 실패를 삼켜 데우지 못한 것을 모름, 데우기가 시험의 자료(행·캐시·시계)를 바꿈.

## 4. 남은 위험

- 풀은 10초 쉰 연결을 닫는다. 시험 하나가 10초 넘게 DB를 쓰지 않으면 다음 호출이 새 연결을 맺는다. 위 다섯 파일에 그런 쉼이 있는지는 시험 담당이 본다.
- **제품에도 같은 길이 있다**: 파드가 뜬 뒤 첫 호출이나 10초 넘게 쉰 뒤의 호출은 새 연결을 맺는다. 그때 연결이 약 100ms를 넘으면 구매자는 '지금은 결제할 수 없음'을 받는다. 정한 동작이고 운영의 연결 시간은 재지 않았으므로 이 묶음에서 바꾸지 않는다. 150ms는 [가정] 값이다.

## 실패 확인

- CI: develop 실행 49404557069 첫 시도, 위 1절.
- 로컬: 위 2절의 표. 시험 담당은 고친 뒤 같은 조건(새 연결 120ms 늦춤)에서 통과하는지 적는다.
- 시험 담당이 잰 것(2026-12-15, 이 PC, 시험의 핫패스 풀 앞 중계기로 새 연결만 120ms 늦춤. 고치기 전은 계획 커밋 `acbac7093`):

| 시험 파일 | 고치기 전 120ms | 고친 뒤 120ms | 고친 뒤 평소 |
| --- | --- | --- | --- |
| payment-checkout | 1개 실패, 28개 통과 | 29개 통과(두 번) | 29개 통과 |
| payment-new-pause | 1개 실패, 11개 통과 | 12개 통과(두 번) | 12개 통과 |
| payment-sub-provider | 1개 실패, 14개 통과 | 15개 통과(두 번) | 15개 통과 |
| merch-path-e2e | 1개 실패(P-T57 ①), 4개 통과 | 5개 통과(두 번) | 5개 통과 |
| purchase-path-e2e | 2개 실패(첫 시험, V4 ① 정지 옮기기), 15개 통과, 1개 건너뜀 | 17개 통과, 1개 건너뜀(두 번) | 17개 통과, 1개 건너뜀 |

- `purchase-path-e2e`의 'V4 ① 정지 옮기기 도중 Redis가 끊겨도…': 준비 단계에서만 데웠을 때(`f9a47b925`)는 120ms 늦춤에서 두 번 다 이 시험 하나가 503 `pg-unavailable`로 실패했다. 도중에 결제 DB를 약 12초 쓰지 않아 풀이 연결을 닫기 때문이다. 3절 3번대로 `acceptedOrder` 바로 전에 한 번 더 데운 뒤 위 표처럼 통과했다. 그 자리는 Redis 끊기·복구와 정지 옮기기·되돌리기 확인이 모두 끝난 뒤이고 데우기는 결제 DB만 읽으므로 시험의 뜻은 그대로다.
- 10초 넘는 쉼: 나머지 네 파일에는 없었다(결제 DB를 쓰지 않은 가장 긴 틈이 데운 뒤로 3초를 넘지 않았다). `purchase-path-e2e`의 다른 시험은 가장 긴 틈이 약 3.5초였다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | checkout-cold-pool-plan | claude-opus-5-5 | 2026-12-15T07:55+09:00 | 2026-12-15T08:25+09:00 |
| test | checkout-cold-pool-test | claude-opus-5-5 | 2026-12-15T08:25+09:00 | 2026-12-15T08:38+09:00 |
| review | checkout-cold-pool-review | claude-opus-5-5 | 2026-12-15T08:40+09:00 | 2026-12-15T09:05+09:00 |

## 리뷰

### 시험 리뷰

시험 커밋 `f9a47b925`·`3929e29ac`을 계획과 제품 코드(선택·정지 캐시, `armStatementLimit`, 플랫폼 풀)와 견줘 읽고 이 PC에서 돌려 판정했다(2026-12-15). '늦춤'은 시험의 핫패스 풀 앞에 둔 중계기로 **새 연결만** 늦춘 것이다(시험 담당과 같은 도구, 사본 `zz-*`는 지웠다).

**까닭이 맞다**: 캐시는 저장소 읽기에 고정 150ms를 주고(`PG_SELECTION_CACHE_READ_BUDGET_MS`·`ENTRY_PAUSE_CACHE_READ_BUDGET_MS`), 저장소는 연결을 얻은 시간을 빼서 50ms보다 모자라면 문장 없이 `PaymentDeadlineError`를 낸다(`armStatementLimit`). 풀 프로필은 `general`이라 연결 대기 한도(1초)보다 이 150ms가 먼저 걸린다. CI 실행 49404557069의 integration (d) 로그에서 같은 시험의 `4 DEADLINE_EXCEEDED`(payment-checkout 161·199줄)를 직접 보았다.

**단언이 느슨해지지 않았다**: 바뀐 것은 도우미 `warmHotPool`과 그 호출뿐이다. 데우기는 세 표를 `select … limit 1`로 읽기만 하고 행·캐시·시계를 건드리지 않는다. 시험 호출의 제한 시간, 다시 시도, 제품 값은 그대로다. `purchase-path-e2e`의 두 번째 데우기는 Redis 끊기·복구와 정지 옮기기·되돌리기 확인이 모두 끝난 뒤이고, 결제 DB는 Redis를 쓰지 않으므로 그 시험이 보는 것(좌석을 잃지 않음)을 가리지 않는다.

**돌린 것(120ms 늦춤, 각 한 번)**

| 시험 파일 | 결과 |
| --- | --- |
| 대상 다섯(checkout·new-pause·sub-provider·merch-path-e2e·purchase-path-e2e) | 29·12·15·5·17(1 건너뜀) 모두 통과 |
| `payment-grpc` | 95개 통과 |
| `payment-entry-pause-judge`(이번 묶음에 없음) | **2개 실패**, 아래 RV-01 |
| 핫패스 풀을 쓰는 나머지 payment-svc 통합 시험 15개(call-guard·channel-limit·confirm-runner·merch-grpc 등) | 338개 모두 통과 |
| `f022-payment-control`(제품 `start()`로 실제 파드를 띄움) | 0·60·80·80ms 39개 통과, 120ms 5개 실패. 아래 RV-02 |

`payment-svc` 타입 검사(`tsc --noEmit`, `test-int` 포함)는 통과했다.

**틀린 구현**: `support.ts`의 도우미만 바꿔 넣고 `payment-checkout`으로 돌린 뒤 되돌렸다.

| 틀린 구현 | 120ms | 0ms |
| --- | --- | --- |
| 하나씩 얻고 돌려줌(연결 하나만 생김) | P-T26 첫 시험 `DEADLINE_EXCEEDED`로 실패 | 29개 통과 |
| 얻은 연결을 돌려주지 않음 | 첫 시험 실패, `afterAll`이 120초 넘겨 실패 | 시험은 통과하나 `afterAll` 120초 초과로 파일 실패 |
| 실패를 삼킴(없는 표를 읽게 함) | 29개 통과(연결은 맺은 뒤라 잡히지 않음) | 돌리지 않음 |
| 지금 도우미에 없는 표를 읽게 함 | `beforeAll`이 42P01로 실패, 29개 건너뜀 | 돌리지 않음 |
| 데우며 TOSS 정지 행을 넣음 | 8개 실패 | 8개 실패(new-pause는 `beforeEach`가 표를 비워 12개 통과) |
| 데우며 플랫폼 전환 행을 넣음 | 29개 통과 | 29개 통과(시험마다 먼저 지운다) |

연결 수의 잘못은 느린 연결에서 잡히고, 돌려주지 않는 잘못은 늦춤 없이도 잡힌다. 삼키기와 자료 바꾸기는 시험이 늘 잡지는 못한다. 그래서 코드를 읽어 확인했다: 지금 도우미는 실패를 다시 던지고(`if (failed) throw failed.reason`, 읽기 실패도 그대로 올라감) 읽기만 한다.

**제품의 시간 제한을 보는 시험은 남아 있다**: `armStatementLimit`이 연결 대기를 빼지 않게 바꾸면 단위 시험 `drizzle-payment-store.test.ts`의 P-T53·P-T54 M4 셋과 통합 `payment-grpc`의 'P-T53_리뷰 고침 M4: 풀에서 연결을 기다리다…'가 실패한다. 캐시의 고정 150ms와 호출마다의 시한은 단위 시험(`pg-selection.test.ts`·`entry-pause.test.ts`의 '리뷰 고침 2'·P-T43)이 본다. 빈 곳은 RV-03이다.

**확인하지 못한 것**: 파일마다 한 번씩만 돌렸다(판정자 시험의 데우기 효과만 두 번). CI 러너의 연결 시간은 재지 않았다. `ops-svc`의 `f022-pg-switch-e2e`는 80ms에서 이 실험과 상관없는 시작 오류(`plainFifoFromEnv is not a function`)로 돌지 못했고, 120ms에서는 결제 파드가 준비되지 못했다(RV-02와 같은 까닭으로 보나 확인하지 못함). 뿌리 ESLint는 돌리지 않았다. 늦춤 실험이 남긴 Postgres 컨테이너 둘(돌려주지 않는 틀린 구현에서 `afterAll`이 끊긴 것)은 지웠다.

**지적**

- **RV-01(중간, 범위 빠짐)**: `test-int/payment-entry-pause-judge.int.test.ts`도 캐시를 거쳐 핫패스 풀(`hot`)을 처음 읽는데 데우지 않는다. 120ms에서 두 번 다 'P-T43_재시도 큐가 빈 뒤에도…'와 'P-T43_① 조회만 살고…'가 `GetNewPaymentPause` → `DrizzleEntryPause.read`의 `PaymentDeadlineError`로 실패했다. 사본의 `beforeAll` 끝에 `await warmHotPool(hot)`을 넣으니 120ms에서 두 번 다 26개 통과했다(넣은 줄은 지웠다). 같은 실행의 CI에서는 5.8초로 통과했으니 지금 빨개진 적은 없다. 이 묶음에서 그 한 줄을 더하고 그 부분만 다시 본다.
- **RV-02(낮음, 남은 위험)**: 제품 `start()`로 띄운 파드를 쓰는 시험(`f022-payment-control`, 아마 ops-svc `f022-pg-switch-e2e`)은 파드 안의 핫패스 풀(대기 한도 100ms)이 새 연결을 맺는다. 새 연결이 약 100ms를 넘으면 실패하므로 이번 결함과 거의 같은 조건이다. 시험에서 풀을 데울 수 없는 제품의 길이라 §4 '제품에도 같은 길이 있다'와 같은 몫이다. 합치기를 막지 않는다. §4에 이 두 파일을 한 줄 더하면 좋다.
- **RV-03(낮음, 시험 빈 곳)**: 선택·정지 저장소 읽기가 받은 150ms(연결 대기 포함)를 문장 한도에 쓰는지 보는 시험이 없다. `DrizzlePgSelection.read`·`DrizzleEntryPause.read`가 시한을 버리게(`armStatementLimit`에 `undefined`) 바꿔도 payment-svc 단위 시험 3,853개와 통합 네 파일(checkout·new-pause·sub-provider·judge) 82개가 모두 통과했다. 이 변경 전에도 이것을 일부러 본 시험은 없었고 첫 연결의 느림이 우연히 드러냈을 뿐이라, 이 변경이 만든 빈 곳은 아니다. 다음에 그 어댑터를 고칠 때 `drizzle-payment-store.test.ts`의 M4 시험 꼴로 단위 시험을 더한다.
- **RV-04(낮음, 기록)**: 풀은 쉬는 연결을 나중에 돌려준 것부터 다시 쓴다(pg-pool `_idle.pop()`). 그래서 DB를 계속 써도 한 연결만 쓰면 나머지는 10초 뒤 닫힌다. 문제는 '결제 DB를 쓰지 않은 틈'이 아니라 '연결 둘을 함께 쓴 뒤 지난 시간'이다. 120ms에서 데운 뒤 새 연결은 purchase-path-e2e의 두 번째 데우기와 payment-checkout P-T29의 한 개(겹친 호출, 캐시 길 아님)뿐이었으므로 지금 결론은 그대로다. §4의 설명만 이 뜻으로 읽는다.

판정: **다섯 파일의 시험은 고정한다**. RV-01은 같은 묶음에서 시험 담당이 더하고 그 줄만 짧게 다시 본다. RV-02~04는 합치기를 막지 않는다.
