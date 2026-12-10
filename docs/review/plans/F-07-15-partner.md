# 작업 계획: F-07-15-partner — SCR-049 미수금 표의 파트너 이름 계약·화면

- **무엇**: SCR-049 ⑤ 미수금 표의 '파트너' 칸이 지금은 `promoterId`를 그린다. 미수금 목록 계약(`Receivable`)에 읽기 전용 `promoterName: string | null`을 더하고, payment-svc가 자기 DB의 판매자 이름을 왼쪽 조인해 채우며, ops는 그대로 넘기고, 콘솔 표·확인 대화상자가 이름을 보이게 한다. 이름이 없으면 지금처럼 `promoterId`를 보인다. 수동 전이 단추·규칙·재인증·멱등 키는 건드리지 않는다(보증 충당 단추 유지, ADR-0448 A2). 검토 기록이며 규범이 아니다. 정본과 다르면 정본이 이긴다.
- **바탕**: 작업 폴더 `D:/ticketpass/.claude/worktrees/lane-cs-f0715-partner`, 가지 `feature/lane-cs-F-07-15-partner`, 기준 `origin/develop` `97d3502de`(2026-12-10, R-990까지 합쳐진 뒤). 앞선 [F-07-15-scr049](F-07-15-scr049.md) `## 감독에게` 4(파트너 이름)와 [F-07-15-cursor](F-07-15-cursor.md) `## 감독에게` 8(남은 것)이 이 묶음을 연다. 소유자 승인: 파트너 이름 계약(조인)을 다음 열차에 넣고 보증 충당 단추는 유지한다.
- **묶음 ID·종류**: `F-07-15-partner`(B 코드 묶음, 시험 먼저). 차례는 **계획 → 시험 → 시험 리뷰 → 시험 고정 → 구현 → 기록**이고, B라 구현 리뷰는 두지 않는다(ADR-0372·ADR-0373). `Batch-Grade`·`Batch-Kind`·`Batch-Order` 꼬리말은 달지 않는다. 이 계획 커밋은 이 파일 하나만 바꾼다.
- **정본**: [settlement §7·§9·§13](../../features/settlement.md), [d5 §3.3·§7.10·§9.2](../../design/d5-screen-blueprint.md), [openapi `Receivable`·`listOpsReceivables`](../../api/openapi.yaml), [api/guidelines §3·§4](../../api/guidelines.md), [data.md `promoter`·`seller_kyc`·`partner_receivable`](../../data.md), [ADR-0448](../../adr/0448-scr049-receivable-buttons-and-kopis-long-pause-alert.md), [architecture §8.6](../../architecture.md).
- **말풀이**: '미수금'은 PEAKET이 먼저 떠안고 파트너에게 돌려받을 돈이다. '왼쪽 조인'은 미수금 줄은 모두 남기고 같은 파트너의 이름 줄이 있으면 이름만 곁들여 읽는 DB 질의다. '판매자 확인'은 판매 승인 때 core가 payment에 파트너 상호·대표자를 넘겨 남기는 단계다.

## 0. 지금 상태와 근거

### 0.1 파트너 칸은 ID다

- 계약 `Receivable`에는 `promoterId`만 있고 이름 칸이 없다(`docs/api/openapi.yaml:939`). payment 내부 응답도 이름 없이 정해지고 나머지 칸은 통과시킨다(`.../internal-settlement.controller.ts:82`).
- payment 목록은 `partner_receivable`만 골라 그대로 옮긴다(메모리 `.../memory-settlement-store.ts:743-762`, Drizzle `.../db/drizzle-settlement-store.ts:1369-1407`). 콘솔은 `promoterId`를 그대로 보인다(표 `.../ui/ReceivableTable.tsx:86-87`, 대화상자 `.../ui/ReceivableActionDialog.tsx:54-55`, 모델 `.../model/settlement-payout.ts:63-72`·`:238-249`).
- 그래서 d5 §7.10 ⑤ '파트너' 칸에는 ID가 보인다.

### 0.2 payment에는 promoter 표가 없다 — 조인 원천은 `seller_kyc.legal_name`

- 이름의 정본은 core `promoter.legal_name`이다(`docs/data.md:692-694`). payment DB에는 `promoter` 표가 없다. payment가 가진 파트너 이름은 `seller_kyc.legal_name` 하나다(`.../adapters/db/schema.ts:289-311`).
- 이 값은 판매 승인 때 core가 payment에 써 준 사본이다(core `.../approve-sale-review.ts:159-170` → `.../http-payout-registration.ts:116-122` → payment `.../internal-settlement.controller.ts:410-417` → `.../application/settlements.ts:2583-2602`).
- 없을 수 있는 때: 판매자 확인 전이거나 옛/수기 자료로 `seller_kyc` 행이 없는 파트너. 이때는 `null`이고 화면은 `promoterId`를 대신 보인다.
- 이름은 '지금 확인된 상호'이고 과거 시점 스냅샷은 아니다. 상호를 바꾸면 다음 판매 승인 때 갱신된다(`## 감독에게` 2).
- 다른 길은 core 변경(core 내부 경로에서 페이지마다 이름 받기)이나 마이그레이션·백필(미수금 이름 스냅샷)이 필요하다. 지금 고른 조인은 새 표·호출 없이 한 질의로 끝나고, 없으면 null로 드러난다.

### 0.3 계약을 고치면 생성물과 게이트웨이 라우트 다섯의 sha가 낡는다

- `deploy/gateways/*.routes.yaml` 다섯은 openapi 전체 sha256을 머리 주석에 박는다(`tools/ci/gateway-routes.mjs:281`, `:421`). R-987은 계약을 고친 뒤 다섯을 다시 만들지 않아 CI가 선 자리다(`docs/PROGRESS.md` R-987). 이 묶음은 openapi에 칸을 더하므로 **구현 커밋에서 `node tools/ci/gateway-routes.mjs --write`를 돌려 다섯 파일을 함께 넣는다.** 손으로 고치지 않는다.

## 1. 목표와 비목표

- **목표**:
  - openapi `Receivable`에 읽기 전용 `promoterName`(문자열 또는 null, 필수 아님)을 더하고 contracts·api-client 생성물과 게이트웨이 라우트 다섯을 같은 구현 커밋에 넣는다.
  - payment `listReceivables`가 `seller_kyc`를 `promoter_id`로 왼쪽 조인해 `promoterName`을 채운다. 이름이 없거나 빈 값이면 `null`이다. 정렬(`createdAt DESC, id DESC`)·커서·`limit`·`status`·응답 쪽 모양(`items`·`nextCursor`)은 그대로다.
  - ops는 payment 페이지를 모양 검사 없이 넘기는 지금 동작을 유지하고, 회귀 시험으로 `promoterName`이 지워지지 않는지 고정한다.
  - 콘솔 `ReceivableRow`가 `promoterName: string | null`을 담고, 표·확인 대화상자가 `receivablePartnerLabel(row)`로 이름을 보인다. 이름이 없으면 `promoterId`를 보인다. 동작 단추·대화상자 입력·재인증·멱등 키·오류 문구는 바꾸지 않는다.
  - 정본에 이름 표시와 null 대체 규칙을 한 줄씩 적는다(settlement §9, d5 §7.10, data.md `seller_kyc`).
  - 시험 이름에 `F07P ①`~`⑥`.
- **비목표**:
  - 미수금 수동 전이 규칙·단추·대화상자·권한·재인증·멱등 키·감사. 기존 J-T32 ⑤~⑧·F07C ①~⑧ 시험은 고치지 않는다.
  - 새 DB 표·칸·마이그레이션, `partner_receivable` 이름 스냅샷, core-svc 변경, core 내부 경로 확장.
  - 정렬·커서·상태 필터·100줄 상한·[더 보기] 등 이미 있는 목록 동작.
  - 디자인 보드(`board-d/m/t`)·`states.ts` 미리보기(C 묶음), 공용 `ReauthDialog`와 지급 승인 대화상자 글(별도 작은 묶음).
  - 파트너 콘솔·관제 다른 화면, 실제 결제사·부하·T2 브라우저 확인.

## 2. 정본 위치와 값

값은 정본에만 두고 여기 옮겨 적지 않는다. 시험 담당은 단언 값을 정본에서 읽는다.

| 무엇 | 정본 위치 | 이 묶음이 쓰는 법 |
| --- | --- | --- |
| 파트너 이름의 정본 | data.md `promoter.legal_name`, d5 §7.10 ⑤ '파트너' 칸 | payment 사본(`seller_kyc.legal_name`)을 목록에 싣는다 |
| 미수금 목록 계약 | openapi `Receivable`·`listOpsReceivables`, guidelines §3 | `promoterName`만 더한다 |
| 수동 전이·권한 | settlement §7, d5 §3.3·§7.10 '미수금 동작', ADR-0448 | 바꾸지 않는다. 보증 충당 단추 유지 |
| 화면 글·오류 | d5 §7.10 ⑤ 줄·상태 표, §9.2 | 파트너 칸만 이름으로 바뀐다 |
| 데이터 | data.md `partner_receivable`, `seller_kyc`, `promoter` | 표·칸·마이그레이션 없음. `seller_kyc.legal_name` 용도 설명만 넓힌다 |
| 시험 | settlement §13 J-T32 ⑤, guidelines §3 | 시험 이름에 `F07P`와 J-T32 ⑤를 함께 단다 |

## 3. 공개 인터페이스/계약

### 3.1 고른 칸: `promoterName: string | null`(읽기 전용, 필수 아님)

| 선택 | 좋은 점 | 나쁜 점 | 판정 |
| --- | --- | --- | --- |
| `promoterName`(nullable, 선택) | 다른 관제 계약(`OpsSaleReviewItem.promoterName`)과 이름·모양이 같고, 더하기만 해 하위 호환이 깨지지 않는다 | 이름이 없으면 null이라 화면이 대체 값을 정해야 한다 | **채택** |
| `legalName` | payment 표 칸 이름과 같다 | 관제 계약 관례와 다르고 '파트너사 상호'라는 뜻이 약하다 | 버림 |
| 필수 문자열(빈 문자열 대체) | 화면이 항상 문자열을 받는다 | '이름 없음'과 '빈 이름'을 구별할 수 없다 | 버림 |

- 계약 모양: `promoterName: { type: [string, 'null'], readOnly: true, description: "파트너사 상호. payment-svc가 판매 승인 때 core promoter.legal_name을 복사한 seller_kyc.legal_name이다. 판매자 확인 전이거나 이름이 없으면 null이고, 화면은 promoterId를 대신 보인다(F-07-15-partner)." }`
- `required` 목록에 넣지 않는다. 옛 서버·옛 생성물이 이 칸을 빼고 줘도 읽을 수 있어야 한다(더하기만 하는 읽기 전용 변경, `createdAt`과 같은 방식).
- `ReceivableAction.receivable`도 같은 스키마를 쓰므로 동작 응답은 이 칸을 빼고 줄 수 있다. 콘솔 `receivableResult`는 지금 줄을 복사해 쓰므로 이름이 유지된다(§3.4).

### 3.2 payment — 목록에서 왼쪽 조인

- `ReceivableRecord`에 `promoterName?: string | null`을 더한다(`.../domain/settlement.ts:42-68`). 목록 말고 다른 읽기(동작 응답·보증)는 채우지 않아도 된다.
- 메모리 저장소: `listReceivables`가 줄마다 `this.kycs.get(r.promoterId)?.legalName`을 읽어 `null` 또는 다듬은 문자열을 붙인다(`.../memory-settlement-store.ts:101`·`:583-587`·`:743-762`).
- Drizzle 저장소: `partner_receivable`에 `seller_kyc`를 `promoterId`로 `leftJoin`하고 `sellerKyc.legalName`을 함께 고른다(`.../db/drizzle-settlement-store.ts:1369-1407`, 스키마 `.../db/schema.ts:289-311`). `seller_kyc.promoter_id`가 기본 키라 줄이 늘지 않는다.
- 이름 다듬기: 문자열이면 앞뒤 공백을 지우고 빈 문자열은 `null`, 그 밖 타입도 `null`. 작은 함수 한 곳에 두고 목록 매핑에서만 쓴다.
- 정렬·커서·`limit + 1` 판정·`status` 필터·`nextCursor`는 손대지 않는다. 조인은 고른 칸만 더한다.
- 내부 Zod `Receivable`은 `.passthrough()`라 `promoterName`이 지워지지 않는다(`.../internal-settlement.controller.ts:82`). 계약과 맞추려면 `promoterName: z.string().nullable().optional()`을 더해도 된다(응답 모양은 같다).

### 3.3 ops — 코드 변경 없음, 회귀만 고정

- ops 어댑터는 payment의 `items` 배열을 그대로 돌려주고 `nextCursor` 모양만 검사한다(`services/ops-svc/src/modules/payouts/adapters/payment-http.ts:159-176`). 컨트롤러도 페이지를 그대로 넘긴다(`.../inbound/payouts.controller.ts:247-259`).
- 그래서 `promoterName`은 이미 지나간다. 이 묶음은 ops 코드를 바꾸지 않고, 이름이 지워지지 않는지·`null`도 지나가는지·`no-store`인지 시험으로 고정한다(F07P ④).
- ops가 이름을 만들거나 검사하지 않는다. 이름의 책임은 payment, 표시의 책임은 콘솔이다.

### 3.4 콘솔 모델·부품

`apps/console-host/src/pages/settlements/model/settlement-payout.ts`에 더한다(기존 `won`·`formatKst` 등은 그대로).

```ts
export interface ReceivableRow {
  /* 기존 칸 그대로 */
  promoterName: string | null;
}
export function receivablePartnerLabel(row: ReceivableRow): string;
```

- `mapReceivable`이 `promoterName`을 읽는다: 문자열이면 trim, 빈 문자열·없음·비문자열은 `null`.
- `receivablePartnerLabel`은 `row.promoterName ?? row.promoterId`를 돌려준다. 표와 대화상자가 같은 함수를 쓴다. null일 때 빈칸·`null` 글자·`undefined`가 보이면 안 된다.
- `ReceivableTable.tsx` 파트너 칸과 `ReceivableActionDialog.tsx` 파트너 줄을 이 함수로 바꾼다. 단추·폼·오류·재인증·멱등 키·호출은 그대로다.
- `receivableResult`는 `{ ...row, remaining, status }`라 이름이 자동으로 남는다. 따로 고치지 않고 시험에서 확인한다.
- 이름이 길어져도 표 칸은 지금 `td` 그대로 두고 줄바꿈만 허용한다(새 CSS·말줄임 없음). 휴대폰 읽기 전용·[더 보기] 동작은 그대로다.

### 3.5 정본·생성물

- `docs/api/openapi.yaml:939` `Receivable`에 §3.1의 칸을 더한다. 목록 연산의 페이지·설명·정렬은 그대로 둔다.
- `docs/features/settlement.md:393` SCR-049 행 끝에 "⑤ 미수금 표의 파트너 칸은 판매자 확인 때 받은 파트너사 상호를 보이고, 이름이 없으면 파트너 ID를 보인다(F-07-15-partner)"를 더한다.
- `docs/design/d5-screen-blueprint.md` §7.10 '미수금 동작' 문단 끝에 "⑤ 파트너 칸은 파트너사 상호를 보이고, 아직 이름이 없으면 파트너 ID를 보인다(F-07-15-partner)"를 한 줄 더한다. 단추·대화상자·문구는 그대로다.
- `docs/data.md:1530` `seller_kyc.legal_name` 설명에 "미수금 목록의 파트너 이름 표시에도 읽는다(F-07-15-partner)"를 더한다. 표·칸·마이그레이션은 없다.
- 구현 커밋에서 `corepack pnpm --filter @peaket/contracts gen`, `corepack pnpm --filter @peaket/api-client gen`, `node tools/ci/gateway-routes.mjs --write`를 돌리고 바뀐 파일을 모두 넣는다. 생성물은 손으로 고치지 않는다.
- 예상 바뀐 파일(실제 목록은 `gen` 뒤 `git status`로 확인): contracts `src/gen/openapi/ops.ts`·`.../model/receivable.zod.ts`, api-client `src/gen/model/receivable.ts`·`.../endpoints/ops/ops.ts`·`ops.msw.ts`, 게이트웨이 라우트 다섯(`deploy/gateways/gw-fan·gw-ops·gw-partner·gw-queue·gw-scanner.routes.yaml`, sha 머리).

## 4. 시험 목록

이름에 `F07P ①`~`⑥`과 `J-T32 ⑤`(화면 층)를 단다. 층은 계약·payment 메모리·payment 실제 PostgreSQL·ops HTTP·콘솔 모델·화면이다. 기존 J-T32 ⑤~⑧·F07C 시험은 고치지 않는다.

1. `F07P ① 미수금 목록 계약은 파트너 이름(promoterName)을 싣고 없거나 null인 옛 모양도 읽는다` — `packages/contracts/test/receivable-promoter-name.test.ts`(새 파일). `Receivable.parse`가 `'피켓 공연'`을 그대로 돌려주고, `null`은 `null`, 칸이 없는 옛 모양은 통과해 `undefined`, 문자열 아닌 값은 거절한다. `ListOpsReceivablesResponse`도 항목의 이름을 지우지 않는다. openapi에 `readOnly`·`type: [string,'null']`이고 `required`에 없다는 것도 소스로 본다. 구현 전 실패: 생성 스키마가 모르는 칸을 지운다.
2. `F07P ② payment 메모리 저장소는 미수금 목록에 판매자 확인 이름을 붙이고 없으면 null이다` — `services/payment-svc/test/settlement-receivable-partner.test.ts`(새 파일). `MemorySettlementStore`에 `seller_kyc`(이름 있음·빈 문자열·행 없음)와 미수금 세 줄을 넣고 이름/null을 본다. 정렬 `(createdAt DESC, id DESC)`·`nextCursor`·`status` 필터·쪽 나누기는 이름을 붙이기 전과 같다(같은 시각 두 줄, `limit: 2`로 두 쪽). 구현 전 실패: `page.items[0].promoterName`이 `undefined`다.
3. `F07P ③ 실제 PostgreSQL 미수금 목록도 파트너 이름을 왼쪽 조인으로 붙이고 없으면 null이다` — `services/payment-svc/test-int/receivable-partner.int.test.ts`(새 파일, Docker 실제 PostgreSQL 18). 이름 있음·빈 이름·`seller_kyc` 없는 세 파트너의 미수금을 넣고 `DrizzleSettlementStore.listReceivables`가 이름/null을 주며 조인 때문에 줄이 늘지 않는다(각 1줄). `limit`·커서·정렬·`status` 경계도 그대로다. 구현 전 실패: 조인이 없어 `undefined`다.
4. `F07P ④ ops 미수금 목록은 payment가 준 파트너 이름을 그대로 넘긴다` — `services/ops-svc/test/receivable-list.test.ts`(기존 파일에 추가). 가짜 payment가 `{ items: [{ ..., promoterName: '피켓 공연' }, { ..., promoterName: null }], nextCursor: 'c2' }`를 주면 응답이 두 값을 그대로 싣고 `Cache-Control: no-store`다. ops 코드를 바꾸지 않으므로 **기준선에서도 통과하는 회귀 고정**이다(§실패 확인에 적는다).
5. `F07P ⑤ 콘솔 모델은 파트너 이름을 다듬어 담고 없으면 파트너 ID로 대신 보인다` — `apps/console-host/.../model/settlement-payout.test.mjs`(기존 파일에 추가). `mapReceivable`이 `'  피켓 공연  '` → `'피켓 공연'`, `''`·공백·`null`·`undefined`·비문자열 → `null`. `receivablePartnerLabel`은 이름이 있으면 이름, `null`이면 `promoterId`다. `receivableResult`가 바꾼 줄에 이름이 남는다. 구현 전 실패: `receivablePartnerLabel is not a function`이고 `mapReceivable` 결과에 칸이 없다.
6. `F07P ⑥ 미수금 표·확인 대화상자는 파트너 이름을 보이고 없으면 ID를 보인다` — `apps/console-host/.../ui/receivables-ui.test.mjs`(기존 파일에 추가). 9줄 표의 파트너 칸마다 이름이 보이고 이름이 `null`인 줄은 `promoterId`가 보인다(빈칸·`undefined`·`null` 글자 없음). 대화상자 네 동작도 같은 규칙이다. 회수 금액 칸·손실 danger 문구·[재인증하고 실행]·단추 차례·휴대폰 읽기 전용은 기존 단언 그대로 통과한다. 구현 전 실패: 파트너 칸이 ID만 보인다.

## 실패 확인

시험 담당이 시험 커밋 뒤 채운다. 제품 코드는 아직 바꾸지 않는다. `skip`·`only`·`retry`·고정 대기는 쓰지 않는다.

| 명령 | 결과 | 한 줄 까닭 |
| --- | --- | --- |
| `corepack pnpm --filter @peaket/contracts test test/receivable-promoter-name.test.ts` | **3 실패 / 0 통과**(F07P ① 3건) | 생성 스키마가 `promoterName`을 지워 `undefined`이고, openapi `Receivable`에 칸이 없다 |
| `corepack pnpm --filter @peaket/payment-svc test test/settlement-receivable-partner.test.ts` | **2 실패 / 0 통과**(F07P ② 2건) | 메모리 목록에 이름 칸이 없어 `promoterName`이 `undefined`다 |
| `corepack pnpm --filter @peaket/payment-svc test:integration test-int/receivable-partner.int.test.ts` | **2 실패 / 0 통과**(F07P ③ 2건, 실제 PostgreSQL 18) | 왼쪽 조인이 없어 `promoterName`이 `undefined`다. Docker 잠금 `lane-cs-F-07-15-partner`를 잡고 돌린 뒤 놓았다 |
| `corepack pnpm --filter @peaket/ops-svc test test/receivable-list.test.ts` | **6 통과 / 0 실패**(F07P ④ 포함) | ops는 payment 페이지를 모양 검사 없이 넘겨 기준선에서도 통과한다(회귀 고정). `-t "F07P"`는 1 통과·5 건너뜀 |
| `node --test apps/console-host/src/pages/settlements/model/settlement-payout.test.mjs` | **1 실패 / 8 통과**(F07P ⑤ 1건) | `receivablePartnerLabel is not a function`(TypeError)이고 `mapReceivable` 결과에 칸이 없다 |
| `node --test apps/console-host/src/pages/settlements/ui/receivables-ui.test.mjs` | **1 실패 / 5 통과**(F07P ⑥ 1건) | 파트너 칸이 이름 없이 `promoter-01`(ID)만 보인다(AssertionError) |

- 기능 부재에서 온 실패인지 확인하는 법: 계약은 이름만 빠진 `AssertionError` diff, payment 둘은 `promoterName`의 `undefined`, 모델은 없는 함수 이름의 `TypeError`, 화면은 이름이 없어 ID만 보인 `AssertionError`다. 0건 실행·문법 오류가 아니어야 한다.
- 시험 담당 기록(2026-12-10T08:25+09:00):
  - ①~③은 계약·저장소에 `promoterName`이 없어서, ⑤는 없는 함수를 불러, ⑥은 표가 ID를 그려 실패했다. 모두 기능 부재에서 온 실패이고 0건 실행·문법 오류가 아니다.
  - `node --check`는 시험 여섯 파일 모두 통과했다. `corepack pnpm exec eslint`는 화면 시험 둘(모델·UI)이 경고 0으로 통과했고, 서비스·계약의 `test/`·`test-int/`는 루트 ESLint 설정이 검사 대상에서 뺀다(`pnpm lint`의 정책 그대로).
  - `corepack pnpm --filter @peaket/contracts gen:check`는 통과했다(생성물이 지금 계약과 같다). openapi를 아직 고치지 않았으므로, 구현 커밋에서 `gen`을 돌린 뒤 다시 확인한다.
  - `python -X utf8 tools/doc-check/check_all.py`는 오류 0(경고 26, 모두 이 묶음과 무관한 기존 경고)이다.

## 리뷰

### 시험 리뷰

- **시각·세션**: 2026-12-10T08:26+09:00~2026-12-10T08:40+09:00, `ses_da2df1884ffeJqyULvN7iEvXtx`(deepseek-v4.1-flash). 시험 담당의 설명은 받지 않고 시험 커밋·계획·정본과 실행으로 확인했다.

**판정: 시험 고정(시험 결함 0).** 시험 커밋 `0050b9913`(바탕 `aed4ef230`, 가지 `feature/lane-cs-F-07-15-partner`)은 `F07P ①`~`⑥`을 계획 §4의 파일·이름·층에 두고, 기준 트리에서 ①·②·③·⑤·⑥이 시험 담당 기록과 같은 까닭으로 실패하며 ④는 ops가 payment 페이지를 모양 검사 없이 넘기는 회귀 고정으로 통과한다. `skip`·`only`·`retry`·고정 대기·`as any`/`as unknown as`가 없고, 제품·openapi·생성물·게이트웨이 라우트를 바꾸지 않았다.

**받은 것**

- 시험 커밋 `0050b9913`(첫 부모 `aed4ef230`, 계획 커밋 `aed4ef230`). `git diff --name-status aed4ef230..0050b9913`로 바뀐 파일이 시험 여섯(새 파일 셋: `packages/contracts/test/receivable-promoter-name.test.ts`·`services/payment-svc/test/settlement-receivable-partner.test.ts`·`services/payment-svc/test-int/receivable-partner.int.test.ts`, 기존 파일 셋: `services/ops-svc/test/receivable-list.test.ts`·`apps/console-host/src/pages/settlements/model/settlement-payout.test.mjs`·`.../ui/receivables-ui.test.mjs`)과 계획 파일 하나뿐임을 확인했다. 제품 코드·`docs/api/`·`packages/contracts`·`packages/api-client` 생성물·`deploy/gateways/`·배포 파일 diff는 0이다.
- 대조한 정본·코드: 계획 §3·§4, `docs/api/openapi.yaml:939`(`Receivable`), `packages/contracts/src/gen/openapi/ops.ts:5282`(`ListOpsReceivablesResponse`), payment 메모리 `listReceivables`(`memory-settlement-store.ts:743-762`)·`saveKyc`(`:586-588`)·`KycRecord`(`domain/settlement.ts:149-163`), Drizzle `listReceivables`(`drizzle-settlement-store.ts:1369-1407`)·`seller_kyc` 스키마(`adapters/db/schema.ts:289-311`), ops 어댑터 `listReceivables`(`payment-http.ts:159-176`), 콘솔 `mapReceivable`(`settlement-payout.ts:238-249`)·`receivableResult`(`:464-478`), `ReceivableTable.tsx:87`·`ReceivableActionDialog.tsx:54-55`, 커서 형식(`domain/receivable-cursor.ts:16-27`).

**명령과 결과**(기준 트리 `0050b9913`, 저장소 뿌리)

- `corepack pnpm --filter @peaket/contracts test test/receivable-promoter-name.test.ts` → 3개 중 **3 실패**. F07P ① 셋 모두 `promoterName`이 생성 스키마에서 지워진 `undefined`와 openapi 칸 없음이다(오류 diff가 이름 누락).
- `corepack pnpm --filter @peaket/payment-svc test test/settlement-receivable-partner.test.ts` → 2개 중 **2 실패**. `page.items[0].promoterName`과 첫 쪽 이름 배열이 `undefined`다.
- `corepack pnpm exec turbo run build --filter=@peaket/payment-svc^...`(5/5, 캐시) → `corepack pnpm --filter @peaket/payment-svc test:integration test-int/receivable-partner.int.test.ts` → 2개 중 **2 실패**. 실제 PostgreSQL 18에서 조인 칸이 없어 `promoterName`이 `undefined`다. Docker 잠금 `lane-cs-F-07-15-partner`를 잡고 돌린 뒤 놓았고, 시험 컨테이너 잔여는 0이다.
- `corepack pnpm --filter @peaket/ops-svc test test/receivable-list.test.ts` → **6개 모두 통과**(F07P ④ 포함). ④는 가짜 payment의 이름·`null`과 `no-store`를 그대로 확인하는 기준선 통과 회귀 고정이다.
- `node --test apps/console-host/src/pages/settlements/model/settlement-payout.test.mjs` → 9개 중 **8 통과·1 실패**. `model.receivablePartnerLabel is not a function`(TypeError)이다.
- `node --test apps/console-host/src/pages/settlements/ui/receivables-ui.test.mjs` → 6개 중 **5 통과·1 실패**. 첫 줄 파트너 칸이 `promoter-01`(ID)이라 `공연사 1`과 다르다(AssertionError).
- 정적: `node --check` 시험 여섯 모두 0. `corepack pnpm exec eslint` 콘솔 시험 둘은 오류 0(경고 0), 서비스·계약 시험 넷은 루트 설정이 검사 대상에서 빼 `File ignored` 경고만이다(계획의 정책 그대로). `corepack pnpm --filter @peaket/contracts gen:check` exit 0. `python -X utf8 tools/doc-check/check_all.py` 오류 0·경고 26(기존 것만, 이 묶음과 무관).
- `node tools/ci/roles-check.mjs --base origin/develop --head HEAD`(리뷰 커밋 전) → `[차례]` 시험 커밋 뒤 review 없음, `[구성]` 코드 묶음에 review·impl 없음 둘. 이 리뷰 커밋이 첫째를 닫고 `[구성] impl 커밋이 없다` 하나만 남긴다(아래 역할 검사).

**발견**

없음. 시험 결함·계획과 어긋난 단언·약화된 단언을 찾지 못했다(RV-01 없음).

**확인했으나 문제 없음**

- **① 계약**: `Receivable.parse`가 `'피켓 공연'`을 보존하고 `null`은 `null`, 칸 없는 옛 모양은 칸을 더하지 않으며(`not.toHaveProperty`), 숫자·불리언·실수·객체·배열을 `safeParse` 실패로 거절한다. `ListOpsReceivablesResponse`도 두 값을 지우지 않는다. openapi `Receivable`의 `type` 정확 일치(`['string','null']`)·`readOnly: true`·`required` 제외를 소스로 확인한다. 정본·계획 §3.1과 맞고, 계약을 넓히는 방향(옵션 nullable)만 고정한다.
- **②③ payment**: 메모리는 이름 있음(앞뒤 공백 다듬기)·빈 이름·`seller_kyc` 행 없음 셋을 한 번에 보고, `(createdAt DESC, id DESC)`·`limit: 2` 두 쪽·`nextCursor` 해독값·상태 필터를 이름을 붙이기 전과 같은 값으로 단언한다. PG는 실제 테이블에 같은 셋과 쪽 경계용 두 줄을 넣어 5줄이 5줄로 남는지(중복 ID 없음)와 `limit+1` 판정(정확히 1줄이면 `nextCursor: null`)까지 본다. 조인 누락·행 늘어남·정렬/커서 변화를 모두 잡는 구성이다.
- **④ ops**: 기존 F07C ④·⑤ 단언은 한 줄도 바뀌지 않았고(diff 추가만), 새 ④는 실제 Fastify 경로에서 세 역할 모두 `promoterName`·`null`·`no-store`·`{ limit: 2 }` 전달을 확인한다. ops 어댑터의 raw page 반환은 기존 F07C ⑤ `expect(out).toEqual(page)`와 바뀌지 않는 어댑터 코드(159~176)로 확인했고, 계획이 정한 회귀 고정과 맞는다.
- **⑤⑥ 콘솔**: `mapReceivable`의 trim·빈 문자열/공백/`null`/`undefined`/비문자열 → `null`, `receivablePartnerLabel`의 이름/null/undefined → `promoterId`, `receivableResult`의 이름 보존을 모두 단언한다. UI는 9줄 표의 파트너 칸을 줄마다, 네 대화상자의 이름과 `null` 대체를, `undefined`·`null` 글자 부재를, OPEN/BILLED 단추 차례·회수 금액 칸·손실 danger 글·[재인증하고 실행]·휴대폰 읽기 전용을 함께 본다. 기존 J-T32 ⑤·⑥·⑧과 F07C ⑦ 단언은 그대로 두고 새 시험만 더했다.
- **기준 실패가 정직함**: ①은 이름 칸 누락 diff, ②·③은 `undefined`, ⑤는 없는 함수의 `TypeError`, ⑥은 ID 표시의 `AssertionError`다. 모듈 없음·가져오기 실패·0건 실행은 없고, 기록의 실패 수(3·2·2·0·1·1)와 정확히 같다.
- **금지 패턴·약화 없음**: 시험 diff에 `skip`·`only`·`retry`·`setTimeout`/고정 대기·`as any`/`as unknown as`가 없다(grep). 기존 시험을 고쳐 초록불로 만든 곳도 없다.
- **커밋 경계**: 시험 커밋은 시험 파일 여섯과 계획 파일 하나만 바꿨고, 계획 파일에서도 `## 실패 확인` 기록과 시험 담당 표 한 줄만 더했다. 생성 파일·정본·게이트웨이 라우트·제품 분기는 0이다.
- **역할 검사**: 이 리뷰 커밋 뒤 `node tools/ci/roles-check.mjs --base origin/develop --head HEAD`는 `[구성] F-07-15-partner - 코드 묶음에 impl 커밋이 없다` 하나만 남아야 한다. 시험 고정(T3)은 이 커밋으로 닫히고, `[꼬리말]`·`[시험 파일]`·`[담당 표]` 실패는 없다.

**판정: 시험 고정(시험 결함 0).** ①~⑥은 계획 §4의 파일·이름·층과 정본 값을 그대로 단언하고, 기준 트리 실패가 기능 부재에서 오며, ④는 기준선 통과 회귀 고정이다. 시험을 고칠 지적은 없다. 구현 담당은 이 커밋 뒤 시험 파일을 고치지 않는다.

## 시험 결과

구현 커밋 `docs/review/plans/F-07-15-partner.md` 갱신 시점(2026-12-10T08:56+09:00, 세션 `ses_da2d60d36ffeAGNmv6m5CAYMUC`)의 실측이다. 시험 파일은 고치지 않았다.

| 명령 | 결과 | 한 줄 |
| --- | --- | --- |
| `corepack pnpm --filter @peaket/contracts test test/receivable-promoter-name.test.ts` | **3 통과 / 0 실패** | F07P ①: 이름·null·옛 모양·비문자열 거절, 목록 passthrough, openapi readOnly·nullable·required 제외 |
| `corepack pnpm --filter @peaket/payment-svc test test/settlement-receivable-partner.test.ts` | **2 통과 / 0 실패** | F07P ②: 메모리 trim·빈 이름/null·행 없음, 정렬·커서·상태·쪽 나누기 그대로 |
| `corepack pnpm --filter @peaket/payment-svc test:integration test-int/receivable-partner.int.test.ts` | **2 통과 / 0 실패** | F07P ③: 실제 PostgreSQL 18. Docker 잠금 `lane-cs-F-07-15-partner`(docker)를 잡고 돌린 뒤 놓았다. 이 시험이 띄운 컨테이너는 남지 않았다 |
| `corepack pnpm --filter @peaket/ops-svc test test/receivable-list.test.ts` | **6 통과 / 0 실패** | F07P ④: 이름·null·no-store·limit 2 통과. ops 코드 변경 없음 |
| `node --test apps/console-host/src/pages/settlements/model/settlement-payout.test.mjs apps/console-host/src/pages/settlements/ui/receivables-ui.test.mjs` | **15 통과 / 0 실패** | F07P ⑤⑥과 기존 J-T32·F07C: trim·ID 대체·9줄 표·네 대화상자·휴대폰·단추 차례 |
| `corepack pnpm --filter @peaket/console-host test` | **785 통과 / 0 실패** | 콘솔 전체 |
| `corepack pnpm --filter @peaket/payment-svc exec vitest run --maxWorkers=2` | **3749 통과 / 0 실패** | payment 전체. 기본 병렬 실행에서는 무관한 여섯 시험이 5초·10초 훅 제한으로 끝났고(단언 실패 0), 두 워커로 다시 돌려 모두 통과했다 |
| `corepack pnpm --filter @peaket/ops-svc test` | **2105 통과 / 7 건너뜀 / 1 실패** | ops 전체. 무관한 `test/event-report-domain.test.ts`의 훅이 부하에서 10초를 넘겨 끝났고(단언 실패 0), 그 파일을 `test/receivable-list.test.ts`와 함께 다시 돌려 **13 통과**했다 |
| `corepack pnpm --filter @peaket/contracts test` | **69 통과 / 0 실패** | 계약 전체 |
| `corepack pnpm --filter @peaket/api-client test` | **123 통과 / 0 실패** | 화면 생성물이 계약과 같다 |
| `corepack pnpm --filter @peaket/contracts gen:check`·`@peaket/api-client gen:check` | **0 / 0** | 생성물이 `docs/api/openapi.yaml`과 같다 |
| `node tools/ci/gateway-routes.mjs --write` → `--check` | **5개 씀 → 0** | 다섯 라우트의 openapi sha256이 새 계약과 같다(R-987 재발 없음) |
| `corepack pnpm exec turbo run typecheck --filter=@peaket/contracts --filter=@peaket/api-client --filter=@peaket/payment-svc --filter=@peaket/ops-svc --filter=@peaket/console-host` | **20 작업 성공** | 다섯 패키지 타입 검사 통과 |
| `corepack pnpm lint` | **0** | 뿌리 ESLint |
| `python -X utf8 tools/doc-check/check_all.py` | **오류 0 / 경고 26** | 기준과 같은 수의 기존 경고만 |
| `node tools/ci/ledger.mjs --check` | **0** | 장부가 맞다(항목 4400) |
| `node tools/ci/release-scope.mjs --check` | **0** | v1 릴리스 범위 검사 통과 |
| `node tools/ci/roles-check.mjs --base origin/develop --head HEAD` | **구현 전 실패 → 구현 커밋 뒤 통과** | 구현 전에는 `impl 커밋이 없다` 하나였고, 커밋 뒤 통과를 다시 확인한다 |

**구현 메모**

- payment 메모리는 `listReceivables`가 줄마다 `this.kycs.get(r.promoterId)?.legalName`을 읽어 이름을 붙이고, Drizzle은 `partner_receivable`에 `seller_kyc`를 `promoter_id`로 왼쪽 조인해 `legalName`만 곁들인다. `seller_kyc.promoter_id`가 기본 키라 줄이 늘지 않는다. 이름 다듬기는 `domain/settlement.ts`의 `receivablePromoterName` 한 곳(trim·빈 값 null·비문자열 null)이고 목록 매핑에서만 쓴다. 정렬·커서·`limit + 1`·상태 필터는 손대지 않았다.
- openapi `Receivable.promoterName`은 `type: [string, 'null']`·`readOnly: true`이고 `required`에 넣지 않았다. 내부 Zod `Receivable`에도 `promoterName: z.string().nullable().optional()`을 더해 계약과 이름을 맞췄다(응답 모양은 그대로 passthrough).
- 콘솔은 `ReceivableRow.promoterName`·`mapReceivable`·`receivablePartnerLabel`을 더하고 표·확인 대화상자가 같은 함수를 쓴다. `receivableResult`는 줄을 복사하므로 이름이 그대로 남는다. ops는 코드를 바꾸지 않았다.
- 생성물은 `pnpm --filter @peaket/contracts gen`·`--filter @peaket/api-client gen`·`node tools/ci/gateway-routes.mjs --write`로만 만들었다. 손으로 고친 생성 파일은 없다.
- 정본에는 settlement §9 SCR-049 행, d5 §7.10 '미수금 동작' 문단, data.md `seller_kyc.legal_name` 설명에 이름 표시와 null 대체 규칙을 한 줄씩 더했다.

## 기록

- **R-993(기록 담당, 2026-12-10)**: F-07-15-partner 구현 `d75735a53`과 시험 고정 `b53125e98`을 기록했다. openapi `Receivable.promoterName`(읽기 전용·`string | null`·필수 아님)과 contracts·api-client 생성물·게이트웨이 라우트 다섯, payment `partner_receivable` LEFT JOIN `seller_kyc.legal_name`(없거나 빈 이름은 `null`, 줄은 늘지 않음), ops 통과, 콘솔 `receivablePartnerLabel` 이름·없으면 `promoterId` 대체, 정본 settlement §9·d5 §7.10·data.md 한 줄을 넣었다. F07P ①~⑥(계약 3·payment 메모리 2·실제 PostgreSQL 2·ops 6·콘솔 모델·화면 15)·payment 3749·ops 2105(무관 flaky 1 재실행 통과)·콘솔 785·contracts 69·api-client 123·typecheck 20작업·lint·doc-check·ledger 4400·release-scope·gateway-routes 5개 check 통과. `docs/lanes/lane5-cleanup.md` F-07-15 `## 감독에게` 4(파트너 이름)를 닫았다. `docs/review/consistency-review.md`·`docs/00-summary.md` R-993 행은 지시대로 이 커밋에서 고치지 않고 다음 열차 합치기 뒤 전체 감독이 넣는다.
- **남은 것**: T2 브라우저·kind 실서버 확인(SCR-043·060·047·049, 패스키 창·데모 시드), 보증 충당 단추 소유자 확인, `board-d/m/t` 디자인 보드(별도 C 묶음), 지급 승인 기본 글은 F-07-15-reauth(R-994)가 별도로 맡고, T4(실제 송금·결제사·부하). 계획 `## 감독에게` 1~7은 그대로 유효하다.

## 5. 손댈 파일과 차례

- **계획(이 커밋)**: `docs/review/plans/F-07-15-partner.md` 하나.
- **시험 커밋(시험 담당)**: §4의 시험 여섯(새 파일 셋·기존 파일 셋)을 더하고 `## 실패 확인`을 채운다. 제품 코드·계약·정본은 바꾸지 않는다.
- **시험 리뷰 커밋(리뷰 담당)**: `## 리뷰`를 채우고, 지적은 시험 담당이 `Fix-By: test`로 고친다. B라 구현 리뷰는 없다.
- **구현 커밋(구현 담당)**:
  - `docs/api/openapi.yaml`(`Receivable.promoterName`), contracts·api-client 생성물, `deploy/gateways/gw-*.routes.yaml` 다섯
  - payment: `domain/settlement.ts`, `adapters/memory-settlement-store.ts`, `adapters/db/drizzle-settlement-store.ts`(왼쪽 조인), 필요하면 `inbound/internal-settlement.controller.ts`(내부 Zod)
  - console: `model/settlement-payout.ts`, `ui/ReceivableTable.tsx`, `ui/ReceivableActionDialog.tsx`
  - docs: settlement §9, d5 §7.10, data.md `seller_kyc`
  - ops-svc 코드는 바꾸지 않는다. 시험 파일은 고치지 않는다. 시험이 정본과 어긋나 보이면 `## 시험 이의`에 적고 멈춘다.
- **기록 커밋(기록 담당)**: `docs/PROGRESS.md` R-993, `docs/review/consistency-review.md` R-993 행, `docs/00-summary.md` §4 R-993 줄. `BUILD_ORDER`·장부·v1-scope·`docs/lanes/`는 기록 담당이 정한다.

## 6. 게이트

- `corepack pnpm --filter @peaket/contracts gen` → `gen:check` → `test`
- `corepack pnpm --filter @peaket/api-client gen` → `test` → `gen:check`
- `node tools/ci/gateway-routes.mjs --write` → `--check`(0)
- `corepack pnpm --filter @peaket/payment-svc test test/settlement-receivable-partner.test.ts`
- `corepack pnpm exec turbo run build --filter=@peaket/payment-svc^...` → `corepack pnpm --filter @peaket/payment-svc test:integration test-int/receivable-partner.int.test.ts`(Docker 잠금 `lane-cs-F-07-15-partner`)
- `corepack pnpm --filter @peaket/ops-svc test test/receivable-list.test.ts`
- `node --test apps/console-host/src/pages/settlements/model/settlement-payout.test.mjs apps/console-host/src/pages/settlements/ui/receivables-ui.test.mjs`
- `corepack pnpm --filter @peaket/console-host test`·`typecheck`
- `corepack pnpm exec turbo run typecheck --filter=@peaket/contracts --filter=@peaket/api-client --filter=@peaket/payment-svc --filter=@peaket/ops-svc --filter=@peaket/console-host`
- `corepack pnpm lint`
- `python -X utf8 tools/doc-check/check_all.py`(오류 0)
- `node tools/ci/ledger.mjs --check`, `node tools/ci/release-scope.mjs --check`
- `node tools/ci/trace-check.mjs --ids "F07P" --report <JUnit 보고서>`(선택)
- `node tools/ci/roles-check.mjs --base origin/develop --head HEAD`(합치기 전. 구현 전에는 `impl 커밋이 없다`만 남는 것이 정상)

## 열차 메모

- **R-991 다음 열차**의 한 묶음이다(F-07-15-cursor R-990 뒤). diff는 payment·ops·console·contracts·docs·tests로 제한한다. **F-04-15 파일, K5 `tools/local` e2e, F-02-7 `deploy/`·`infra/`는 건드리지 않는다.** 디자인 보드(C 묶음)와 `ReauthDialog`(별도 작은 묶음)도 범위 밖이다.
- 생성물·게이트웨이 라우트 사전 점검은 열차 통합 담당이 마지막에 다시 돈다. 다른 묶음이 먼저 합쳐지면 `origin/develop` 위로 rebase한다. 기록은 R-993이다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | ses_da2f1a885ffeQm4BP0sFPexxin | deepseek-v4.1-flash | 2026-12-10T08:00+09:00 | 2026-12-10T08:20+09:00 |
| test | ses_da2e89521ffeY7bztPSZP4v6QQ | deepseek-v4.1-flash | 2026-12-10T08:12+09:00 | 2026-12-10T08:35+09:00 |
| review | ses_da2df1884ffeJqyULvN7iEvXtx | deepseek-v4.1-flash | 2026-12-10T08:26+09:00 | 2026-12-10T08:40+09:00 |
| impl | ses_da2d60d36ffeAGNmv6m5CAYMUC | deepseek-v4.1-flash | 2026-12-10T08:33+09:00 | 2026-12-10T08:58+09:00 |

## 감독에게

1. **payment에 promoter 표가 없다(중요)**: 지시서는 "payment의 promoter 표에서 조인"이라고 했지만 payment DB에는 `promoter` 표가 없다. 이름의 정본은 core `promoter.legal_name`이고, payment가 가진 사본은 판매 승인 때 core가 써 준 `seller_kyc.legal_name` 하나다. 이 묶음은 그 값을 왼쪽 조인한다. core 정본을 직접 읽으려면 core 내부 경로에 이름을 더하고 payment가 페이지마다 부르거나 ops가 core 읽기 모델을 두는 변경이 필요해 이 열차 범위를 넘는다. "core 정본에서 조인"을 뜻했다면 시험 고정 전에 알려 주면 계획을 고친다.
2. **이름은 현재 값이다**: `seller_kyc.legal_name`은 마지막 판매 승인 때의 상호라, 상호를 바꾸면 다음 승인 전까지 옛 이름이 보일 수 있다. 발생 시점 이름을 보존해야 하면 `partner_receivable.promoter_name` 스냅샷과 백필이 후속 몫이다.
3. **null일 때 ID**: 이름이 없으면 지금처럼 `promoterId`를 보인다. "이름 미확인" 같은 별도 글을 원하면 모델 한 줄(`receivablePartnerLabel`)만 바꾸면 된다. d5에 그 문구가 없어 ID를 골랐다.
4. **정본 한 줄 변경**: data.md는 `seller_kyc.legal_name`을 "정산 계좌 예금주 대조에만 쓴다"고 적는다. 이 묶음은 미수금 표시에도 읽으므로 그 설명을 넓히고, settlement §9·d5 §7.10에 이름·null 대체 규칙을 한 줄씩 더한다.
5. **생성물·라우트**: openapi sha가 바뀌므로 contracts·api-client 생성물과 게이트웨이 라우트 다섯을 구현 커밋에 함께 넣는다(R-987 재발 방지).
6. **범위 유지**: 보증 충당 단추(ADR-0448 A2)와 수동 전이 네 단추·대화상자·오류 문구·재인증·멱등 키는 그대로 둔다. 디자인 보드와 공용 `ReauthDialog`·지급 승인 대화상자 기본 글은 이 묶음에서 고치지 않는다.
7. **시험 ④는 기준선 통과**: ops는 payment 페이지를 모양 검사 없이 넘기므로 `promoterName`이 이미 지나간다. F07P ④는 회귀 고정이라 구현 전에도 초록불이고, 나머지 다섯은 빨간불이어야 한다.
