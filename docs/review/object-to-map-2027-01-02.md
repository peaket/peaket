# 객체 → Map 전수조사 (D:/ticketpass-todo, develop c2c3eb689)

코드는 고치지 않았다. 위험 재현은 `node -e`로 같은 꼴의 식을 메모리에서만 돌렸고, 실제 서비스를 띄워 보지는 않았다.

**결론**
- 이 저장소는 이미 Map이 기본이다(`new Map` 1,904줄). 바꿀 곳은 30묶음이다.
- 먼저 고칠 것은 세 곳이다: 입장 추이(H1), 실시간 판매 집계(H2), 판매 심사 아티스트 연결(H3). 바깥 글자를 `{}`의 키로 써서 결과가 틀릴 수 있다.
- 가독성 이득이 가장 큰 곳은 좌석맵 에디터의 구역 표(M1)다. 대신 고칠 범위도 가장 넓다.

## ① 패턴과 걸린 수

대상은 시험 파일과 `src/gen`을 뺀 7,026개 파일이다. 수는 정규식에 걸린 **줄 수**이고, 뒤에 적은 것 말고는 Lua·py·설정 파일이 조금 섞였다.

| 패턴 | 줄 |
|---|---|
| `Record<` | 4,574 (1,828파일). 이 중 키가 string·number 꼴 3,794 |
| `[k: string]: T` | 26 |
| 줄 끝 `= {}` / `Object.create(null)` | 약 575. Lua·py·stories를 빼면 370 |
| `Object.fromEntries` | 313 (212파일) |
| `Object.keys/values/entries` | 1,019 (529파일) |
| `delete obj[k]` | 약 20 |
| reduce로 쌓는 객체 | 실제로 쌓는 것 4곳 안팎 |
| **비교:** `new Map` / `new WeakMap` / `new Set` | **1,904 / 14 / 2,270** |
| **비교:** Map으로 세기·묶기 `.get(k) ?? 0) +`, `?? []` | 300 |

`hasOwn`, `k in obj`, `obj[k] = …`, `+= / ??=`, `{...o, [k]: v}`, `useState<Record<…>>`도 따로 찾았다.

- **열어 본 수:** 파일을 열어 앞뒤를 읽은 곳은 약 150곳, 파일로는 약 130개다(어림).
- **줄만 읽은 것:** `= {}`, `fromEntries` 목록은 전부, 나머지 목록은 대부분 줄 단위로 훑었다.
- **시험 파일:** `= {}` 380, `fromEntries` 708, `new Map` 1,446, `new Set` 1,663, `delete` 121. 시험만을 위해 바꿀 곳은 찾지 않았다.

## ② 바꾸기 추천

### 높음 (버그 위험까지 있음)

| # | 파일:줄 | 지금 | 바꾼 모양 | 까닭 | 함께 고칠 곳 |
|---|---|---|---|---|---|
| H1 | `services/ticket-svc/src/modules/scanner/domain/partner-gate.ts:36,45-50` | `const line = (zones[zone] ??= new Array(…).fill(0))` | `Map<string, number[]>`, 없으면 `set` | 아래 설명 | `EntryTrend.zones` 형, `scanner/inbound/gate-status.grpc.ts:48`의 `Object.entries(zones)` → `[...zones]`. gRPC는 이미 배열이라 계약은 그대로다. `test/partner-gate-values.test.ts` 확인 |
| H2 | `services/ops-svc/src/modules/realtime-table/domain/realtime-table.ts:127-133,144-157,192-196,215-245,250-265,526-528,543-544` | `byTier[r.dim] = (byTier[r.dim] ?? 0) + v` | `ReadonlyMap<string, number>`와 작은 `add(map, key, n)` | 아래 설명. 같은 함수의 `one`은 이미 Map이다. `less`의 `counts[id] !== undefined`는 `has`가 된다 | `application/rt-widget-source.ts:12-14,44-45`, `application/rt-board.ts:221-222`, `test/realtime-table.test.ts:84-116`, `test-int/realtime-table.int.test.ts:167-173`. 두 출력 모두 배열로 펴서 내보내 JSON 모양은 그대로다 |
| H3 | `apps/console-host/src/pages/sale-review/model/sale-review.ts:391,398,414`, `use-approval-draft.ts:25,33,44` | `resolved.artists[a.name] === undefined` | `artists: ReadonlyMap<string, string>`, `.get(a.name)` | 아래 설명 | `ui/ArtistSection.tsx:34`, `sale-review.test.mjs`. 요청 본문은 배열이라 그대로다. 같은 훅의 `scales`(369-421행)도 함께 바꾸면 좋다 |

**H1.** `zone`은 정해진 목록이 아니다.
- 파트너 좌석맵의 `gateZone`은 제어 문자와 30자만 검사한다(`seatmap-import.ts:210,226`).
- 스캐너 업로드 값은 글자이기만 하면 길이 제한도 없이 받는다(`scanner-gate.ts:294,304`). 저장은 `scan.gateZone ?? ticket.gate_zone`이다.
- 재현: 구역이 `__proto__`면 그 구역이 사라지고 **`Object.prototype[분]`에 수가 적힌다**(`({})[1] === 4`). 프로세스 전체의 모든 객체에 영향이 간다. `constructor`면 `Object` 함수에 적힌다.
- 운영 경로다(`drizzle-scanner-gate-store.ts:799`). 공격이 실제로 되는지는 끝까지 시험하지 않았다.

**H2.** 구역 ID 규칙 `/^[A-Za-z0-9_-]{1,64}$/`는 `constructor`와 `__proto__`를 통과시키고, 등급 ID는 30자 글자다.
- 재현: 키가 `constructor`면 합이 문자열이 되고 잔여석이 `NaN`이 된다.
- 기본 구역 ID가 `'1'`, `'2'`, `'10'`이라 객체에서는 숫자 순으로 재정렬된다. 지금은 쓰는 쪽이 다시 정렬해 화면 문제는 없다.

**H3.** 아티스트 이름은 파트너가 적는 글자다. 이름이 `constructor`나 `toString`이면 고르지 않았는데도 "골랐다"로 통과하고, 본문에서는 `artistId`가 빠진다. 실제 확률은 낮다.

### 중간

| # | 파일:줄 | 지금 | 바꾼 모양 | 까닭 | 함께 고칠 곳 |
|---|---|---|---|---|---|
| M1 | `apps/partner/src/entities/seatmap/editor-doc.ts:83,101-106`, `layout.ts:95,112-115`, `widgets/seatmap-editor/model/store.ts:26,106-148,326-335`, `model/refine.ts:14` | `setOwn(next, id, s)` / `Object.hasOwn(doc.sections, id) ? …` / `delete next[id]` | `sections: ReadonlyMap<string, Section>` | 구역 ID → 구역인 사전이다. Map이면 도우미 `setOwn`, `sectionOf`와 경고 주석이 필요 없다. 지금은 `setOwn` 덕에 안전하므로 버그는 아니다 | `row-edit.ts:257-262`, `section-move.ts`, `price-tiers.ts`, `auto-order.ts`, `seat-index.ts`, `worker-jobs.ts:44-46`, `ui/controller.ts:114`, `Panels.tsx`, `RowPanel.tsx`, `Tree.tsx`, `Summary.tsx`, `canvas-host.ts`, `features/seatmap-canvas/canvas.ts:162,314,550`. 시험 약 10파일(`review.test.mjs:155-161` 포함). Worker 전달은 structuredClone이라 Map도 된다. **내보내기·임시저장의 JSON 경로를 먼저 확인할 것** |
| M2 | `services/purchase-svc/src/modules/inventory/domain/seat-layout.ts:79-91,190-194` | `Object.create(null)` + `Object.freeze` / `Object.hasOwn(tierPrices, id)` | `ReadonlyMap<string, number>` / `.get(tierId)` | 가격은 막았지만 `tierNames`는 보통 객체라 방어가 다르다. Map이면 둘 다 같아진다 | `inventory/domain/ports.ts:346-348`, `seat-layout.ts:365`(**JSON.stringify 비교**), `hold-lifecycle.ts:112-115`, `booking/adapters/inventory-bridges.ts:33-34,68-82`, `booking/domain/order-request.ts:95-101`, `order-history.ts:75,162-209`, `layout-box-office-catalog.ts:58,68`, `layout-reserved-seat-catalog.ts:31,68`, `layout-order-seat-labels.ts:21`, `order-lookup.controller.ts:60-69`. 시험이 많다(`seat-layout.test.ts`만 28줄). 읽는 곳만 `.get`으로 바꾸고 판 파일 JSON은 그대로 둔다 |
| M3 | `services/ticket-svc/…/scanner/adapters/memory-scanner-gate-store.ts:532-547,579-588`, `ticket/adapters/memory-booth-store.ts:172-201` | `ticketsByZone[z] = (ticketsByZone[z] ?? 0) + 1` | 안에서는 Map, 반환할 때 `Object.fromEntries` | 같은 함수의 `enteredByZone`이 이미 그 모양이다 | 반환 모양을 지키면 없음 |
| M4 | `services/payment-svc/…/settlement/application/payout-submission.ts:61-63,395-406` | `out[p.payoutId] = id` | `ReadonlyMap<string, string>` | 지급 ID → 셀러 ID. 바로 위 두 줄은 이미 Map이다 | `domain/ports.ts:864`, `adapters/toss-payout-gateway.ts:19-31`, `payout-submission.ts:504-519`, `settlement-toss-payout.test.ts`, `settlement-toss-assembly.test.ts:267` |
| M5 | `apps/web/src/_pages/shuffle-proof/model/recompute.ts:123,154-157,170-188`, `verify-flow.ts:122` | `Object.assign(out, r.body)` | `Map<string, number>`, `.get(tokenHash)` | 파일 4,096개를 합친 큰 표이고 키가 토큰 해시다. 넣고 찾기만 한다 | `recompute.test.mjs:60,89,100,111`. `verify-flow.ts:118`의 `in`은 JSON 한 장이라 `Object.hasOwn`이면 된다 |
| M6 | `apps/web/src/entities/cart/model.ts:88-92`, `entities/product/cart.ts:281-285` | `out[l.productId] = (… ?? 0) + l.quantity` | `ReadonlyMap<string, number>` | 상품 ID별 수량 세기 | `_pages/shop/ui/ShopCatalog.tsx:79-88,139-144`, `cart.test.mjs:118` |
| M7 | `apps/console-host/…/compliance/model/use-finding-evidence.ts:22` | `Object.fromEntries(openFindings.map(…))` | `new Map(…)` | 읽는 쪽의 `hasOwn` 삼항이 `evidence.get(id)` 하나가 된다 | `AccessReviewPanel.tsx:18,142,192` |
| M8 | `apps/partner/…/webhooks/model/use-signing-secret.ts:30,40,69,72` | `({ [endpointId]: _seen, ...rest }) => rest` | `ReadonlyMap`, 복사 뒤 `delete` | 지우는 뜻이 구조 분해에 숨어 있다 | 훅 안에서 끝난다 |
| M9 | `services/freeze-calendar/src/budget.ts:5,31-32`, `adapters/mimir-budget-source.ts:26-33` | `Object.keys(budgets).length === 0` | `ReadonlyMap`, `.size === 0`, `!has(j)` | "값이 사라진 여정"을 `has`가 바로 말한다 | `test/budget-lock.test.ts:32-43` |
| M10 | `loadtest/runner/stage-cpu.mjs:29-55,69-90` | `if (!out[pod]) out[pod] = {}` | 파드 → 컨테이너의 겹친 Map | 파드 이름은 실행 중에 정해진다. 앞뒤 키 합집합도 `keys()`로 읽힌다 | `loadtest/run.mjs:1582-1592`, `compare-run.mjs:308-320`, `test/f0810-tools.test.mjs:175-198`. 결과 JSON은 경계에서 `fromEntries` |
| M11 | `tools/ci/kafka-acl.mjs:460-479` | `((clusters[c] ??= [])[0]?.cluster ? clusters[c] : (clusters[c].unshift(…), clusters[c]))[0]` | `Map<string, { actions, rules }>`, 끝에서 객체로 | 468행은 한 줄에서 만들고 끼우고 꺼낸다 | 생성 파일의 키 순서를 지켜야 한다 |
| M12 | `loadtest/poc/bench/src/lib.mjs:13-30` (`mergeHistograms`) | `Object.keys(sum).map(Number).sort(…)` | `Map<number, number>` | 숫자 키를 문자로 바꿨다 되돌린다 | `histogram()`(50행)은 프로세스 사이로 넘겨 그대로 둔다 |

### 낮음

| # | 파일:줄 | 바꾼 모양 |
|---|---|---|
| L1 | `services/payment-svc/…/drizzle-pg-ledger-source.ts:37-40`, `domain/pg-balance-reconciliation.ts:20-28` | 달 → 지급 수 Map. `ports.ts:808`과 시험 4파일이 따라 바뀐다 |
| L2 | `services/ops-svc/src/modules/alerts/application/alert-hygiene.ts:33-39` | Map으로 센 뒤 `Object.fromEntries([...kind].sort(…))`. 객체 둘이 하나가 된다 |
| L3 | `ops-svc/…/erasure/reapply.ts:124`, `ops-svc/…/memory-investigation-store.ts:237`, `core-svc/…/reviews.ts:540`, `core-svc/…/memory-review-store.ts:561` | Map으로 세고 경계에서 `fromEntries`. 저장소 공용 `countBy` 도우미 하나면 좋다 |
| L4 | `ops-svc/…/live/adapters/widget-history.ts:20-22` | 안에서만 Map. `metric.part`는 바깥 값이다 |
| L5 | `ops-svc/…/metric-table.ts:67-73`, `domain/tier-totals.ts:55-58` | 지표 → 합계 Map. `analysis-sql.test.ts:200-202` |
| L6 | `ops-svc/src/adapters/control-targets.ts:37-47,61-74` | 서비스 → 주소 Map. `services`는 `[...keys()]` |
| L7 | `core-svc/…/catalog-booking-notice.ts:30-35` | 이미 만든 Map `names`를 객체로 옮기지 말고 그대로 준다. `fan-notify-ports.ts:217`, `notification-intake.ts:208-211`, `notification-resends.ts:171` |
| L8 | `ticket-svc/…/scanner/application/partner-gate.ts:80-85` | 기기 → 놓친 수. Map 뒤 `fromEntries`(gRPC map 칸) |
| L9 | `packages/api-client/src/orval-fetch.ts:91-108` | 쿼리 모으기 Map. 지금은 쿼리 이름이 `toString`이면 "계약에 없는 쿼리" 대신 `push is not a function`이 난다(재현) |
| L10 | `loadtest/runner/gw.mjs:825-841`, `loadtest/run.mjs:3854-3855` | 값이 Set이라 JSON도 아니다. `gw-run.mjs:395,604`, `gw-breaker.test.mjs:493` |
| L11 | `loadtest/plan/bat025-plan.mjs:183`, `loadtest/run.mjs:2645`, `loadtest/micro/lua-compare.mjs:568` | 실행 키·파드·명령 이름 Map |
| L12 | `tools/web-checks/console-baseline/combine.mjs:75-83` | 청크 이름 → 크기 Map |
| L13 | `tools/web-checks/console-commands/stage-apply.mjs:80,269` | 프로세스 표. `delete procs[…]`가 있다 |
| L14 | `tools/local/demo-seed.mjs:646,784,875,913`, `tools/local/cluster.mjs:1744` | 이웃한 `accountIds`, `places`, `known`은 이미 Map이다. `syncPurchaseSeatMaps`(386행)와 `demo-seed.test.mjs:255` |
| L15 | `tools/ci/erasure-coverage.mjs:27-30`, `tools/local/warehouse-fixtures.mjs:351-360`, `tools/local/flows/lib/invariants.mjs:59-64` | 묶기 Map. 시험과 `Object.entries` 소비처를 함께 고친다 |

## ③ 애매함

| 곳 | 까닭 |
|---|---|
| ID를 키로 쓰는 React 상태: `use-audit-checkpoints.ts:42`, `use-fan-reveal.ts:20`, `use-home-layout.ts:38`, `use-portone-execution.ts:12`, `sale-review/ui/ConnectedPage.tsx:44`, `AddonsGrid.tsx:9` | UUID를 넣고 읽기만 한다. `{...prev, [id]: v}`가 Map 복사보다 짧다. 단, `useState<ReadonlyMap>` 선례가 4곳 있어 통일할 수는 있다 |
| `ShopCheckoutLive.tsx:118-126` | 묶음 ID로 나뉜 상태가 넷이다. Map보다 묶음별 상태 하나로 합치는 편이 먼저다 |
| 상품 옵션 선택: `TicketAddonsLive.tsx:98`, `OptionSheet.tsx:34`, `ProductPurchase.tsx:56`, `ticket-addons/model/live.ts:139-168` | 이름은 파트너 글자지만 곧바로 JSON 본문이 된다. `chosen[o.label] ?? …`만 `Object.hasOwn`으로 막아도 된다 |
| `sale-review/model/use-review-read.ts:22` | React Query `combine` 결과다. Map은 구조 공유가 안 돼 렌더가 늘 수 있다 |
| `pickup-slots.ts:83`, `identity-svc/…/password-policy.ts:36-53` | 줄 키 오류표와 거의 고정인 글자표다. Map도 되지만 이득이 작다 |
| `core-svc/…/sale-ports.ts:118`, `memory-sale-store.ts:142` (`eventChanges`) | 회차 ID 사전이지만 DB jsonb 모양과 같다 |
| `loadtest/analytics/{lib,produce,verify}.mjs`의 `byPartition`, `byEvent` | 숫자·ID 키지만 manifest JSON으로 오간다 |
| `loadtest/runner/transfer-race.mjs:207-246` | 세기는 Map이 낫지만 결과 JSON으로 바로 나간다 |

## ④ 그대로 두기 (수는 목록을 읽고 어림)

| 부류 | 대표 예 | 수 |
|---|---|---|
| 키가 정해진 번역·상태·형식 표 | `seller-live.ts:33`, `production-image.ts:83`, `session.grpc.ts:62` | 수백 |
| `Record<string, unknown>` 등 모르는 JSON·env·헤더·쿼리 | `payment-ops.ts:210-286`, ClickHouse `param_` | 수천 줄(`Record<` 대부분) |
| 응답·gRPC map·jsonb 모양 | `gate-status.ts:97-125`, `drizzle-scanner-gate-store.ts:739-801` | 수십 |
| 정해진 칸을 조건부로 채우는 객체(오류·patch) | `hold-error.ts:184`, `fill.ts:233`, `refine.ts`의 좌석 칸 | 60 안팎 |
| Redis HGETALL·Lua 경계 | `shuffle-proof-sources.ts:19`, `redis-event-schedules.ts:19`, `*-lua.ts` | TS 10 안팎, Lua 약 150줄 |
| 키 정렬·칸 거르기 | `audit.ts:49`, `virtual-account-cipher.ts:42` | 40 안팎 |
| 정해진 키의 0 채우기와 `out[r] += 1` | `notification-intake.ts:247-570`, `incident.ts:136` | 30 안팎 |
| 외부 라이브러리가 객체를 요구 | avsc `registry`(`avro-reader.ts:98`), TanStack `rowSelection`(`DataTable.tsx:135`), Zod `omit` | 10 안팎 |
| 형식 배열·핫패스 | `packages/seatmap`(engine·grid·layout), `packages/shuffle` | 이미 적절하다 |
| 공개 파일·메시지 계약 | `placed-members.ts:59`(결과 JSON), `seatmap/protocol.ts:35`(Zod record) | 소수 |

## ⑤ 놓쳤을 수 있는 범위

- `Record<` 4,574줄을 모두 열지는 않았다. `Record<string, string>`과 `Record<string, unknown>`은 선언만으로 고르지 않고, `= {}`, 대입, `fromEntries` 쪽에서 거꾸로 찾았다. **매개변수로만 받아 읽는 string 사전**이 빠졌을 수 있다.
- 여러 줄에 걸친 `fromEntries(\n…`와 reduce, 별칭 타입 뒤의 사전, 한 줄에 여러 문장을 쓴 `.mjs`는 덜 잡힌다.
- `loadtest/run.mjs`와 `tools/`는 대표만 열었다. 낮음 등급이 더 있을 수 있다.
- M1의 임시저장 경로와 M2의 설정 캐시 직렬화는 끝까지 따라가지 않았다. 바꾸기 전에 확인해야 한다.
- **덤으로 본 것(Map 문제는 아님):** 고정 표를 바깥 값으로 `in` 검사하는 곳이 있다. `toString` 같은 값이 통과하므로 `Object.hasOwn`이 맞다. 줄만 보고 적은 것이라 확인이 필요하다: `payout-live.ts:73`, `product-live.ts:295`, `sale-review-live.ts:246`, `command-effects.ts:21`, `post-review.ts:261`, `notification-intake.ts:499`.

**권하는 차례:** H1 → H2 → H3 → M3·M7·M8(작고 안전) → M4·M5·M6·M9 → M2 → M1(따로 한 묶음). JSON으로 나가는 곳에서 Map을 그대로 `JSON.stringify`하면 `{}`가 되므로, 경계마다 `Object.fromEntries`를 두고 시험으로 지켜야 한다.
