# 작업 계획: FIX-problem-titles-2026-12-10 — 미수금 오류 제목을 openapi 표준 title+detail로 맞춘다

- **무엇**: `develop` CI 48365013374(`97d3502de`)의 `packages/platform/test/problem-types.test.ts` PRF192가 제목 불일치 4건으로 실패했다. F-07-15-cursor(R-990, `6fdcf37f3`)가 미수금 목록 경로에 넣은 `invalid-query`·`payout-dependency-unavailable` 오류의 `title`이 정본 `docs/api/openapi.yaml`의 `x-peaket-problem-types`와 다르다. 네 자리의 `title`을 정본 제목으로 바꾸고, 지금 제목에 있던 구체 사정은 RFC 9457 `detail`로 옮긴다. 오류 이름(`type`)·상태 코드·경로·동작은 바꾸지 않는다. 이 문서는 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다.
- **바탕**: 작업 폴더 `D:/ticketpass/.claude/worktrees/fix-problem-titles`, 가지 `fix/problem-titles-2026-12-10`, 기준 `origin/develop` `97d3502de`(병합 열차의 R-988~R-990 기록 표 커밋).
- **묶음 ID와 차례**: `FIX-problem-titles-2026-12-10`. **B등급 CI 고침, 시험 먼저**(계획 → 시험(기준 트리 실패) → 시험 리뷰(고정) → 구현 → 기록, `docs/architecture.md` §8.6). `Batch-Grade`·`Batch-Kind`·`Batch-Order` 없음. B라 구현 리뷰 없음. 기록 번호는 **R-991**이고, 열차 뒤 **CI 한 번**으로 닫는 후속 고침이다.
- **정본**: [`docs/api/openapi.yaml`](../../api/openapi.yaml) `x-peaket-problem-types`의 `invalid-query`(400)·`payout-dependency-unavailable`(503), [`docs/api/guidelines.md`](../../api/guidelines.md) §2 '한 `type`은 언제나 같은 상태 코드와 같은 `title`', [`docs/architecture.md`](../../architecture.md) §8.6(묶음 절차), `packages/platform/src/problem.ts`의 `ProblemError`(`detail` 선택 칸).
- **말 풀이**: 'Problem Details'는 HTTP 오류를 `type`·`title`·`status`·`detail` 같은 칸으로 적는 표준(RFC 9457)이다. `type`은 오류의 이름(URI)이고 `title`은 그 이름의 고정된 사람용 제목, `detail`은 이번 요청에서 무엇이 틀렸는지 적는 칸이다. 'PRF192'는 서비스 코드의 오류 객체 글자를 읽어 `type`·`status`·`title`이 정본 목록과 같은지 보는 시험이다. '객체 글자'는 `{ type: '…', status: …, title: '…' }`처럼 코드에 그대로 적힌 모양을 말한다. '리터럴'은 변수나 함수 인자로 감싸지 않고 코드에 직접 적은 값을 말한다.

## 1. 목표

1. **CI의 PRF192를 초록으로 만든다.** 네 자리의 `title`을 정본 제목으로 바꾸면 `packages/platform/test/problem-types.test.ts`의 `titles` 단언이 빈 배열이 된다.
2. **같은 `type`은 같은 제목을 쓴다.** `invalid-query`는 언제나 `목록 조건이 올바르지 않습니다`, `payout-dependency-unavailable`은 언제나 `지급 서비스에 연결하지 못했습니다`다. 지금 제목에 있던 구체 사정(`limit`·`status`·커서·응답 모양)은 `detail`로 옮겨 잃지 않는다.
3. **동작·계약을 바꾸지 않는다.** 오류 이름·상태 코드·경로·분기 조건·로그의 `Error.message`를 그대로 둔다. `ProblemError`는 `super(init.detail ?? init.title)`이라 옛 제목을 `detail`로 옮기면 `Error.message`도 같다.
4. **네 오류의 HTTP 본문을 좁게 고정한다.** payment 내부 미수금 목록의 400 세 가지와 ops 어댑터의 503 한 가지를 실제 HTTP·어댑터 경계에서 `status`·`type`·`title`·`detail`로 단언해, 다음에 누가 제목을 되돌리면 PRF192보다 먼저 빨개지게 한다.
5. **기록 R-991을 남긴다.** 열차의 R-988~R-990 표 뒤를 잇는 한 줄이며, 이 고침은 열차 뒤 CI 한 번으로 닫는다.

## 2. 비목표

- `docs/api/openapi.yaml`·`packages/contracts`·`packages/api-client`를 고치지 않는다. 정본 제목은 이미 옳고, 이 고침은 코드를 정본에 맞춘다. 계약 생성물도 바뀌지 않는다.
- 오류 `type` 이름·상태 코드·경로·분기 조건·응답 스키마의 필수 칸을 바꾸지 않는다. `detail`은 `Problem` 스키마가 이미 받는 선택 칸이라 계약 위반이 아니다([openapi `Problem`](../../api/openapi.yaml) 641~648행).
- **공장(factory)과 생성자 호출 꼴의 제목을 고치지 않는다.** PRF192는 객체 글자의 `title: '…'`만 읽고, 변수 `title`·`new SettlementProblem('…', …)` 꼴은 보지 못한다. 해당 자리는 아래 3.4에 적었고, 이번 범위 밖이다.
- 미수금 커서 인코딩·정렬·상태 필터·[더 보기] 화면·콘솔 문구·감사 로그·감시 지표를 바꾸지 않는다.
- 다른 CI 실패, 다른 서비스의 `invalid-query` 422/400 제목, 생성자 꼴 오류 전체 정리(`FIX-problem-types`가 넘긴 `FIX-problem-ctor`류)를 함께 하지 않는다.
- `skip`·`todo`·`.only`·재시도·고정 대기로 통과시키지 않는다.
- 계획 담당은 병합·푸시하지 않는다. 이 계획 커밋만 남긴다.

## 3. 원인과 증거

### 3.1 CI 실패

- 실행 **48365013374**(`develop` `97d3502de`), 잡 `node / node`가 `Failed: @peaket/platform#test`로 멈췄다. 실패한 시험은 `PRF192_서비스 코드의 이름 붙은 오류는 모두 목록에 있고 상태 코드와 제목이 같다`다.
- PRF192의 `titles` 단언이 낸 네 줄은 정확히 이것이다.

```text
ops-svc payout-dependency-unavailable '미수금 목록 응답 모양이 맞지 않습니다'
payment-svc invalid-query 'limit이 맞지 않습니다'
payment-svc invalid-query 'status가 맞지 않습니다'
payment-svc invalid-query '미수금 목록 커서가 맞지 않습니다'
```

- `missing`·`status` 단언은 비어 있었다. 오류 이름과 상태 코드는 정본과 맞고, **제목만** 네 곳이 어긋난 상태다.

### 3.2 정본 제목과 `detail`

| 이름 | 상태 | 정본 `title` | 정본 자리 |
| --- | --- | --- | --- |
| `invalid-query` | 400 | `목록 조건이 올바르지 않습니다` | `docs/api/openapi.yaml` 214행 |
| `payout-dependency-unavailable` | 503 | `지급 서비스에 연결하지 못했습니다` | `docs/api/openapi.yaml` 334행 |

- `docs/api/guidelines.md` §2는 "한 `type`은 언제나 같은 상태 코드와 같은 `title`"을 요구한다. 같은 이름의 오류가 상황마다 다른 제목을 내면 클라이언트가 `type`으로 분기할 수 없고, 화면 문구도 제각각이 된다.
- 구체 사정은 `detail`이 맡는다. `ProblemError`는 `detail`을 선택으로 받고(`packages/platform/src/problem.ts` 17행), `ProblemFilter`가 본문에 `detail`을 싣는다(`packages/platform/src/problem-filter.ts` 84행). `Problem` 스키마에도 `detail: { type: string }`이 있다(openapi 648행).
- `ProblemError`의 `Error.message`는 `init.detail ?? init.title`이다(problem.ts 38행). 옛 제목을 `detail`로 옮기면 로그에 남는 메시지가 그대로라 운영 관측도 바뀌지 않는다.

### 3.3 왜 네 자리인가

네 자리 모두 F-07-15-cursor 구현 커밋 `6fdcf37f3`(R-990)이 더하거나 고친 줄이다. 커밋의 diff에서 `payment` 컨트롤러의 `limit`·`status`·커서 검사와 `ops` 어댑터의 응답 모양 닫기가 새로 들어왔고, 그때 정본 제목 대신 상황 설명을 `title`에 넣었다.

| # | 파일:줄 | 지금 코드의 `title` | `type`/`status` | 고친 뒤 `title` + `detail` |
| --- | --- | --- | --- | --- |
| 1 | `services/ops-svc/src/modules/payouts/adapters/payment-http.ts:173` | `미수금 목록 응답 모양이 맞지 않습니다` | `payout-dependency-unavailable`/503 | `지급 서비스에 연결하지 못했습니다` + `미수금 목록 응답 모양이 맞지 않습니다` |
| 2 | `services/payment-svc/src/modules/settlement/inbound/internal-settlement.controller.ts:153` | `status가 맞지 않습니다` | `invalid-query`/400 | `목록 조건이 올바르지 않습니다` + `status가 맞지 않습니다` |
| 3 | 같은 파일 `:433` | `limit이 맞지 않습니다` | `invalid-query`/400 | `목록 조건이 올바르지 않습니다` + `limit이 맞지 않습니다` |
| 4 | 같은 파일 `:437` | `미수금 목록 커서가 맞지 않습니다` | `invalid-query`/400 | `목록 조건이 올바르지 않습니다` + `미수금 목록 커서가 맞지 않습니다` |

### 3.4 PRF192가 보는 것과 못 보는 것

- PRF192는 `services/*/src`와 `packages/platform/src`의 `.ts` 파일에서 `{ … }` 객체 글자를 찾아, 그 층에 `type: '…'`, `status: <숫자>`, `title: '…'`이 모두 **글자 그대로** 있을 때만 읽는다(`packages/platform/test/problem-types.test.ts` 72~124행). 변수 `title`, 생성자 자리 인자, 다른 파일의 오류 표는 읽지 않는다.
- 계획 담당이 PRF192의 파서 규칙을 저장소 밖 임시 스크립트로 옮겨 이 트리를 대조했다(2026-12-10). 결과는 `type` 560개, 읽은 객체 글자 845개, `missing` 0, `status` 0, `titles` 정확히 위 네 줄이었다. 같은 스크립트에서 네 자리의 `title`만 정본으로 바꾸고 옛 제목을 `detail`로 옮긴 트리를 다시 본 결과 `titles`는 빈 배열이었다.
- **PRF192가 못 보는 같은 뜻의 제목**(이번에 고치지 않음):
  - `services/ops-svc/src/modules/payouts/inbound/payouts.controller.ts` 94~96행의 `bad(title)` 공장과 호출부 99·107·255행. `title`이 변수라 PRF192가 읽지 못한다. 이 공장은 미수금뿐 아니라 지급 묶음·정산서 목록의 `limit` 검사에도 함께 쓰인다.
  - `services/payment-svc/src/modules/settlement/inbound/internal-settlement.controller.ts` 88~90행의 `bad(title)`(422 `invalid-query`)와 142~145행의 `invalidQuery()` 공장. 역시 변수라 읽지 못한다.
  - `services/payment-svc/src/modules/settlement/application/settlements.ts:712`, `adapters/memory-settlement-store.ts:745`, `adapters/db/drizzle-settlement-store.ts:1371`의 `new SettlementProblem('invalid-query', 400, '미수금 목록 커서가 맞지 않습니다')`. 생성자 자리 인자라 읽지 못한다. 컨트롤러가 같은 `decodeReceivableCursor`로 먼저 거절하므로 HTTP 경로에서는 이 줄에 닿지 않는다.
- **결정**: 이번 고침은 PRF192가 실제로 빨개진 **네 객체 글자만** 고친다. 공장·생성자 꼴까지 한 번에 정리하면 공용 공장의 다른 목록 경로 제목과 422 경로까지 함께 바뀌어, CI 한 번으로 닫는 B 고침의 크기를 넘는다. 이 결정은 `FIX-problem-types`가 생성자 꼴 166개 조합을 `FIX-problem-ctor`로 넘긴 선례와 같은 선이다. 남은 비정본 제목은 10절에 후속으로 적는다.
- 같은 이유로 `services/ops-svc/src/modules/payouts/adapters/payment-http.ts`의 `#json`이 payment 4xx의 `detail`을 버리고 `title`만 전하는 점(25~27행)도 이번에 고치지 않는다. ops 컨트롤러가 `limit`·`status`·커서를 먼저 검사해 이 4xx가 콘솔까지 올 일이 드물고, `detail` 전달은 별도 동작 변경이다.

### 3.5 응답 본문에서 달라지는 것

- 네 오류의 HTTP 본문에 `detail` 한 칸이 **더 생긴다**. `status`·`type`·`instance`·`traceId`는 그대로이고 `title`만 정본 값으로 바뀐다. `Problem` 스키마가 `detail`을 선택 칸으로 이미 받으므로 계약 변경이 아니다.
- `Error.message`는 `detail ?? title`이라 옛 제목과 같은 문자열이 된다. 로그·감사·경보 문구는 바뀌지 않는다.
- 콘솔은 오류 본문의 `title`을 그대로 보여 주는 자리가 있다(`apps/console-host/src/pages/settlements/ui/ConnectedPage.tsx` 740행 `problemText`). 이번 네 오류는 목록 조회 실패라 728~743행의 `problemText`를 타고, `title`이 정본 제목으로 바뀌고 `detail`은 화면에 쓰이지 않는다. 문구가 더 일반적으로 보이지만, 같은 `type`의 다른 오류와 같은 제목을 쓰게 되는 정본 동작이다. 화면 코드는 고치지 않는다.

## 4. 고칠 코드

정확히 네 줄만 바꾼다. 아래 밖의 줄은 건드리지 않는다.

### 4.1 `services/ops-svc/src/modules/payouts/adapters/payment-http.ts:173`

```ts
// 지금
throw new ProblemError({ type: 'payout-dependency-unavailable', status: 503, title: '미수금 목록 응답 모양이 맞지 않습니다' });

// 고친 뒤
throw new ProblemError({
  type: 'payout-dependency-unavailable',
  status: 503,
  title: '지급 서비스에 연결하지 못했습니다',
  detail: '미수금 목록 응답 모양이 맞지 않습니다',
});
```

- 한 줄로 유지해도 되고, 위처럼 여러 줄로 나눠도 된다. 중요한 것은 `title`이 정본 글자 그대로이고 옛 제목이 `detail`에 있다는 점이다.

### 4.2 `services/payment-svc/src/modules/settlement/inbound/internal-settlement.controller.ts:153`

```ts
// 지금
throw new ProblemError({ type: 'invalid-query', status: 400, title: 'status가 맞지 않습니다' });

// 고친 뒤
throw new ProblemError({ type: 'invalid-query', status: 400, title: '목록 조건이 올바르지 않습니다', detail: 'status가 맞지 않습니다' });
```

### 4.3 같은 파일 `:433`

```ts
// 지금
throw new ProblemError({ type: 'invalid-query', status: 400, title: 'limit이 맞지 않습니다' });

// 고친 뒤
throw new ProblemError({ type: 'invalid-query', status: 400, title: '목록 조건이 올바르지 않습니다', detail: 'limit이 맞지 않습니다' });
```

### 4.4 같은 파일 `:437`

```ts
// 지금
throw new ProblemError({ type: 'invalid-query', status: 400, title: '미수금 목록 커서가 맞지 않습니다' });

// 고친 뒤
throw new ProblemError({ type: 'invalid-query', status: 400, title: '목록 조건이 올바르지 않습니다', detail: '미수금 목록 커서가 맞지 않습니다' });
```

### 4.5 하지 않는 것

- `title`을 변수·상수로 빼지 않는다. PRF192가 다시 못 읽게 되어 회귀 가드가 약해진다.
- `receivableStatuses`나 `listReceivables`를 공장 함수로 감싸지 않는다. 이번 고침은 네 리터럴의 제목 교체뿐이다.
- `detail`에 영문 코드(`too-many-rows` 같은)를 넣지 않는다. 지금 제목의 한국어 문장을 그대로 옮긴다.

## 5. 시험 계획

이름 앞에 `FIXPT`와 세부 번호를 단다. 장부 기능이 아니라 `trace-check --ids` 대상이 아니다. `skip`·`only`·`retry`·고정 대기 없음. 단언 값은 이 계획과 정본 파일에서 가져온다.

| ID | 파일 | 층 | 지킬 것 | 기준 트리 |
| --- | --- | --- | --- | --- |
| `FIXPT ①` | `services/payment-svc/test/settlement-receivable-http.test.ts`(새) | Vitest HTTP | `GET /internal/v1/settlements/receivables?limit=0`이 400이고 본문 `type`이 `/invalid-query`로 끝나며 `title`이 `목록 조건이 올바르지 않습니다`, `detail`이 `limit이 맞지 않습니다`다 | 실패: `title`이 `limit이 맞지 않습니다`, `detail` 없음 |
| `FIXPT ②` | 같은 파일 | Vitest HTTP | `?status=CLOSED`가 400이고 같은 정본 `title`, `detail`이 `status가 맞지 않습니다`다 | 실패: `title`이 `status가 맞지 않습니다`, `detail` 없음 |
| `FIXPT ③` | 같은 파일 | Vitest HTTP | `?cursor=not-a-cursor`가 400이고 같은 정본 `title`, `detail`이 `미수금 목록 커서가 맞지 않습니다`다 | 실패: `title`이 `미수금 목록 커서가 맞지 않습니다`, `detail` 없음 |
| `FIXPT ④` | `services/ops-svc/test/receivable-list.test.ts`(기존 `F07C ⑤` 옆에 추가) | Vitest 어댑터 | payment가 200으로 `nextCursor: ''`(또는 숫자·없음)을 주면 `HttpPayoutPaymentClient.listReceivables`가 503 `payout-dependency-unavailable`이고 `title`이 `지급 서비스에 연결하지 못했습니다`, `detail`이 `미수금 목록 응답 모양이 맞지 않습니다`다 | 실패: `title`이 `미수금 목록 응답 모양이 맞지 않습니다`, `detail` 없음 |

- **기존 PRF192가 넓은 가드다.** `pnpm --filter @peaket/platform test test/problem-types.test.ts`의 `PRF192_…`가 서비스 코드 전체를 읽어 네 자리의 정본 제목을 확인한다. 새 시험은 그 가드가 잡지 못하는 HTTP 본문(정확한 `detail` 포함)을 좁게 고정하는 보조 가드다.
- **payment 시험 모양**: `services/payment-svc/test/settlement-flow-support.ts`의 `settlementFlow({ now })`를 `beforeEach`에서 띄우고 `afterEach`에서 닫는다. `flow.svc.http.inject({ method: 'GET', url: '/internal/v1/settlements/receivables?...' })`로 실제 컨트롤러·Problem 필터·직렬화를 지나간다. `JSON.parse(r.payload)` 본문에서 `status`(HTTP와 본문), `type`, `title`, `detail`을 단언한다. 내부 토큰은 이 조립에서 걸지 않으므로 붙이지 않는다(기존 `settlement-expiry-http.test.ts`와 같은 방식).
- **ops 시험 모양**: 기존 `receivable-list.test.ts`의 `stubFetch`·`jsonResponse`를 그대로 쓰고, 깨진 페이지(예 `{ items: [], nextCursor: '' }`)를 200으로 준 뒤 `expect(client.listReceivables({ limit: 2 })).rejects.toMatchObject({ status: 503, type: expect.stringMatching(/\/payout-dependency-unavailable$/), title: '지급 서비스에 연결하지 못했습니다', detail: '미수금 목록 응답 모양이 맞지 않습니다' })`로 본다. 기존 `F07C ④`·`F07C ⑤`의 단언은 고치지 않는다.
- **기준 트리 실패**: 새 네 시험 모두 정본 `title`·`detail` 단언에서 실패해야 한다. `status`·`type` 단언은 기준 트리에서도 통과한다(동작·이름이 이미 맞다는 증거). 시험 담당은 `## 8. 실패 확인`에 네 실패의 실제 문장과 통과한 `status`·`type` 단언을 적는다.
- **시험이 증명하지 않는 것**: 콘솔 화면이 정본 제목을 어떻게 보여 주는지는 화면 시험이 아니다. 이번 고침은 서버 오류 본문만 바꾸고 콘솔 코드를 바꾸지 않는다. 필요하면 별도 화면 확인 묶음이다.

## 6. 손댈 파일

| 역할 | 파일 | 바꿀 것 |
| --- | --- | --- |
| 계획 | `docs/review/plans/FIX-problem-titles-2026-12-10.md` | 이 문서만. 코드·시험·계약·생성물은 건드리지 않는다 |
| 시험 | `services/payment-svc/test/settlement-receivable-http.test.ts`(새) | `FIXPT ①`~`③` 세 시험 |
| 시험 | `services/ops-svc/test/receivable-list.test.ts` | `FIXPT ④` 한 시험 추가. 기존 시험 본문·단언은 그대로 |
| 구현 | `services/ops-svc/src/modules/payouts/adapters/payment-http.ts` | 173행의 `title`·`detail` 한 줄 |
| 구현 | `services/payment-svc/src/modules/settlement/inbound/internal-settlement.controller.ts` | 153·433·437행의 `title`·`detail` 세 줄 |
| 기록 | `docs/PROGRESS.md`, `docs/review/consistency-review.md`, `docs/00-summary.md` §4 | R-991 한 줄과 이 고침의 결과. 기록 담당 몫 |

- **고치지 않는 곳**: `docs/api/openapi.yaml`, `packages/contracts`, `packages/api-client`, `apps/console-host`, `deploy/`, `infra/`, `loadtest/`, 다른 서비스, 다른 계획 문서. `packages/platform`의 시험·구현도 고치지 않는다(PRF192는 그대로가 가드다).
- 이 worktree에는 `node_modules`가 없다. 시험 담당이 첫 단계에서 `corepack pnpm install --frozen-lockfile`로 설치한다(잠금 파일은 바뀌지 않아야 한다).

## 7. 차례와 게이트

| 차례 | 하는 일 | 남기는 곳 |
| --- | --- | --- |
| 1. 계획 | 이 파일. 코드·시험·설정은 고치지 않는다 | 이 파일, `docs(plan)` |
| 2. 시험 | `FIXPT ①`~`④`를 쓰고 기준 트리 실패를 `## 8. 실패 확인`에 적는다 | `test(payment,ops)`, `## 8` |
| 3. 시험 리뷰 | 시험을 쓰지 않은 새 세션이 계획·diff·기준 실패를 보고 `### 시험 리뷰`에 판정. B라 구현 리뷰 없음 | `docs(review)`, `### 시험 리뷰` |
| 4. 구현 | 4절 네 줄만 고치고 고정 시험 통과. 시험 파일은 고치지 않는다 | `fix(payment,ops)`, `## 시험 결과` |
| 5. 기록 | 감독이 정한 R-991로 `docs/PROGRESS.md`·정합 표·요약을 고친다 | `docs(records)` |

게이트 명령(각 역할 커밋 뒤, 저장소 뿌리):

```bash
corepack pnpm install --frozen-lockfile
pnpm --filter @peaket/platform test test/problem-types.test.ts
pnpm --filter @peaket/payment-svc test test/settlement-receivable-http.test.ts
pnpm --filter @peaket/ops-svc test test/receivable-list.test.ts
pnpm exec turbo run typecheck --filter=@peaket/payment-svc --filter=@peaket/ops-svc
pnpm lint
python -X utf8 tools/doc-check/check_all.py
node tools/ci/roles-check.mjs --base origin/develop --head HEAD
```

- **PRF192**: `packages/platform` 시험은 정본 openapi와 서비스 코드 전체를 읽어 기본 5초를 넘길 수 있다. 시험 자체가 30초 한도를 두고 있으니 그대로 둔다. 결과는 2 통과(파서 자체 시험 1 + PRF192 1)여야 한다.
- **payment 시험**: `settlementFlow`가 매 시험 앱을 띄우므로 세 시험이 느릴 수 있다. `beforeEach`/`afterEach`로 격리하고 고정 대기를 넣지 않는다. payment `vitest.config.mjs`에는 서비스 기본 `testTimeout`이 없어 Vitest 기본 5초를 쓴다. 첫 부팅이 5초를 넘기면 시험별 `timeout: 30_000`을 두되, 이는 시험 한도이지 고정 대기가 아니다. 계획 단계에서는 미리 넣지 않고 시험 담당이 실측해 필요할 때만 넣는다(넣었다면 시험 리뷰에 까닭을 적는다).
- **ops 시험**: `receivable-list.test.ts` 전체가 돌아 기존 `F07C ④`·`⑤`와 새 `FIXPT ④`가 함께 통과해야 한다.
- **typecheck**: platform을 바꾸지 않지만 두 서비스의 타입 검사를 돌린다. platform `dist`가 없으면 turbo `^build`가 먼저 빌드한다.
- **lint**: 뿌리 ESLint. 새 시험 파일도 검사 대상이다.
- **doc-check**: 이 계획과 기록 문서만 바뀌므로 오류 0을 확인한다. 경고는 이번 변경 밖의 기존 경고만 있어야 한다.
- **roles-check**: 계획만 있을 때는 시험·리뷰·구현 커밋이 없어 `[구성]` 실패가 정상이다. 시험·시험 리뷰·구현이 쌓인 뒤 초록을 본다. `Batch-Grade`가 없어 A 구현 리뷰 검사는 돌지 않는다.
- **한 번의 후속 CI**: 이 고침은 열차(R-988~R-990) 뒤 `develop` CI 한 번으로 닫는다. 푸시 뒤 `node / node`의 `@peaket/platform#test`가 초록인지가 최종 판정이다. 그 실행이 이 네 제목 밖의 이유로 빨가면 범위를 넓히지 말고 감독에게 알린 뒤 별도 묶음으로 기록한다.

## 8. 실패 확인

계획 담당은 `node_modules`가 없어 CI 로그와 PRF192 파서 규칙을 옮긴 정적 대조로 네 자리를 확인했다. 시험 담당이 2026-12-10 `corepack pnpm install --frozen-lockfile` 뒤 기준 트리(`08845c8d7`, 제품 코드는 `97d3502de`와 같다)에서 실제 Vitest로 아래를 채웠다.

| 검사 | 결과 | 근거 |
| --- | --- | --- |
| CI 48365013374 `node / node` | 실패, `Failed: @peaket/platform#test`, PRF192 `titles` 네 줄 | 3.1 |
| PRF192 파서 규칙 정적 대조(계획 담당) | `type` 560개, 객체 글자 845개, `missing` 0, `status` 0, `titles` 정확히 네 줄 | `packages/platform/test/problem-types.test.ts` 72~124행 규칙을 저장소 밖 임시 스크립트로 옮겨 `docs/api/openapi.yaml` 35행부터의 목록과 대조 |
| 같은 대조, 네 자리를 정본 `title`+`detail`로 바꾼 트리 시뮬레이션 | `titles` 빈 배열 | 4절의 네 교체를 메모리에서 적용해 재대조 |
| `pnpm --filter @peaket/platform test test/problem-types.test.ts`(기준 트리 실행) | **1 실패·1 통과**(2). PRF192 `titles`가 정확히 네 줄이다(아래) | 2026-12-10 실행 |
| `pnpm --filter @peaket/payment-svc test test/settlement-receivable-http.test.ts`(기준 트리 실행) | **3 실패**(3). 세 시험 모두 `status`·`type` 단언은 통과하고 `title`·`detail`만 실패한다(아래) | 2026-12-10 실행, 파일 11.29초·시험 3개 2686ms(첫 시험 2641ms는 조립 포함). 시험별 `timeout`은 넣지 않았다 |
| `pnpm --filter @peaket/ops-svc test test/receivable-list.test.ts`(기준 트리 실행) | **1 실패·5 통과**(6). 새 `FIXPT ④`만 `title`·`detail`에서 실패하고 기존 `F07C ④`·`⑤` 5개는 통과한다 | 2026-12-10 실행 |

- PRF192가 기준 트리에서 낸 네 줄(계획 3.1과 같다):

```text
ops-svc payout-dependency-unavailable '미수금 목록 응답 모양이 맞지 않습니다'
payment-svc invalid-query 'limit이 맞지 않습니다'
payment-svc invalid-query 'status가 맞지 않습니다'
payment-svc invalid-query '미수금 목록 커서가 맞지 않습니다'
```

- `FIXPT ①`~`③` 실패 문장(요지). 세 시험 모두 HTTP 400과 본문 `status: 400`, `type: …/invalid-query`는 실제 값과 맞았고, `title`이 옛 제목이며 `detail`이 없어서 실패했다.

```text
① ?limit=0          : title 'limit이 맞지 않습니다'(정본 '목록 조건이 올바르지 않습니다'), detail 없음(정본 'limit이 맞지 않습니다')
② ?status=CLOSED    : title 'status가 맞지 않습니다'(정본 '목록 조건이 올바르지 않습니다'), detail 없음(정본 'status가 맞지 않습니다')
③ ?cursor=not-a-cursor: title '미수금 목록 커서가 맞지 않습니다'(정본 '목록 조건이 올바르지 않습니다'), detail 없음(정본 '미수금 목록 커서가 맞지 않습니다')
```

- `FIXPT ④` 실패 문장(요지): `ProblemError { status: 503, type: …/payout-dependency-unavailable, title: '미수금 목록 응답 모양이 맞지 않습니다', detail: undefined }`가 기대 `{ title: '지급 서비스에 연결하지 못했습니다', detail: '미수금 목록 응답 모양이 맞지 않습니다' }`와 달라 실패했다. `status`·`type`은 실제 값과 맞았다.
- 기준 트리에서 `status`·`type` 단언이 통과한 것이 "동작은 그대로, 제목만 고친다"는 이 계획의 전제를 보여 준다. `title`·`detail` 단언만 실패했다.
- 네 줄의 파일·줄은 3.3 표와 같다. `git grep -n "미수금 목록 응답 모양이 맞지 않습니다\|limit이 맞지 않습니다\|status가 맞지 않습니다\|미수금 목록 커서가 맞지 않습니다"`로 다시 확인할 수 있다.

## 9. 리뷰

### 계획 자체 점검

- **정본 제목 철자**: `목록 조건이 올바르지 않습니다`(openapi 214행), `지급 서비스에 연결하지 못했습니다`(334행)를 그대로 옮겼다. `detail`은 지금 코드의 제목 문장을 그대로 쓴다.
- **최소 고침**: 제품 코드는 네 줄, 시험은 새 파일 하나와 기존 파일 한 곳이다. 오류 이름·상태·경로·분기·콘솔·계약을 건드리지 않는다.
- **PRF192와의 관계**: 네 자리는 모두 객체 글자라 PRF192가 읽는다. 고친 뒤 `titles`가 비고, 시뮬레이션으로 확인했다. 공장·생성자 꼴은 PRF192가 못 보므로 이번에 고치지 않는다는 결정과 근거를 3.4에 적었다.
- **동작 불변**: `ProblemError`의 `Error.message`가 `detail ?? title`이라 옛 제목을 `detail`로 옮기면 로그 메시지가 같다. HTTP 본문에는 `detail`이 더 생기지만 `Problem` 스키마가 받는 선택 칸이다.
- **시험**: 네 오류의 HTTP/어댑터 경계에서 `status`·`type`·`title`·`detail`을 모두 본다. 기존 PRF192가 넓은 가드, 새 시험이 좁은 가드다. `skip`·재시도·고정 대기 없음.
- **범위 밖**: 다른 서비스의 `invalid-query` 제목, 생성자 꼴 전체 정리, ops `#json`의 `detail` 전달, 콘솔 문구를 2절·3.4·10절에 적었다.

### 시험 리뷰

- 받은 것: 계획 커밋 `08845c8d7`, 시험 커밋 `d005abb22`, `git diff 08845c8d7..d005abb22`, `## 8. 실패 확인`, `peaket-test-antipatterns`.
- 확인한 것: 네 시험이 실제 HTTP/어댑터 경계를 지나는가, `title`·`detail`을 정확히 단언하는가, 기준 트리에서 `title`·`detail`만 실패하고 `status`·`type`은 통과하는가, 기존 `F07C ④`·`⑤` 단언을 약하게 바꾸지 않았는가, `skip`·`only`·`retry`·고정 대기가 없는가.

**실행 결과**(2026-12-10, 이 작업 폴더, `corepack pnpm install --frozen-lockfile` 뒤)

| 명령 | 결과 |
| --- | --- |
| `corepack pnpm --filter @peaket/platform test test/problem-types.test.ts` | **1 실패·1 통과**(2). PRF192 `titles`가 계획 3.1의 네 줄과 정확히 같다 |
| `corepack pnpm --filter @peaket/payment-svc test test/settlement-receivable-http.test.ts` | **3 실패**(3). 세 시험 모두 HTTP 400·본문 `status: 400`·`type: …/invalid-query`는 통과하고 `title`·`detail`만 실패한다 |
| `corepack pnpm --filter @peaket/ops-svc test test/receivable-list.test.ts` | **1 실패·5 통과**(6). 새 `FIXPT ④`만 `title`·`detail`에서 실패하고 `F07C ④`·`⑤` 다섯은 통과한다 |
| `corepack pnpm exec turbo run typecheck --filter=@peaket/payment-svc --filter=@peaket/ops-svc --force` | **14 통과**(14), 캐시 0 |
| `corepack pnpm lint` | **통과**(끝 코드 0) |
| `python -X utf8 tools/doc-check/check_all.py` | **오류 0, 경고 26**(모두 이번 변경 밖의 기존 경고) |

- 실패 문장도 계획 `## 8`과 같다. payment `FIXPT ①`~`③`은 `detail`이 없고 `title`이 옛 제목이며, `FIXPT ④`는 `detail: undefined`·옛 `title`이다. `status`·`type`은 기준 트리에서도 실제 값과 맞았다.
- `git diff 08845c8d7..d005abb22 --name-only`는 계획 파일·새 payment 시험·기존 ops 시험 셋뿐이다. 제품 코드 변경은 없다.
- 새 시험에 `skip`·`only`·`retry`·`todo`·고정 대기·`as any`·`as unknown as`가 없다.

**발견**: RV-01 없음.

**확인했으나 문제 없음**

- `FIXPT ①`~`③`은 `settlementFlow`의 실제 Fastify 주입으로 `InternalSettlementController`·`ProblemFilter`·직렬화를 지나고, `status`·`type`·정본 `title`·`detail`을 모두 단언한다. 내부 토큰을 걸지 않는 기존 `settlement-expiry-http.test.ts` 방식과 같다.
- `FIXPT ④`는 `HttpPayoutPaymentClient`를 fetch 경계에서만 바꿔, 깨진 페이지(`nextCursor: ''`)가 503 `payout-dependency-unavailable`과 정본 `title`·`detail`로 닫히는지 본다. 기존 `F07C ④`·`⑤`의 줄은 그대로다.
- 기준 트리 실패가 `title`·`detail`에만 있고 `status`·`type`은 통과하는 것은 "동작·이름은 그대로, 제목만 고친다"는 계획의 전제와 맞다. PRF192는 서비스 코드 전체를 읽는 넓은 가드로 남는다.
- payment 앱을 `beforeEach`/`afterEach`로 시험마다 새로 띄우고 닫으며, 시험별 `timeout`·고정 대기를 넣지 않았다. 이번 실행의 소요 시간은 계획 `## 8`의 기록과 다르지만 합격 판정과 무관하다.
- 기존 `F07C ④`·`⑤` 다섯 시험이 함께 통과해, 새 시험이 기존 가드를 약화하지 않았음을 확인했다.

**판정: 시험 고정**

## 시험 결과

구현 담당이 2026-12-10 이 작업 폴더에서 7절 게이트를 실행했다. 고정 시험 `6df068d9a` 위에서 4.1~4.4의 네 자리만 고쳤다. `type`·`status`·경로·분기 조건은 그대로이고, 옛 제목은 `detail`로 옮겼으므로 `ProblemError`의 `Error.message`(`detail ?? title`)도 같다.

- 바꾼 곳: `services/ops-svc/src/modules/payouts/adapters/payment-http.ts:173`(여러 줄), `services/payment-svc/src/modules/settlement/inbound/internal-settlement.controller.ts:153`·`:433`·`:437`. `git diff --stat`은 제품 코드 두 파일 **9줄 더하기·4줄 빼기**뿐이고, 시험·계약·생성물·다른 문서는 바뀌지 않았다. 시험 파일은 고치지 않았다.
- `corepack pnpm --filter @peaket/platform test test/problem-types.test.ts` → **2 통과**(2). PRF192의 `titles`가 빈 배열이 되어 CI 실패 48365013374의 원인이 닫혔다.
- `corepack pnpm --filter @peaket/payment-svc test test/settlement-receivable-http.test.ts` → **3 통과**(3). `FIXPT ①`~`③`이 실제 HTTP 본문에서 정본 `title`(`목록 조건이 올바르지 않습니다`)과 `detail`(`limit`·`status`·커서)을 확인한다.
- `corepack pnpm --filter @peaket/ops-svc test test/receivable-list.test.ts` → **6 통과**(6). 기존 `F07C ④`·`⑤`와 새 `FIXPT ④`가 함께 통과한다.
- `corepack pnpm exec turbo run typecheck --filter=@peaket/payment-svc --filter=@peaket/ops-svc` → **14 통과**(14).
- `corepack pnpm lint` → **통과**(끝 코드 0).
- `python -X utf8 tools/doc-check/check_all.py` → **오류 0, 경고 26**(모두 이번 변경 밖의 기존 경고).
- `node tools/ci/roles-check.mjs --base origin/develop --head HEAD` → **통과**. B 묶음이라 `Batch-Grade`가 없어 구현 리뷰 검사는 돌지 않는다.

## 기록

- **R-991(기록 담당, 2026-12-10)**: FIX-problem-titles-2026-12-10을 기록했다. 계획 `08845c8d7` → 시험 `d005abb22`(기준 트리 실패) → 시험 리뷰 `6df068d9a`(시험 고정) → 구현 `99e267928` 순서다. payment 내부 미수금 목록의 `invalid-query` 400 세 곳(`limit`·`status`·커서)과 ops 어댑터의 `payout-dependency-unavailable` 503 한 곳이 정본 `title`(`목록 조건이 올바르지 않습니다`·`지급 서비스에 연결하지 못했습니다`)을 쓰고 옛 제목을 `detail`로 옮겼다. `type`·`status`·경로·분기·`Error.message`는 그대로다. PRF192 2/2·payment 3/3·ops 6/6·typecheck 14/14·lint·doc-check 오류 0·roles-check 통과. 진행 로그는 `docs/PROGRESS.md` R-991 줄에 남겼고, `docs/review/consistency-review.md` R 표와 `docs/00-summary.md` §4의 R-991 행은 합치기 뒤 전체 감독의 `records.mjs` 몫이다.
- **남은 것(이번 CI 고침 밖)**: 공장(`bad(title)`)·생성자(`new SettlementProblem(...)`) 꼴의 비정본 제목은 PRF192가 읽지 못해 그대로다. 10절 1·2대로 후속 묶음 `FIX-problem-titles-factory`(ops HTTP 400 본문·지급 묶음·정산서 목록)와 `FIX-problem-ctor`(payment 커서 생성자 꼴)로 넘긴다. ops `#json`의 `detail` 손실(10절 3), `detail` 문구 다듬기(10절 4)도 후속이다. T2 브라우저·kind(SCR-049)와 T4는 그대로다.

## 10. 열린 질문과 넘기는 것

1. **ops HTTP 400 제목은 아직 정본이 아니다.** `services/ops-svc/src/modules/payouts/inbound/payouts.controller.ts`의 `bad(title)` 공장이 `limit이 맞지 않습니다`·`status가 맞지 않습니다`·`미수금 목록 커서가 맞지 않습니다`를 그대로 `title`로 낸다. PRF192가 못 보는 자리라 이번 CI 실패에는 없지만, 콘솔이 실제로 받는 제목은 여전히 비정본이다. 공장을 `bad(detail)` 꼴로 바꾸고 정본 `title`을 안에서 쓰는 후속(이름 예 `FIX-problem-titles-factory`)을 제안한다. 그때는 지급 묶음·정산서 목록의 같은 공장 호출부와 `FIXPT ⑤`(ops HTTP 400 본문)를 함께 본다.
2. **payment 도메인의 커서 오류 제목**도 생성자 꼴이라 정본이 아니다(`settlements.ts:712`, 메모리·Drizzle 저장소). 지금은 컨트롤러 선검사 때문에 HTTP로 나가지 않지만, 다른 호출자가 `Settlements.listReceivables`를 직접 부르면 비정본 제목이 나갈 수 있다. 생성자 꼴 전체 정리(`FIX-problem-ctor`)에서 함께 본다.
3. **ops `#json`의 `detail` 손실**: payment 4xx를 ops가 다시 던질 때 `title`만 옮기고 `detail`은 버린다(25~27행). 이번 네 오류는 ops 컨트롤러가 먼저 거절해 영향이 없지만, 다른 정산 4xx의 구체 사정을 콘솔에 보여 주려면 별도 고침이 필요하다.
4. **`detail` 문구의 수준**: 옛 제목을 그대로 옮겨 `status가 맞지 않습니다`처럼 짧다. 사용자에게 더 친절한 문장(`status는 OPEN·BILLED만 받습니다`)으로 다듬는 것은 문구 결정이라 이번에는 하지 않는다. 정본이 `detail` 문구를 정하지 않으므로 동작을 바꾸지 않는 쪽을 택했다.
5. **열차와의 관계**: 이 고침은 `97d3502de`(열차 기록 표 R-988~R-990) 위의 단일 후속 CI 고침이고 기록은 R-991이다. 열차의 다른 후속(브라우저 확인·T4 등)과 섞지 않는다. `develop`이 이 커밋 뒤 움직이면 기록 담당이 푸시 전에 rebase 여부를 감독에게 확인한다(계획 담당은 푸시하지 않는다).

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | ses_da3e33edaffeZfcnbdZNIe8TZO | deepseek-v4.1-flash | 2026-12-10T07:30+09:00 | 2026-12-10T08:01+09:00 |
| test | ses_da2f4d2dbffeb30TKguTKkgeMK | deepseek-v4.1-flash | 2026-12-10T08:02+09:00 | 2026-12-10T08:06+09:00 |
| review | ses_da2ee4947ffeDHFZygnqPzyMaO | deepseek-v4.1-flash | 2026-12-10T08:09+09:00 | 2026-12-10T08:15+09:00 |
| impl | ses_da2e97aebffe6oMUTnWA7UbE7P | deepseek-v4.1-flash | 2026-12-10T08:15+09:00 | 2026-12-10T08:16+09:00 |

- 각 역할은 자기 커밋에서 위 표에 자기 줄(역할·세션 ID·모델·시작·끝)을 더한다. `roles-check`가 커밋의 `Role`·`Agent-Session`과 이 표를 대조한다. 기록(`record`)은 표 대조에서 빠지지만, 기록 담당도 자기 줄을 더해도 된다.
