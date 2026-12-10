# 작업 계획: F-07-15-defer(온세일 미룸을 관제 진행률·SCR-047에 싣기, GAT-130·GAT-120 남은 T2를 kind 실서버로 확인)

- **무엇**: 기능 F-07-15(`docs/BUILD_ORDER.md` '기능 단위 계획' 표 F-07-15 행, B등급, 단계 칸 GAT-130·GAT-120)의 목표 안 남은 몫을 닫는 묶음이다. ⑴ GAT-120 꼬리 'T1·T2 — 온세일 미룸을 관제 진행률 계약·SCR-047에 싣기(R-T53)'의 계약·서버·화면, ⑵ GAT-130 꼬리 'T2 — SCR-043·060·047을 kind 실서버로 확인'을 ⑴과 같은 kind 확인에서 함께 본다. 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다.
- **작업 자리**: 워크트리 `D:/ticketpass-lane-cs-c`, 가지 `claude/lane-cs-c`, 기준 `origin/develop` `a12de6806`(2026-12-08). 이 계획 커밋은 이 파일과 정본 빈칸 셋(아래 §3.4)만 바꾼다.
- **등급·차례**: B등급(돈의 상태·계산을 바꾸지 않고, 이미 있는 미룸 기록을 읽어 보이기만 한다). 차례는 **계획 → 시험 → 시험 리뷰(새 세션) → 시험 고정 → 구현 → kind 브라우저 확인 → 기록**이다(ADR-0372). `Batch-Order: test-first`, `Batch-Grade`는 달지 않는다. 구현 리뷰는 두지 않는다.
- **정본**: `docs/features/transfer-refund.md` §5 '나눠 실행'의 '온세일 윈도우 미루기'(이 커밋이 끝 문단 '관제 진행률에 싣기'를 채움)·§11 R-T53(⑪~⑬을 더함)·§13 운영 확인, `docs/design/d5-screen-blueprint.md` §7.8 SCR-047(상태 표 '온세일 미룸' 행·진행률 문단), `docs/features/settlement.md` §7 '청구·회수·손실의 수동 전이', ADR-0404(결정 4·6·7), ADR-0442, ADR-0418(결정 8), `docs/planning/05-portfolio-scope.md` §1·§7 '완료로 바꾸는 법', POL-028. 값(창 길이·상한)은 정본에만 있고 여기 옮기지 않는다.
- **지시서**: `node tools/ci/brief.mjs --batch F-07-15`(장부 범위 `-`). 새 판정 항목은 R-T53 ⑪~⑬이다(R-T53은 F-07-8 행의 장부 범위에 있다. §기록과 다음 참고).

## 0. 남은 몫 판정

### 0.1 GAT-130 꼬리(미수금 수동 전이·SCR-043·060·047)

| 몫 | 정본·기록 | 판정 |
| --- | --- | --- |
| 청구·회수·손실 수동 전이(서버·API·감사) | settlement §7 '청구·회수·손실의 수동 전이', 계획 `F-07-15.md` I-01, 2026-11-27 PostgreSQL 통합(payment `receivable.int.test.ts` 3/3) | **T1 끝.** 기능 행과 정본이 이 전이에 화면을 약속하지 않았다. 05-portfolio-scope §7 '완료로 바꾸는 법'은 "약속이 없는 서버 몫은 T1 통합 시험으로 끝난다"고 한다. 그래서 수동 전이에 남은 T2는 없다 |
| SCR-049 미수금 표의 수동 전이 단추 | settlement §7 끝 "이 기능은 SCR-049 화면 단추를 만들지 않는다(다음 화면 묶음)", d5 §7.10 ⑤는 표(원인·남은 금액·단계)만 있고 단추·문구·확인 대화상자 정의가 없다. BUILD_ORDER에 '다음 화면 묶음' 행이 없다 | **이 묶음 밖(열린 질문 Q-1).** 화면 정의가 정본에 없어 계획이 지어낼 수 없다. 만들지 정하는 것은 감독·소유자 몫이다 |
| T1 — 취소 상세 흔들림·499bp | GAT-130-t1(R-929) | 끝(2026-12-06) |
| T2 — SCR-043·060·047 kind 실서버 확인 | GAT-130 줄 꼬리, 2026-11-27 확인은 브라우저 안 가짜 API | **이 묶음 §4에서 한다.** ⑴의 SCR-047 미룸 표시와 같은 kind 실행에서 본다(이미지 다시 빌드·시드 되돌리기를 한 번만 하려고) |
| T4 — 실제 송금(지급대행·정산 계좌·KYC) | GAT-130 줄 꼬리 | 목표 밖. 하지 않는다 |

### 0.2 GAT-120 꼬리(온세일 미룸 진행률, R-T53)

- **지금 코드(기준 트리 `a12de6806`, 코드 읽기)**: purchase-svc는 미룸을 요청 행 두 칸(`onsale_deferred_since`·`onsale_deferred_until`, purchase 0047)과 요청 값 `onsaleDeferral`에 남긴다(`event-refund-service.ts` `#deferredForOnsale`). 그러나 `GetEventRefundJob` 답(`event-refund.grpc.ts`)·`refund.proto` `GetEventRefundJobResponse`·ops `GrpcEventRefunds.job`·ops 관제 상세 `progress`·openapi `EventCancellationRequest.progress`·SCR-047 어디에도 미룸이 없다. ADR-0404 결정 6이 이 몫을 F-07-15로 넘겼다.
- **기록이 남아 있어도 '지금 미루는 중'이 아닐 때가 있다**: ① 70분 상한에 닿으면 기록을 지우지 않은 채 보낸다(ADR-0404 결정 4) ② 다시 볼 시각이 지난 뒤 다음 틱 전까지 기록이 남는다 ③ 미룬 채 수동 일시정지하면 기록이 남는다. 그래서 날것 두 칸을 그대로 내보내면 화면이 거짓 배너를 보인다. **보일지는 purchase-svc가 정한다**(규칙의 주인, 서버 시계): 요청이 `RUNNING`·`REFUND_WINDOW`이고 `untilMs > 지금`일 때만 싣는다. 이 규칙을 정본 §5 끝 '관제 진행률에 싣기'에 이 커밋이 적었다.
- **진행률 JSONB에 넣지 않는다**: ADR-0404 '다른 선택지'대로 진행률은 통째로 다시 쓰므로, 미룸은 요청 칸에서 읽어 답에만 붙인다. `EventRefundProgress` 타입에 칸을 더하지 않는다.
- **미리보기 '예상 소요 옆 설명'**(d5 §7.8 ③ "온세일 윈도우 동안 새 묶음 미룸 반영"): 지금 예상 시간은 결제사별 처리 속도만 쓰고 미룸을 계산하지 않는다. 문구대로 '반영'하려면 미리보기가 달력을 읽어야 하고, 문구만 그리면 사실과 다르다. **이 묶음 밖(열린 질문 Q-2).**

## 1. 수용 기준

| # | 수용 기준 | 정본 | 시험 |
| --- | --- | --- | --- |
| AC-01 | 창 안에서 미룬 `RUNNING` 요청의 `GetEventRefundJob` 답에 `onsale_deferred_since`·`onsale_deferred_until`이 저장한 미룸과 같은 시각으로 실리고, 계약 설명자로 직렬화해도 남는다 | transfer-refund §5 '관제 진행률에 싣기', R-T53 ⑪ | R-T53 ⑪ |
| AC-02 | 다시 볼 시각 −1ms에는 싣고 그 시각부터는 싣지 않는다. 70분 상한에 닿아 기록이 남은 채 보내는 동안, `PAUSED`·`COMPLETED`, 미룸 없음에도 싣지 않는다. 창 안 재개로 `RUNNING`이 되면 다시 싣는다. 다른 진행 칸(진행률·계좌 대기·최근 5분)은 그대로다 | 같음 | R-T53 ⑪ |
| AC-03 | 읽기는 미룸 기록을 바꾸지 않는다(`GetEventRefundJob`을 불러도 `markOnsaleDeferral` 0회, 결제사 호출 0) | R-T53 ⑩·⑪ | R-T53 ⑪ |
| AC-04 | ops `GrpcEventRefunds.job`이 두 칸을 `onsaleDeferral { since, until }`(ISO 8601)로 읽고, 한 칸만 오거나 `since ≥ until`이면 싣지 않는다 | §5, R-T53 ⑫ | R-T53 ⑫ |
| AC-05 | 관제 상세 `GET /v1/ops/event-cancellations/{requestId}`의 `progress.onsaleDeferral`이 HTTP 응답에 남는다(응답 스키마가 지우지 않는다). 없으면 칸이 없다. 파트너 상태 응답(`PartnerEventCancellationStatus`)에는 없다 | §5, openapi, R-T53 ⑫ | R-T53 ⑫ |
| AC-06 | SCR-047이 `progress.onsaleDeferral`이 있으면 d5 §7.8 '온세일 미룸' 배너 문구와 다시 볼 시각(KST, `12/8(화) 14:20 KST` 꼴)을 한 번 보이고, 없거나 모양이 틀리면 배너가 없다. 진행률·재개 조건 배지·일시정지·재개 단추·기존 키 목록은 그대로다 | d5 §7.8, R-T53 ⑬ | R-T53 ⑬ |
| AC-07 | 계약(openapi·proto)을 바꾸고 `contracts`·`api-client` 생성물을 같은 구현 커밋에 넣는다. `gen:check`·`api-client test` 통과 | CLAUDE.md, docs/api/guidelines.md | 게이트 |
| AC-08 | kind 실서버(lane4-demo)에서 SCR-047 미룸 배너·재개 조건, SCR-043·SCR-060의 실제 API 읽기·재인증 시작·계좌 비저장을 브라우저로 본다(§4) | 05-portfolio-scope §1 T2, GAT-120·GAT-130 꼬리 | 브라우저 확인 |

## 2. 바꿀 것(구현 담당)

### 2.1 계약

- `docs/api/proto/peaket/purchase/v1/refund.proto` `GetEventRefundJobResponse`에 두 칸을 더한다. 번호는 비어 있는 다음 번호다(지금 마지막은 `account_pending_orders = 10`):
  - `google.protobuf.Timestamp onsale_deferred_since = 11;`
  - `google.protobuf.Timestamp onsale_deferred_until = 12;`
  - 주석: 온세일 윈도우 미룸(F-07-15-defer, ADR-0404 결정 6). 지금 미루는 중일 때만 둘 다 채운다(transfer-refund §5 '관제 진행률에 싣기').
- `docs/api/openapi.yaml` `EventCancellationRequest.progress.properties`에 `onsaleDeferral`을 더한다: `{ type: object, required: [since, until], properties: { since: { type: string, format: date-time }, until: { type: string, format: date-time } }, description: "온세일 윈도우 미룸(지금 미루는 중일 때만 싣는다, transfer-refund §5 '관제 진행률에 싣기', R-T53 ⑫). since는 미룸 시작, until은 다시 볼 시각" }`. 파트너 스키마(`PartnerEventCancellationStatus`)는 바꾸지 않는다.
- 같은 구현 커밋에서 `corepack pnpm --filter @peaket/contracts gen`과 `corepack pnpm --filter @peaket/api-client gen`을 돌려 생성물(`src/gen/`)을 함께 넣는다. 생성 파일은 손으로 고치지 않는다.

### 2.2 purchase-svc

- `src/modules/refund/domain/event-refund.ts`: 순수 함수 `activeOnsaleDeferralOf(request: Pick<EventCancellationRequest, 'status' | 'onsaleDeferral'>, nowMs: number): OnsaleDeferral | undefined`. `status`가 `RUNNING`·`REFUND_WINDOW`이고 `onsaleDeferral.untilMs > nowMs`이면 그 미룸, 아니면 `undefined`. 창 규칙(`@peaket/onsale-window`)은 다시 구현하지 않는다(ADR-0442). 모듈 `index.ts`로 내보낼 필요는 없다.
- `src/modules/refund/inbound/event-refund.grpc.ts` `GetEventRefundJob`: `const d = activeOnsaleDeferralOf(job, (o?.nowMs ?? Date.now)())`이면 `onsale_deferred_since: timestampOf(d.sinceMs)`, `onsale_deferred_until: timestampOf(d.untilMs)`를 답에 더한다. 없으면 두 칸을 싣지 않는다. `start.ts`는 이미 `nowMs: () => systemClock…`을 넘긴다(바꾸지 않는다).
- `EventRefundService.get()`·진행률(`EventRefundProgress`)·저장소·마이그레이션·내부 HTTP `GET /internal/v1/event-refunds/:requestId` 응답은 바꾸지 않는다. ops는 관제 상세를 gRPC로만 읽는다(`services/ops-svc/src/main.ts`의 `GrpcEventRefunds`, 데모도 `PEAKET_PURCHASE_GRPC_ADDR`).

### 2.3 ops-svc

- `src/modules/event-cancellations/domain/ports.ts` `EventRefundJobProgress`에 `readonly onsaleDeferral?: { readonly since: string; readonly until: string }`.
- `src/adapters/grpc-event-refunds.ts` `job()`: `msOf(a.onsale_deferred_since)`·`msOf(a.onsale_deferred_until)`가 둘 다 0보다 크고 `since < until`이면 ISO로 `onsaleDeferral`을 싣는다. 아니면 싣지 않는다.
- `src/modules/event-cancellations/domain/event-cancellation.ts` `EventCancellationProgress`에 같은 칸, `application/event-cancellations.ts` 상세 조립이 `job.onsaleDeferral`을 그대로 옮긴다(있을 때만).
- `src/modules/event-cancellations/inbound/views.ts` `Progress` Zod에 `onsaleDeferral: z.object({ since: z.string(), until: z.string() }).optional()`. 이 스키마가 없으면 platform `contractRouteSchema`가 칸을 지운다(파일 머리 주석). `PartnerStatus`는 바꾸지 않는다.

### 2.4 console-host(SCR-047)

- `src/pages/cancellation/model/live.ts`:
  - `export interface OnsaleDeferralView { since: string; until: string }`
  - `export function onsaleDeferralOf(raw: unknown): OnsaleDeferralView | null` — 둘 다 `Date.parse`가 되는 문자열이고 `since < until`일 때만, 모르는 키는 버린다.
  - `export function onsaleDeferralBanner(v: OnsaleDeferralView): { title: string; detail: string }` — `title`은 d5 §7.8 '온세일 미룸' 배너 문구 그대로, `detail`은 `${M}/${D}(${요일}) ${HH}:${mm} KST에 다시 확인합니다`(UTC+9 계산, 월·일은 0을 채우지 않고 시·분은 두 자리). `Intl` 지역 설정에 기대지 않는다(시험이 시스템 지역에 흔들리지 않게).
  - `progressOf`는 `onsaleDeferral`을 `resume`과 같은 방식으로 **열거하지 않는 속성**(`Object.defineProperty(…, { enumerable: false })`)으로 붙인다(`onsaleDeferralOf(raw.onsaleDeferral)`, 없으면 `null`). 기존 `live.test.mjs:86`의 키 목록 단언이 그대로 통과해야 한다.
- `src/pages/cancellation/ui/ConnectedPage.tsx` ⑤ 진행률 블록(`ProgressBlock` 위나 안): `progress.onsaleDeferral`이 있으면 `<div className="banner banner-warning" role="status">`에 `onsaleDeferralBanner`의 `title`·`detail`을 그린다. 문구를 TSX에 다시 적지 않는다. 역할에 따라 숨기지 않는다(모든 관제 역할이 본다). 일시정지·재개 단추·재개 조건 배지는 그대로다.
- 화면 시계로 '지났는지' 따지지 않는다(d5 §7.8 진행률 문단, 이 커밋). 다시 읽으면 서버가 지운다.

### 2.5 바꾸지 않는다

- 미룸 판정·기록(`#deferredForOnsale`, `@peaket/onsale-window`), 진행률 계산, 자동 정지·재개 조건, 파트너 응답, 미리보기 예상 시간(Q-2), 데모 값 파일(`deploy/envs/local/demo/bundle.yaml`, Q-3), SCR-049(Q-1), SCR-043·SCR-060 코드(§4에서 결함이 나오면 그때 정한다).

### 2.6 손댈 파일

| 파일 | 역할 |
| --- | --- |
| `docs/api/proto/peaket/purchase/v1/refund.proto`, `docs/api/openapi.yaml`, `packages/contracts/src/gen/**`, `packages/api-client/src/gen/**` | impl(계약·생성물) |
| `services/purchase-svc/src/modules/refund/domain/event-refund.ts`, `inbound/event-refund.grpc.ts` | impl |
| `services/ops-svc/src/adapters/grpc-event-refunds.ts`, `src/modules/event-cancellations/{domain/ports.ts,domain/event-cancellation.ts,application/event-cancellations.ts,inbound/views.ts}` | impl |
| `apps/console-host/src/pages/cancellation/{model/live.ts,ui/ConnectedPage.tsx}` | impl |
| `services/purchase-svc/test/event-refund-onsale-deferral-progress.test.ts`(새) | test |
| `services/ops-svc/test/grpc-event-refunds.test.ts`, `services/ops-svc/test/event-cancellations-http.test.ts` | test(시험 더하기) |
| `apps/console-host/src/pages/cancellation/model/onsale.test.mjs`(새), `ui/onsale-wiring.test.mjs`(새) | test |
| `docs/review/browser-check/F-07-15-defer.md`(예정)·`docs/review/browser-check/F-07-15-defer/*.png` | kind 브라우저 확인 |
| `docs/features/transfer-refund.md` §5·§11·§13, `docs/design/d5-screen-blueprint.md` §7.8 | plan(이 커밋, 정본 빈칸) |

## 3. 시험 목록(시험 담당이 먼저 쓴다)

시험 담당은 쓰기 전에 `.claude/skills/peaket-test-antipatterns/SKILL.md`를 읽는다. 업무 로직을 모킹하지 않는다: 미룸은 실제 `EventRefundService`가 실제 판정으로 남기게 하고, 바꾸는 것은 시계·온세일 일정 원천(포트)·결제사 대역뿐이다.

### 3.1 purchase — `services/purchase-svc/test/event-refund-onsale-deferral-progress.test.ts`(새)

- 바탕: 기존 `event-refund-onsale-deferral.test.ts`의 조립(메모리 저장소·가짜 시계·가짜 일정 원천·결제사 대역)을 그대로 따른다. 답은 **실제 gRPC 직렬화**로 본다: `@peaket/contracts/proto`의 `purchaseV1Refund` 설명자로 만든 `grpc.Server`에 `new EventRefundGrpcController(service, { nowMs: clock }).handlers()`를 붙이고 같은 설명자의 클라이언트로 `GetEventRefundJob`을 부른다(Docker 없음, `services/ops-svc/test/grpc-event-refunds.test.ts`와 같은 방식). 그래야 기준 트리에서 proto에 칸이 없어 직렬화가 지우는 것이 실패 까닭이 된다.

| # | 시험 이름 | 기대 |
| --- | --- | --- |
| P1 | `R-T53 ⑪ 다른 회차의 대형 오픈 창 안(T−5분)에 확정해 미룬 RUNNING 요청의 GetEventRefundJob 답은 onsale_deferred_since(T−5분)·until(T+60분)을 싣는다` | 두 칸이 저장한 미룸과 같은 초·나노, 결제사 호출 0 |
| P2 | `R-T53 ⑪ 다시 볼 시각 −1ms에는 싣고 그 시각부터는 싣지 않으며 다른 진행 칸은 그대로다` | −1ms 있음, `until` 정각 없음. `total_orders`·`per_pg`·`recent_*`는 두 때가 같다 |
| P3 | `R-T53 ⑪ 70분 상한에 닿아 미룸 기록이 남은 채 보내는 동안에는 싣지 않는다` | 기존 ⑦ 시나리오(50분마다 이어지는 오픈)에서 T+60분 틱 뒤 기록은 남고(`store` 값으로 확인) 답에는 없다 |
| P4 | `R-T53 ⑪ 미룬 채 수동 일시정지하면 싣지 않고, 창 안에서 재개해 RUNNING이 되면 다시 싣는다` | `PAUSED` 없음 → 재개 뒤 있음(기존 ⑥과 같은 흐름) |
| P5 | `R-T53 ⑪ 미룸이 없거나 COMPLETED면 두 칸이 없다` | 소형 회차 창·창 밖 확정은 없음 |
| P6 | `R-T53 ⑪ GetEventRefundJob을 불러도 미룸 기록을 쓰지 않고 결제사를 부르지 않는다` | 저장소 `markOnsaleDeferral` 호출 수·결제사 대역 호출 수가 읽기 전후 같다 |

- 기준 트리 기대 실패: P1·P2(−1ms)·P4(재개 뒤) 단언 실패(답에 칸 없음). P3·P5·P6과 P2의 '없음' 쪽은 기준 트리에서도 통과할 수 있다(회귀 고정용). 시험 담당은 실패·통과 수를 '실패 확인'에 그대로 적는다.
- 타입: 답은 `Record<string, unknown>`으로 읽어 기준 트리 typecheck 0을 지킨다. 구현 쪽 새 함수(`activeOnsaleDeferralOf`)를 직접 가져오지 않는다(경계에서만 본다).

### 3.2 ops — 기존 파일에 더한다

| # | 파일 | 시험 이름 | 기대 |
| --- | --- | --- | --- |
| O1 | `test/grpc-event-refunds.test.ts` | `R-T53 ⑫ onsale_deferred_since·until을 onsaleDeferral{since, until} ISO로 읽는다` | 시험 gRPC 서버 답의 두 Timestamp → 같은 시각의 ISO 두 개 |
| O2 | 같음 | `R-T53 ⑫ 한 칸만 오거나 since가 until보다 앞서지 않으면 onsaleDeferral을 싣지 않는다` | 세 경우(since만·until만·since = until) 모두 칸 없음 |
| O3 | `test/event-cancellations-http.test.ts` | `R-T53 ⑫ 관제 상세 GET의 progress.onsaleDeferral은 진행 답의 미룸이고 HTTP 응답에 남으며, 없으면 칸이 없다` | 가짜 읽기기가 `onsaleDeferral`을 주면 HTTP 본문 `progress.onsaleDeferral`이 같고, 안 주면 키 없음 |
| O4 | 같음(또는 그 파일의 파트너 경로) | `R-T53 ⑫ 파트너 상태 응답에는 미룸 칸이 없다` | 같은 진행 답에서도 파트너 응답 어디에도 `onsaleDeferral`·`onsale` 키 없음 |

- 기준 트리 기대 실패: O1(설명자에 칸이 없어 시험 서버 직렬화가 지움 → 칸 없음), O3(조립·응답 스키마가 지움). O2·O4는 기준 트리에서도 통과할 수 있다(회귀 고정). O1은 `@peaket/contracts/proto`가 구현 커밋의 `gen` 뒤에야 칸을 안다는 점을 주석에 적는다.
- 가짜 읽기기(`EventRefundReader`)는 포트 대역이라 허용된다. 응용·조립·응답 스키마는 진짜를 쓴다.

### 3.3 console-host — 새 파일 둘(`node --test`)

| # | 파일 | 시험 이름 | 기대 |
| --- | --- | --- | --- |
| C1 | `src/pages/cancellation/model/onsale.test.mjs` | `R-T53 ⑬ onsaleDeferralOf는 시각 둘을 읽고 모양이 틀리면 null이다` | 정상·모르는 키 버림, 숫자·빈 문자열·파싱 안 되는 값·`since ≥ until`·한 칸만 → `null` |
| C2 | 같음 | `R-T53 ⑬ onsaleDeferralBanner는 d5 §7.8 문구와 다시 볼 시각을 KST로 만든다` | `until=2026-12-08T05:20:00.000Z` → `detail` `12/8(화) 14:20 KST에 다시 확인합니다`, 날짜가 바뀌는 경계(UTC 15:00 → 다음 날 00:00 KST) 하나, `title`은 d5 문구 그대로 |
| C3 | 같음 | `R-T53 ⑬ progressOf는 onsaleDeferral을 열거하지 않는 속성으로 붙이고 기존 키 목록은 그대로다` | 있으면 `progress.onsaleDeferral` 값, 없거나 틀리면 `null`, `Object.keys` 목록은 지금과 같다 |
| C4 | `src/pages/cancellation/ui/onsale-wiring.test.mjs` | `R-T53 ⑬ SCR047_ConnectedPage는 progress.onsaleDeferral이 있을 때만 경고 배너를 모델 문구로 그린다` | 원천 글에서 `progress.onsaleDeferral` 조건부, `onsaleDeferralBanner` 사용, `banner-warning`, TSX 안에 d5 문구를 다시 적지 않음, 역할 조건(`canWrite`·`role`)으로 감싸지 않음 |

- 모델 시험은 `import * as live from './live.ts'`(이름공간 가져오기)로 부른다. 기준 트리에 없는 이름을 직접 가져오면 모듈 연결 단계에서 파일째 실패한다(RV0715-06 교훈). 그래서 기준 트리에서 C1~C3은 시험별 `TypeError`로 실패한다.
- C4는 원천 글 검사라 약하다. 실제 그리기는 §4 브라우저 확인이 본다(RV0715-12 교훈을 계획에 적어 둔다).

### 3.4 정본 빈칸(이 계획 커밋)

- `docs/features/transfer-refund.md` §5 '온세일 윈도우 미루기' 끝: 옛 문장 "관제 진행률 계약에 미룸을 싣는 일과 SCR-047 표시는 F-07-15(동결) 몫이다"를 '관제 진행률에 싣기' 규칙(보이는 때·ops 옮김·파트너 제외·화면)으로 바꿨다.
- 같은 문서 §11 R-T53에 ⑪~⑬(조건·기대)을, §13 운영 확인에 '일괄 환불이 온세일 윈도우에 새 묶음을 미루고 관제가 그 사실을 본다' 행을 더했다.
- `docs/design/d5-screen-blueprint.md` §7.8 상태 표에 '온세일 미룸' 행(배너 문구·다시 볼 시각 꼴)을, 진행률 문단에 `onsaleDeferral` 읽기 규칙을 더했다. 배너 첫 문장은 같은 절 그림(⑤ 아래 `!` 줄)의 문구 그대로다.
- ADR은 새로 쓰지 않는다: ADR-0404 결정 6이 "F-07-15에서 정한다"고 넘긴 계약 모양을 정본 §5에 채운 것이고 방향을 바꾸지 않는다. ASVS 표에 새 행은 없다(관제 상세 경로의 권한은 그대로, 파트너 응답에 새 칸 없음).

### 3.5 게이트 명령(구현 뒤, 저장소 뿌리)

```bash
corepack pnpm --filter @peaket/contracts gen:check
corepack pnpm --filter @peaket/api-client test
corepack pnpm --filter @peaket/purchase-svc exec vitest run test/event-refund-onsale-deferral-progress.test.ts test/event-refund-onsale-deferral.test.ts test/onsale-window-shared.test.ts test/event-refund-account-pending.test.ts test/event-refund-resume-stats.test.ts
corepack pnpm --filter @peaket/ops-svc exec vitest run test/grpc-event-refunds.test.ts test/event-cancellations-http.test.ts test/event-cancellation-resume-conditions.test.ts
corepack pnpm --filter @peaket/console-host exec node --test src/pages/cancellation/model/onsale.test.mjs src/pages/cancellation/ui/onsale-wiring.test.mjs src/pages/cancellation/model/live.test.mjs src/pages/cancellation/model/resume.test.mjs src/pages/cancellation/ui/wiring.test.mjs src/pages/cancellation/ui/resume-wiring.test.mjs
corepack pnpm exec turbo run typecheck --filter=@peaket/purchase-svc --filter=@peaket/ops-svc --filter=@peaket/console-host --filter=@peaket/contracts --filter=@peaket/api-client
corepack pnpm lint
python -X utf8 tools/doc-check/check_all.py
node tools/ci/ledger.mjs --scope "R-T53"
node tools/ci/release-scope.mjs --check
node tools/ci/roles-check.mjs --base a12de6806 --head HEAD
```

- **Docker 필요 없음.** 세 서비스·화면 시험 모두 메모리 대역·로컬 gRPC 서버·원천 글만 쓴다. 미룸 칸의 DB 왕복(R-T53 ⑩)은 기존 `services/purchase-svc/test-int/event-refund-onsale-deferral.int.test.ts`가 이미 보고, 이 묶음은 DB·마이그레이션을 바꾸지 않으므로 새 통합 시험을 두지 않는다. CI의 기존 통합 시험이 회귀를 본다. Docker 줄(열 갈래 대기)에 서지 않는다.
- `ledger --scope "R-T53"`은 ⑪~⑬이 '자동 시험'인지 본다. 시험 커밋 전에는 '빈칸'이 정상이다.
- `roles-check`는 시험·리뷰·구현 커밋이 다 쌓인 뒤에만 통과한다. 계획 커밋 하나에서는 구성 실패가 정상이다.

### 3.6 시험 리뷰가 볼 것

- 이름마다 `R-T53 ⑪`·`⑫`·`⑬`이 붙었는가. ⑪의 다섯 경우(−1ms·정각·상한 뒤·PAUSED→재개·없음/COMPLETED)와 읽기 무부작용이 다 있는가.
- purchase 시험이 **실제 gRPC 직렬화**를 거치는가(처리기 객체만 보면 proto 칸 이름이 틀려도 초록이다).
- 미룸을 시험이 손으로 요청 값에 넣지 않고 실제 서비스 판정으로 만들었는가(가짜 일정 원천·시계만 바꿨는가).
- ops HTTP 시험이 응답 스키마(views.ts)를 지나는 실제 HTTP 본문을 보는가.
- 콘솔 모델 시험이 이름공간 가져오기로 시험별 실패를 만드는가. 기존 `live.test.mjs` 키 목록 단언을 고치거나 약화하지 않았는가.
- 제품 코드·계약·생성물을 바꾸지 않았는가. 시험 커밋에 `Batch-Grade`가 없는가.

## 실패 확인

- **기준 트리**: `1b44bd26b`(계획 커밋, 제품 코드·계약은 `a12de6806`과 같음) 위에 시험 파일만 더한 작업 트리, 2026-12-08 13:25~13:35 KST, 시험 담당 `claude-lanecs-f0715-test`. 기계가 바빠 파일 하나씩 돌렸다(서비스는 그 폴더에서 `npx vitest run <파일>`, 화면은 `apps/console-host`에서 `node --test <파일>`). Docker 쓰지 않음.
- **합계: 새 시험 16개 가운데 실패 11, 통과 5. 파일째 실패 0**(모든 파일이 가져오기·조립을 지나 시험마다 따로 실패한다). 통과 5는 계획이 '기준 트리에서도 통과할 수 있다'고 적은 회귀 고정 쪽(⑪의 '싣지 않음' 셋·⑫의 '싣지 않음'·파트너 제외)이다.

| 파일 | 새 시험 | 실패 | 통과 | 실패 까닭(의도대로인가) |
| --- | --- | --- | --- | --- |
| purchase `test/event-refund-onsale-deferral-progress.test.ts`(새, 파일 전체 7) | 7(P1·P1b·P2~P6) | 4 | 3 | P1·P1b(REFUND_WINDOW)·P2(−1ms)·P4(재개 뒤): 계약 설명자 서버의 직렬화가 `onsale_deferred_*`를 몰라 지워 답에 칸이 없다(`expected undefined to deeply equal {seconds…}`·`expected undefined to be 1796468100000`). 앞선 전제 단언(실제 판정이 남긴 저장 미룸 `{T−5분, T+60분}`, 상태 RUNNING·REFUND_WINDOW·PAUSED→RUNNING, 결제사 호출 0)은 모두 지난 뒤 그 칸 단언에서 멈춘다. 통과 3: P3(상한 뒤)·P5(없음·COMPLETED)·P6(읽기 무부작용) |
| ops `test/grpc-event-refunds.test.ts`(파일 전체 5) | 2(O1·O2) | 1 | 1 | O1: 시험 gRPC 서버(같은 계약 설명자)가 두 칸을 지우고 어댑터도 `onsaleDeferral`을 만들지 않는다(`to have property "onsaleDeferral"`). O2 통과(회귀 고정). 기존 3 통과 |
| ops `test/event-cancellations-http.test.ts`(파일 전체 13) | 2(O3·O4) | 1 | 1 | O3: 읽기기가 `onsaleDeferral`을 줘도 상세 조립·응답 스키마 `Progress`가 지워 HTTP 본문 `progress.onsaleDeferral`이 없다(`expected undefined to deeply equal {…}`). O4 통과(파트너 응답에 `onsale` 키 0, `refundProgress` {30, 8, 5}로 같은 진행 답을 읽었음을 확인). 기존 11 통과 |
| console-host `model/onsale.test.mjs`(새) | 3(C1~C3) | 3 | 0 | C1 `TypeError: live.onsaleDeferralOf is not a function`, C2 `TypeError: live.onsaleDeferralBanner is not a function`(그 앞의 d5 §7.8 행 문구 대조 단언은 통과), C3 `progressOf(…).onsaleDeferral`이 없어 deep-equal 실패. 이름공간 가져오기라 파일째 실패가 아니다 |
| console-host `ui/onsale-wiring.test.mjs`(새) | 2(C4 ①②) | 2 | 0 | ① `progress.onsaleDeferral을 조건으로 그리는 자리가 없다`. ② 기존 배선(ProgressBlock·재개 배지·일시정지·재개 호출) 단언은 통과하고 미룸 조건 자리 1곳 단언에서 실패(0 ≠ 1) |

- **기존 시험 그대로**: `apps/console-host/src/pages/cancellation/model/live.test.mjs` 6/6 통과(86행 키 목록 단언은 고치지 않았다). 기존 `event-refund-onsale-deferral.test.ts`는 바꾸지 않았다.
- **계획 표와 다른 점**: ⑪의 `REFUND_WINDOW` 쪽을 보는 P1b(`R-T53 ⑪ 신청 창이 열린 연기(REFUND_WINDOW) 요청도 창 안에서 신청을 받아 미루면 두 칸을 싣는다`)를 더했다(정본 ⑪ 기대가 `RUNNING`·`REFUND_WINDOW` 둘을 말한다). P1은 미룸 시작에 ms 몫(250)을 두어 Timestamp nanos까지 본다. O3은 operator·viewer 둘로 읽는다(모든 관제 역할). C4는 '조건부 배너'(①)와 '진행률·단추 그대로·조건 자리 한 곳'(②) 두 시험으로 나눴다. C2는 시스템 시간대를 `America/Los_Angeles`로 바꿔 부르고 되돌린다(지역 시각에 기대면 실패).
- **가짜**: purchase는 시계(주입 `nowMs`)·일정 원천(`OnsaleOpensSource` 짝 가짜)·결제사 취소기(기록만)·메모리 저장소(`MemoryEventRefundStore`를 상속한 통과 감시, `markOnsaleDeferral` 횟수만 셈)뿐이고 실행기·달력 캐시·미룸 판정·gRPC 처리기는 진짜다. ops는 포트 `EventRefundReader`만 대역이다. 실제 포트 열기(127.0.0.1:0)·동적 gRPC 패키지 타입은 시험 파일에 `real-time`·`type-escape` 표기를 달았다.
- **typecheck(기준 트리 + 새 시험)**: `services/purchase-svc`·`services/ops-svc`·`apps/console-host`에서 `npx tsc --noEmit -p .` 셋 다 끝 코드 0. 답은 `Record<string, unknown>`·`toHaveProperty`·펼쳐 붙이기로 읽어 기준 포트 타입을 넘지 않는다.
- **lint**: `npx eslint` 새 `.mjs` 둘 오류 0(서비스 시험 `.ts`는 뿌리 ESLint 범위 밖).
- **시험 리뷰 반영(RV-01·RV-02, 2026-12-08 13:55~14:05 KST, 같은 시험 담당, `Fix-By: test`)**: 기준 트리(`ba87d30d2`, 제품 코드·계약은 `a12de6806`과 같음)에서 고친 두 파일을 하나씩 다시 돌렸다. **수는 그대로다: purchase 7 중 실패 4·통과 3, console-host `model/onsale.test.mjs` 3 중 실패 3.** 합계도 새 시험 16 중 실패 11·통과 5 그대로, 파일째 실패 0.
  - RV-01: P1b 이름을 `R-T53 ⑪ 신청 창이 열린 연기(REFUND_WINDOW) 요청도 창 안에서 신청을 받아 미루면 다시 볼 시각 −1ms까지 두 칸을 싣고 그 시각 정각부터는 싣지 않는다`로 바꾸고, 실행기 틱 없이 시계만 옮겨 상태가 `REFUND_WINDOW`인 채로 −1ms에 두 칸이 있고 정각에 없음(저장 미룸은 남음, 다른 칸은 두 때가 같음)을 같은 gRPC 직렬화로 단언한다. 기준 트리 실패 까닭은 그대로 첫 '싣는다' 단언(`expected undefined to be 1796468100000`)이다. 새 경계 단언이 기준 트리 상태에서 성립하는지는 '싣는다' 단언 넷만 뺀 일회용 사본으로 따로 돌려 통과(상태 REFUND_WINDOW 유지·정각 칸 없음·다른 칸 같음)를 보고 사본은 지웠다.
  - RV-02: C2가 바꾸기 전 `Intl.DateTimeFormat().resolvedOptions().timeZone`을 적어 두고, 바꾼 뒤 `America/Los_Angeles`가 먹었는지 단언하며, `finally`에서 `process.env.TZ`에 원래 값(없었으면 적어 둔 시간대)을 대입한 뒤 시간대가 처음과 같은지 단언한다. 기준 트리에서 C2 실패 까닭은 그대로 `TypeError: live.onsaleDeferralBanner is not a function`이다(바꾸기·되돌림 단언이 실패했다면 그 오류가 대신 보였을 것이므로 둘 다 지났다).
  - typecheck: `services/purchase-svc` `npx tsc --noEmit -p .` 끝 코드 0. lint: `onsale.test.mjs` eslint 오류 0.

## 시험 결과

- **구현 담당** `claude-lanecs-f0715-impl`, 2026-12-08 14:04~14:15 KST, 작업 폴더 `D:/ticketpass-lane-cs-c`(기준 `df14a13a7`, 시험 고정 `96a476370`). 시험 파일은 고치지 않았다. 기계가 바빠 서비스 시험은 그 폴더에서 `npx vitest run <파일들>`, 화면은 `apps/console-host`에서 `node --test <파일들>`로 §3.5와 같은 파일을 돌렸다. Docker 쓰지 않음.
- **계약·생성물**: `refund.proto` `GetEventRefundJobResponse`에 `onsale_deferred_since = 11`·`onsale_deferred_until = 12`, openapi `EventCancellationRequest.progress.onsaleDeferral{since, until}`. `pnpm --filter @peaket/contracts gen`·`pnpm --filter @peaket/api-client gen` 생성물을 같은 구현 커밋에 넣었다. openapi `EventCancellationRequest`는 파트너 접수(202) 응답과 스키마를 함께 쓰므로 `partner.ts`·`partner.msw.ts` 생성물도 칸을 알게 되지만, 파트너 상태 응답(`PartnerEventCancellationStatus`, ops `PartnerStatus`)은 바꾸지 않았고 O4가 그 응답에 미룸 칸이 없음을 본다(`judgedBy`와 같은 '관제 GET에만 싣는' 칸).
- **정본 문장**: d5 §7.8의 낡은 문장(계획 Q-5, "재개 조건 … 계약이 없어 이 묶음에서 부르지 않는다")을 지금 화면(일시정지·재개 호출·재개 조건 배지·commander만)대로 고쳤다.

| 게이트(§3.5) | 결과 |
| --- | --- |
| `pnpm --filter @peaket/contracts gen:check` | 통과("생성물이 계약과 같다") |
| `pnpm --filter @peaket/api-client test` | 10 파일 123 시험 통과 |
| purchase `vitest run` 새 `event-refund-onsale-deferral-progress` + 회귀 넷(`event-refund-onsale-deferral`·`onsale-window-shared`·`event-refund-account-pending`·`event-refund-resume-stats`) | 5 파일 31 시험 통과(새 시험 7/7) |
| ops `vitest run` `grpc-event-refunds`·`event-cancellations-http`·`event-cancellation-resume-conditions` | 3 파일 26 시험 통과(새 O1~O4 포함) |
| console-host `node --test` `onsale`·`onsale-wiring`·`live`·`resume`·`wiring`·`resume-wiring` | 24 시험 통과(새 C1~C4 5, `live.test.mjs` 키 목록 단언 그대로 통과) |
| `turbo run typecheck` purchase·ops·console-host·contracts·api-client | 20 작업 성공 |
| `pnpm lint` | 오류 0 |
| `python -X utf8 tools/doc-check/check_all.py` | 오류 0(경고 15, 이 묶음 몫은 예정 문서 `browser-check/F-07-15-defer.md` 하나) |
| `node tools/ci/ledger.mjs --scope "R-T53"` | 13항목 모두 자동 시험 |
| `node tools/ci/release-scope.mjs --check` | 통과 |
| `node tools/ci/mesh-policies.mjs --check`(proto 대조 검사) | 통과(rpc를 더하지 않아 생성 파일 그대로) |
| `node tools/ci/roles-check.mjs --base a12de6806 --head HEAD` | 구현 커밋 `e30854a0e` 뒤 통과(묶음 1, 커밋 6: plan 1·test 1·review 2·review-fix 1·impl 1) |

- **새 시험 16개 모두 통과**(실패 확인의 실패 11이 모두 초록, 통과 5는 그대로).
- **미실행**: `node tools/ci/contract-breaking.mjs`(openapi 깨짐 검사)는 고정 이미지(oasdiff)를 Docker로 돌려야 해 미실행이다. 바꾼 것은 응답의 선택 칸 하나 더하기(깨짐 아님)와 proto 새 번호 둘이라 CI `contract-check`가 본다. proto 전용 buf 검사는 저장소에 아직 없다(`.github/workflows/contract-check.yml` 머리 주석). §4 kind 브라우저 확인은 이 역할 밖(감독이 정함, Q-4).

## 4. kind 브라우저 확인(T2, 구현 뒤)

`peaket-browser-check` 절차로 하고 결과는 `docs/review/browser-check/F-07-15-defer.md`(예정, 스크린숏 `docs/review/browser-check/F-07-15-defer/`)에 남긴다. 누가 맡을지는 감독이 정한다(Q-4).

### 4.1 무대와 비용(2026-12-08 13:00 KST에 본 것)

- **무대가 살아 있다**: `docker ps`에 `lane4-demo-control-plane`(38시간째). kubeconfig는 메인 폴더 `D:/ticketpass/.cache/peaket-tools/kubeconfig-lane4-demo`라, 이 워크트리에서는 `PEAKET_TOOLS_DIR=D:/ticketpass/.cache/peaket-tools`를 주고 `node tools/local/cluster.mjs demo-status --json`으로 시작한다(도구·데모 비밀도 그 폴더에 있다). 파드는 모두 Running이었다.
- **노드에 실린 이미지 만든 때**(`crictl inspecti`): `web` 2026-12-02, `bundle`·`ops-svc`·`console-host`·`core-svc` 2026-12-04. F-07-15 구현이 develop에 합쳐진 것은 2026-11-29라 SCR-043·060·047 코드는 들어 있다. **GAT-130-t1의 실패율 고침(2026-12-07 `4d079a9ea`)은 ops-svc 이미지에 없고**, 이 묶음의 코드는 `bundle`(purchase)·`ops-svc`·`console-host`에 없다. 그래서 이 셋을 다시 만든다. `web`은 그대로 쓴다.
- **다시 빌드 비용**: 이미지 셋을 `docker build`하고(`services/bundle/Dockerfile`·`services/ops-svc/Dockerfile`은 `cluster.mjs demo`의 빌드와 같은 명령, `console-host`는 `tools/local/demo-images.mjs`의 `dockerBuildArgs`와 같은 `--build-arg`), `kind load docker-image … --name lane4-demo` 뒤 세 Deployment만 `kubectl rollout restart`한다. 빌드·싣기는 Docker 잠금 안에서 한다(`lock.sh take docker lane-cs-F-07-15-defer`, ADR-0283 결정 4). **`cluster.mjs demo`를 다시 부르지 않는다**: 이미지 13개를 모두 다시 빌드하고 `demo-postgres`·`demo-valkey`를 다시 시작해 다른 갈래의 무대를 흔든다. 클라우드 비용은 0원이다.
- **공용 무대를 바꾼다**: bundle 재시작 동안(약 1분) 구매·결제가 멈추고, S9가 E-1 회차를 취소하며, 아래 미룸 준비가 다른 회차의 규모·오픈을 바꾼다. 끝나면 `node tools/local/demo.mjs seed --reset`으로 되돌린다(`docs/review/measurements/F-08-7-demo-s9.md`의 차례와 같다). **다른 갈래가 lane4-demo를 쓰는 시간과 겹치지 않게 감독이 자리를 잡아 준다**(Q-4).

### 4.2 시나리오

| # | 화면 | 준비 | 확인할 것 |
| --- | --- | --- | --- |
| K1 | SCR-047 | `node tools/local/demo.mjs play --scenarios S9`(파트너 요청 → commander 판정 → 두 번째 commander 확정 → 일괄 환불). 끝난 요청 ID를 잡는다 | 실제 `GET /v1/ops/event-cancellations/{id}` 응답에 `progress.perPg[].resume`이 있고 배지가 그려진다. viewer는 [일시정지]·[재개]가 비활성과 이유. 미룸이 없으면 배너가 없다 |
| K2 | SCR-047 미룸 | ① bundle에 `PEAKET_CORE_HTTP_URL=http://core-svc.core.svc.cluster.local:8080`을 잠시 준다(`kubectl -n purchase set env deploy/bundle …`, 끝나면 `…-`로 뺀다. ADR-0404 결정 7: 주소가 없으면 미루지 않는다). ② 취소하지 않을 다른 회차 하나(예 E-3 둘째 회차)를 규모 중형·오픈 지금+5분으로 둔다(로컬 데모 전용 예외의 직접 SQL, 쓴 문장을 기록에 남긴다. 시드 `--reset`이 되돌린다). ③ K1과 같은 흐름으로 다른 회차(E-1)를 취소·확정한다 | 관제 상세 응답 `progress.onsaleDeferral`의 `until`이 그 회차 오픈 + 정본 창 끝(또는 상한)과 맞고, 배너 첫 문장이 d5 §7.8 그대로, 둘째 줄이 같은 시각의 KST다. 결제사 호출이 그 동안 0(pg-simulator 로그). commander·viewer 모두 배너를 본다. 다시 볼 시각이 지난 뒤 다시 읽으면 배너가 없고 환불이 진행된다 |
| K3 | SCR-043 | K1이 만든 배상(`ORGANIZER` 귀책) 가운데 jimin의 것, `/my/compensations/{id}` | 실제 `GET /v1/compensations/{id}`로 사유·금액·`ACCOUNT_PENDING` 폼, 응답 `Cache-Control`에 `no-store`. [송금 요청]이 재인증 시작(`POST /reauth/{provider}`, `purpose=compensation-account`)으로 떠나고 그때 계좌 POST 0건. 주소·저장소·콘솔에 계좌 원문 0건 |
| K4 | SCR-060 | E-2(가상계좌 허용)에서 팬이 가상계좌로 사고 입금(pg-simulator) 뒤 취소해 `refund_account_required_at`이 생긴 취소, `/my/refunds/{id}/account` | 실제 `GET /v1/cancellations/{id}`(본인)·남의 취소 404, 공제·환급액, 재인증 시작 `purpose=refund-account`, 계좌 POST 0건, 계좌 원문 0건 |
| K5 | 403 문구 | 재인증 토큰 없이 같은 계좌 POST를 실서버에 직접 보낸다(API) | 실서버가 403 `reauth-required`를 준다. 화면의 403 문구(BOT-036)는 2026-11-27 확인을 그대로 둔다 |
| K6 | 320·768 | K2·K3·K4 화면 | 가로 넘침 0, 미룸 배너가 가려지지 않음 |

- **재인증 왕복 끝까지는 데모에서 안 될 수 있다**: 데모는 팬을 identity gRPC `CreateSession`으로 로그인시키고 모의 OIDC 제공자를 올리지 않는다(`tools/local/README.md` '인증'). 재인증이 소셜 제공자에서 돌아오지 못하면 K3·K4의 '돌아온 뒤 계좌 재입력·제출'은 '확인 못 함(데모에 소셜 제공자 없음)'으로 적고 통과를 주장하지 않는다. 그 몫은 2026-11-27 브라우저 안 가짜 API 확인과 purchase·payment 시험이 맡는다.
- **K2 준비가 안 되면**(SQL로 규모·오픈을 못 바꾸거나 core 일정 경로가 내부 토큰을 요구해 막히면): '미실행+까닭'으로 적고, 미룸 배너는 C1~C4와 콘솔 개발 서버 + 가짜 API 화면으로만 본다(그 사실을 기록에 쓴다).
- 끝나면 `kubectl -n purchase set env deploy/bundle PEAKET_CORE_HTTP_URL-`, `node tools/local/demo.mjs seed --reset`, `docker rm -f -v`로 내가 띄운 시험 컨테이너만 지우고 Docker 잠금을 놓는다.

## 리뷰

### 계획 자체 점검

| 항목 | 판정 | 근거 |
| --- | --- | --- |
| 수동 전이에 남은 몫을 지어내지 않았는가 | 통과 | §0.1. 정본이 화면을 약속하지 않았고 05-portfolio-scope §7이 서버 몫을 T1 통합으로 끝낸다. SCR-049 단추는 정본 정의가 없어 Q-1로 올렸다 |
| 미룸을 진행률 JSONB에 넣지 않았는가 | 통과 | §0.2·§2.2. ADR-0404 '다른 선택지'를 따른다. 요청 칸을 읽어 답에만 붙인다 |
| 거짓 배너(상한 뒤·지난 미룸·멈춤)를 막는가 | 통과(계획) | §0.2. 보일지는 purchase가 서버 시계로 정하고, 화면은 시계로 따지지 않는다. P2~P5가 경계를 고정한다 |
| 창 규칙을 다시 구현하지 않는가 | 통과 | §2.2. `activeOnsaleDeferralOf`는 저장한 미룸과 상태만 보고 창을 계산하지 않는다(ADR-0442) |
| 시험이 기준 트리에서 의도한 까닭으로 실패하는가 | 통과(계획) | §3.1~§3.3. proto 칸 없음(실제 직렬화)·응답 스키마가 지움·시험별 `TypeError`. 파일째 실패를 피하는 가져오기 방식을 적었다 |
| 계약과 생성물을 함께 바꾸는가 | 통과 | §2.1. 구현 커밋에서 `contracts`·`api-client` `gen`, 손편집 금지 |
| Docker 줄에 서지 않는가 | 통과 | §3.5. 단위·HTTP·로컬 gRPC로 증명하고 DB 왕복은 기존 통합 시험·CI에 맡긴다 |
| kind 확인 비용·공용 무대 영향을 적었는가 | 통과 | §4.1. 이미지 셋만 다시 빌드, `cluster.mjs demo` 금지, 시드 되돌리기, 시간 자리는 감독 |
| 정본 값을 옮겨 적지 않았는가 | 통과 | 창 길이·상한은 POL-028·§5 위치만 가리킨다. 배너 문구는 d5에만 두고 코드는 모델 한 곳에서 쓴다 |
| 역할 경계 | 통과 | 이 커밋은 계획 파일과 정본 빈칸(transfer-refund §5·§11·§13, d5 §7.8)만 바꾼다 |

### 시험 리뷰

- **판정: 지적 2(RV-01·RV-02), 시험 고정 보류.** 둘 다 낮음이고 고칠 곳이 작다. 시험 담당이 고치면(`Fix-By: test`) 고친 곳만 다시 보고 고정한다(§8.6 4의 5, 한 바퀴).
- **받은 것**: 시험 커밋 `c29e755ab`의 `services`·`apps` 바뀐 부분, 이 계획 §1~§4('실패 확인'은 사실 확인용), 정본 transfer-refund §5 '관제 진행률에 싣기'·§11 R-T53 ⑪~⑬·§13 행, d5 §7.8 상태 표 '온세일 미룸' 행·진행률 문단, ADR-0404 결정 4·6·7, ADR-0442, 장부 `node tools/ci/ledger.mjs --scope "R-T53"`(항목 13, 자동 시험 13, 빈칸 0). 시험 담당 요약은 받지 않았다.
- **기준 트리에서 다시 돌림**(작업 폴더 HEAD `c29e755ab` = 제품 코드·계약 `a12de6806`과 같음 + 새 시험, 2026-12-08 13:46~13:53 KST, 파일 하나씩, Docker 없음):

| 파일 | 명령(그 작업 공간 폴더) | 결과 | 실패 까닭 |
| --- | --- | --- | --- |
| purchase `test/event-refund-onsale-deferral-progress.test.ts` | `npx vitest run <파일>` | 실패 4·통과 3 | P1·P1b·P2(−1ms)·P4(재개 뒤) 모두 앞선 전제(실제 판정이 남긴 저장 미룸·상태)를 지난 뒤 답의 `onsale_deferred_*` 단언에서 `undefined`. 의도대로 |
| ops `test/grpc-event-refunds.test.ts` | 같음 | 실패 1·통과 4 | O1 `to have property "onsaleDeferral"`. 의도대로 |
| ops `test/event-cancellations-http.test.ts` | 같음 | 실패 1·통과 12 | O3 HTTP 본문 `progress.onsaleDeferral` `undefined`. 의도대로 |
| console-host `model/onsale.test.mjs` | `node --test <파일>` | 실패 3·통과 0 | C1·C2 시험별 `TypeError`(함수 없음), C3 칸 없음. 파일째 실패 아님 |
| console-host `ui/onsale-wiring.test.mjs` | 같음 | 실패 2·통과 0 | 조건 자리 없음·자리 수 0 ≠ 1 |

- 합계 실패 11·통과 5로 '실패 확인' 절과 같다.

#### 지적

| RV | 위치 | 문제 | 기대 | 고칠 곳 |
| --- | --- | --- | --- | --- |
| RV-01(낮음) | purchase `event-refund-onsale-deferral-progress.test.ts` P1b `R-T53 ⑪ 신청 창이 열린 연기(REFUND_WINDOW) 요청도…` | 정본 R-T53 ⑪ 기대는 "다시 볼 시각 −1ms의 `RUNNING`·`REFUND_WINDOW`에는 … 싣고, 그 시각부터 … 싣지 않으며"로 두 상태 모두에 경계를 건다. 경계(−1ms·정각)는 `RUNNING`(P2)만 보고, `REFUND_WINDOW`는 창 한가운데(T−5분, 다시 볼 시각보다 65분 앞) 한 번만 읽는다. `REFUND_WINDOW`면 시각을 보지 않고 싣는 구현(예: 상태 갈래마다 따로 쓴 조건)이 모든 시험을 지난다 | P1b에서(또는 새 시험) 상태가 `REFUND_WINDOW`인 채로 다시 볼 시각 −1ms에 두 칸이 있고, 그 시각 정각에 두 칸이 없음을 같은 gRPC 직렬화로 단언한다(실행기 틱을 돌리지 않고 시계만 옮기면 상태는 그대로다). 시험 이름에 −1ms·정각을 적는다 | `services/purchase-svc/test/event-refund-onsale-deferral-progress.test.ts` |
| RV-02(낮음) | console-host `model/onsale.test.mjs` C2 `finally` | 원래 `TZ`가 없으면(보통의 개발·CI 환경) `delete process.env.TZ`로 되돌린다. Node 24.18(이 기계, Windows)에서 `delete`는 프로세스 시간대를 다시 읽지 않는다: `TZ=America/Los_Angeles` 뒤 `delete`해도 `new Date(…).getHours()`와 `Intl.DateTimeFormat().resolvedOptions().timeZone`이 계속 `America/Los_Angeles`였다(직접 확인, 다시 `TZ=Asia/Seoul`을 주어야 14시로 돌아옴). 지금은 같은 파일 뒤 시험(C3)이 지역 시각을 쓰지 않고 `node --test`가 파일마다 프로세스를 나눠서 드러나지 않지만, '되돌린다'는 주석·구조와 달리 되돌림이 확실하지 않다 | 바꾸기 전에 `Intl.DateTimeFormat().resolvedOptions().timeZone`을 적어 두고 `finally`에서 `process.env.TZ`를 원래 값(없었으면 그 적어 둔 시간대)으로 **대입**해 되돌린다. 되돌린 뒤 `resolvedOptions().timeZone`이 처음과 같음을 단언한다 | `apps/console-host/src/pages/cancellation/model/onsale.test.mjs` |

#### 확인했으나 문제 없음

- **R-T53 ⑪ 판정과 단언 대조**: −1ms 있음·정각 없음(P2, `RUNNING`), 상한 뒤(P3, 기록이 남은 것을 저장소 값으로 먼저 확인), `PAUSED` 없음 → 창 안 재개 뒤 있음(P4, 멈춘 동안 기록이 남고 다시 볼 시각도 뒤라 '상태'만이 까닭임을 단언), 미룸 없음(소형·창 밖)·`COMPLETED`(P5), 다른 진행 칸 그대로(P2 `withoutDeferral` 두 때 같음), 읽기 무부작용(P6, `markOnsaleDeferral` 횟수·일정 읽기 수·결제사 호출이 네 시각 읽기 전후 같음). P1은 미룸 시작의 ms 몫(250)으로 Timestamp `nanos`까지 본다. 상태는 proto에 넷뿐(`RUNNING`·`PAUSED`·`COMPLETED`·`REFUND_WINDOW`)이라 '멈춤·끝' 덮개에 빈 상태가 없다. 상한 경우는 정본대로 다시 볼 시각 = 시작 + 70분이 되어 '시각 지남'과 같은 판정이고, 정본 괄호("상한에 닿아 기록을 남긴 채 보내는 때 포함")를 회귀로 고정한다.
- **실제 gRPC 서버·클라이언트**: `@peaket/contracts/proto` `purchaseV1Refund` 설명자로 서버를 띄우고 같은 설명자의 `requestSerialize`·`responseDeserialize`로 부른다. 적재 옵션은 purchase-svc 제품 코드의 gRPC 서버들과 같다(`keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true`). 그래서 칸 이름이 틀리거나(낙타 꼴 등) proto에 칸이 없으면 직렬화가 지워 실패한다. 없음 쪽은 `msOf`가 `undefined`만 받아, 구현이 빈 Timestamp(0초)를 실으면 실패한다(정본 '싣지 않는다'와 맞음). 처리기는 `new EventRefundGrpcController(service, { nowMs: clock })`로 `start.ts`와 같은 조립이다. 실제 포트·동적 패키지 타입에 `real-time`·`type-escape` 표기가 있고 `afterEach`가 서버·클라이언트를 닫는다. ops O1·O2도 같은 설명자 서버를 지난다.
- **미룸을 실제 서비스 판정으로 만듦**: 미룸은 시험이 요청 값에 넣지 않고 실제 `EventRefundService`(`start`·`apply`·`pause`·`resume`·`runDue`)가 `CachedOnsaleCalendar`·`@peaket/onsale-window` 판정으로 남긴다. 각 시험이 먼저 저장소의 미룸 값을 정본 값(T−5분 ~ T+60분, T−10분 ~ T+60분)으로 단언한다. 가짜는 시계(주입)·일정 원천(포트 `OnsaleOpensSource`를 `implements`)·결제사 취소기(포트 타입, 기록만)·메모리 저장소의 통과 감시(`MemoryEventRefundStore` 상속, 위임만)뿐이다. 내부 업무 로직 모킹 없음. 구현 쪽 새 함수(`activeOnsaleDeferralOf`)를 가져오지 않아 경계에서만 본다.
- **O3·O4(⑫)**: 가짜는 포트 `EventRefundReader`뿐이고 응용 조립·`views.ts` 응답 스키마·platform `contractRouteSchema`를 지난 HTTP 본문을 본다. 없으면 키 없음까지 본다. O3 두 역할(operator·viewer)은 d5 '모든 관제 역할이 본다'와 맞아 계획보다 넓힌 것이 타당하다. O4는 파트너 경로가 회차 소속 확인(`EventOwnerLookup`)을 요구해 별도 조립이 필요하고, 같은 미룸 포함 진행 답을 읽었음을 `refundProgress {30, 8, 5}`로 확인한 뒤 모든 깊이의 키·본문 글자에 미룸이 없음을 본다(거짓 통과 아님). 공유 `behaviour` 값은 `finally`로 되돌린다.
- **O2**: 한 칸만(둘)·같음·뒤집힘·둘 다 없음 다섯 경우. 기준 트리에선 직렬화가 지워 통과하지만 구현 뒤에는 어댑터 규칙을 실제로 가른다(회귀 고정, 계획대로).
- **⑬ 콘솔 시간대(KST)**: C2가 d5 행의 문구·예시 꼴을 먼저 대조하고, 시스템 시간대를 `America/Los_Angeles`로 바꾼 채 `12/8(화) 14:20 KST`, 날짜·요일이 넘어가는 UTC 15:00 → `12/9(수) 00:00`, 월·일 0 안 채움·시·분 두 자리(`1/5(화) 08:05`)를 본다. 이 기계에서 `TZ` 대입이 실제로 시간대를 바꿈을 확인했다(14 → 21시). 그래서 지역 시각(`getHours` 등)에 기댄 구현은 KST 기계에서도 실패한다. 요일 값은 직접 계산과 맞다. 되돌림 문제만 RV-02.
- **C1·C3**: 이름공간 가져오기라 시험별 실패, 모양 틀림 13가지, 모르는 키 버림, `progressOf` 열거하지 않는 속성과 기존 키 목록(기존 `live.test.mjs` 86행 단언과 같은 목록, 그 파일은 고치지 않음), `detailView` 경유까지 본다.
- **C4(둘로 나눔)**: ① 조건부·모델 문구 사용·`banner-warning`·`role="status"`·역할로 감싸지 않음·TSX에 문구 없음·화면 시계 없음, ② 기존 배선 그대로·조건 자리 한 곳(⑬ '한 번 보이고'). 나눈 것은 실패 까닭을 가르려는 것이라 타당하다. 원천 글 검사라 약한 것은 계획 §3.3이 적었고 §4 K2가 실제 그리기를 본다. 조건 정규식은 JSX 안 조건과 `const x = progress.onsaleDeferral ? … : null` 꼴을 모두 받으며 `className`·`role`·모델 경로는 계획 §2.4가 정한 값이라 구현을 부당하게 묶지 않는다(`ProgressBlock`이 같은 파일 576행에 있어 '위나 안' 둘 다 잡힌다).
- **계획과 다르게 한 곳**: P1b(정본 ⑪이 `REFUND_WINDOW`를 말함, 타당. 경계 빠짐만 RV-01), O3 두 역할(타당), O4 별도 조립(소속 확인 때문에 필요, 타당), C2 시간대 바꿈(Intl·지역 설정에 기대지 않음을 실제로 가르려면 필요, 되돌림만 RV-02), C4 둘로 나눔(타당).
- **안티패턴**: 고정 대기·벽시계 단언 없음(시계 주입), `as unknown as`는 설명자 동적 타입 한 곳에 `type-escape` 표기, 타입 없는 `vi.fn`·`vi.mock` 없음, `.only`·`skip` 없음, 단언 없는 시험 없음, `await` 빠짐 없음. 실제 포트는 계획 §3.1이 정했고 기존 ops 시험과 같은 방식이며 `real-time` 표기가 있다.
- **장부**: `ledger --scope "R-T53"` 13항목 모두 '자동 시험'.
- **감독에게 알림(시험 지적 아님)**: 장부는 R-T53을 A등급 대상으로 센다(F-07-8 행 장부 범위). 이 묶음은 기능 행 F-07-15가 B이고 장부 범위가 `-`라 B로 진행했다. 기록 담당이 F-07-15 행 장부 범위를 `R-T53 ⑪~⑬`으로 바꾸면 §8.6 'A등급 손 확인' 첫 항목(장부 범위에 A 대상 항목이 든 기능)에 걸릴 수 있으니, 범위를 바꿀지 정할 때 함께 본다.

#### 다시 보기(리뷰 반영 `96a476370`, 고친 곳만)

| RV | 고친 것 | 다시 본 결과 | 상태 |
| --- | --- | --- | --- |
| RV-01 | P1b 이름에 −1ms·정각을 적고, 같은 gRPC 직렬화 클라이언트로 시계만 옮겨 다시 볼 시각 −1ms에 상태 `REFUND_WINDOW`·두 칸(T−5분·T+60분), 정각에 상태 `REFUND_WINDOW`·두 칸 없음·저장 미룸 남음·다른 칸 같음을 단언한다 | 정본 ⑪의 `REFUND_WINDOW` 경계 양쪽을 덮는다. 시각을 보지 않고 `REFUND_WINDOW`면 싣는 구현은 정각 단언에서 실패한다. 기준 트리 단일 파일(`npx vitest run test/event-refund-onsale-deferral-progress.test.ts`): 실패 4·통과 3, P1b는 첫 칸 단언(184행)에서 `undefined`로 의도대로 실패 | 닫힘 |
| RV-02 | C2가 바꾸기 전 `Intl…resolvedOptions().timeZone`을 적고, 바꾼 시간대가 먹었는지 단언하고, `finally`에서 `process.env.TZ = savedTz ?? originalZone`을 대입한 뒤 처음 시간대와 같은지 단언한다 | 원래 `TZ`가 있으면 그 값, 없으면 처음 시간대를 대입하므로 Node 24에서도 되돌아간다(앞서 이 기계에서 대입으로 되돌아옴을 확인). 기준 트리 단일 파일(`node --test src/pages/cancellation/model/onsale.test.mjs`): 실패 3·통과 0, C2는 `try` 안 `TypeError`(함수 없음)로 실패하고 `finally`의 되돌림 단언은 지나갔다(오류가 그 단언으로 바뀌지 않음). 바꾸기가 안 먹는 환경이면 시험이 그 사실로 실패해 거짓 통과를 막는다 | 닫힘 |

- **재리뷰 판정: 지적 모두 닫힘, 시험 고정(고정 커밋 `96a476370`).** 고친 곳 밖은 다시 보지 않았다(한 바퀴). 구현 담당은 이 커밋의 시험을 고치지 않고 §2를 구현한다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | claude-lanecs-f0715-plan | claude-opus-5-5 | 2026-12-08T12:55+09:00 | 2026-12-08T13:25+09:00 |
| test | claude-lanecs-f0715-test | claude-opus-5-5 | 2026-12-08T13:15+09:00 | 2026-12-08T13:45+09:00 |
| review | claude-lanecs-f0715-test-review | claude-opus-5-5 | 2026-12-08T13:44+09:00 | 2026-12-08T13:58+09:00 |
| test | claude-lanecs-f0715-test | claude-opus-5-5 | 2026-12-08T13:55+09:00 | 2026-12-08T14:05+09:00 |
| review | claude-lanecs-f0715-test-review | claude-opus-5-5 | 2026-12-08T14:01+09:00 | 2026-12-08T14:06+09:00 |
| impl | claude-lanecs-f0715-impl | claude-opus-5-5 | 2026-12-08T14:04+09:00 | 2026-12-08T14:16+09:00 |

- 시험·시험 리뷰·구현 담당이 자기 역할 커밋에서 자기 줄을 더한다. 같은 세션이 두 역할을 맡지 않는다.

## 열린 질문·막는 것

1. **Q-1 SCR-049 미수금 수동 전이 단추(감독·소유자)**: settlement §7은 "다음 화면 묶음"으로 미뤘지만 그 행이 BUILD_ORDER에 없고 d5 §7.10에 단추·문구·확인 대화상자 정의가 없다. 권장: 기능 행·정본이 약속하지 않은 화면이므로 F-07-15 목표 밖으로 두고(서버 API·감사로 끝), 만들기로 하면 d5 §7.10 정의와 새 행을 먼저 정한다. 이 묶음은 손대지 않는다. **소유자 답(2026-12-08)**: "만든다 (추천)". 정본 반영은 OWNER-DECISIONS-CS-2026-12-08(ADR-0448), 구현은 F-07-15-scr049.
2. **Q-2 미리보기 '예상 소요 옆 설명'(감독)**: d5 §7.8 ③의 "온세일 윈도우 동안 새 묶음 미룸 반영"은 예상 시간이 미룸을 계산한다는 뜻인데 지금 예상은 결제사별 처리 속도만 쓴다. 미리보기가 달력을 읽게 할지, 문구를 고칠지 정해야 한다. 이 묶음은 미리보기를 바꾸지 않는다.
3. **Q-3 데모 값에 `PEAKET_CORE_HTTP_URL`을 둘지(감독)**: 데모 bundle은 이 주소가 없어 미루기가 꺼져 있다(ADR-0404 결정 7). 이 주소는 판매 설정 사본 읽기·입장 기록 마감 환급 잇기도 함께 켠다. 이 묶음은 kind 확인 동안만 잠시 주고 뺀다. 늘 켤지는 데모 담당과 정한다.
4. **Q-4 kind 확인 자리와 담당(감독)**: §4는 공용 lane4-demo를 바꾸고(bundle 재시작·E-1 취소·회차 규모 SQL) 시드를 되돌린다. 다른 갈래가 쓰지 않는 시간을 잡아 주고, 브라우저 확인 담당(역할 이름 포함)을 정해 준다. GAT-130 T2를 이 묶음 끝에 합친 것은 이미지 다시 빌드와 시드 되돌리기를 한 번만 하려는 것이다. GAT-130만 먼저 닫고 싶으면 지금 이미지(ops 실패율 고침 없음)로 SCR-043·060·047만 따로 볼 수 있으나 kind 작업이 두 번이 된다(권장하지 않음).
5. **Q-5 d5 §7.8의 옛 문장(기록 담당)**: "일시정지·재개는 재개 조건(…)을 읽는 계약이 없어 이 묶음에서 부르지 않는다"는 F-07-15(2026-11-27)가 재개 조건·일시정지·재개를 이은 뒤 낡았다. 이 계획은 그 문장을 고치지 않았다(범위 밖). 기록 담당이 F-07-15를 닫을 때 함께 고친다.

## 기록과 다음

- 이 커밋: `docs(plan): F-07-15-defer — 온세일 미룸을 관제 진행률·SCR-047에 싣고 GAT-130·GAT-120 T2를 kind로 보는 계획 (F-07-15-defer, R-T53)`. 꼬리말 `Role: plan`, `Agent-Session: claude-lanecs-f0715-plan`, `Agent-Model: claude-opus-5-5`, `Batch: F-07-15-defer`, `Batch-Order: test-first`. B등급이라 `Batch-Grade`를 달지 않는다.
- 다음: 시험 담당이 §3.1~§3.3을 쓰고 '실패 확인'을 채운다 → 새 세션 시험 리뷰 → 시험 고정 → 구현(§2, 계약 `gen` 포함) → §4 kind 브라우저 확인 → 기록.
- 기록 담당 몫: BUILD_ORDER F-07-15 행(상태 `완료`, 장부 범위 `-` → `R-T53 ⑪~⑬`로 바꿀지 감독 판단), GAT-120 줄 체크(ADR-0418 결정 8: F-07-15 행이 끝날 때), GAT-130 줄 체크(T2 끝, T4는 꼬리), `node tools/ci/ledger.mjs` 다시 쓰기, ADR-0404 상태 줄에 '결정 6의 남은 몫은 F-07-15-defer가 닫음' 한 줄, Q-5 문장, `docs/lanes/lane5-cleanup.md`의 RV0715 줄 가운데 이 묶음이 닫은 것 없음 확인.
