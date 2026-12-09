# 작업 계획: F-07-15-cursor — SCR-049 미수금 서버 커서·100줄 상한과 authz §4.1 행

- **무엇**: SCR-049 ⑤ 미수금 표가 지금은 100줄에서 멈추고 `nextCursor`가 늘 null이다. payment 저장소에서 `(createdAt, id)` 키셋 커서를 만들어 ops를 거쳐 화면 [더 보기]까지 잇고, 상태 필터(`OPEN`·`BILLED`)를 선택적으로 더한다. authz-matrix §4.1 정산 행에 "미수금 수동 전이는 commander만"도 적는다. 검토 기록이며 규범이 아니다. 정본과 다르면 정본이 이긴다.
- **바탕**: `D:/ticketpass/.claude/worktrees/lane-cs-f0715-cursor`, 가지 `feature/lane-cs-F-07-15-cursor`, 기준 `origin/develop` `40a6bdbfc`. 앞선 F-07-15-scr049(R-984) `## 감독에게` 2(서버 커서·100줄 상한)와 1(authz 행)을 닫는다.
- **묶음**: `F-07-15-cursor`(B 코드, 시험 먼저). 계획 → 시험 → 시험 리뷰 → 시험 고정 → 구현 → 기록. B라 구현 리뷰는 없다(ADR-0372·0373). 이 커밋은 이 파일 하나만 바꾼다.
- **열차**: 3개 묶음 열차의 **3번째**. diff는 payment·ops·console·contracts·docs로 제한하고 F-04-15 파일·K5 `tools/local` e2e는 건드리지 않는다. 생성물 사전 점검은 열차 통합 담당이 마지막에 다시 돈다.
- **정본**: [settlement §7·§9·§13](../../features/settlement.md), [d5 §3.3·§7.10](../../design/d5-screen-blueprint.md), [openapi `listOpsReceivables`·`Receivable`](../../api/openapi.yaml), [guidelines §3](../../api/guidelines.md), [authz-matrix §4.1](../../security/authz-matrix.md), [data.md `partner_receivable`](../../data.md), [architecture §8.6](../../architecture.md), ADR-0448.
- **말풀이**: '미수금'은 PEAKET이 먼저 떠안고 파트너에게 돌려받을 돈이다(회수 차례 상계→보증→청구→손실). '키셋 커서'는 "이 줄 다음부터"를 가리키는 값이라 뒤로 갈수록 느려지지 않고 새 줄이 들어와도 중복·누락이 없다. '불투명 커서'는 화면이 안을 해석하지 않고 그대로 돌려주는 값이다.

## 0. 지금 상태와 근거

### 0.1 100줄에서 멈추고 커서는 계약에만 있다

- 화면은 `limit: 100`으로 한 번만 부르고 커서를 안 쓴다(`apps/console-host/src/pages/settlements/ui/ConnectedPage.tsx:121-131`). 받은 줄은 `ReceivableTable`이 모두 그린다(8줄 자르기는 R-984에서 제거, `.../ui/ReceivableTable.tsx:60-96`).
- ops는 `cursor`를 읽지 않고 늘 `nextCursor: null`을 준다(`services/ops-svc/src/modules/payouts/inbound/payouts.controller.ts:239-245`). 응용·어댑터도 `limit`만 payment에 넘긴다(`.../application/payout-approvals.ts:472-474`, `.../adapters/payment-http.ts:159-162`).
- payment 내부도 `items`만 주고(`services/payment-svc/src/modules/settlement/inbound/internal-settlement.controller.ts:416-427`), 저장소는 `createdAt` **오름차순** 앞 100줄만 준다(`.../adapters/db/drizzle-settlement-store.ts:1366-1390`, 메모리 `.../adapters/memory-settlement-store.ts:740-747`). 그래서 101번째부터는 안 보이고 오래된 끝난 미수금이 새 열린 미수금을 가릴 수 있다(R-984 `## 감독에게` 2).
- openapi는 `cursor`·`limit`·`nextCursor`를 이미 선언하고(`docs/api/openapi.yaml:6898`, `:636`, `:939`) 생성물에도 있다(`packages/contracts/src/gen/openapi/ops.ts:5272-5294`). **없는 것은 서버 구현과 정렬·필터의 뜻이다.**
- guidelines §3: 끝은 `nextCursor` null로만 판정하고, 커서는 마지막으로 읽은 자리로 만들며 빈 문자열은 계약 위반이다(`docs/api/guidelines.md:67-72`).

### 0.2 상태 필터는 payment에만 있다

payment 저장소는 `status`를 이미 받고(`.../drizzle-settlement-store.ts:1366-1370`, `.../domain/ports.ts:547`), 내부 처리기도 `q.status`를 읽는다(`.../internal-settlement.controller.ts:418-425`). ops는 `limit`만 넘기고(`.../payouts.controller.ts:244`) openapi에도 `status`가 없다. 그래서 화면은 상태로 거를 수 없다.

### 0.3 계약을 고치면 생성 라우트 다섯의 sha가 낡는다

`deploy/gateways/*.routes.yaml` 다섯은 openapi 전체 sha256을 머리 주석에 박는다(`tools/ci/gateway-routes.mjs:281`, `:421`). R-987은 F-07-15-scr049가 계약을 고친 뒤 다섯을 다시 만들지 않아 CI가 선 자리다(`docs/PROGRESS.md` R-987). 이 묶음은 openapi에 `status`를 더하므로 **구현 커밋에서 `node tools/ci/gateway-routes.mjs --write`를 돌려 다섯 파일을 함께 넣는다.** 손으로 고치지 않는다.

## 1. 목표와 비목표

- **목표**:
  - payment 저장소가 `(createdAt DESC, id DESC)` 키셋으로 `{ items, nextCursor }`를 돌려준다. 같은 발생 시각도 ID로 갈라 중복·누락이 없다.
  - payment 내부·ops가 `cursor`·`limit`·`status`를 잇고 `nextCursor`를 싣는다. `limit` 1~100, `status`는 `OPEN`·`BILLED`만.
  - openapi `listOpsReceivables`에 `status`·400·정렬/커서 설명을 더하고 contracts·api-client 생성물과 게이트웨이 라우트 다섯을 같은 구현 커밋에 넣는다.
  - 화면은 첫 100줄 뒤 [더 보기]로 이어 붙이고 같은 `receivableId`를 두 번 그리지 않는다. 같은 커서가 반복되면 더 부르지 않고 오류를 보인다. '처리할 미수금' 필터는 첫 쪽부터 다시 읽는다.
  - 동작 성공은 여러 쪽 목록에서도 같은 줄만 다시 그리고, 409는 첫 쪽부터 다시 읽는다.
  - authz-matrix §4.1 정산 행에 commander 전용 수동 전이를 적는다.
  - 시험 이름에 `F07C ①`~`⑧`.
- **비목표**:
  - 파트너 이름 조인, 보증 충당 단추 확인, 공용 `ReauthDialog` 기본 글, `board-d/m/t`·`states.ts` 미리보기.
  - 미수금 동작 서버 규칙·화면 단추·대화상자·오류 문구. 기존 J-T32 ⑤~⑧ 시험은 그대로 둔다.
  - F-04-15 파일, K5 `tools/local` e2e, 다른 화면, 파트너 콘솔.
  - 페이지 번호·오프셋·전체 건수(guidelines §3). DB 인덱스·마이그레이션(§감독에게 3). 실제 결제사·부하·T2 브라우저 확인.

## 2. 정본 위치와 값

값은 정본에만 두고 여기 옮겨 적지 않는다.

| 무엇 | 정본 | 이 묶음이 쓰는 법 |
| --- | --- | --- |
| 미수금 수동 전이·회수 차례·30일 유예 | settlement §7 '보증금·이행보증보험 징수의 첫 구현'·'청구·회수·손실의 수동 전이' | 바꾸지 않는다. 필터 값만 `OPEN`·`BILLED` |
| ⑤ 미수금 표·동작 단추 | d5 §7.10 ⑤ 줄·'미수금 동작', §3.3 SCR-049, §3.9 휴대폰 | 표·단추는 그대로, [더 보기]·필터 문장만 더한다 |
| 목록 계약·페이지네이션 | openapi `listOpsReceivables`, guidelines §3 | `status`를 더하고 정렬·커서 뜻을 적는다. `cursor`·`limit`·`nextCursor`는 이미 있다 |
| 권한 | d5 §3.3, authz-matrix §4.1 정산 행, ADR-0063·0448 | commander만 수동 전이. viewer·operator는 읽기. authz 행 보강 |
| 미수금 표 | data.md `partner_receivable` | 새 표·칸 없음. 정렬 키만 `(created_at, id)` |

## 3. 공개 인터페이스/계약

### 3.1 고른 것: 키셋 커서 + 선택 상태 필터

| 선택 | 좋은 점 | 나쁜 점 | 판정 |
| --- | --- | --- | --- |
| 커서만 | 100줄 상한이 풀리고 모든 줄에 닿는다 | 끝난 미수금과 처리할 줄이 섞인다 | 기본 채택. 최신순이라 새 줄이 앞에 온다 |
| 필터만 | 끝난 미수금이 처리할 줄을 안 가린다. payment가 이미 `status`를 받아 작다 | `OPEN`·`BILLED`가 100줄을 넘으면 여전히 잘린다 | 단독 불충분 |
| 커서+선택 필터 | 커서가 상한을 풀고 필터가 처리할 줄을 모은다. 추가 비용이 작다 | 화면 필터 하나와 상태 유지 규칙이 는다 | **채택** |

커서는 페이지네이션이고 필터는 보조 수단이다. 필터 기본값은 **전체**로 두어 d5 §7.10의 ⑤ 표가 끝난 미수금까지 보이는 지금 모습을 지킨다. 정렬은 **최신 발생순**(`createdAt DESC, id DESC`)이다. 기존 오름차순은 오래된 끝난 미수금을 앞에 둬 위험을 키웠고, 다른 정산 목록도 최신순이다(`.../drizzle-settlement-store.ts:721-745`). 같은 시각은 ID 내림차순으로 가른다.

### 3.2 바깥 계약(openapi)

```
GET /v1/ops/receivables?cursor=<불투명>&limit=<1..100>&status=OPEN,BILLED
200 { items: Receivable[], nextCursor: string | null }
400 invalid-query   // limit·status·커서 모양이 틀림
```

- `cursor`: 선택. 이전 `nextCursor`를 그대로 보낸다. 서버가 만든 불투명 값만 받고, 빈 문자열·해석 불가는 400.
- `limit`: 선택, 기본 50, 최대 100. 1 미만·100 초과·비정수는 400(guidelines §3).
- `status`: 선택, `style: form`, `explode: false` 배열. 값은 `OPEN`·`BILLED`뿐. 쉼표로 여럿, 중복은 줄인다. 빈 값·모르는 값·다른 상태는 400. 생략하면 전체.
- `nextCursor`: 마지막으로 **돌려준** 줄의 커서. 서버가 `limit + 1`줄을 읽어 더 있으면 그 값, 없으면 `null`. 정확히 `limit`줄인 마지막 쪽도 `null`이고 빈 문자열은 절대 주지 않는다.
- 부르는 쪽은 항목 수로 끝을 판단하지 않고 `nextCursor` null에서만 멈춘다. 방금 보낸 커서와 같은 `nextCursor`면 조용히 멈추지 않고 오류로 끝낸다(guidelines §3).
- `Receivable` 모양은 바꾸지 않는다(`createdAt`은 R-984에서 이미 읽기 전용).
- openapi `listOpsReceivables` 설명에 정렬·커서 뜻을 적는다.

### 3.3 안쪽 계약(payment 내부)

```
GET /internal/v1/settlements/receivables?limit=<1..100>&cursor=<불투명>&status=OPEN,BILLED
200 { items: Receivable[], nextCursor: string | null }
```

- `ReceivablePage` Zod에 `nextCursor: z.string().nullable()`을 더한다(`.../internal-settlement.controller.ts:82`).
- 처리기는 `q.cursor`·`q.status`를 저장소에 넘기고, `cursor`가 있으면 먼저 형식을 검사해 틀리면 400 `invalid-query`다. `limit`도 1~100으로 자른다.
- 저장소 `listReceivables`는 `{ items, nextCursor }`를 돌려준다. 메모리·Drizzle이 같은 커서·정렬·경계를 쓴다. 인코딩은 `domain/receivable-cursor.ts` 한 곳: `${createdAt.getTime()}:${receivableId}`를 base64url.
- `status`는 저장소가 이미 받는다. 응답에는 `promoterId`·금액·상태·`createdAt`만 있고 계좌·결제사 내부 ID는 없다.
- ops 어댑터는 `cursor`·`status`·`limit`을 쿼리에 싣고, `items`가 배열이고 `nextCursor`가 null이거나 빈 문자열이 아닌 문자열인지 확인한다. 모양이 틀리면 503 `payout-dependency-unavailable`로 닫아 잘린 목록을 완료로 남기지 않는다. payment 4xx는 그대로 전한다.

### 3.4 생성물·게이트웨이 라우트

- `docs/api/openapi.yaml` `listOpsReceivables`에 `status`·400·정렬/커서 설명만 더한다. `Receivable`·`nextCursor` 스키마는 그대로.
- 구현 커밋에서 `corepack pnpm --filter @peaket/contracts gen`, `corepack pnpm --filter @peaket/api-client gen`, `node tools/ci/gateway-routes.mjs --write`를 돌리고 바뀐 파일을 모두 넣는다.
- 예상 파일(`git status`): contracts `src/gen/openapi/ops.ts`·`.../model/listOpsReceivablesParams.zod.ts`, api-client `src/gen/model/listOpsReceivablesParams.ts`·`.../endpoints/ops/ops.ts`·`ops.msw.ts`·`.../gen/operations.ts`, `deploy/gateways/gw-fan·gw-ops·gw-partner·gw-queue·gw-scanner.routes.yaml`(sha 머리).
- 생성물은 손으로 고치지 않는다. `gen:check` 0, `gateway-routes --check` 0을 확인한다. R-987처럼 라우트 다섯을 빠뜨리면 CI가 선다.

### 3.5 화면 계약

- 첫 쪽: `listOpsReceivables({ limit: 100 })`(전체) 또는 `{ limit: 100, status: ['OPEN','BILLED'] }`(필터). 받은 `nextCursor`를 상태에 둔다.
- [더 보기]: `receivablesCursor`가 있고 `receivablesMoreBusy`가 아닐 때만, 같은 `limit`·`status`에 `cursor`를 더해 부른다. `appendReceivablePage`로 이어 붙이고 같은 `receivableId`는 한 번만 그린다.
- 같은 커서가 다시 오면 더 부르지 않고 "미수금 목록을 더 읽지 못했습니다. 다시 불러와 주세요."를 보이며 커서를 null로 둔다.
- 필터를 바꾸면 커서를 버리고 첫 쪽부터 `load()`한다. 다른 묶음·정산서 선택은 그대로 둔다.
- 동작 성공은 `setReceivables`에서 `receivableId`가 같은 줄만 `receivableResult`의 줄로 바꾼다. 409 `reload`는 `load()`로 첫 쪽부터 읽고 커서를 null로 둔다.
- 휴대폰에서도 [더 보기]는 읽기라 두고, 동작 단추 네 개만 없앤다(d5 §3.9). 페이지는 생성 클라이언트만 쓰고 `fetch`·저장소를 쓰지 않는다.

### 3.6 문서(정본) 변경

- `docs/security/authz-matrix.md` §4.1 정산 행의 관제 역할 칸에 "미수금 보증 충당·청구·회수·손실은 commander만 하고 viewer·operator는 읽기만 한다"를 더하고, 정본 칸에 settlement §7·d5 §3.3·ADR-0448을 가리킨다.
- `docs/design/d5-screen-blueprint.md` §7.10 '미수금 동작'에 "⑤ 표는 최신 발생순 100줄씩 [더 보기]로 이어 읽고, '처리할 미수금(OPEN·BILLED)' 필터를 둔다"를 한 줄 더한다. 새 단추·대화상자·문구는 없다.
- `docs/features/settlement.md` §9 SCR-049 행에 "미수금 목록은 최신 발생순 커서(100줄)와 OPEN·BILLED 필터를 쓴다"를 한 줄 더한다.

## 4. 시험 목록

층은 넷: 계약(Vitest), payment 저장소·내부 HTTP(Vitest·실제 PostgreSQL), ops HTTP·어댑터(Vitest), 콘솔 모델·화면·연결(`node --test`). 기존 J-T32 ⑤~⑧은 고치지 않는다(단 `wiring.test.mjs`의 낡은 `listOpsReceivables({ limit: 100 })` 정규식 한 줄은 새 계약에 맞게 고친다).

1. `F07C ① 미수금 목록 계약은 cursor·status·nextCursor를 싣고 상태는 OPEN·BILLED만 받는다` — `packages/contracts/test/receivable-cursor.test.ts`(새). `ListOpsReceivablesQueryParams.parse({ cursor:'c1', limit:100, status:['OPEN','BILLED'] })`가 세 값을 보존하고 `status:['CLOSED']`는 거절한다. `ListOpsReceivablesResponse.parse({ items:[receivable], nextCursor:'next' })`가 `nextCursor`를 보존하고 null도 받는다. 구현 전 실패: 생성 스키마가 `status`를 지운다.
2. `F07C ② 미수금 저장소는 발생 시각·ID 내림차순 키셋으로 쪽을 나누며 같은 시각 경계에서 중복·누락이 없다` — `services/payment-svc/test/settlement-receivable-list.test.ts`(새 파일). `MemorySettlementStore`에 같은 `createdAt` 두 줄·다른 시각 세 줄을 넣고 `limit:2`로 2·2·1을 읽는다. 합친 ID가 전체와 같고 `(createdAt DESC, id DESC)` 순서이며 마지막 `nextCursor` null. `status` 필터와 빈 결과도 본다.
3. `F07C ③ 실제 PostgreSQL 미수금 목록도 같은 키셋 경계와 상태 거르기를 지킨다` — `services/payment-svc/test-int/receivable-list.int.test.ts`(새 파일). `DrizzleSettlementStore`에 같은 `created_at`·다른 UUID 줄을 넣고 2·2·1로 끝까지 읽어 중복·누락이 없고 `nextCursor`가 마지막 반환 줄의 커서다. `status` 필터·빈 결과도 본다.
4. `F07C ④ ops 미수금 목록은 limit·cursor·status를 payment에 그대로 넘기고 nextCursor를 돌려준다` — `services/ops-svc/test/receivable-list.test.ts`(새 파일). `createService`에 페이지를 주는 가짜 payment를 넣고 viewer·operator·commander로 `GET /v1/ops/receivables?limit=2&cursor=c1&status=OPEN,BILLED`. 가짜가 받은 값 `{limit:2,cursor:'c1',status:['OPEN','BILLED']}`, 응답 `{items,nextCursor:'c2'}`, `no-store`. `limit=0`·`101`·`status=CLOSED`·`cursor=`는 400이고 payment 호출 0.
5. `F07C ⑤ ops payment 어댑터는 cursor·status를 쿼리에 싣고 nextCursor 모양이 틀리면 503이다` — 같은 파일. `HttpPayoutPaymentClient`를 `fetch` 경계만 바꿔 부른다(기존 `payout-expiry-port.test.ts` 방식). 쿼리에 `limit`·`cursor`·`status=OPEN%2CBILLED`가 있고 `{items,nextCursor}`를 그대로 돌려준다. `nextCursor`가 `''`·숫자·없음은 503 `payout-dependency-unavailable`, payment 400은 그대로.
6. `F07C ⑥ 콘솔 모델은 다음 쪽을 이어 붙이며 같은 미수금을 두 번 그리지 않고 같은 커서 반복을 멈춘다` — `apps/console-host/src/pages/settlements/model/settlement-payout.test.mjs`(기존 파일에 추가). 새 `appendReceivablePage(current,page,sentCursor)`가 겹치는 `receivableId`를 한 번만 남기고 새 줄을 뒤에 붙인다. `nextCursor` null/빈 문자열은 null, `sentCursor`와 같으면 `repeated:true`다. 구현 전 실패: `TypeError: appendReceivablePage is not a function`.
7. `F07C ⑦ 콘솔 미수금 표는 nextCursor가 있을 때 [더 보기]를 보이고 휴대폰에서도 읽기만 한다` — `apps/console-host/src/pages/settlements/ui/receivables-ui.test.mjs`. `renderToString`: `nextCursor='c2'`·`onMore`면 [더 보기], null이면 없음. `layout='phone'`에서도 [더 보기]는 남고 동작 단추 네 개는 없다([링크 복사]는 허용). 구현 전 실패: [더 보기]가 없다.
8. `F07C ⑧ 연결 화면은 첫 쪽 100줄과 [더 보기]를 같은 상태 필터로 부르고 성공한 줄을 이어 붙인 목록에서 다시 그린다` — `apps/console-host/src/pages/settlements/ui/wiring.test.mjs`(기존 파일). 첫 `load`가 `{limit:100}` 또는 `status:['OPEN','BILLED']`, `loadMoreReceivables`가 같은 `limit`·`status`에 `cursor`를 넘기고 `appendReceivablePage`로 잇고 `receivablesCursor`를 갱신한다. 같은 커서면 `notice` 오류·추가 호출 없음. 동작 성공은 같은 `receivableId` 줄만 바꾼다. 낡은 정규식은 새 모양을 받게 고친다.

## 실패 확인

시험 담당이 시험 커밋 뒤 채운다. 제품 코드는 아직 바꾸지 않는다. `skip`·`only`·`retry`·고정 대기는 쓰지 않는다.

| 명령 | 결과 | 한 줄 까닭 |
| --- | --- | --- |
| `corepack pnpm --filter @peaket/contracts test test/receivable-cursor.test.ts` | **2 failed / 1 passed** | 생성 스키마가 `status`를 지우고, openapi에 `status` 매개변수·400·정렬 설명이 없다. `nextCursor` 응답 한 건은 이미 통과 |
| `corepack pnpm --filter @peaket/payment-svc test test/settlement-receivable-list.test.ts` | **2 failed / 0 passed** | 저장소가 페이지가 아니라 배열을 준다(`page.items` 없음) |
| `corepack pnpm --filter @peaket/payment-svc test:integration test-int/receivable-list.int.test.ts` | **2 failed / 0 passed** (Docker 실제 PostgreSQL 18) | 위와 같다. Docker 잠금 `lane-cs-F-07-15-cursor`를 잡고 돌린 뒤 놓았다 |
| `corepack pnpm --filter @peaket/ops-svc test test/receivable-list.test.ts` | **4 failed / 1 passed** | ④는 payment의 페이지를 `items`로 감싸 500이고 `cursor`·`status`를 안 넘긴다. ⑤는 배열만 읽어 `nextCursor` 모양을 못 닫는다. payment 400 그대로 전달하는 한 건은 이미 통과 |
| `node --test apps/console-host/src/pages/settlements/model/settlement-payout.test.mjs` | **1 failed / 7 passed** | `appendReceivablePage is not a function` |
| `node --test apps/console-host/src/pages/settlements/ui/receivables-ui.test.mjs` | **1 failed / 4 passed** | `nextCursor`가 있어도 [더 보기]가 없다 |
| `node --test apps/console-host/src/pages/settlements/ui/wiring.test.mjs` | **1 failed / 7 passed** | 미수금 목록 호출이 첫 쪽 하나뿐이고 [더 보기]·`receivablesCursor` 배선이 없다 |

타입 검사도 시험 먼저 실패다. `@peaket/payment-svc`는 새 페이지·`cursor` filter를 못 받아, `@peaket/ops-svc`는 payment 대역의 페이지 반환·`cursor`를 못 받아 typecheck가 실패한다(`@peaket/contracts`·`@peaket/console-host`는 통과). 콘솔 `.mjs` 셋의 `node --check`와 뿌리 ESLint는 통과했다.

## 리뷰

### 시험 리뷰

**판정: 시험 고정 보류(RV-01 고침 필요).** 새 시험 8개(①~⑧)가 계획 §4의 파일·층·이름에 있고, 기준 트리의 실패는 모두 없는 API·칸·함수·[더 보기] 때문이며, `skip`·`only`·재시도·고정 대기·`as any`/`as unknown as`가 없다. 다만 payment 키셋 시험 둘의 쪽 넘김 루프가 마지막 쪽에서 `cursor`를 null로 만들지 않아, 올바른 구현도 마지막 단언에서 실패한다(RV-01). 시험 담당이 고친 뒤 다시 본다.

**받은 것**

- 시험 커밋 `8aad076c6`(기준·계획 `1ef484f55`). `git diff --stat 1ef484f55..8aad076c6`에서 바뀐 파일 8개를 확인했다: `apps/console-host/src/pages/settlements/model/settlement-payout.test.mjs`, `.../ui/receivables-ui.test.mjs`, `.../ui/wiring.test.mjs`, `docs/review/plans/F-07-15-cursor.md`, `packages/contracts/test/receivable-cursor.test.ts`, `services/ops-svc/test/receivable-list.test.ts`, `services/payment-svc/test-int/receivable-list.int.test.ts`, `services/payment-svc/test/settlement-receivable-list.test.ts`. 제품 코드·`docs/api/openapi.yaml`·생성물·장부는 바뀌지 않았다.
- 계획 §3.1~§3.5·§4 ①~⑧, openapi `listOpsReceivables`·`Receivable`, guidelines §3, settlement §7·§9·§13, d5 §7.10, authz-matrix §4.1, data.md `partner_receivable`와 대조했다.

**명령과 결과**(저장소 뿌리, `D:/ticketpass/.claude/worktrees/lane-cs-f0715-cursor`)

| 명령 | 결과 | 한 줄 |
| --- | --- | --- |
| `corepack pnpm --filter @peaket/contracts test test/receivable-cursor.test.ts` | **2 실패 / 1 통과** | 생성 스키마가 `status`를 지우고 openapi에 `status`·400·정렬 설명이 없다. `nextCursor` 응답 한 건은 통과 |
| `corepack pnpm --filter @peaket/payment-svc test test/settlement-receivable-list.test.ts` | **2 실패 / 0 통과** | `page.items`가 없어 `TypeError`(저장소가 배열을 준다) |
| `corepack pnpm --filter @peaket/payment-svc test:integration test-int/receivable-list.int.test.ts` | **2 실패 / 0 통과** | 같은 `page.items` `TypeError`. Docker 잠금 `lane-cs-F-07-15-cursor`(docker-2, 23:23:46~23:24:35)를 잡고 돌린 뒤 놓았다 |
| `corepack pnpm --filter @peaket/ops-svc test test/receivable-list.test.ts` | **4 실패 / 1 통과** | ④는 payment 페이지를 `items`로 감싸 500, 400 경계도 500, ⑤는 배열만 읽어 `nextCursor`를 못 닫는다. payment 400 전달 한 건은 통과 |
| `node --test apps/console-host/.../model/settlement-payout.test.mjs` | **1 실패 / 7 통과** | `appendReceivablePage is not a function` |
| `node --test apps/console-host/.../ui/receivables-ui.test.mjs` | **1 실패 / 4 통과** | `nextCursor`가 있어도 [더 보기]가 없다 |
| `node --test apps/console-host/.../ui/wiring.test.mjs` | **1 실패 / 7 통과** | 미수금 목록 호출이 첫 쪽 하나뿐이고 [더 보기]·`receivablesCursor` 배선이 없다 |
| `node --check` 콘솔 `.mjs` 셋 | 0 | 문법 통과 |
| `corepack pnpm exec eslint` 시험 7개 | 0 오류 | TS 시험 4개는 설정 밖 경고, 콘솔 `.mjs`는 통과 |
| `node packages/contracts/scripts/check-generated.mjs` | 0 | 생성물이 계약과 같다 |
| `python -X utf8 tools/doc-check/check_all.py` | 0 오류 / 26 경고 | 문서 점검 통과 |
| `corepack pnpm exec turbo run typecheck --filter=@peaket/contracts --filter=@peaket/payment-svc --filter=@peaket/ops-svc` | contracts 통과, payment·ops 실패 | payment는 `ReceivableRecord[]`에 `items`·`nextCursor`·`cursor`가 없다는 오류, ops는 `unknown[]`에 페이지를 돌려주고 `cursor`를 넘긴다는 오류(시험 먼저 실패로 맞다) |
| `corepack pnpm exec turbo run typecheck --filter=@peaket/console-host` | 통과(캐시) | 콘솔 `.mjs` 시험은 타입 검사 밖 |
| `corepack pnpm lint` | 0 | 뿌리 ESLint 통과 |

**발견**

| ID | 정도 | 자리 | 무엇 | 다음 |
| --- | --- | --- | --- | --- |
| RV-01 | 중간(시험 결함) | `services/payment-svc/test/settlement-receivable-list.test.ts` 56~70, `services/payment-svc/test-int/receivable-list.int.test.ts` 74~90 | 쪽 넘김 루프가 `nextCursor === null`인 마지막 쪽에서 `cursor = page.nextCursor`를 하지 않고 `continue`한다. 올바른 구현도 `cursor`가 3쪽 커서로 남아 마지막 `expect(cursor).toBeNull()`이 실패한다. 지금은 `page.items`가 없어 그 앞에서 실패하므로 기준 실패 표에는 드러나지 않는다. | `Fix-By: test` — 마지막 쪽에서도 `cursor`에 null을 넣고 `break`하거나 `cursor = page.nextCursor`를 null 검사 앞으로 옮긴다. 고친 뒤 이 리뷰에서 다시 본다. |

**확인했으나 문제 없음**

- **계약 ①**: `ListOpsReceivablesQueryParams`가 `cursor`·`limit`·`status`를 보존하고 `status`는 `OPEN`·`BILLED` 배열만 받으며 문자열·모르는 값·섞인 값을 거절한다. `limit` 1~100 경계와 `nextCursor` 문자열/null을 본다. openapi는 `status`의 `in: query`·`style: form`·`explode: false`·배열 enum, 400 응답, `nextCursor` 설명과 200의 `nextCursor` 타입을 단언한다. 구현이 계획 §3.2·§3.4대로면 통과한다.
- **키셋 ②·③**: 같은 발생 시각 두 줄이 쪽 경계에 걸리는 2·2·2·1 쪽에서 합친 ID가 전체와 같고(중복·누락 없음), 쪽 안에서도 `(createdAt DESC, id DESC)`이며, `nextCursor`는 마지막으로 돌려준 줄의 base64url `${ms}:${id}`다. `status` 필터(OPEN·BILLED, CLOSED)와 빈 결과, 정확히 `limit`줄인 마지막 쪽의 null을 본다. payment 내부 페이지 모양(`{items,nextCursor}`)은 저장소 시험이 닫고, ops 어댑터 시험이 소비자 쪽 모양을 닫는다. ②의 RV-01만 빼면 계획 §4 ②·③을 덮는다.
- **ops ④·⑤**: viewer·operator·commander가 `{limit:2,cursor:'c1',status:['OPEN','BILLED']}`를 payment에 그대로 넘기고 `{items,nextCursor:'c2'}`·`no-store`를 돌려준다. `status` 중복은 줄고 생략하면 payment에 `status`를 안 보낸다. `limit=0`·`101`·`2.5`·`abc`, `status=CLOSED`·`OPEN,CLOSED`·빈 값, `cursor=`는 400이고 payment 호출 0이다. 어댑터는 쿼리에 `limit`·`cursor`·`status=OPEN%2CBILLED`를 싣고 페이지를 그대로 돌려주며, `nextCursor`가 `''`·숫자·없음이거나 `items`가 배열이 아니면 503, payment 400은 그대로 전한다.
- **콘솔 ⑥·⑦·⑧**: `appendReceivablePage`가 겹치는 `receivableId`를 한 번만 남기고 새 줄을 뒤에 붙이며 지금 줄을 바꾸지 않고, `nextCursor` null·빈 문자열·없음·비문자열은 null, 방금 보낸 커서와 같으면 `repeated: true`다. 표는 `nextCursor`가 있을 때만 [더 보기]를 보이고 휴대폰에서도 남기며 동작 단추 네 개는 없앤다. 연결 화면은 첫 쪽과 [더 보기]가 같은 `limit`·`status`를 쓰고 `appendReceivablePage`·`setReceivablesCursor`로 잇고, 같은 커서면 오류 알림·추가 호출 없이 커서를 비우며, 동작 성공은 같은 `receivableId` 줄만 바꾼다.
- **기존 단언**: `wiring.test.mjs`의 낡은 `listOpsReceivables({ limit: 100 })` 정규식 한 줄은 계획 §4가 허용한 변경이다. 새 F07C ⑧이 모든 미수금 목록 호출의 `limit: 100`과 `status: ['OPEN','BILLED']`를 다시 확인하므로 약화가 아니다. J-T32 ⑤~⑧의 다른 단언은 그대로다.
- **금지 패턴·범위**: 새 시험에 `skip`·`only`·`retry`·고정 대기·`as any`·`as unknown as`가 없다. 시험 커밋은 시험 파일과 계획 파일만 바꾸고 제품·openapi·생성물은 없다. `git diff --check` 0, `gen:check` 0, `doc-check` 0 오류, `node --check`·`lint` 0.
- **authz 행**: 계획 §3.6의 authz-matrix §4.1 행은 구현 커밋의 문서 변경이라 시험 파일이 없다. 구현 뒤 `doc-check`와 정본 대조로 본다(계획 §4에 시험 항목이 없다).
- **Docker**: payment 통합 시험은 잠금 `lane-cs-F-07-15-cursor`를 잡고 돌렸고(다른 갈래가 `docker` 자리를 쥐고 있어 빈 `docker-2`를 썼다), 끝난 뒤 놓았다. 이 시험이 띄운 컨테이너는 남지 않았다.
- **역할 검사**: 이 리뷰 커밋 뒤 `node tools/ci/roles-check.mjs --base origin/develop --head HEAD`는 `[구성] F-07-15-cursor - 코드 묶음에 impl 커밋이 없다`만 남는다(구현 전 B 묶음의 정상).

**판정: 시험 고정 보류 — RV-01을 고친 뒤 다시 본다.** RV-01은 올바른 구현을 막는 시험 결함이라 시험 담당이 `Fix-By: test`로 고쳐야 한다. 그 밖의 시험은 계획·정본의 계약과 경계를 정확히 단언하고 기준 트리에서 기록대로 실패한다.

#### 리뷰 반영

- **RV-01(시험 담당, 2026-12-09T23:35+09:00)**: `services/payment-svc/test/settlement-receivable-list.test.ts`와 `services/payment-svc/test-int/receivable-list.int.test.ts`의 쪽 넘김 루프에서 `cursor = page.nextCursor`를 null 검사 **앞**으로 옮기고, 마지막 쪽은 `break`로 멈춘다. 이제 올바른 구현은 마지막 쪽에서 `cursor`가 null로 닫혀 마지막 `expect(cursor).toBeNull()`이 통과한다. 중복·누락 없음, `(createdAt DESC, id DESC)`, `nextCursor`가 마지막 반환 줄의 `${ms}:${id}`, 정확히 `limit`줄인 마지막 쪽의 null 단언은 그대로다. 새 `skip`·`only`·`retry`·고정 대기·`as any`·`as unknown as`는 없다.
- **기준 실패 재확인(수정 뒤)**: 저장소가 아직 배열을 주므로 두 파일 모두 같은 `page.items` `TypeError`로 실패한다 — payment 단위 `test/settlement-receivable-list.test.ts` **2 failed / 0 passed**, payment 통합 `test-int/receivable-list.int.test.ts` **2 failed / 0 passed**(Docker 잠금 `lane-cs-F-07-15-cursor` docker-2, 23:34:51~23:35, 잡고 놓음).
- **페이지 모양 임시 확인(커밋하지 않음)**: 같은 정렬·커서 규칙을 흉내 낸 페이지 반환으로 고친 루프를 돌려 2·2·2·1쪽 뒤 `cursor === null`, CLOSED 2줄을 `limit: 2`로 읽은 마지막 쪽도 `nextCursor === null`임을 확인했다.

#### 다시 보기(RV-01)

- **RV-01 닫힘**: 두 쪽 넘김 루프 모두 `cursor = page.nextCursor`를 null 검사 앞으로 옮기고, 마지막 쪽(`cursor === null`)은 `expect(expected.length).toBeLessThan(2)`를 본 뒤 `break`한다. 이제 올바른 구현은 마지막 쪽에서 `cursor`가 null로 닫혀 마지막 `expect(cursor).toBeNull()`이 통과한다.
- **약화 없음**: 쪽마다 `page.items`가 기대한 ID와 같은지, 합친 목록이 전체와 같은지(중복·누락 없음), 쪽 안 `(createdAt DESC, id DESC)` 정렬, `nextCursor`가 마지막 반환 줄의 base64url `${ms}:${id}`인지, 정확히 `limit`줄인 마지막 쪽의 `nextCursor` null 단언이 그대로다. 새 `skip`·`only`·`retry`·고정 대기·`as any`·`as unknown as`도 없다.
- **기준 실패**: 수정 뒤에도 저장소가 배열을 주므로 payment 단위 **2 실패 / 0 통과**(`page.items` TypeError, 53·78행), payment 통합 **2 실패 / 0 통과**(64·96행)다. Docker 잠금 `lane-cs-F-07-15-cursor`(docker, 23:39 무렵)를 잡고 돌린 뒤 놓았다.
- **임시 확인**: 시험 담당이 적은 페이지 모양 확인(2·2·2·1쪽 뒤 `cursor === null`, CLOSED 2줄 `limit: 2` → null)은 고친 루프와 계획 §3.2의 `limit + 1` 판정에 맞다. 그 확인은 커밋에 없다(`git show --stat 4b4f309f6`: 시험 둘 + 계획 하나).
- **정적 검사**: `corepack pnpm lint` 0, 두 TS 시험 파일 `eslint` 0 오류(설정 밖 경고 2), `python -X utf8 tools/doc-check/check_all.py` 0 오류/경고 26, `git diff --check` 0.
- **새 지적**: 없다(RV-02 없음).
- **판정: 시험 고정.**

## 시험 결과

구현 커밋 `docs/review/plans/F-07-15-cursor.md` 갱신 시점(2026-12-10T00:08+09:00, 세션 `ses_da4b8a6fcffeBDV7z9LAz1d7zt`)의 실측이다. 시험 파일은 고치지 않았다.

| 명령 | 결과 | 한 줄 |
| --- | --- | --- |
| `corepack pnpm --filter @peaket/contracts test test/receivable-cursor.test.ts` | **3 통과 / 0 실패** | F07C ①: cursor·status·limit 보존·거절, nextCursor 문자열/null, openapi status·400·정렬 설명 |
| `corepack pnpm --filter @peaket/payment-svc test test/settlement-receivable-list.test.ts` | **2 통과 / 0 실패** | F07C ②: 메모리 저장소 2·2·2·1쪽, 같은 시각 ID 경계, 상태 필터, 빈 결과 |
| `corepack pnpm --filter @peaket/payment-svc test:integration test-int/receivable-list.int.test.ts` | **2 통과 / 0 실패** | F07C ③: 실제 PostgreSQL 18. Docker 잠금 `lane-cs-F-07-15-cursor`(docker)를 잡고 돌린 뒤 놓았다 |
| `corepack pnpm --filter @peaket/ops-svc test test/receivable-list.test.ts` | **5 통과 / 0 실패** | F07C ④⑤: limit·cursor·status 전달, 400 경계(payment 0회), 쿼리 직렬화, nextCursor 모양 503, payment 4xx 그대로 |
| `node --test apps/console-host/.../model/settlement-payout.test.mjs .../ui/receivables-ui.test.mjs .../ui/wiring.test.mjs` | **21 통과 / 0 실패** | F07C ⑥⑦⑧과 기존 J-T32 ⑤~⑧: 이어 붙이기·중복 제거·같은 커서 반복, [더 보기]·휴대폰 읽기, 첫 쪽/더 보기 배선 |
| `corepack pnpm --filter @peaket/console-host test` | **781 통과 / 0 실패** | 콘솔 전체(기존 J-T32 포함) |
| `corepack pnpm --filter @peaket/contracts test` | **66 통과 / 0 실패** | 계약 전체 |
| `corepack pnpm --filter @peaket/api-client test` | **123 통과 / 0 실패** | 화면 생성물이 계약과 같다 |
| `corepack pnpm --filter @peaket/contracts gen:check` | **0** | 생성물이 `docs/api/openapi.yaml`과 같다 |
| `corepack pnpm --filter @peaket/api-client gen:check` | **0** | 생성물이 계약과 같다 |
| `node tools/ci/gateway-routes.mjs --write` → `--check` | **5개 씀 → 0** | 다섯 라우트의 openapi sha256이 새 계약과 같다(R-987 재발 없음) |
| `corepack pnpm exec turbo run typecheck --filter=@peaket/contracts --filter=@peaket/api-client --filter=@peaket/payment-svc --filter=@peaket/ops-svc --filter=@peaket/console-host` | **20 작업 성공** | 다섯 패키지 타입 검사 통과 |
| `corepack pnpm lint` | **0** | 뿌리 ESLint |
| `python -X utf8 tools/doc-check/check_all.py` | **오류 0 / 경고 26** | 문서 점검 통과(경고는 기준과 같은 수) |
| `node tools/ci/trace-check.mjs --ids "F07C" --report ...` | **F07C 통과 13** | 계약·payment·ops·console JUnit 네 보고서 대조 |
| `node tools/ci/ledger.mjs --check` | **0** | 장부가 맞다(항목 4400) |
| `node tools/ci/release-scope.mjs --check` | **0** | v1 릴리스 범위 검사 통과 |
| `node tools/ci/roles-check.mjs --base origin/develop --head HEAD` | **구현 전 실패 → 구현 커밋 뒤 통과** | 구현 전에는 `impl 커밋이 없다`만 남는다(정상). 커밋 뒤 다시 돌려 통과를 확인한다 |

**구현 메모**

- 커서 인코딩은 `services/payment-svc/src/modules/settlement/domain/receivable-cursor.ts` 한 곳이다. 저장소는 `cursor` 문자열을 받아 같은 파일에서 풀고, 모양이 틀리면 400 `invalid-query`다. 정렬은 저장소가 `(createdAt DESC, id DESC)`로 지키고 `limit + 1`을 읽어 `nextCursor`를 정한다.
- ops payment 포트는 실제 어댑터가 `{ items, nextCursor }`를 주지만, 이 묶음 전에 쓰인 시험 더미가 배열을 돌려주므로 `page | 배열`을 받고 컨트롤러가 배열을 `{ items, nextCursor: null }`로 감싼다(시험 파일은 고치지 않았다). 새 시험은 page를 주고 passthrough를 본다.
- openapi `listOpsReceivables`에 `status`(form·explode false, OPEN·BILLED), 400 `invalid-query`, 최신순·커서 설명을 더했고, 생성물(`packages/contracts`·`packages/api-client`)과 게이트웨이 라우트 다섯을 같은 구현 커밋에 넣었다.

## 기록

- **R-990(기록 담당, 2026-12-10)**: F-07-15-cursor 구현 `afb4fac5b`와 시험 고정 `4b4f309f6`을 기록했다. payment `(createdAt DESC, id DESC)` 키셋(`${ms}:${id}` base64url)·`{items,nextCursor}`·`limit` 1~100, ops `cursor`·`status` 전달, openapi `listOpsReceivables`와 contracts·api-client 생성물·게이트웨이 라우트 다섯, 콘솔 이어 붙이기·중복 제거·[더 보기]·휴대폰 읽기, authz-matrix §4.1 commander 행을 넣었다. F07C ①~⑧ 13건·콘솔 781·contracts 66·api-client 123·typecheck·lint·doc-check·roles-check 통과. `docs/review/consistency-review.md`·`docs/00-summary.md`는 합치기 뒤 전체 감독이 R 표에 넣는다(R-990 행은 이 커밋 본문에만 있다).
- **남은 것**: T2 브라우저·kind 실서버 확인(SCR-049, 패스키 창·데모 시드), 파트너 이름 조인, 보증 충당 단추 소유자 확인, 지급 승인 `ReauthDialog` 기본 글, `board-d/m/t` 디자인 보드, T4(실제 결제사·부하). 계획 `## 감독에게` 1~8은 그대로 유효하다.

## 5. 손댈 파일과 차례

- **계획(이 커밋)**: `docs/review/plans/F-07-15-cursor.md` 하나.
- **시험 커밋(시험 담당)**: §4의 새 시험 파일 넷(계약·payment 단위·payment 통합·ops)과 콘솔 시험 셋(모델·화면·연결)을 더한다. `## 실패 확인`을 채운다. 제품 코드·계약·정본은 바꾸지 않는다.
- **시험 리뷰 커밋(리뷰 담당)**: `## 리뷰`를 채우고 지적은 `Fix-By: test`로 고친다. B라 구현 리뷰는 없다.
- **구현 커밋(구현 담당)**:
  - `docs/api/openapi.yaml`(`status`·400·설명), contracts·api-client 생성물, `deploy/gateways/gw-*.routes.yaml` 다섯.
  - payment: `domain/receivable-cursor.ts`(새 파일), `domain/ports.ts`, `application/settlements.ts`, `inbound/internal-settlement.controller.ts`, `adapters/memory-settlement-store.ts`, `adapters/db/drizzle-settlement-store.ts`.
  - ops: `domain/ports.ts`, `application/payout-approvals.ts`, `adapters/payment-http.ts`, `inbound/payouts.controller.ts`; `UnavailablePayoutPaymentClient`와 시험 더미의 `listReceivables` 반환을 페이지로 맞춘다.
  - console: `model/settlement-payout.ts`, `ui/ReceivableTable.tsx`, `ui/ConnectedPage.tsx`.
  - docs: `docs/security/authz-matrix.md` §4.1, `docs/design/d5-screen-blueprint.md` §7.10, `docs/features/settlement.md` §9.
  - 시험 파일은 고치지 않는다. 어긋나면 `## 시험 이의`에 적고 멈춘다.
- **기록 커밋(기록 담당)**: `docs/PROGRESS.md` R-990, `docs/review/consistency-review.md` R-990 행, `docs/00-summary.md` §4 R-990 줄, `docs/lanes/lane5-cleanup.md` F-07-15-scr049의 `## 감독에게` 1·2 완료 표시. `BUILD_ORDER`·장부·v1-scope는 기록 담당이 정한다. 이 계획·시험·구현 커밋은 그 파일들을 고치지 않는다.
- **열차 메모**: 3개 묶음 열차의 마지막. diff는 payment·ops·console·contracts·docs로 제한하고 F-04-15·K5 e2e는 건드리지 않는다. 다른 묶음이 먼저 합쳐지면 `origin/develop` 위로 rebase하고, 생성물 사전 점검은 열차 통합 담당이 마지막에 다시 돈다.

## 6. 게이트

- `corepack pnpm --filter @peaket/contracts gen` → `gen:check` → `test`; `corepack pnpm --filter @peaket/api-client gen` → `test`
- `node tools/ci/gateway-routes.mjs --write` → `--check`(0, R-987 교훈)
- `corepack pnpm --filter @peaket/payment-svc test test/settlement-receivable-list.test.ts`
- `corepack pnpm exec turbo run build --filter=@peaket/payment-svc^...` → `corepack pnpm --filter @peaket/payment-svc test:integration test-int/receivable-list.int.test.ts`
- `corepack pnpm --filter @peaket/ops-svc test test/receivable-list.test.ts`
- `node --test apps/console-host/.../model/settlement-payout.test.mjs .../ui/receivables-ui.test.mjs .../ui/wiring.test.mjs`
- `corepack pnpm --filter @peaket/console-host test`·`typecheck`
- `corepack pnpm exec turbo run typecheck --filter=@peaket/contracts --filter=@peaket/api-client --filter=@peaket/payment-svc --filter=@peaket/ops-svc --filter=@peaket/console-host`
- `corepack pnpm lint`
- `python -X utf8 tools/doc-check/check_all.py`(오류 0)
- `node tools/ci/trace-check.mjs --ids "F07C" --report <JUnit>`; `node tools/ci/ledger.mjs --check`; `node tools/ci/release-scope.mjs --check`
- `node tools/ci/roles-check.mjs --base origin/develop --head HEAD`(합치기 전)
- 브라우저 확인(T2)은 범위 밖이다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | ses_da5058ebcffeXN6MpnHI1C0CLa | deepseek-v4.1-flash | 2026-12-09T22:40:00+09:00 | 2026-12-09T22:48:43+09:00 |
| test | ses_da4ef1786ffe8ZB8lA87DuG5j2 | deepseek-v4.1-flash | 2026-12-09T22:56:35+09:00 | 2026-12-09T23:35:25+09:00 |
| review | ses_da4da18d2ffepyrz49sw4Dg4hM | deepseek-v4.1-flash | 2026-12-09T23:12:00+09:00 | 2026-12-09T23:32:00+09:00 |
| impl | ses_da4b8a6fcffeBDV7z9LAz1d7zt | deepseek-v4.1-flash | 2026-12-09T23:44:00+09:00 | 2026-12-10T00:08:51+09:00 |

## 감독에게

1. **정렬**: 최신 발생순(`createdAt DESC, id DESC`)을 골랐다. 오래된 미수금을 먼저 봐야 하면 시험 고정 전에 오름차순으로 뒤집을 수 있고, ID 타이브레이커는 그대로 둔다.
2. **필터 기본값**: 전체를 기본으로 두어 d5 §7.10 ⑤ 표의 지금 모습을 지킨다. '처리할 미수금'을 기본으로 하려면 연결 시험의 초기 요청 한 줄만 바꾼다.
3. **인덱스 없음**: `partner_receivable`에 `(created_at, id)` 전역 정렬 인덱스가 없다. 지금 규모에는 충분하지만 수십만 줄이면 다음 묶음에서 인덱스·마이그레이션이 필요하다. 이 묶음은 DB를 바꾸지 않는다.
4. **커서 오류**: 해석 불가 커서는 400 `invalid-query`로 거절하고 첫 쪽으로 조용히 되돌리지 않는다. 화면은 오류를 보이고 다시 읽게 한다.
5. **같은 커서 반복**: 서버가 같은 `nextCursor`를 되풀이하면 화면은 더 부르지 않고 오류를 보인다(guidelines §3). 서버는 `limit + 1`을 읽어 이 경우를 만들지 않는다.
6. **authz 행**: authz-matrix §4.1 정산 행에 commander 전용 문장을 더한다. `docs/planning/03 §3`에도 같은 줄이 필요하면 후속 문서 묶음에서 맞춘다.
7. **시험 ID**: `F07C ①~⑧`은 이 묶음의 새 ID라 settlement §13 J-T32 목록에는 없다. 기록 담당은 장부 notes에 "J-T32 ⑤~⑧ 보강, F07C 8건"으로 남기고 J-T32 시험 이름은 바꾸지 않는다.
8. **열차**: 3개 묶음 열차의 마지막이다. 생성물·라우트 사전 점검은 열차 통합 담당이 마지막에 다시 돌린다. F-04-15·K5 e2e는 건드리지 않는다.
