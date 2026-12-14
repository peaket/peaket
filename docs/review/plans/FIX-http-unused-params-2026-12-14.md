# 작업 계획: FIX-http-unused-params-2026-12-14 — 알림 미도달 목록의 조건을 실제로 보내고, 자리 없는 경로 값은 바로 오류로 만든다

- **묶음**: FIX-http-unused-params-2026-12-14(F-06-9, N-T29, INF-010). B등급 코드 묶음이고 시험 먼저다(계획 → 시험 → 시험 리뷰 → 구현 → 기록, ADR-0372). `Batch-Grade`는 달지 않는다.
- **바탕**: `origin/develop` `f30ca04da`, 작업 가지 `fix/http-unused-params-2026-12-14`. **`F-06-3-ir02-impl`이 `develop`에 든 뒤에만 합친다**(아래 '합치는 차례').
- **정본**: `docs/features/notify.md` §4.10.1(목록의 `status`·`limit`·`cursor`), `docs/api/guidelines.md` §5. 이 계획 커밋이 두 곳의 빈칸(내부 호출도 같은 이름 query로 넘긴다, 경로 값과 조회 조건의 구분과 오류 규칙)을 먼저 채웠다. 외부 계약과 저장 자료는 바뀌지 않고, 새 결정이 아니라 있는 규칙의 빈칸이라 ADR은 쓰지 않는다.
- **말 풀이**: '경로 틀'은 `/events/{eventId}`처럼 값이 들어갈 자리를 중괄호로 남긴 주소, '자리'는 그 중괄호, `params`는 자리를 채우는 값, `query`는 주소 뒤 `?` 다음에 붙는 조회 조건, '커서'는 다음 쪽이 시작할 곳을 가리키는 글자다.

## 목표와 비목표

1. CS 처리함의 알림 미도달 목록에서 상태 거르기, 한 쪽 줄 수, 다음 쪽이 실제 core-svc 응답으로 된다.
2. 경로에 자리가 없는 `params`를 넘기면 어느 환경에서든 요청을 보내지 않고 바로 오류가 난다. 경로를 글자로 적은 호출은 타입 검사가 먼저 잡는다.
3. 지금 운영에서 도는 다른 호출은 하나도 바뀌지 않는다.

비목표: `payment-http.ts`의 `listBatches`·`listStatements` 고침(`F-06-3-ir02-impl`의 `07841e929`가 한다), 어댑터마다 있는 '모든 실패를 503으로' 처리 고치기, 경로를 백틱으로 채우는 호출을 `params`로 옮기기, core-svc·화면·계약 변경.

## 지금 모습(2026-12-14 확인)

- `HttpNotificationDeliveryCore.list`가 조건 셋을 `params`로 넘긴다. 경로 `/internal/v1/notify/deliveries`에 자리가 없어 모두 버려지고, core-svc는 늘 기본값(미도달 세 상태, 50건, 첫 쪽)으로 답한다. 화면에서는 상태를 골라도 목록이 같고, [더 보기]가 첫 쪽을 다시 붙인다.
- 있는 시험 `N-T29 ⑪ 목록은 status·limit·cursor를 넘기고…`(82줄)가 가짜 클라이언트의 인자만 보고 `params`를 맞다고 단언한다. 주소를 보지 않아 결함이 시험으로 굳었다.
- 공용 클라이언트는 **자리에 값이 없으면 이미 던진다**(`경로 값이 없다`, 빈 글·`.`·`..`도). 반대쪽(자리 없는 `params`)만 조용히 버린다.

### 호출 자리 전수 확인

`services/*/src`와 `packages/platform/src`에서 공용 클라이언트를 부르는 자리를 훑었다(경로와 `params`의 이름을 견주는 스크립트 + 경로를 변수로 받는 도우미는 부르는 쪽까지 손으로 읽음 + 아래 타입을 덮어씌운 실제 타입 검사).

| 무리 | 자리 | 새 규칙에서 |
| --- | --- | --- |
| 자리 없는 `params`를 넘기는 곳 | **셋뿐**: ops-svc `http-core-notification-deliveries.ts` `list`, ops-svc `payment-http.ts` `listBatches`·`listStatements` | 던진다. 첫째는 이 묶음, 나머지 둘은 `F-06-3-ir02-impl`이 먼저 고친다 |
| 자리 없는 경로에 빈 `params: {}` | payment-svc `portone-gateway.ts` `/payments-by-cursor`, `toss-shaped.ts` `/v1/transactions`·`/v1/payments/confirm` | 이름이 하나도 없어 그대로 통과. **빈 객체를 막으면 결제 승인과 대사가 멈춘다** |
| 경로를 변수로 받는 도우미 | alert-issue-relay `github-rest.ts`, ops-svc `alert-hygiene-report.ts`·`http-command-executor.ts`·`http-sale-reopen.ts`·`payment-http.ts` `#settlementPost`, payment-svc `portone-gateway.ts` `#post`·`toss-shaped.ts` `#call`·`http-portone-platform-transport.ts`·`http-toss-payout-transport.ts`, purchase-svc `http-settlement-recalculation.ts` | 부르는 쪽 모두 이름이 맞다. 그대로 |
| 그 밖의 `params` 호출(글자 경로) | admission-ctrl·core-svc·identity-svc·ops-svc·payment-svc·purchase-svc·ticket-svc·platform | 자리와 이름이 하나하나 맞다. 그대로 |
| `params` 없이 부르는 곳 | 나머지 | 해당 없음 |

## 설계

### ① 목록 고침

`list`의 `params`를 `query: { status: input.status, limit: input.limit, cursor: input.cursor }`로 바꾼다. 값이 `undefined`인 칸은 클라이언트가 뺀다. 경로·머리·시간 한도·오류 옮김은 그대로다.

### ② 공용 클라이언트가 던지기

- `request`의 맨 앞(경로 채우기 바로 뒤, 남은 시간 계산·추적 span·보내기보다 앞)에서 `Object.keys(r.params ?? {})` 가운데 경로 틀의 자리 이름에 없는 것이 있으면 `TypeError('경로에 자리가 없는 params다(조회 조건은 query로 준다): <이름들>')`를 던진다. `request`가 async라 거절된 Promise로 나간다.
- 글에는 **이름만** 싣고 값은 싣지 않는다(커서·주문 번호 같은 값이 로그로 새지 않게). 값이 `undefined`인 칸도 이름이 있으면 던진다.
- 자리에 값이 없을 때의 기존 오류는 글까지 그대로 둔다. 둘 다 틀리면 기존 오류가 먼저다.
- **환경으로 나누지 않고 늘 던진다.** 개발·시험에서만 던지면 시험이 가짜 클라이언트를 쓰는 어댑터는 운영에서만 다시 조용히 틀린다. 운영에서 새로 실패할 호출이 없다는 것은 위 표로 확인했다.

### ③ 타입으로도 막기(값싸서 넣는다)

`ExternalRequest`를 경로 글자 타입을 받는 `ExternalRequest<P extends string = string>`로, `ExternalHttpClient.request`를 `request<const P extends string>(r: ExternalRequest<P>): Promise<Response>`로 바꾼다.

| 경로의 타입 | `params` |
| --- | --- |
| 자리가 있는 글자(`'/a/{x}'`) | 꼭 있어야 하고 이름이 정확히 `x` |
| 자리가 없는 글자(`'/a'`) | 없거나 빈 객체(`Readonly<Record<string, never>>`) |
| 넓은 `string`(도우미, 백틱으로 채운 주소) | 지금처럼 아무 이름이나(실행할 때 ②가 본다) |

- 필요한 까닭: 많은 어댑터가 `catch`에서 모든 오류를 503으로 바꿔, ②만으로는 원인이 '상대에 닿지 못함'으로 보인다. 타입은 합치기 전에 파일과 줄을 짚는다.
- **값을 잰 결과**: 디스크를 바꾸지 않고 이 타입을 메모리에서 덮어씌워 실제 `tsc`(6.0.3, `test`·`test-int` 포함)로 돌렸다. 공용 클라이언트를 쓰는 서비스 열(ops·payment·core·purchase·identity·ticket·trust·queue-svc, admission-ctrl, alert-issue-relay)과 platform에서 나온 오류는 **결함 세 곳**(위 표 첫 줄)과 손볼 곳 셋뿐이다: 클라이언트 구현 함수의 TS7053, 일부러 값 없이 부르는 `telemetry.test.ts` 248줄, 인자 타입을 손으로 적은 가짜 하나(`event-refund-settlement-notice.test.ts`). 나머지 시험의 가짜 클라이언트는 그대로 통과했다. close-runner·ops-rt·analytics-ingest·inv-ingest·inv-forensics·trust-reassess는 platform의 빌드된 타입을 읽어 이 방법으로 재지 못했지만 원본에 `params`를 넘기는 호출이 없다.
- 클라이언트의 구현 함수는 `async request(r: ExternalRequest)`처럼 넓은 쪽 타입으로 받는다(그대로 두면 `r.params?.[name]`에서 TS7053이 난다). `as any`·`@ts-ignore`는 쓰지 않는다.

### 합치는 차례

1. `F-06-3-ir02-impl`(`07841e929` 포함)이 `develop`에 든다. 먼저 들지 않으면 지급 묶음·정산서 목록이 500이 되고 지급 만료 바퀴가 멈춘다. 그 전에는 ③ 때문에 ops-svc 타입 검사도 빨갛게 남아, 실수로 먼저 합쳐지는 것을 막아 준다.
2. 이 가지를 그 위로 옮긴다. 구현 커밋은 **목록 고침(①) → 클라이언트(②③)** 차례로 둘로 나눈다.
3. `payment-http.ts`가 이 가지의 바꾼 파일 목록에 없는지 확인하고, 모든 서비스 타입 검사가 초록이면 합친다.

`F-06-3-ir02-impl`이 오래 늦으면 ①만 먼저 합칠 수 있다(감독이 정한다). 그때 ②③은 새 묶음으로 남긴다. 공용 패키지는 서비스 이미지마다 함께 구워지므로 배포 차례는 따로 없다.

## 손댈 파일

| 파일 | 일 | 맡는 역할 |
| --- | --- | --- |
| `services/ops-svc/test/http-core-notification-deliveries.test.ts` | `N-T29 ⑪` 목록 시험의 82줄을 실제 주소 단언으로 바꿈 | 시험 |
| `services/ops-svc/test-int/notification-deliveries-core.int.test.ts`(새) | 실제 core-svc 입구와의 왕복 | 시험 |
| `packages/platform/test/http-client-params.test.ts`(새) | 던지기·타입 | 시험 |
| `packages/platform/test/telemetry.test.ts` | 248줄 부근이 일부러 값 없이 부른다. 경로를 `as string`으로 넓혀 실행 단언을 그대로 지킨다 | 시험 |
| `services/purchase-svc/test/event-refund-settlement-notice.test.ts` | 216줄 부근 가짜의 인자 타입을 `ExternalRequest`로 바꿈(단언은 그대로) | 시험 |
| `services/ops-svc/src/modules/notification-deliveries/adapters/http-core-notification-deliveries.ts` | ① | 구현 |
| `packages/platform/src/http-client.ts` | ②③ | 구현 |
| `packages/platform/README.md` | `createExternalHttpClient` 줄에 규칙 한 문장과 정본 위치 | 구현 |

## 시험 표

왕복 시험은 컨테이너를 쓰지 않지만 `test-int/`에 둔다. core-svc 원본은 그 의존 패키지의 빌드 결과가 있어야 읽히는데 CI가 그것을 보장하는 자리는 통합 시험뿐이고, ops-svc 통합 시험은 이미 core-svc 원본을 가져온다.

| 이름 | 파일 | 단언 |
| --- | --- | --- |
| `N-T29 ⑪ 목록은 status·limit·cursor를 조회 조건으로 싣고 가린 값만 통과시킨다`(있는 시험의 이름과 82줄을 바꿈) | `services/ops-svc/test/http-core-notification-deliveries.test.ts` | 실제 `createExternalHttpClient`에 가짜 `fetch`를 끼워 **나간 주소**를 본다. `pathname`이 `/internal/v1/notify/deliveries`, 조회 조건이 정확히 `status=DEAD`·`limit=2`·`cursor=abc` 셋, 내부 토큰 머리. 나머지 가림 단언은 그대로 |
| `N-T29 ⑪ 고르지 않은 조건은 주소에 싣지 않는다` | 같은 파일 | `list({ limit: 10 })`의 조회 조건이 `limit=10` 하나뿐(`status=undefined` 같은 글자도 없음) |
| `N-T29 ⑪ 목록의 상태 거르기와 다음 쪽이 실제 core-svc 입구까지 이어진다` | `services/ops-svc/test-int/notification-deliveries-core.int.test.ts` | 진짜 `InternalNotifyDeliveriesController`·`NotificationDeliveries`와 메모리 저장소를 `127.0.0.1`의 빈 포트에 띄우고, `HttpNotificationDeliveryCore` + 실제 클라이언트로 부른다. 자료는 `DEAD` 셋, `FAILED` 하나, `SENT` 하나. ㉠ `{status: DEAD, limit: 2}`는 최근 `DEAD` 둘과 커서, ㉡ 그 커서로 부르면 **나머지 `DEAD` 하나**와 `nextCursor: null`, 두 쪽의 ID가 겹치지 않음, ㉢ `{status: SENT}`는 `SENT` 하나, ㉣ 상태 없이 부르면 미도달 넷 |
| `N-T29 ⑪ core-svc가 거절한 커서와 상태는 INVALID_CURSOR·INVALID_QUERY로 온다` | 같은 파일 | 커서 `bad`는 `INVALID_CURSOR`, 모르는 상태는 `INVALID_QUERY`(조건이 버려지면 200이 온다) |
| `FHUP ① 경로에 자리가 없는 params는 요청을 보내지 않고 이름만 적어 던진다` | `packages/platform/test/http-client-params.test.ts` | 자리 없는 경로에 `{status, limit}`, 자리 하나인 경로에 남는 이름 하나, 값이 `undefined`인 남는 이름. 셋 다 `TypeError`로 거절, 글에 이름이 있고 **값은 없음**, 가짜 `fetch` 호출 0번. `PEAKET_ENV`가 `prod`여도 같음(넓은 `string` 경로로 부른다) |
| `FHUP ② 자리에 값이 없으면 지금처럼 던지고, 맞는 호출과 빈 params는 그대로 보낸다` | 같은 파일 | 값 없음·빈 글은 `경로 값이 없다`로 거절하고 보내지 않음. `'/a/{x}/{y}'`와 두 값, 같은 자리가 두 번 나오는 경로, 자리 없는 경로의 `params: {}`, `query`만 있는 호출은 모두 기대한 주소로 한 번 보냄 |
| `FHUP ③ 글자 경로의 params 이름은 타입이 막는다` | 같은 파일 | 실행하지 않는 함수 안에서 `@ts-expect-error` 다섯: 자리 없는 경로에 `Record<string, string>`, 자리 없는 경로에 펼침과 `limit`, 자리가 있는데 `params` 없음, 이름이 틀림, 남는 이름. 맞는 꼴(글자 상수 변수, 넓은 `string` 도우미, 가짜 `Pick<ExternalHttpClient, 'request'>`)은 그대로 통과. 판정은 `typecheck`이고, 지금은 TS2578(쓰이지 않은 표시)로 실패한다 |

먼저 실패해야 하는 것: `N-T29 ⑪` 넷, `FHUP ①`, `FHUP ③`(타입 검사). `FHUP ②`는 지금도 통과하는 지킴 시험이다.

## 틀린 구현

1. `list`를 고치지 않음 → `N-T29 ⑪` 주소 시험과 왕복.
2. `status`만 `query`로 옮기고 `cursor`를 빠뜨림 → 왕복 ㉡(첫 쪽이 다시 옴).
3. 조건을 주소 글자에 손으로 이어 붙임(`?status=`) → 클라이언트가 `경로 틀이 틀렸다`로 던져 `N-T29 ⑪`.
4. `undefined`를 글자로 실음 → `N-T29 ⑪ 고르지 않은 조건…`.
5. 개발·시험 환경에서만 던짐 → `FHUP ①`의 `prod`.
6. 던지지 않고 경고만 남기거나 `params`를 `query`로 몰래 옮김 → `FHUP ①`(호출 0번).
7. 보낸 뒤에 던짐 → `FHUP ①`(호출 0번).
8. 오류 글에 값을 실음 → `FHUP ①`.
9. 빈 `params: {}`까지 막음 → `FHUP ②`.
10. 타입에서 자리 없는 경로의 `params`를 `{}`로 둠(어떤 객체든 들어간다) → `FHUP ③`의 첫째.

## 구현 뒤 확인

1. `pnpm --filter @peaket/platform test`, ops-svc 단위 시험과 왕복 시험 파일.
2. platform을 빌드한 뒤 **모든 작업 공간 타입 검사**(`pnpm typecheck`). 새 오류가 나오면 그 호출 자리가 진짜 결함인지 먼저 보고, 타입 억지 변환으로 덮지 않는다. `F-06-3-ir02-impl` 뒤에 `develop`에 새로 든 호출도 여기서 걸린다.
3. 던지는 조건이 공용이라 공용 클라이언트를 쓰는 서비스의 단위 시험 전부(`pnpm exec turbo run test --filter=...@peaket/platform`). 통합 시험은 CI가 본다.
4. `pnpm lint`, 문서 점검.

## 되돌리기

클라이언트 커밋(②③)만 되돌리면 자리 없는 `params`가 예전처럼 버려지고, 목록 고침(①)은 남는다. 저장 자료·계약·설정은 바뀌지 않는다.

## 남은 위험

- 경로를 넓은 `string`으로 받는 도우미는 타입이 못 보고 실행할 때만 던진다. 어댑터의 `catch`가 그것을 503으로 바꾸면 원인이 가려진다. 지금 있는 도우미는 모두 맞으므로 넘어가고, 새 목록 어댑터의 시험은 가짜 `request` 인자가 아니라 나간 주소를 봐야 한다.
- 목록의 조건이 처음으로 실제로 닿는다. ops-svc와 core-svc가 받는 상태 다섯과 `limit` 1~100이 같음을 코드로 확인했고, 잘못된 커서는 이제 400 `invalid-query`로 나간다(전에는 첫 쪽 200).

## 실패 확인

2026-12-14, `F-06-3-ir02-impl` 위(`a351254d3`, 지급 목록 두 곳이 이미 고쳐짐)에 이 계획을 얹은 트리에서 쟀다.

| 시험 | 구현 전 결과와 까닭 |
| --- | --- |
| `http-core-notification-deliveries.test.ts` 4개 | 2개 실패: 나간 주소에 조회 조건이 하나도 없다 |
| `notification-deliveries-core.int.test.ts` 2개(진짜 core-svc 입구) | 2개 모두 실패: `DEAD` 둘을 바라는데 미도달 넷이 오고, 틀린 커서와 모르는 상태가 거절되지 않고 첫 쪽이 온다 |
| `http-client-params.test.ts` 5개 | `FHUP ①` 셋(local·ci·prod) 실패: 거절되지 않고 보낸다. `FHUP ②`는 지금도 통과하는 지킴 시험이고, `FHUP ③`은 실행이 아니라 타입 검사가 판정한다 |
| 타입 검사(platform) | `FHUP ③`의 다섯 표시가 모두 TS2578로 실패 |

- **빈 `params: {}`**: `FHUP ②`가 결제 승인(`/v1/payments/confirm`)과 대사(`/payments-by-cursor`)의 꼴 그대로 부른다. 지금도, 올바른 임시 구현에서도 통과하고, 빈 객체를 막는 구현에서는 실패한다. 결제 어댑터가 실제로 지나는지는 payment-svc 시험으로도 봤다(결제사 어댑터와 대사 시험 세 파일이 올바른 임시 구현에서 통과하고, 빈 객체를 막는 구현에서는 승인부터 실패한다).
- **올바른 임시 구현**(설계 ①②③)에서 위 시험이 모두 통과했고, `telemetry`·`http-client-deadline`·purchase-svc `event-refund-settlement-notice`도 통과했다. 공용 클라이언트를 쓰는 서비스 열과 platform의 타입 검사에 새 오류가 없었다(손본 두 시험 포함. identity-svc의 넷은 이 트리에 그 서비스의 빌드 결과가 없어 나는 것이라 이 일과 무관하다). 임시 구현은 지웠다.
- **틀린 구현이 모두 실패했다**: 계획의 열 가지와, `status`를 빠뜨림, `NODE_ENV`로 나눔, 값이 `undefined`인 남는 이름을 봐줌, 첫 이름만 적음, 자리가 있는 경로의 남는 이름을 놓침, `TypeError`가 아님, 기존 오류보다 먼저 던짐, 아래 타입 꼴.
- **구현 담당에게(타입 ③)**: `params`의 타입을 `P`로 만든 조건부 타입 그대로 두면, 값의 타입이 `string`일 때 `P`가 넓은 `string`으로 추론돼 `FHUP ③`의 다섯 가운데 넷을 놓친다(`'10'` 같은 글자 값만 잡는다). 목록 결함의 꼴이 바로 이것이다. `P`를 `path`에서만 추론하게 `NoInfer<P>`로 감싸면 다섯 모두 잡는다.
- 왕복 시험의 첫 줄은 가장 최근 배송을 `FAILED`로 두어, 상태가 버려지면 첫 쪽부터 다르다.

## 시험 이의

없다.

## 시험 결과

2026-12-14, 구현 커밋 `57127e4aa`(목록)·`3b0339a36`(공용 클라이언트)의 트리. 시험 파일과 시험 설정은 고치지 않았다.

| 명령 | 결과 |
| --- | --- |
| `http-client-params`·`telemetry`·`http-client-deadline`(platform) | 26개 모두 통과. `FHUP ③`은 platform 타입 검사가 판정했고 오류가 없다 |
| ops-svc `http-core-notification-deliveries`, 왕복 `notification-deliveries-core.int` | 4개, 2개 모두 통과 |
| ops-svc·purchase-svc 단위 전체(`--maxWorkers=8`) | 2,325개, 4,811개 모두 통과 |
| payment-svc 단위 전체(`--maxWorkers=8`) | 기본 한도에서는 두 번 모두 5초 시간 초과가 났다(처음 넷, 다음 다른 하나). `--testTimeout=60000`을 명령에만 주면 3,784개 모두 통과 |
| platform 단위 전체(`--maxWorkers=8`) | **전체가 한 번에 초록인 실행은 없다.** 기본 한도에서는 두 번 모두 같은 셋(`grpc-server` 하나, `metric-rules` 둘)이 5초를, 한도 60초에서는 제 한도가 30초인 `problem-types` 하나가 시간을 넘겼다. 나머지 916·918개는 통과, 건너뜀 1. 넷 모두 서비스 원본을 통째로 읽는 시험이고, 세 파일만 작업자 하나로 기본 한도에서 돌리면 19개 모두 통과한다 |
| `turbo run build typecheck`(서비스 전부와 platform, 의존 패키지 빌드 포함) | 64개 작업 통과(타입 검사 33곳) |
| `pnpm lint`, 문서 점검 | 오류 0 |

- `apps/*`와 다른 공용 패키지에는 공용 클라이언트를 부르는 곳이 없다.

## 리뷰

### 시험 리뷰

시험 커밋 `2455f2d6f`를 정본(guidelines §5, notify §4.10.1)·계획·지금 클라이언트와 목록 어댑터·core-svc 내부 입구와 견줘 읽었다(2026-12-14). 시험은 돌리지 않았다. 지적은 낮음 1건이다.

| 번호 | 심각도 | 자리 | 지적 | 통과하는 틀린 구현 | 고치는 법 |
| --- | --- | --- | --- | --- | --- |
| RV-01 | 낮음 | `packages/platform/test/http-client-params.test.ts` `FHUP ①` | 오류 글에 값이 없는지를 `params`의 값으로만 본다. 주소에 값을 이미 채워 넣은 호출(백틱 주소, 타입이 보지 못하는 쪽)에서는 경로 자체가 값이다 | 글에 `r.path`를 함께 적는다. `/orders/ord-7788`에 남는 `cursor`를 주면 주문 번호가 글에 남는다. 지금 이 꼴로 틀린 호출은 없다 | 구현에서 경로를 글에 적지 않는다. 시험을 고칠 일이 또 생기면 `①`에 그 한 줄을 더한다 |

**확인한 것**

- **경고만 하거나 보낸 뒤 던짐**: `①`이 거절(`TypeError`)과 보낸 주소 0개를 함께 본다. `query`로 몰래 옮기는 구현도 보낸 주소가 생겨 실패한다.
- **환경으로 나눔**: `PEAKET_ENV`(`local`·`ci`·`prod`)와 `NODE_ENV`를 클라이언트를 만들기 전에 바꿔, 만들 때 읽든 부를 때 읽든 잡는다.
- **빈 `params: {}`**: `②`가 결제 승인과 대사의 꼴 그대로 부르고 나간 주소를 본다. 값이 `undefined`인 `params`도 통과해야 한다.
- **타입이 `string` 값을 놓침**: 다섯 표시의 값이 모두 넓은 `string`이거나 그것을 섞은 것이라 `NoInfer`가 없는 꼴이 넷에서 걸린다. `packages/platform`의 타입 검사 범위에 `test`가 들어 있어 CI가 판정한다. 맞는 꼴(글자 상수, 도우미, 백틱 주소, 가짜 `Pick`)이 함께 있어 지나치게 막는 타입도 실패한다.
- **다음 쪽 읽기**: 진짜 core-svc 입구·목록·커서로 두 쪽을 읽어 ID와 차례를 정확히 견준다. 겹치거나 빠지면 실패한다. 가장 최근 배송이 `FAILED`라 상태가 버려져도 첫 쪽에서 드러나고, 틀린 커서와 모르는 상태가 400으로 오는 것도 본다. 시각이 같은 줄을 가르는 것은 core-svc의 규칙이라 이 묶음이 바꾸지 않는다.
- **기존 시험**: 약해진 것이 없다. `N-T29 ⑪` 목록 시험은 가림 단언을 그대로 두고 인자 대신 나간 주소 전체를 보므로 더 좁아졌다. `telemetry.test.ts`와 `event-refund-settlement-notice.test.ts`는 타입 표기만 바뀌었다.

**구현 담당에게 알릴 것**

1. 던지는 글에는 이름만 적고 `r.path`와 값은 적지 않는다(RV-01).
2. `params`의 타입은 `NoInfer<P>`로 감싸 `P`를 `path`에서만 정하게 한다.
3. 빈 객체는 이름이 없어 그대로 보낸다. `params`가 있는지로 가르지 말고 남는 이름이 있는지로 가른다.
4. `F-06-3-ir02-impl`이 `develop`에 든 뒤에만 합친다. 합치기 직전에 platform을 빌드하고 모든 작업 공간의 타입 검사를 다시 돌린다.

판정: 높음·중간이 없다. **시험을 고정한다.**

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | http-unused-params-2026-12-14-plan | claude-opus-5-5 | 2026-12-14T19:19+09:00 | 2026-12-14T19:38+09:00 |
| test | http-unused-params-2026-12-14-test | claude-opus-5-5 | 2026-12-14T19:41+09:00 | 2026-12-14T20:16+09:00 |
| review | http-unused-params-2026-12-14-review | claude-opus-5-5 | 2026-12-14T20:23+09:00 | 2026-12-14T20:25+09:00 |
| impl | http-unused-params-2026-12-14-impl | claude-opus-5-5 | 2026-12-14T20:30+09:00 | 2026-12-14T21:37+09:00 |
