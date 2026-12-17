# 작업 계획: FIX-daily-reconciliation-prod-2026-12-18 — 운영 일일 대사의 온세일 일정 원천이 없어 대사가 꺼져 있는 결함

- **묶음**: `FIX-daily-reconciliation-prod-2026-12-18`(P-T32, POL-028, FR-047). **A등급**(돈 원장·일일 대사). 계획 → 시험 → 시험 리뷰 → 구현 → 구현 리뷰(ADR-0381). 소유자 결정 D18-1(2026-12-18, 출시 전에 연결해 켠다, `docs/lanes/owner-decisions-2026-12-18.md`).
- **바탕**: 작업 폴더 `D:/ticketpass/.claude/worktrees/ticket-cancel-refund-1217`, 가지 `feature/daily-reconciliation-prod-2026-12-18`, 기준 `origin/develop` `5ed4308e4`(R-1129).
- **출처**: `docs/lanes/owner-decisions-2026-12-18.md` D18-1, docs/features/payment.md §8 '시간 규칙'·§11 P-T32, [ADR-0474](../../adr/0474-settle-prior-cancel-by-cancellation-id.md) '결과'의 남은 점(운영 일일 대사가 아직 꺼져 있다), `docs/lanes/lane2-cleanup.md` '출시 전에 소유자에게 다시 물을 것' 1번.
- **정본**: docs/features/payment.md §8, [ADR-0476](../../adr/0476-payment-reconciliation-onsale-calendar-source.md)(이 계획에서 쓴다), [ADR-0404](../../adr/0404-event-refund-onsale-window-deferral-source.md), [ADR-0442](../../adr/0442-onsale-window-shared-package.md), [ADR-0069](../../adr/0069-ops-control-principles-audit-self-safety-alert-hygiene-wide-events.md) 결정 10, [ADR-0089](../../adr/0089-leftover-values-senior-engineer-decisions.md), [ADR-0285](../../adr/0285-mesh-port-allow-source-generated-policies.md) 결정 9, docs/devops.md §8.2, docs/features/transfer-refund.md §5 '온세일 윈도우 미루기'.
- **말 풀이**: '일일 대사'는 payment-svc 릴레이의 Lease 리더가 하루 한 번(00:10~04시대 KST) 결제사 거래와 내부 결제 원장을 맞춰 보는 `payment-reconciliation` 정비 일이다(payment §8). '온세일 창'은 대형·중형 회차의 판매 오픈 앞뒤로 접속이 몰리는 [오픈−10분, 오픈+60분) 기간이다(T-10분~T+60분, POL-028). '온세일 일정 원천'은 승인된 회차의 오픈 시각과 규모를 주는 곳이고, '어댑터'는 payment-svc 포트 `OnSaleCalendar`를 core-svc 내부 HTTP로 채우는 부품이다. '릴레이 조립'은 payment-svc 릴레이 프로세스를 띄우는 `relay-app.ts`의 `startPaymentRelay`다. '운영(prod)'은 `PEAKET_ENV=prod` 환경이다.

## 계획

### 1. 목표와 비목표

- **목표**: 운영(`PEAKET_ENV=prod`) payment-svc 릴레이가 `PEAKET_CORE_HTTP_URL`이 있으면 core-svc `GET /internal/v1/events/onsale-opens?from&to`로 온세일 일정을 읽는 `OnSaleCalendar` 어댑터를 붙여 `payment-reconciliation` 정비 일을 등록하고, 대형·중형 온세일 창 안(04시대 제외)에는 대사를 시작하지 않고 10분 [가정] 뒤 다시 깨게 한다. 일정을 읽지 못하면 기존 `#onSale` 처리대로 `calendarUnavailable` 경고 한 줄과 함께 일정 없음으로 본다(대사를 막지 않고, 마지막으로 읽은 일정으로 대신하지 않는다). 주소가 없는 운영은 지금처럼 대사를 켜지 않고 경고 한 줄을 남긴다. 배포 단위 기본 값에 core-svc 내부 HTTP 주소를 둬서 서비스·릴레이가 같은 값을 받게 한다.
- **비목표**
  - `PaymentReconciliation` 실행기·`reconStartDecision` 시간 규칙(00:10~04:59 KST, 04시대는 창 무시, 창 안이면 10분 [가정] 뒤 다시 시도)과 `#onSale`의 예외 처리(`calendarUnavailable` → 일정 없음)는 바꾸지 않는다.
  - `OnSaleCalendar` 포트(`domain/ports.ts`) 계약과 기존 `PaymentReconciliationLog`·지표·정비 일 이름은 바꾸지 않는다.
  - core-svc `GET /internal/v1/events/onsale-opens` 경로·응답(최대 200건, 취소 제외, `[from,to)`, `InternalToken401Guard`, `cache-control: no-store`)와 ops-calendar 일정 파일(S3)은 바꾸지 않는다.
  - DB 스키마·마이그레이션·gRPC/OpenAPI/AsyncAPI 계약·화면·메시 `port-allow.yaml` 규칙(이미 payment-svc→core-svc REST가 허용이다)·경보 규칙·`docs/api/guidelines.md` 표는 바꾸지 않는다.
  - 다른 소유자 결정(D18-2·D18-3·D18-5)과 ADR-0474의 다른 남은 점은 건드리지 않는다.
  - production 환경 값 파일(`deploy/envs/prod/payment-svc.yaml`, 저장소에 아직 없다)을 새로 만들지 않는다. 출시 때 필요한 값은 기본 배포 값과 ADR에 적는다.

### 2. 재현

- `services/payment-svc/src/relay-app.ts` 64~66행: `const peaketEnv = (o.env ?? process.env).PEAKET_ENV; const calendarMissingInProd = o.onSaleCalendar === undefined && peaketEnv === 'prod'; const reconciliationOn = o.gateways !== undefined && !calendarMissingInProd;`. 운영 릴레이(`relay.ts` 38~46행이 `gateways`를 넘기고 `env`는 넘기지 않아 `startPaymentRelay`가 `process.env`를 읽는다)에서 `PEAKET_ENV=prod`이고 `onSaleCalendar` 옵션을 넘기지 않으면 `calendarMissingInProd`가 참이라 `reconciliationOn`이 거짓이 된다.
- 그래서 `maintenanceTasks`(104행)에 `{ name: 'payment-reconciliation', when: 'daily', ... }`가 들어가지 않고, `leaderLoops`는 79행 경고 `'온세일 일정 파일을 읽는 부품이 아직 없어 운영에서는 대사를 켜지 않는다(payment §8)'`만 남긴다. `relay.ts`에는 `onSaleCalendar`를 만드는 코드가 없고 `PaymentRelayOptions.onSaleCalendar`(46~47행)도 시험이나 직접 조립용 선택 칸으로만 남아 있다. 운영에서 일일 대사는 한 번도 돌지 않는다(ADR-0474 결과의 남은 점).
- 이미 있는 시험 `services/payment-svc/test/relay-app.test.ts` 50~55행은 운영에서 일정 옵션 없이(`env: { PEAKET_ENV: 'prod' }`) 대사 일이 빠지고, `onSaleCalendar`를 직접 넘기면 켜지는 것을 본다. `PEAKET_CORE_HTTP_URL`을 줬을 때 켜지는지 보는 시험은 없다. 어댑터(`@peaket/onsale-window`를 쓰고 core-svc `onsale-opens`를 읽는 코드)도 payment-svc에 없고, `services/payment-svc/package.json` 의존에도 `@peaket/onsale-window`가 없다.
- 이 결함은 장애가 아니라 배선 누락이다. 결제사 대사가 아예 돌지 않아 원장과 결제사 거래의 불일치를 매일 찾지 못하고, 정산 완료 원장(`GetReconciledLedgerDay`)·정산서·경보가 대사 실행을 전제하는 흐름이 운영에서 시작되지 않는다. 계획 단계에서는 제품·시험 코드를 쓰지 않았다. 시험 담당이 새 시험을 먼저 넣어 기준 트리 실패를 `## 실패 확인`에 적는다.

### 3. 원인

1. **일정을 넘길 부품이 없다.** `relay-app.ts` 46행 주석과 52~53행 `NO_ONSALE_CALENDAR`가 있으나, prod에서는 안전하게 대사를 끄는 분기(65~66행)가 기본이고 실제 어댑터를 조립하는 코드가 없다. `relay.ts` 38~46행도 `startPaymentRelay`에 `onSaleCalendar`를 넘기지 않는다.
2. **같은 원천을 이미 다른 곳이 쓴다.** core-svc `GET /internal/v1/events/onsale-opens`(`internal-sale-config.controller.ts` 112~124행, 응답 `{ items: [{ eventId, opensAt(ISO), scale: LARGE|MEDIUM|SMALL|null }] }`, `[from,to)`·최대 200행·취소 제외)를 purchase-svc 일괄 환불이 `HttpCoreOnsaleOpens`·`CachedOnsaleCalendar`(ADR-0404)로 1분 [가정]마다 앞뒤 2시간 [가정] 읽어 `@peaket/onsale-window`의 `onsaleWindowAt`으로 창을 판정한다. payment-svc에는 이 어댑터가 아직 없고 `@peaket/onsale-window` 의존도 없다.
3. **읽기 실패 규칙이 purchase-svc와 다르다.** purchase-svc는 마지막 일정을 재사용하고 SEV3를 낸다(ADR-0404 결정 5). payment-svc는 `PaymentReconciliation.#onSale`(`payment-reconciliation.ts` 147~155행)이 `active(nowMs)`가 던진 예외를 잡아 `calendarUnavailable` 경고를 남기고 `false`(일정 없음)를 돌려 대사를 막지 않는다(파일 머리 8행, `ports.ts` 656행 계약). 그래서 payment-svc 어댑터는 실패를 삼키거나 낡은 일정을 대신 쓰면 안 되고 그대로 던져야 한다. `CachedOnsaleCalendar`를 그대로 가져다 쓰면 실패를 삼켜 마지막 일정으로 답하므로 이 규칙과 어긋난다.
4. **운영 배포 값에 주소가 없다.** `deploy/workloads/payment-svc/values.yaml`에는 `PEAKET_CORE_HTTP_URL`이 없다(같은 core-svc 내부 HTTP를 쓰는 ops-svc·identity-svc 값에는 `http://core-svc:8080`이 `service.env`에 있다). 서비스 `start.ts`(394~402·585행)도 이 값이 있으면 정산 원천·판매 중지·정산 예정 작업 코어 클라이언트를 켜지만 지금 payment 배포 기본 값에는 없다. 릴레이도 공용 차트 `peaket.commonEnv`가 최상위 `env`를 서비스 파드와 함께 넘기므로, 최상위 `env`에 값을 두면 서비스와 릴레이가 같은 주소를 받는다(`_helpers.tpl` 135~156행, `outbox-relay.yaml` 94~101행). 환경 값 파일 `deploy/envs/prod/payment-svc.yaml`은 아직 저장소에 없다(README만 있다).

### 4. 판정

- **원천**: payment-svc 어댑터는 core-svc `GET /internal/v1/events/onsale-opens?from=<ISO>&to=<ISO>`를 부른다. `from`·`to`는 `nowMs ± 2시간` [가정]의 ISO 문자열(`new Date(...).toISOString()`), 메서드 GET, `PEAKET_INTERNAL_TOKEN`이 있으면 머리 `x-peaket-internal-token`을 싣는다(없으면 머리를 싣지 않는다). `provider: 'core-svc'`, 한도 2초 [가정], 시계는 넘겨받은 `clock`(공용 `createExternalHttpClient`).
- **응답과 창**: 2xx가 아니거나 JSON이 아니거나 `items` 배열이 아니면 던진다. 각 항목은 `eventId`가 빈 문자열 아닌 문자열, `opensAt`이 `^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$` 꼴이고 `Date.parse` 유한, `scale`이 null 또는 LARGE·MEDIUM·SMALL이어야 하며 아니면 던진다. 창 판정은 공용 `@peaket/onsale-window`의 `onsaleWindowAt(opens, nowMs)`를 그대로 써서 대형·중형의 [오픈−10분, 오픈+60분)만 참이고 소형·null은 창이 아니다(경계: T−10분 포함·T+60분 제외). payment-svc는 `exceptEventId`를 넘기지 않는다(대사는 취소한 회차 자신을 빼는 대상이 아니다).
- **캐시**: 성공한 일정은 `nowMs`와 함께 기억하고, 다음 `active(nowMs2)`가 `nowMs2 >= atMs && nowMs2 - atMs < 1분 [가정]`이면 원천을 다시 부르지 않고 캐시한 일정으로 `nowMs2`를 판정한다. `nowMs2 - atMs >= 1분`이거나 시계가 뒤로 가(`nowMs2 < atMs`)면 다시 읽는다. 다시 읽기를 시작할 때 캐시를 비우고, 성공했을 때만 새로 저장한다.
- **실패**: HTTP 비 2xx(예: 503·400), 연결 실패·시간 초과, JSON·모양 위반은 어댑터가 그대로 던진다. 실패는 캐시되지 않아 다음 `active()`가 바로 다시 읽고, 앞서 성공했던 일정으로 대신 답하지 않는다(캐시를 이미 비웠다). 대사 실행기의 `#onSale`이 그 예외를 받아 `calendarUnavailable` 경고를 한 줄 남기고 일정 없음으로 본다(기존 동작, `payment-reconciliation.test.ts` `P-T32_온세일 일정을 읽지 못하면 일정 없음으로 보고 경고 뒤 시작한다`가 지킨다).
- **조립**: `relay-app.ts`는 `const env = o.env ?? process.env` 하나로 `PEAKET_ENV`·`PEAKET_CORE_HTTP_URL`·`PEAKET_INTERNAL_TOKEN`을 읽는다. 명시 `onSaleCalendar` 옵션이 있으면 그것을 우선 쓴다. 없고 `PEAKET_CORE_HTTP_URL`이 비어 있지 않으면 `HttpCoreOnsaleCalendar({ baseUrl, internalToken, clock })`를 만들어 쓴다. `calendarSourceMissing = o.onSaleCalendar === undefined && !PEAKET_CORE_HTTP_URL`. 운영(`PEAKET_ENV=prod`)에서 `calendarSourceMissing`이면 지금처럼 `reconciliationOn`이 거짓이 되어 `payment-reconciliation` 정비 일이 등록되지 않고 경고 한 줄(문구만 새 까닭으로 고친다)을 남긴다. 그 밖의 환경(local·ci·demo)은 주소가 없으면 `NO_ONSALE_CALENDAR`(false)로 돌고 경고 한 줄을 남긴다. 일정을 실제로 읽는 것은 `active(nowMs)`가 처음 불릴 때다(어댑터는 만들 때 요청하지 않는다 — 시작 때 네트워크 호출 0).
- **배포 값**: `deploy/workloads/payment-svc/values.yaml` 최상위에 `env: { PEAKET_CORE_HTTP_URL: http://core-svc:8080 }`을 더한다(공용 차트 `peaket.commonEnv`가 서비스·릴레이에 함께 주고, `deploy/workloads/test/workloads.test.mjs` 78~83행 `envOf`가 service.env와 같은 이름 중복을 막는다. 서비스 `start.ts`가 이미 같은 이름을 정산 원천에 쓰므로 새 이름을 만들지 않는다). `PEAKET_INTERNAL_TOKEN`은 `secretEnvFrom: payment-svc-secrets`로 서비스·릴레이가 함께 받는다(`outbox-relay.yaml` 103~108행). 메시 `deploy/platform/mesh/port-allow.yaml` 132행 core-svc REST callers에 payment-svc가 이미 있어 새 규칙이 없다. `deploy/envs/prod`는 저장소에 아직 값이 없으므로 운영 격리 값 파일을 출시 때 쓸 때 이 최상위 `env`(또는 `outboxRelay.env`)에 `PEAKET_CORE_HTTP_URL`을 넣고 릴레이를 켜야 한다는 것을 ADR-0476 결과와 이 계획 §5.4에 적는다(기본 값만으로 승격 파일이 env를 물려받지는 않는다).
- **회귀·범위**: 기존 `payment-reconciliation.test.ts` 전체와 `relay-app.test.ts` 기존 시험, `test-int/payment-relay.int.test.ts`(envOf는 `PEAKET_ENV: local`, `PEAKET_CORE_HTTP_URL` 없음), `packages/onsale-window` 시험, deploy workloads 시험(`node --test "deploy/workloads/test/*.test.mjs"`)이 그대로 통과한다.
- **틀린 구현이 걸리는 곳**:
  - 어댑터를 만들지 않고 항상 false(일정 없음)를 돌려주면 어댑터 시험의 활성·경계 시험이 실패한다.
  - 창을 자체 계산해 잘못하거나 `SMALL`·null을 창으로 보면 경계·소형/없음 시험이 실패한다.
  - 파싱을 관대하게 해 빈 eventId·틀린 ISO·모르는 scale·items 없음을 통과시키면 모양 시험이 실패한다.
  - 실패를 캐시하거나 마지막 일정으로 답하면 실패 시험(던지지 않거나 다음 부름에서 안 읽음·낡은 일정으로 답)이 실패한다.
  - 1분 안에 매번 다시 읽거나 1분이 지나도 안 읽으면 캐시 시험(호출 수)이 실패한다.
  - prod에서 `PEAKET_CORE_HTTP_URL`을 봐도 task를 안 붙이면 prod+URL 시험이 실패하고, 주소 없는 prod에서 task를 붙이면 기존 M10 시험이 실패한다.

### 5. 설계

#### 5.1 어댑터 (`http-core-onsale-calendar.ts`)

새 파일 `services/payment-svc/src/modules/payment/adapters/http-core-onsale-calendar.ts`에 `OnSaleCalendar` 포트를 직접 구현하는 클래스 하나를 둔다. 구매 서비스처럼 원천 소스와 캐시를 파일 둘로 나누지 않는다. payment-svc 포트가 `OnSaleCalendar` 하나이고 실패 규칙도 하나라, 포트를 하나 더 만들면 쓰는 곳 없이 늘기 때문이다.

```ts
export const CORE_ONSALE_OPENS_TIMEOUT_MS = 2_000; // [가정]
export const ONSALE_CALENDAR_REFRESH_MS = 60_000; // [가정]
export const ONSALE_CALENDAR_RANGE_MS = 2 * 60 * 60_000; // [가정] now ± 2시간

export interface HttpCoreOnsaleCalendarOptions {
  readonly baseUrl: string;
  readonly internalToken?: string;
  readonly clock?: Clock;
  readonly fetchImpl?: typeof fetch;
  readonly refreshMs?: number;
  readonly rangeMs?: number;
  readonly timeoutCapMs?: number;
}

export class HttpCoreOnsaleCalendar implements OnSaleCalendar {
  // #client = createExternalHttpClient({ provider: 'core-svc', baseUrl, timeoutCapMs, clock, fetch: fetchImpl })
  // #cached?: { opens: readonly OnsaleOpen[]; atMs: number }
  async active(nowMs: number): Promise<boolean> { /* 아래 규칙 */ }
}
```

- 생성자는 `createExternalHttpClient({ provider: 'core-svc', baseUrl, timeoutCapMs: timeoutCapMs ?? CORE_ONSALE_OPENS_TIMEOUT_MS, ...(clock ? { clock } : {}), ...(fetchImpl ? { fetch: fetchImpl } : {}) })`를 만든다. 요청은 보내지 않는다.
- `active(nowMs)`:
  1. `#cached`가 있고 `nowMs >= #cached.atMs && nowMs - #cached.atMs < refreshMs`이면 요청하지 않고 `#cached.opens`를 쓴다.
  2. 아니면 `#cached = undefined`로 비운 뒤 `nowMs - rangeMs`·`nowMs + rangeMs`를 `new Date(...).toISOString()`으로 만들어 요청한다. 요청은 `{ method: 'GET', path: '/internal/v1/events/onsale-opens', query: { from, to }, ...(internalToken ? { headers: { 'x-peaket-internal-token': internalToken } } : {}), timeoutCapMs }`. `res.ok`가 아니면 `new Error(\`onsale-opens-http-${res.status}\`)`를 던진다. `res.json()`가 실패하거나 꼴 검사가 실패하면 `new Error('onsale-opens-response')`를 던진다(구매 `http-core-onsale-opens.ts`와 같은 메시지). 성공하면 `#cached = { opens, atMs: nowMs }`.
  3. `return onsaleWindowAt(opens, nowMs) !== undefined;`
- 꼴 검사는 `body`가 객체이고 `items`가 배열인지, 각 항목이 객체이고 `eventId`가 빈 문자열 아닌 문자열인지, `opensAt`이 `^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$`에 맞고 `Date.parse`가 유한한지, `scale`이 `null`이거나 `['LARGE','MEDIUM','SMALL']`에 드는지를 본다. 통과한 항목을 `{ eventId, opensAtMs, scale }`(`@peaket/onsale-window`의 `OnsaleOpen`)로 바꾼다.
- 연결 실패·시간 초과·`createExternalHttpClient`의 예외는 잡지 않고 그대로 전파한다. `#cached`는 다시 읽기 시작에서 이미 비웠으므로 실패 뒤 다음 `active()`는 어떻게 불려도 바로 다시 읽는다(성공했던 낡은 일정으로 대신하지 않는다).
- `refreshMs`·`rangeMs`·`timeoutCapMs`는 시험에서 줄일 수 있게 선택 칸으로 둔다(기본값은 위 상수). `fetchImpl`은 기존 payment-svc HTTP 어댑터(`HttpSaleSuspensionSource`)처럼 공용 클라이언트에 fetch 대역을 꽂는 자리다.

#### 5.2 조립 (`relay-app.ts`)

`services/payment-svc/src/relay-app.ts`만 고친다. `relay.ts`는 바꾸지 않는다(`startPaymentRelay`가 `o.env ?? process.env`를 쓰므로 릴레이 파드의 실제 환경 값을 그대로 읽는다).

- `PaymentRelayOptions.onSaleCalendar` 주석(46행)을 "직접 주면 이것을 우선 쓴다. 주지 않으면 환경 값 `PEAKET_CORE_HTTP_URL`이 있을 때 core-svc `GET /internal/v1/events/onsale-opens` 어댑터를 만들고, 주소도 없으면 운영(`PEAKET_ENV=prod`)은 대사를 켜지 않고 그 밖의 환경은 일정 없음으로 돈다(ADR-0476)"로 고친다.
- `startPaymentRelay` 첫머리:
  - `const env = o.env ?? process.env;`
  - `const peaketEnv = env.PEAKET_ENV;`
  - `const coreHttpUrl = env.PEAKET_CORE_HTTP_URL;`
  - `const calendarMissingInProd = o.onSaleCalendar === undefined && !coreHttpUrl && peaketEnv === 'prod';`
  - `const reconciliationOn = o.gateways !== undefined && !calendarMissingInProd;` (지금과 같은 식)
- `leaderLoops` 안(기존 78~93행 자리):
  - `o.gateways !== undefined && calendarMissingInProd`이면 기존과 같은 `kind: 'payment-reconciliation-calendar'` 경고를 새 문구로 남긴다: `'온세일 일정 원천(core-svc onsale-opens) 주소가 없어 운영에서는 대사를 켜지 않는다(payment §8, ADR-0476)'`.
  - `o.gateways !== undefined && reconciliationOn`이면:
    - `const calendar = o.onSaleCalendar ?? (coreHttpUrl ? new HttpCoreOnsaleCalendar({ baseUrl: coreHttpUrl, ...(env.PEAKET_INTERNAL_TOKEN ? { internalToken: env.PEAKET_INTERNAL_TOKEN } : {}), clock }) : undefined);`
    - `calendar === undefined`이면(주소 없는 local·ci·demo) 기존과 같은 `kind: 'payment-reconciliation-calendar'` 경고를 새 문구로 남긴다: `'PEAKET_CORE_HTTP_URL이 없어 온세일 윈도우 없음으로 돌린다(payment §8, ADR-0476)'`.
    - `new PaymentReconciliation({ ..., calendar: calendar ?? NO_ONSALE_CALENDAR, ... })`.
  - 어댑터는 `leaderLoops`에서 만들고 `active()`가 처음 불릴 때만 요청한다. 게이트웨이가 없으면(대사 일 자체가 없으면) 어댑터를 만들지 않는다.
- `relay-app.ts`가 `HttpCoreOnsaleCalendar`를 `./modules/payment/adapters/http-core-onsale-calendar.js`에서 직접 가져온다(기존 `payment-reconciliation-log.js`·`prom-reconciliation-signals.js`와 같은 꼴). `NO_ONSALE_CALENDAR`·기존 정비 일 목록 순서·다른 정비 일은 그대로 둔다.

#### 5.3 의존성과 빌드

- `services/payment-svc/package.json`의 `dependencies`에 `"@peaket/onsale-window": "workspace:*"`를 더한다(알파벳 순서상 `@peaket/contracts` 다음, `@peaket/platform` 앞).
- `pnpm-lock.yaml`의 `services/payment-svc` importer `dependencies`에 `'@peaket/onsale-window'` 항목(`specifier: workspace:*`, `version: link:../../packages/onsale-window`)이 생겨야 한다(core-svc·ops-svc·purchase-svc importer와 같은 꼴). 구현 담당이 `corepack pnpm install --lockfile-only`로 잠금 파일을 갱신하고 `corepack pnpm install --frozen-lockfile`로 작업 폴더의 workspace 링크(`services/payment-svc/node_modules/@peaket/onsale-window`)를 맞춘다.
- `packages/onsale-window`는 빌드된 `dist/`를 내는 workspace 패키지라 `turbo run test`/`typecheck`/`build`가 의존 패키지 `^build`를 먼저 돌린다(purchase-svc·core-svc도 vitest 별칭 없이 같은 방식이다). `services/payment-svc/vitest.config.mjs`·`tsconfig.json`에 별칭을 새로 넣지 않는다.

#### 5.4 정본·ADR·배포 값

- `docs/features/payment.md` §8 819행 '시간 규칙': 일정 파일 읽는 부품이 없다는 문장을 지금 동작으로 바꾼다 — `PEAKET_CORE_HTTP_URL`이 있으면 core-svc 내부 `GET /internal/v1/events/onsale-opens`에서 앞뒤 2시간 [가정]·1분 [가정]마다 성공한 일정만 읽고(한도 2초 [가정]), 공용 `@peaket/onsale-window`의 `onsaleWindowAt`으로 대형·중형의 [오픈−10분, 오픈+60분)만 창으로 보며, 읽지 못하면 `payment-reconciliation-calendar` 경고(`calendarUnavailable`)와 일정 없음으로 보고 마지막 일정으로 대신하지 않는다. 직접 일정을 넘기지 않고 주소도 없는 운영은 지금처럼 대사를 켜지 않고 경고 한 줄, 그 밖의 환경은 윈도우 없음으로 돌고 경고 한 줄. 파일 쓰는 쪽이 생기면 같은 포트의 어댑터만 바꾼다(ADR-0404·ADR-0476, D18-1).
- 새 ADR `docs/adr/0476-payment-reconciliation-onsale-calendar-source.md`: 소유자 결정 D18-1로 운영 일일 대사의 온세일 창을 core-svc 내부 `onsale-opens`로 읽는 결정(원천·창·주기·실패·조립·배포 값·운영 환경 파일의 남은 몫·결과·다른 선택지).
- `docs/adr/0404-event-refund-onsale-window-deferral-source.md` 상태 줄 끝에 payment-svc 일일 대사도 같은 원천을 쓴다는 보충과 ADR-0476 링크를 단다.
- `docs/adr/0285-mesh-port-allow-source-generated-policies.md` 46행 payment-svc→core-svc 행에 `/internal/v1/events/onsale-opens`(ADR-0476)를 더한다. 같은 쌍이라 `deploy/platform/mesh/port-allow.yaml` 132행 core-svc REST callers는 이미 payment-svc를 포함하고 있어 규칙·원천은 바꾸지 않는다.
- `deploy/workloads/payment-svc/values.yaml`: 최상위 `env`에 `PEAKET_CORE_HTTP_URL: http://core-svc:8080`을 둔다(주석에 공용 차트가 서비스·릴레이에 함께 준다는 것, 내부 토큰은 `payment-svc-secrets`에서 온다는 것을 적는다). `service.env`에는 같은 이름을 넣지 않는다(`workloads.test.mjs`의 `envOf` 중복 검사). `start.ts`의 정산 코어 클라이언트도 같은 값을 쓰게 되지만 이름과 동작은 기존 그대로다.
- 운영 환경 값 파일(`deploy/envs/prod/payment-svc.yaml`)은 저장소에 아직 없다(README만). 승격 PR은 새 환경 값 파일에 배치 값과 `PEAKET_ENV`만 만들므로(`tools/ci/promote-plan.mjs`), 출시 때 운영 격리 값 파일에 `PEAKET_CORE_HTTP_URL`(최상위 `env` 또는 `outboxRelay.env`)과 릴레이 활성화를 넣어야 한다는 요구를 ADR-0476 결과에 남긴다. 이 묶음은 저장소에 없는 운영 격리 파일을 만들지 않는다.

#### 5.5 손대지 않는 것

- `PaymentReconciliation`, `reconStartDecision`, `domain/ports.ts`의 `OnSaleCalendar` 계약, `payment-reconciliation-log.ts`, core-svc `internal-sale-config.controller.ts`, `deploy/platform/mesh/port-allow.yaml`, 계약·생성물·마이그레이션·화면·지표·경보는 바꾸지 않는다.
- `relay.ts`·`start.ts`·다른 서비스는 바꾸지 않는다. 다른 소유자 결정(D18-2·D18-3·D18-5)은 이 묶음에서 하지 않는다.

### 6. 손댈 파일

| 파일 | 고침 | 역할 |
| --- | --- | --- |
| `services/payment-svc/src/modules/payment/adapters/http-core-onsale-calendar.ts` | 새 어댑터 `HttpCoreOnsaleCalendar implements OnSaleCalendar`: core-svc `GET /internal/v1/events/onsale-opens?from&to`(now±2시간 ISO·한도 2초·내부 토큰 머리), 엄격한 응답 꼴 검사, 성공 일정 1분 캐시(시계 뒤로 감·1분 지남에 다시 읽기), 실패는 던지고 캐시 비움, `@peaket/onsale-window`의 `onsaleWindowAt`으로 판정 | impl |
| `services/payment-svc/src/relay-app.ts` | `o.env ?? process.env`에서 `PEAKET_ENV`·`PEAKET_CORE_HTTP_URL`·`PEAKET_INTERNAL_TOKEN` 읽기. 명시 `onSaleCalendar` 우선, 없으면 주소 있을 때 어댑터 조립. prod에서 주소 없으면 대사 미등록·경고, local·ci·demo는 `NO_ONSALE_CALENDAR`·경고. `PaymentRelayOptions.onSaleCalendar` 주석과 경고 두 문구 갱신 | impl |
| `services/payment-svc/package.json` | `dependencies`에 `"@peaket/onsale-window": "workspace:*"` 더하기 | impl |
| `pnpm-lock.yaml` | `services/payment-svc` importer에 `@peaket/onsale-window` workspace 링크 항목 갱신(`corepack pnpm install --lockfile-only`) | impl |
| `services/payment-svc/test/http-core-onsale-calendar.test.ts` | 새 어댑터 단위 시험(§7 1~6번): 실제 `createExternalHttpClient`에 fetch 대역·`fakeClock`을 꽂아 요청·꼴·경계·캐시·실패를 본다 | test |
| `services/payment-svc/test/relay-app.test.ts` | 새 조립 시험(§7 7~8번): prod+주소 대사 켜짐, 주소 없는 local·ci·demo 대사 켜짐(윈도우 없음). 기존 prod 주소 없음·명시 일정·결제사 어댑터 시험은 그대로 둔다 | test |
| `docs/features/payment.md` | §8 819행 '시간 규칙'을 §5.4대로 갱신 | plan |
| `docs/adr/0476-payment-reconciliation-onsale-calendar-source.md` | 새 ADR | plan |
| `docs/adr/0404-event-refund-onsale-window-deferral-source.md` | 상태 줄에 ADR-0476 보충 링크 | plan |
| `docs/adr/0285-mesh-port-allow-source-generated-policies.md` | payment-svc→core-svc REST 행에 `/internal/v1/events/onsale-opens` 경로 보충 | plan |
| `deploy/workloads/payment-svc/values.yaml` | 최상위 `env.PEAKET_CORE_HTTP_URL: http://core-svc:8080`와 주석(서비스·릴레이 공통, `service.env`와 중복 금지) | impl |
| `docs/review/plans/FIX-daily-reconciliation-prod-2026-12-18.md` | 이 계획 | plan |

스키마·마이그레이션·계약 생성물·화면·메시 정책·경보 변경은 없다. `pnpm-lock.yaml`은 구현 담당이 package.json 변경과 함께 갱신한다.

### 7. 시험 목록

시험 담당이 기준 트리에서 먼저 돌려 실패를 확인한다. 어댑터 시험은 실제 공용 `createExternalHttpClient`에 fetch 대역과 `fakeClock`을 꽂아 요청·머리·꼴을 본다(구매 `http-core-onsale-opens.test.ts`와 같은 꼴). 창 규칙 자체의 전수 시험은 `packages/onsale-window`에 이미 있으므로 어댑터는 연결·캐시·실패와 경계에서 공용 함수를 쓰는지만 본다. 시험 이름은 모두 `P-T32_`로 시작하고 세부 번호(동그라미)는 새로 만들지 않는다(payment §11 P-T32 행에 세부 번호가 없고 장부 인식도 ①~⑳까지다). 통합 시험은 새로 만들지 않는다(어댑터·조립 단위 시험과 기존 `test-int/payment-relay.int.test.ts` 회귀로 충분하다).

| 이름 | 파일 | 단언 | 정본 | 기준 트리(구현 전) |
| --- | --- | --- | --- | --- |
| `P-T32_어댑터는 core-svc GET /internal/v1/events/onsale-opens?from&to로 지금 앞뒤 2시간을 ISO로 묻고 내부 토큰을 싣는다` | `services/payment-svc/test/http-core-onsale-calendar.test.ts` | baseUrl `http://core.internal:8080`, `internalToken: 'tok-onsale'`, `fakeClock`, `active(T)` 한 번. fetch 대역에 잡힌 URL은 `http://core.internal:8080/internal/v1/events/onsale-opens`, `from` = `new Date(T - 2h).toISOString()`, `to` = `new Date(T + 2h).toISOString()`, 메서드 GET, 머리 `x-peaket-internal-token` = `tok-onsale`. 토큰 없는(`undefined`) 어댑터와 `internalToken: ''`인 어댑터는 그 머리가 없다 | payment §8, ADR-0476, ADR-0404 | 실패(어댑터 파일·모듈 없음) |
| `P-T32_어댑터는 LARGE·MEDIUM 오픈의 [T−10분, T+60분) 안에서만 활성이고 경계 밖에서는 비활성이다` | 같음 | fetch가 `{ items: [{ eventId, opensAt: ISO(T), scale: 'LARGE' }] }`를 늘 돌려준다(같은 어댑터로 `MEDIUM`도). `active(T − 10분)` 참, `active(T)` 참, `active(T + 60분 − 1)` 참, `active(T − 10분 − 1)` 거짓, `active(T + 60분)` 거짓. 시계가 70분 움직여 가운데 1분 캐시를 넘어 다시 읽혀도 fetch가 같은 일정을 돌려주므로 판정은 같다 | payment §8, POL-028, ADR-0476, ADR-0442 | 실패 |
| `P-T32_어댑터는 SMALL·scale null 오픈에서는 활성으로 보지 않는다` | 같음 | fetch가 `[{ eventId: A, opensAt: ISO(T), scale: 'SMALL' }, { eventId: B, opensAt: ISO(T), scale: null }]`를 돌려줄 때 `active(T)` 거짓. 소형·없음 오픈과 같은 시각의 LARGE 오픈을 함께 두면 참(규모 거르기가 전체를 죽이지 않는다) | payment §8, ADR-0404, ADR-0442 | 실패 |
| `P-T32_어댑터는 200이 아니거나 꼴이 틀린 응답이면 던진다` | 같음 | 503 `{type:'dependency-unavailable'}`은 `'onsale-opens-http-503'`, 400 `{type:'invalid-query'}`는 `'onsale-opens-http-400'`으로 거절한다. JSON 아닌 본문, `{}`(items 없음), `{ items: {} }`, `{ items: [{ eventId: '', opensAt: ISO, scale: 'LARGE' }] }`, `opensAt: '내일 11시'`, 정규식은 맞으나 `Date.parse`가 유한하지 않은 `'2026-13-40T99:99:99Z'`, `Date.parse`는 유한하나 ISO 순간 정규식(Z)이 아닌 `'2026-12-05T11:00:00+09:00'`, `opensAt` 없음, `scale: 'HUGE'`, `scale` 없음, 비객체 항목 `null`·`'x'`, 유효한 첫 항목 뒤 틀린 둘째 항목은 모두 `'onsale-opens-response'`로 거절한다 | payment §8, ADR-0476, core `internal-sale-config.controller.ts` | 실패 |
| `P-T32_어댑터는 성공한 일정을 1분 동안 다시 묻지 않고 1분이 지나거나 시계가 뒤로 가면 다시 묻는다` | 같음 | fetch 호출 수를 센다. `active(T)` 1번, 같은 `active(T)`를 다시 불러도 1번(`nowMs === atMs` 캐시), `active(T + 59_999)`도 1번(캐시로 `nowMs`만 새로 판정해 창 안이면 참), `active(T + 60_000)`은 2번(요청의 from/to도 새 기준 시각 ±2시간), 이어 `active(T + 59_999)`(캐시 atMs보다 과거)는 3번(다시 읽기) | payment §8, ADR-0476 | 실패 |
| `P-T32_어댑터는 읽기 실패를 던지고 다음 부름에서 다시 읽으며 마지막 일정으로 대신하지 않는다` | 같음 | ⑴ 첫 fetch가 503이면 `active(T)`가 `'onsale-opens-http-503'`으로 거절하고, 다음 fetch가 LARGE 일정을 주면 `active(T)`가 참이고 호출 2번이다. ⑵ 앞서 성공(참)한 뒤 1분을 넘겨 다시 읽을 때 fetch가 503(또는 네트워크 예외)이면 `active(T + 60_000)`이 낡은 일정으로 참을 돌려주지 않고 거절하며, 그다음 `active(T + 60_000)`이 다시 fetch해 참이다(호출 수 증가). fetch가 던진 예외는 삼키지 않는다 | payment §8, ADR-0476, `PaymentReconciliation.#onSale` | 실패 |
| `P-T32_운영(PEAKET_ENV=prod)에서 PEAKET_CORE_HTTP_URL이 있으면 온세일 일정 어댑터를 붙여 대사 일을 켠다` | `services/payment-svc/test/relay-app.test.ts` | `fakeClock`을 KST 00:30(대사 시작 창 안)으로 두고 `startedWith({ gateways: { of }, env: { PEAKET_ENV: 'prod', PEAKET_CORE_HTTP_URL: 'http://core.internal:8080', PEAKET_INTERNAL_TOKEN: 'tok-onsale' } })`. 시작 때 fetch 0번, 정비 일 목록에 `payment-reconciliation`이 있고 `{ when: 'daily' }`다. 실제 `o.leaderLoops`를 불러도 fetch 0번(어댑터는 `active()` 때 읽는다). fetch 대역이 `opensAt` = 지금 시각인 `LARGE` 일정을 돌려주면 대사 일 `run()`이 `{ deferred: true }`로 끝나고 결제사 어댑터를 부르지 않았다. fetch는 정확히 1번 `http://core.internal:8080/internal/v1/events/onsale-opens`로 `from` = `now - 2h`, `to` = `now + 2h` ISO, GET, 머리 `x-peaket-internal-token` = `tok-onsale`로 불렸다 | payment §8, ADR-0476 | 실패(기준 트리는 prod에서 옵션이 없으면 주소가 있어도 task 없음) |
| `P-T32_명시 온세일 일정은 운영의 PEAKET_CORE_HTTP_URL 어댑터보다 우선한다` | 같음 | 같은 KST 00:30 `fakeClock`과 prod·`PEAKET_CORE_HTTP_URL`·`PEAKET_INTERNAL_TOKEN` 환경에 명시 `onSaleCalendar: { active: async () => true }`를 함께 준다. fetch 대역은 불리면 던진다. 정비 일 목록에 `payment-reconciliation`이 있고, `o.leaderLoops` 뒤 `run()`이 `{ deferred: true }`로 끝난다. 명시 `active`가 `now`로 1번 불리고 fetch 0번, 결제사 어댑터 0번이다 | payment §8, ADR-0476 | 통과(기준 트리, 회귀 가드) |
| `P-T32_빈 PEAKET_CORE_HTTP_URL은 운영에서 주소 없음과 같이 대사 일을 켜지 않는다` | 같음 | `PEAKET_ENV: 'prod'`, `PEAKET_CORE_HTTP_URL: ''`로 `startedWith`하면 정비 일 목록에 `payment-reconciliation`이 없다. `o.leaderLoops`는 `payment-reconciliation-calendar` 경고를 한 줄 남기고 어댑터를 만들지 않는다(던지지 않는다) | payment §8, ADR-0476 | 통과(기준 트리, 회귀 가드) |
| `P-T32_온세일 일정 원천 주소가 없는 local·ci·demo 환경에서는 일정 없음으로 대사 일을 켠다` | 같음 | `['local','ci','demo']`마다 `PEAKET_CORE_HTTP_URL`이 없는 경우와 `''`인 경우 둘 다 `startedWith({ gateways: { of }, env: { PEAKET_ENV: env, ... } })`에 `payment-reconciliation`이 있고 `{ when: 'daily' }`다. `o.leaderLoops`가 `payment-reconciliation-calendar` 경고를 남기고, KST 00:30에 일 `run()`을 돌리면 `{ runs: [] }`(일정 없음, 결제사 없음)로 끝난다. fetch 대역은 불리면 던지게 두었고 0번 불렸다 | payment §8, ADR-0476 | 통과(기준 트리, 회귀 가드) |
| 기존 `P-T32_리뷰 고침 M10: 운영(PEAKET_ENV=prod)에서 온세일 일정 부품이 없으면 대사 일을 켜지 않는다. 일정을 넘기면 켠다` | 같음 | 그대로: 주소·옵션 없는 prod는 `payment-reconciliation` 없음, 명시 `onSaleCalendar`를 넘기면 있음 | payment §8, ADR-0476 | 통과(기준 트리, 회귀) |
| 기존 `P-T32_결제사 어댑터를 넘기면 대사 일이 더해진다(매일 일, 시간 규칙은 일이 스스로 본다)` | 같음 | 그대로: 결제사 어댑터만 넘기고 env·주소가 없으면(비 prod 기본) `payment-reconciliation`이 있다 | payment §8 | 통과(기준 트리, 회귀) |
| 기존 `P-T32_대형·중형 온세일 윈도우 안이면 미루고 결제사를 부르지 않는다`, `P-T32_온세일 일정을 읽지 못하면 일정 없음으로 보고 경고 뒤 시작한다`와 `payment-reconciliation.test.ts` 나머지 시험 | `services/payment-svc/test/payment-reconciliation.test.ts` | 기존 단언 그대로: 창 안이면 deferred·결제사 호출 0, 달력이 던지면 `calendar` 로그와 함께 `DONE`, 세 단계·지표·보고 등 회귀 | payment §8, §11 P-T32 | 통과(회귀) |

### 8. 명령

```bash
# 구현 담당: package.json에 @peaket/onsale-window를 더한 뒤 잠금 갱신·workspace 링크
corepack pnpm install --lockfile-only
corepack pnpm install --frozen-lockfile
corepack pnpm exec turbo run build --filter=@peaket/payment-svc^...
# 시험 담당·구현 담당
corepack pnpm --filter @peaket/payment-svc test test/http-core-onsale-calendar.test.ts test/relay-app.test.ts test/payment-reconciliation.test.ts
corepack pnpm --filter @peaket/onsale-window test
node --test "deploy/workloads/test/*.test.mjs"
corepack pnpm exec turbo run typecheck --filter=@peaket/payment-svc
corepack pnpm lint
python tools/doc-check/check_all.py
node tools/ci/ledger.mjs --check
```

시험 담당은 기준 트리에서 새 시험을 먼저 돌려 §7의 '기준 트리'대로 어댑터 시험 파일의 모듈 없음 실패와 prod+URL 시험의 task 없음 실패, local·ci·demo·기존 회귀 통과를 확인하고 실패 출력(실패 시험 이름·기대값·실제값)을 `## 실패 확인`에 적는다. 구현 담당은 고친 뒤 위 명령을 모두 돌리고, 합치기 전에는 payment-svc 통합 시험 전체와 이 서비스 원본을 띄우는 ops-svc 통합 시험을 돌린다(CLAUDE.md, Docker 잠금). 문서만 고친 계획 단계에서는 `python tools/doc-check/check_all.py`와 `node tools/ci/ledger.mjs --check`를 돌려 본다.

## 실패 확인

기준 트리(`6cbb992b1`, 제품 코드 변경 없음)에 고친 시험과 계획만 넣고 같은 명령을 다시 돌렸다.

```bash
corepack pnpm --filter @peaket/payment-svc exec vitest run test/http-core-onsale-calendar.test.ts test/relay-app.test.ts test/payment-reconciliation.test.ts
```

결과: 시험 파일 2개 실패·1개 통과(3개), 시험 1개 실패·40개 통과(41개), 종료 코드 1.

- `test/http-core-onsale-calendar.test.ts` (0 test): 파일 묶음 실패 — `Error: Cannot find module '../src/modules/payment/adapters/http-core-onsale-calendar.js' imported from .../services/payment-svc/test/http-core-onsale-calendar.test.ts`. 어댑터 파일이 아직 없다(계획대로). 새 꼴 검사·빈 토큰·같은 시각 캐시 단언은 어댑터가 생긴 뒤 이 파일에서 돌아 실패/통과를 가린다.
- `test/relay-app.test.ts` (10개 중 1개 실패):
  - 실패 `P-T32_운영(PEAKET_ENV=prod)에서 PEAKET_CORE_HTTP_URL이 있으면 온세일 일정 어댑터를 붙여 대사 일을 켠다`: `AssertionError: expected undefined to match object { when: 'daily' }` — 기대 `{ "when": "daily" }`, 실제 `undefined`(relay-app.test.ts:108). 기준 트리는 prod에서 `onSaleCalendar` 옵션이 없으면 `PEAKET_CORE_HTTP_URL`이 있어도 `payment-reconciliation` 정비 일을 등록하지 않는다. 이 단언 앞에서 멈춰 `leaderLoops` 실행·대사 일 `run()`·fetch 왕복 단언은 구현 뒤에 확인된다(대역은 `finally`에서 되돌린다).
  - 통과 9개: 새 `P-T32_명시 온세일 일정은 운영의 PEAKET_CORE_HTTP_URL 어댑터보다 우선한다`, 새 `P-T32_빈 PEAKET_CORE_HTTP_URL은 운영에서 주소 없음과 같이 대사 일을 켜지 않는다`, 확장한 `P-T32_온세일 일정 원천 주소가 없는 local·ci·demo 환경에서는 일정 없음으로 대사 일을 켠다`와 기존 시험 6개(M10 포함). 기준 트리의 prod+빈 주소는 대사 일이 없고, local·ci·demo는 빈 주소에서도 일정 없음으로 돈다.
- `test/payment-reconciliation.test.ts`: 31개 모두 통과(회귀).

`corepack pnpm --filter @peaket/payment-svc exec tsc --noEmit`은 새 어댑터 시험 8행의 `TS2307`(어댑터 모듈 없음) 하나만 냈고 `test/relay-app.test.ts` 형식 검사는 통과했다. 구현 담당은 계획 §8의 build 뒤 typecheck·lint를 돌린다.

## 시험 결과

구현 뒤 같은 명령을 돌렸다(작업 폴더, `2026-12-18T05:12:50+09:00` 시작).

- `corepack pnpm install --lockfile-only` → `services/payment-svc` importer에 `'@peaket/onsale-window'`(`specifier: workspace:*`, `version: link:../../packages/onsale-window`) 세 줄만 늘었다. `corepack pnpm install --frozen-lockfile` → 통과(잠금 최신, workspace 링크는 `packages/onsale-window` Junction).
- `corepack pnpm exec turbo run build --filter=@peaket/payment-svc^...` → 6개 작업 성공(`@peaket/onsale-window`·`@peaket/payment-svc` 포함, payment-svc는 cache miss로 빌드).
- `corepack pnpm --filter @peaket/payment-svc exec vitest run test/http-core-onsale-calendar.test.ts test/relay-app.test.ts test/payment-reconciliation.test.ts` → 시험 파일 3개 통과, 시험 47개 통과(어댑터 6, 릴레이 10, 대사 31).
- `corepack pnpm --filter @peaket/payment-svc test` → 기본 병렬 실행은 정산 시험 9개 파일이 5~10초 시간 초과로 실패(8 실패·3891 통과·2 건너뜀, 테스트 3901개)했다. 시간 초과한 9개 파일만 따로 돌리면 131개 모두 통과(26.32초)했다. 전체를 `corepack pnpm --filter @peaket/payment-svc exec vitest run --maxWorkers=4`로 다시 돌리면 시험 파일 110개·시험 3901개 모두 통과(505.05초). 시간 초과는 이 환경의 병렬 부하에서 나는 정산 시험 쪽이며 이 묶음이 건드린 파일과 무관하다.
- `corepack pnpm --filter @peaket/onsale-window test` → 시험 파일 1개·시험 7개 통과.
- `node --test "deploy/workloads/test/*.test.mjs"` → 시험 75개 통과.
- `corepack pnpm exec turbo run typecheck --filter=@peaket/payment-svc` → 11개 작업 성공.
- `corepack pnpm lint` → 통과(출력 없음, 종료 코드 0).
- `python tools/doc-check/check_all.py` → 오류 0·경고 20, 통과(이 계획 수정 뒤 재확인).
- `node tools/ci/ledger.mjs --check` → 종료 코드 1: `docs/review/ledger/payment.md: 다시 쓴다`. 시험 단계에서 새 `P-T32_` 시험 파일이 더해져 생성 장부의 P-T32 근거 줄이 바뀐 것이며(계획 단계의 `docs/features/payment.md` 고침 탓이 아니다), 이 묶음의 구현 파일·계획 외 문서는 건드리지 않는다(항목 4480개, 빈칸 326, ID만 959, 미검증 17). 기록 담당이 `node tools/ci/ledger.mjs`로 생성 장부를 갱신한다.
- 통합 시험(계획 §8의 payment-svc 통합 시험 전체와 payment-svc 원본을 띄우는 ops-svc 통합 시험): 이 환경에 Docker 엔진·CLI가 없다(`docker` 명령 없음, `C:\Program Files\Docker\Docker\resources\bin` 없음). Docker 잠금을 잡지 않았고 통합 시험은 돌리지 못했다(합치기 전 남은 확인).

## 리뷰

### 시험 리뷰

담당 `daily-recon-prod-1218-review`, 2026-12-18, 대상 `71250c6f3..1b71d6576`(기준 `5ed4308e4`). 계획·ADR-0476·정본 payment §8·구매 선례 `http-core-onsale-opens`·core-svc 컨트롤러와 시험 커밋의 변경(새 어댑터 시험, `relay-app.test.ts` 추가 23줄, 이 계획의 `## 실패 확인`·담당 표)을 대조했다.

**판정: 고침 필요 3(RV-01~RV-03). 아직 시험을 고정하지 않는다.** 어댑터 시험 여섯은 요청·머리·경계·소형/없음·꼴·캐시·실패 전파를 실제 `createExternalHttpClient`에 fetch 대역과 `fakeClock`을 꽂아 촘촘히 겨눈다. 다만 릴레이 시험은 `startOutboxRelayProcess` 대역 때문에 `leaderLoops`를 한 번도 부르지 않아 어댑터 조립 자체를 보지 못하고(RV-01), 빈 주소·빈 토큰(RV-02)과 `opensAt` 정규식 엄격성(RV-03)에 틈이 있다.

#### 고침 필요

| ID | 정도 | 무엇이 문제인가 | 고칠 것 |
| --- | --- | --- | --- |
| RV-01 | 중간 | **릴레이 시험이 어댑터를 실제로 붙이는지 보지 못한다.** `relay-app.test.ts` 8~11행이 `startOutboxRelayProcess`를 `{}`를 돌려주는 대역으로 바꾸므로 `startPaymentRelay`가 넘긴 `leaderLoops`가 어떤 시험에서도 실행되지 않는다. 새 `P-T32_운영(PEAKET_ENV=prod)에서 PEAKET_CORE_HTTP_URL이 있으면 온세일 일정 어댑터를 붙여 대사 일을 켠다`(57~71행)는 정비 일 목록에 `payment-reconciliation`이 있는지만 보고, `fetchSpy` 단언 역시 어댑터가 만들어지지 않으니 저절로 통과한다. 그래서 운영에서 task만 켜고 `calendar: o.onSaleCalendar ?? NO_ONSALE_CALENDAR`를 그대로 두거나, `PEAKET_INTERNAL_TOKEN`을 어댑터에 넘기지 않거나, 같은 시험에 `PEAKET_CORE_HTTP_URL`까지 줄 때 명시 `onSaleCalendar`보다 주소를 앞세우는 틀린 구현이 39개 시험을 모두 통과한다. 그러면 운영 대사가 대형·중형 온세일 창(POL-028)에서 막히지 않는다는 이 묶음의 핵심이 시험으로 지켜지지 않는다 | `Fix-By: test·plan`. 릴레이 시험이 `leaderLoops`를 실제로 불러 `PaymentReconciliation`을 만들게 하고, 대사 일 `run()`을 한 번 돌려 어댑터의 왕복을 보게 한다. 예: 시계를 대사 시작 창 안이자 온세일 창 안(예 KST 00:30, `fakeClock`)으로 두고, `globalThis.fetch` 대역이 지금 시각을 `opensAt`으로 하는 `LARGE` 항목을 주면 `run()`이 `{ deferred: true }`로 끝나고(저장소를 건드리지 않는다) fetch가 정확히 한 번 `http://core-svc:8080/internal/v1/events/onsale-opens?from=<now-2h>&to=<now+2h>`와 `x-peaket-internal-token`(env `PEAKET_INTERNAL_TOKEN`)으로 불렸는지 본다. 같은 자리에서 `PEAKET_CORE_HTTP_URL`과 명시 `onSaleCalendar`를 함께 주면 명시 달력의 `active`가 불리고 fetch는 0번인지도 본다. 어댑터를 만들기 전에는 fetch 0번이라는 단언도 `leaderLoops` 뒤로 옮긴다. 계획 §7 표의 해당 행 단언도 함께 맞춘다 |
| RV-02 | 낮음 | **빈 문자열 환경 값의 처리를 보지 않는다.** 계획 §5.2는 `PEAKET_CORE_HTTP_URL`이 "비어 있지 않으면" 어댑터를 만들고 `calendarMissingInProd = o.onSaleCalendar === undefined && !coreHttpUrl && peaketEnv === 'prod'`로 정한다. 시험은 주소가 없는 경우와 비어 있지 않은 경우만 보므로, `coreHttpUrl !== undefined`나 `=== undefined`로 판정하는 틀린 구현이 모든 시험을 통과한다. 그 구현은 prod에서 `PEAKET_CORE_HTTP_URL: ''`일 때 대사를 켜고(어댑터를 만들면 `baseUrl이 URL이 아니다`로 실패한다), 어댑터 `internalToken: ''`일 때 빈 `x-peaket-internal-token` 머리를 싣는 틀린 구현도 §7 첫 시험(토큰 없음은 undefined만 본다)을 통과한다 | `Fix-By: test·plan`. 릴레이 시험에 prod + `PEAKET_CORE_HTTP_URL: ''`은 주소 없음과 같이 `payment-reconciliation`이 없고, local·ci·demo + `''`은 일정 없음으로 task가 있는 경우를 더한다. 어댑터 첫 시험에 `internalToken: ''`인 어댑터가 머리를 싣지 않는지 더한다. 계획 §7 표의 두 행에도 적는다 |
| RV-03 | 낮음 | **응답 꼴 검사의 정규식 엄격성과 항목별 검사를 구분하지 못한다.** `P-T32_어댑터는 200이 아니거나 꼴이 틀린 응답이면 던진다`(116~135행)의 잘못된 `opensAt`은 `'내일 11시'` 하나인데 이 값은 ISO 정규식과 `Date.parse` 유한 검사 둘 다 실패한다. 그래서 정규식을 빼고 `Number.isFinite(Date.parse(r.opensAt))`만 보는 틀린 구현이 통과한다(`'2026-12-05T11:00:00+09:00'` 같은 ISO가 아닌 유한 시각을 받는다). 잘못된 본문도 모두 항목 하나짜리라, 첫 항목만 검사하고 뒤 항목을 믿는 구현이나 `items: [null]`·비객체 항목을 거르지 않는 구현도 걸리지 않는다 | `Fix-By: test·plan`. 같은 시험의 잘못된 본문에 정규식은 맞고 `Date.parse`가 유한하지 않은 값(예 `'2026-13-40T99:99:99Z'`), 정규식은 틀리지만 `Date.parse`는 유한한 값(예 `'2026-12-05T11:00:00+09:00'`), 유효한 첫 항목 뒤 틀린 둘째 항목, 비객체 항목(`null` 또는 `'x'`)을 더해 모두 `'onsale-opens-response'`로 거절하는지 본다. 계획 §7 표의 해당 행 단언도 함께 맞춘다 |

#### 확인했으나 문제 없음

- **바뀐 파일·꼬리말**: 시험 커밋 `1b71d6576`은 `services/payment-svc/test/http-core-onsale-calendar.test.ts`, `services/payment-svc/test/relay-app.test.ts`, 이 계획 파일(`## 실패 확인`과 담당 표 test 줄)만 바꿨다. 제품 코드·다른 시험은 그대로이고 기존 `relay-app.test.ts` 시험 여섯의 이름·단언은 약해지지 않았다. 꼬리말은 `Role: test`·`Agent-Session: daily-recon-prod-1218-test`·`Agent-Model: deepseek-v4.1-flash`·`Batch: FIX-daily-reconciliation-prod-2026-12-18`로 맞다.
- **이름·계획 표**: 새 시험 여덟(어댑터 여섯, 릴레이 둘)의 이름은 모두 `P-T32_`로 시작하고 계획 §7 표의 이름과 글자까지 같다. `payment-reconciliation.test.ts` 회귀 포함 표의 '기준 트리' 칸과 통과/실패 기록도 맞다.
- **기준 트리 실패(재현)**: 이 작업 폴더에서 `corepack pnpm --filter @peaket/payment-svc exec vitest run test/http-core-onsale-calendar.test.ts test/relay-app.test.ts test/payment-reconciliation.test.ts`를 돌려 `http-core-onsale-calendar.test.ts`의 모듈 없음, `relay-app.test.ts` 새 prod+URL 시험 1개 실패(`expected undefined to match object { when: 'daily' }`, 66행), 나머지 38개 통과(시험 파일 2 실패·1 통과, 시험 1 실패·38 통과, 39개)를 확인했다. 기록과 같다.
- **어댑터 시험의 틀린 구현 차단**: ⑴ 요청 시험(64~80행)은 `http://core.internal:8080/internal/v1/events/onsale-opens`·`from`/`to`=`now ∓ 2h` ISO·GET·토큰 머리 있음/없음(undefined)을 본다. ⑵ 경계 시험(82~91행)은 LARGE·MEDIUM 각각 `T−10분` 포함·`T+60분−1ms` 포함·`T−10분−1ms` 제외·`T+60분` 제외를 본다. ⑶ 소형/없음 시험(93~114행)은 SMALL·null이 거짓이고 섞인 LARGE가 참인지 본다. ⑷ 꼴 시험(116~135행)은 503·400 오류 메시지, JSON 아님, `{}`, `{items:{}}`, 빈 eventId, 잘못된 opensAt, 없는 opensAt, 모르는 scale, 없는 scale을 본다. ⑸ 캐시 시험(137~157행)은 fetch 호출 수로 `T`·`T+59_999` 캐시 1회, `T+60_000` 재요청 2회와 새 기준 ±2h, `T+59_999`로 뒤로 간 시계 재요청 3회를 본다. ⑹ 실패 시험(159~210행)은 첫 503 뒤 재부름 성공, 성공 뒤 503·네트워크 예외에서 낡은 일정으로 참을 돌려주지 않고 던진 뒤 다시 읽기, 다시 읽기 시작 때 캐시를 비워 이전 캐시 시각 안으로 돌아가도 재요청, 예외 그대로 전파를 본다. `active`가 실패를 삼키고 거짓을 돌려주거나, 실패를 캐시하거나, 낡은 일정으로 대신하거나, 1분 캐시를 안 쓰거나 매번 다시 읽거나, 시계가 뒤로 가도 안 읽는 구현은 실패한다. `#onSale`의 예외 처리 회귀는 기존 `payment-reconciliation.test.ts` 31개(모두 통과)와 계획 §7이 대조한다.
- **대역 꼴**: 어댑터 시험의 `capturingFetch`는 `createExternalHttpClient`가 넘기는 URL 객체를 `String`으로, `Headers`를 정규화해 기록하고 `new Response`로 실제 응답을 준다. 구매 `http-core-onsale-opens.test.ts`와 같은 꼴이고 `fakeClock`·`fetchImpl` 주입도 설계 §5.1과 맞는다.
- **남는 관찰(고정을 막지 않음)**: 캐시 시각과 같은 `nowMs`(`nowMs2 === atMs`)에서 캐시를 재사용하는지(`>=` 대 `>`)는 시험이 직접 보지 않는다. RV-01~RV-03을 고치는 김에 `active(T)`를 같은 시각으로 두 번 불러 호출 수가 1인지 한 줄 더하면 경계가 닫힌다. 릴레이 경고 문구 두 개의 새 문구도 시험이 단언하지 않지만 계획 §7의 단언 목록에는 없다.

#### 다시 보기(2026-12-18, 041f498b4)

담당 `daily-recon-prod-1218-review`, 대상 `6cbb992b1..041f498b4`(RV-01~RV-03 반영). 바뀐 파일은 이 계획 파일과 `services/payment-svc/test/relay-app.test.ts`·`services/payment-svc/test/http-core-onsale-calendar.test.ts`뿐이고 제품 코드는 그대로다. 꼬리말은 `Role: review-fix`·`Fix-By: test`·`Finding: RV-01`~`RV-03`·`Agent-Session: daily-recon-prod-1218-test`·`Agent-Model: deepseek-v4.1-flash`·`Batch: FIX-daily-reconciliation-prod-2026-12-18`로 맞다. 기존 시험의 이름·단언은 그대로고 새 시험 둘과 기존 시험 확장만 했다.

| ID | 지적 | 닫힘 확인 | 상태 |
| --- | --- | --- | --- |
| RV-01 | 릴레이 시험이 `leaderLoops`를 부르지 않아 어댑터 조립을 보지 못함 | `P-T32_운영(PEAKET_ENV=prod)에서 PEAKET_CORE_HTTP_URL이 있으면 온세일 일정 어댑터를 붙여 대사 일을 켠다`가 이제 `runLeaderLoops`로 실제 `o.leaderLoops`를 불러(가짜 `PlatformLogger`·레지스트리·시계) `PaymentReconciliation`을 만들고, KST 00:30 `fakeClock`·`globalThis.fetch` 대역(`opensAt`=지금인 LARGE)으로 대사 일 `run()`을 돌려 `{ deferred: true }`와 결제사 호출 0을 본다. 시작 때와 `leaderLoops` 직후 fetch 0, `run()` 뒤 fetch 1회의 URL(`http://core.internal:8080/internal/v1/events/onsale-opens`), `from`/`to`=now±2h ISO, GET, env `PEAKET_INTERNAL_TOKEN`이 실린 `x-peaket-internal-token` 머리를 단언한다. 새 `P-T32_명시 온세일 일정은 운영의 PEAKET_CORE_HTTP_URL 어댑터보다 우선한다`는 env 주소·토큰과 명시 `onSaleCalendar`를 함께 주고 명시 `active`가 `now`로 1번 불리며 fetch·결제사 0번임을 본다. 어댑터만 남기고 `NO_ONSALE_CALENDAR`를 쓰거나 토큰을 빠뜨리거나 우선순위를 뒤집는 틀린 구현은 이제 실패한다 | 닫힘 |
| RV-02 | 빈 `PEAKET_CORE_HTTP_URL`·빈 `internalToken`을 보지 않음 | 새 `P-T32_빈 PEAKET_CORE_HTTP_URL은 운영에서 주소 없음과 같이 대사 일을 켜지 않는다`가 prod+`''`에서 `payment-reconciliation`이 없고 `leaderLoops`가 경고(`payment-reconciliation-calendar`)를 남기며 던지지 않는지 본다. 확장한 local·ci·demo 시험이 `PEAKET_CORE_HTTP_URL` 없음과 `''`를 각각 돌려 task 존재·경고·KST 00:30 `run()`=`{ runs: [] }`·fetch 0을 본다. 어댑터 첫 시험은 `internalToken: ''` 어댑터에 `x-peaket-internal-token` 머리가 없음을 더했다. `!== undefined`로 판정하는 틀린 구현은 prod+빈 주소에서 task를 켜거나 어댑터 생성에서 `baseUrl` 오류·빈 머리로 실패한다 | 닫힘 |
| RV-03 | `opensAt` 정규식과 유한 파싱을 구분하지 못하고 항목별·비객체 검사가 없음 | 꼴 시험의 잘못된 본문에 정규식은 맞고 `Date.parse`가 유한하지 않은 `'2026-13-40T99:99:99Z'`, `Date.parse`는 유한하나 ISO 순간 정규식이 아닌 `'2026-12-05T11:00:00+09:00'`, 비객체 항목 `null`·`'x'`, 유효한 첫 항목 뒤 틀린 둘째 항목을 더해 모두 `'onsale-opens-response'`로 거절하는지 본다. 같은 시각 캐시 재사용(`active(T)` 두 번에 호출 수 1)도 캐시 시험에 더했다. 정규식을 빼거나 첫 항목만 보거나 비객체 항목을 거르지 않는 틀린 구현이 걸린다 | 닫힘 |

- **기준 트리 실패(재현)**: 이 작업 폴더에서 `corepack pnpm --filter @peaket/payment-svc exec vitest run test/http-core-onsale-calendar.test.ts test/relay-app.test.ts test/payment-reconciliation.test.ts`를 다시 돌려 시험 파일 2 실패·1 통과, 시험 1 실패·40 통과(41개)와 실패 까닭(어댑터 시험 0개·모듈 없음, `relay-app.test.ts` prod+URL 시험 1개가 108행 `expected undefined to match object { when: 'daily' }`)을 확인했다. 기록과 같다. `corepack pnpm --filter @peaket/payment-svc exec tsc --noEmit`은 새 어댑터 시험 8행의 `TS2307` 하나만 냈다(기록과 같다).
- **부수 효과·결정성**: 새 시험의 `globalThis.fetch` 대역은 모두 `vi.stubGlobal` 뒤 `try`/`finally`의 `vi.unstubAllGlobals()`로 되돌리고, 실제 네트워크를 부르지 않으며 `fakeClock`·고정 ISO 시각·고정 응답만 쓴다. `runLeaderLoops`의 `LeaderLoopContext` 꼴은 `packages/platform/src/relay-process.ts`의 `leader·registry·logger·clock`과 맞고, `PaymentReconciliation`은 매번 새 레지스트리로 만든다. 늘어난 시험 둘(relay 8→10개)과 계획 §7 표·실패 확인 수(39→41개 중 1실패·40통과)도 서로 맞는다.

**판정: 통과. RV-01~RV-03이 닫혔다. 시험을 고정한다(고정 커밋 041f498b4).**

### 구현 리뷰

담당 `daily-recon-prod-1218-implreview`, 2026-12-18, 대상 `8b0bb4eed..3e360ef4a`(고정 시험 `041f498b4`, 계획 `71250c6f3`, 기준 `5ed4308e4`). 구현 커밋이 바꾼 파일 다섯(새 어댑터, `relay-app.ts`, `package.json`, `pnpm-lock.yaml`, 이 계획의 `## 시험 결과`·담당 표)을 계획 §5.1~5.4, 고정 시험, 구매 선례 `HttpCoreOnsaleOpens`·`CachedOnsaleCalendar`, 공용 `createExternalHttpClient`·`@peaket/onsale-window`, core-svc `onsale-opens` 컨트롤러, 공용 차트 `peaket.commonEnv`·`outbox-relay.yaml`, 메시 `port-allow.yaml`, `tools/ci/promote-plan.mjs`, 계획 커밋이 바꾼 정본·ADR·배포 값과 대조했다. 시험 파일은 구현 커밋이 건드리지 않았다.

**판정: 통과. 고침 필요 없음.**

#### 확인했으나 문제 없음

- **어댑터(§5.1)**: `CORE_ONSALE_OPENS_TIMEOUT_MS = 2_000`·`ONSALE_CALENDAR_REFRESH_MS = 60_000`·`ONSALE_CALENDAR_RANGE_MS = 2시간` 기본 상수와 선택 칸(`internalToken`·`clock`·`fetchImpl`·`refreshMs`·`rangeMs`·`timeoutCapMs`)이 계획과 같다. 생성자는 `createExternalHttpClient({ provider: 'core-svc', baseUrl, timeoutCapMs, …(clock), …(fetch) })`만 만들고 요청하지 않는다. `active(nowMs)`는 성공한 일정만 `{ opens, atMs: nowMs }`로 기억하고 `nowMs >= atMs && nowMs - atMs < refreshMs`(같은 ms 포함) 안에는 원천을 다시 부르지 않으며 캐시한 일정으로 새 `nowMs`를 판정한다. 1분이 지나거나 시계가 뒤로 가면 `#cached`를 먼저 비운 뒤 `nowMs ± 2시간` ISO를 `from`·`to`로, 경로 `/internal/v1/events/onsale-opens`, GET, `internalToken`이 참일 때만 `x-peaket-internal-token` 머리, 요청마다 `timeoutCapMs`로 부른다(빈 토큰은 머리 없음). 비 2xx는 `onsale-opens-http-<status>`, `res.json()` 실패·꼴 위반은 `onsale-opens-response`로 던지고 연결 실패·시간 초과 예외는 잡지 않는다. 꼴 검사는 `items` 배열, 비객체 항목 거절, 빈 문자열 아닌 `eventId`, ISO 순간 정규식과 유한 `Date.parse`, `scale`의 null 또는 LARGE·MEDIUM·SMALL 허용이며 모든 항목을 검사한 뒤에만 캐시한다. 실패하면 캐시가 비어 있어 낡은 일정으로 대신 답하지 않고 다음 `active()`가 바로 다시 읽는다. 창 판정은 공용 `onsaleWindowAt(opens, nowMs)`를 `exceptEventId` 없이 그대로 써서 대형·중형의 [오픈−10분, 오픈+60분)만 참이고 소형·null·빈 목록은 거짓이다.
- **조립(§5.2)**: `const env = o.env ?? process.env` 하나로 `PEAKET_ENV`·`PEAKET_CORE_HTTP_URL`·`PEAKET_INTERNAL_TOKEN`을 읽는다. `PaymentRelayOptions.onSaleCalendar` 주석은 새 동작(명시 옵션 우선, 주소 있을 때 어댑터, 주소 없으면 prod 대사 미등록·그 밖의 환경 일정 없음)을 맞게 적는다. prod에서 옵션도 주소도 없으면(빈 문자열 포함, `!coreHttpUrl`) `calendarMissingInProd`가 참이라 `payment-reconciliation` 정비 일이 등록되지 않고 `payment-reconciliation-calendar` 경고 한 줄(새 문구)을 남긴다. local·ci·demo에서 주소가 없으면 task는 켜지고 `NO_ONSALE_CALENDAR`·같은 종류의 경고 한 줄로 돈다. 명시 `onSaleCalendar`는 `??`로 환경 주소보다 앞서고, 어댑터는 `leaderLoops` 안에서 게이트웨이가 있고 대사 일을 켤 때 명시 옵션이 없을 때만 만들며 `PaymentReconciliation`에 실제 달력을 넘긴다. 시작 때 어댑터를 만들지 않고 생성자도 요청하지 않는다. `relay.ts`·`startOutboxRelayProcess`에 넘기는 `env`·다른 정비 일·DB 역할·목록 순서는 그대로라 그 밖의 동작 변경이 없다. `relay.ts`는 `env`를 넘기지 않으므로 `process.env` 기본이 그대로 읽힌다.
- **의존성·빌드·시험**: `services/payment-svc/package.json`은 `dependencies` 알파벳 자리에 `"@peaket/onsale-window": "workspace:*"` 한 줄만 더했고 `pnpm-lock.yaml`은 `services/payment-svc` importer에 세 줄만 늘었다. workspace 링크(`services/payment-svc/node_modules/@peaket/onsale-window` Junction)와 빌드 출력(`packages/onsale-window/dist/index.js`, `services/payment-svc/dist/…/http-core-onsale-calendar.js`)이 있다. 내가 다시 돌린 읽기 검사: `corepack pnpm --filter @peaket/payment-svc exec vitest run test/http-core-onsale-calendar.test.ts test/relay-app.test.ts test/payment-reconciliation.test.ts` → 3파일·47개 통과(어댑터 6, 릴레이 10, 대사 31), `corepack pnpm --filter @peaket/onsale-window test` → 7개 통과, `node --test "deploy/workloads/test/*.test.mjs"` → 75개 통과, `corepack pnpm exec turbo run typecheck --filter=@peaket/payment-svc` → 11개 작업 성공(캐시), `corepack pnpm lint` → 통과, `python tools/doc-check/check_all.py` → 오류 0·경고 20 통과. `## 시험 결과`의 잠금·빌드·47개·7개·75개·typecheck·lint·doc-check 수치와 맞는다. 전체 단위 시험 3901개(`--maxWorkers=4`)는 다시 돌리지 않았고, 통합 시험은 Docker가 없어 돌리지 못한 기록 그대로 합치기 전 남은 확인이다.
- **정본·ADR·배포 값**: 계획 커밋 `71250c6f3`의 `docs/features/payment.md` §8 시간 규칙, ADR-0476 결정 1~6·결과, ADR-0404 상태 줄 보충, ADR-0285 payment-svc→core-svc 행 보충은 구현과 맞다. 2시간 범위·1분 갱신·2초 한도, 성공 일정만 기억·실패 시 던지고 다음 부름에 바로 다시 읽기(마지막 일정 대체 없음), `calendarUnavailable` 경고와 일정 없음 처리, 명시 옵션 우선·prod 주소 없음 대사 미등록·그 밖의 환경 경고, 창 경계와 규모 규칙이 코드·시험과 어긋나지 않는다. `deploy/workloads/payment-svc/values.yaml` 최상위 `env.PEAKET_CORE_HTTP_URL: http://core-svc:8080`은 공용 차트 `_helpers.tpl`의 `peaket.commonEnv`로 서비스 컨테이너와 `outbox-relay.yaml` 릴레이 컨테이너에 함께 실리고, `secretEnvFrom: payment-svc-secrets`가 릴레이 `envFrom`에도 붙는다. `service.env`와 이름이 겹치지 않으며 배포 값 시험 75개가 통과한다. 메시 `deploy/platform/mesh/port-allow.yaml` 132행 core-svc REST callers에 payment-svc가 이미 있다. `deploy/envs/prod`는 README만 있고 `tools/ci/promote-plan.mjs`가 새 환경 값 파일에 배치 값·`PEAKET_ENV`만 만들므로, 출시 때 운영 값 파일에 `PEAKET_CORE_HTTP_URL`과 `outboxRelay.enabled`를 넣어야 한다는 ADR-0476 결정 6·결과의 남은 몫 서술도 원천과 맞다.
- **장부(기록 담당 후속, 구현 결함 아님)**: `node tools/ci/ledger.mjs --check`는 종료 코드 1로 `docs/review/ledger/payment.md: 다시 쓴다`를 내고 수치(항목 4480·빈칸 326·ID만 959·미검증 17)도 기록과 같다. 생성 결과를 파일을 쓰지 않고 메모리에서 대조하면 차이는 P-T32 행의 근거(시험 파일 목록) 한 줄뿐이다 — 새 시험 파일 `services/payment-svc/test/http-core-onsale-calendar.test.ts`가 두 번째 근거 파일로 들어온다. 상태는 `자동 시험` 그대로이고 항목·빈칸·ID만·미검증 수는 바뀌지 않으며 새 경고도 없다. 새 시험 13개의 이름은 모두 `P-T32_`로 시작하고 동그라미 세부 번호가 없어 `docs/features/payment.md` §11 P-T32 행(세부 번호 없음)을 고칠 필요가 없다. 장부는 생성 파일이므로 기록 담당이 `node tools/ci/ledger.mjs`로 다시 만들어 커밋하면 된다. 참고로 `## 시험 결과`는 어긋남의 시점을 계획 단계 `docs/features/payment.md` 고침으로 적었으나 실제 생성 차이는 시험 커밋에서 생긴 새 시험 파일 근거 한 줄이고, 구현 단계와 무관하다는 결론은 그대로다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | daily-recon-prod-1218-plan | deepseek-v4.1-flash | 2026-12-18T04:15+09:00 | 2026-12-18T04:55+09:00 |
| test | daily-recon-prod-1218-test | deepseek-v4.1-flash | 2026-12-18T04:40+09:00 | 2026-12-18T04:45+09:00 |
| review | daily-recon-prod-1218-review | deepseek-v4.1-flash | 2026-12-18T04:46+09:00 | 2026-12-18T04:56+09:00 |
| test | daily-recon-prod-1218-test | deepseek-v4.1-flash | 2026-12-18T04:58+09:00 | 2026-12-18T05:04+09:00 |
| review | daily-recon-prod-1218-review | deepseek-v4.1-flash | 2026-12-18T05:07+09:00 | 2026-12-18T05:11+09:00 |
| impl | daily-recon-prod-1218-impl | deepseek-v4.1-flash | 2026-12-18T05:12:50+09:00 | 2026-12-18T05:35:00+09:00 |
| review | daily-recon-prod-1218-implreview | deepseek-v4.1-flash | 2026-12-18T05:41+09:00 | 2026-12-18T05:53+09:00 |
