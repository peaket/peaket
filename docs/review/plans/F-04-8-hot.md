# F-04-8-hot 슬라이스 계획: 인기 회차 발생기가 배경 회차를 다른 파티션에 나누게 한다(측정 도구 고침)

- **상위 기능**: F-04-8(OPS-170, 관제 실시간 표 시험 NFR-009·V-T19·ST-T17)
- **이 슬라이스**: `docs/BUILD_ORDER.md` OPS-170 줄 꼬리의 T2 가운데 "ST-T17 hot 모드"를 **잴 수 있게 만드는 준비**만 한다. 고친 하네스로 30분 S4를 다시 돌리는 일은 이 슬라이스 뒤에 측정 창 갈래가 한다. T1(A-T14 장부 정리)·C-T14·V-T19 외삽 표시는 이 슬라이스가 아니다.
- **기준**: 이 작업 트리 `claude/lane-measure-f78c2f`, 커밋 `8a24cf5b8`(2026-12-08). 하네스 `loadtest/analytics/`는 2026-12-08 실행 트리 `aadadb36d`와 같다.
- **정본**: `docs/streaming.md` §10 '시험 포인트' 표의 ST-T17 줄(한 회차의 좌석·주문 도착률, 다른 회차 11개는 그 10분의 1, 소비 밀림 5초 [가정], 신선도 NFR-009)과 같은 문서 §7 '키 규칙'의 '인기 회차 쏠림' 문단(키가 회차라 한 회차 = 토픽마다 파티션 하나). 측정 계획은 `docs/review/plans/F-04-8.md` §5.2(핫 모드 파티션)·§6 S4·§7, 무효 실행 기록은 `docs/review/measurements/F-04-8.md` §10이다.
- **경계**: 이 슬라이스는 **측정 도구(발생기·실행기·집계기)가 ST-T17 조건대로 넣고 그 조건을 스스로 확인하게 하는 것**이지 제품을 바꾸는 것이 아니다. `services/ops-rt`·`services/analytics-ingest`·`services/rt-pulse`·`packages/platform`과 정본 값은 그대로 둔다.

쉬운 말: Kafka 토픽은 여러 '파티션'(한 줄로 늘어선 칸)으로 나뉘고, 같은 회차의 사건은 늘 같은 파티션에 들어간다. 소비자 파드 하나가 파티션 하나를 맡아 읽으므로, 인기 회차 하나가 몰리면 그 파티션을 맡은 파드 하나가 버티는지가 문제다. ST-T17은 그 파드가 따라잡는지를 잰다. '오프셋'은 파티션 안 칸 번호이고, '소비 밀림'은 들어온 마지막 칸과 소비자가 다 읽었다고 적은 칸의 차이(건수)다. '매니페스트'는 발생기가 실제로 보낸 건수·합계를 적는 결과 파일이다.

## 1. 실패하는 행동

2026-12-08 08:01~08:39 KST에 `node loadtest/analytics/run.mjs hot --hot-rate 4500 --duration 1800 --background-events 11 --partitions 12 --workers 2`를 돌렸다(트리 `aadadb36d`). 하네스 판정은 `invalid`(따라잡기 실패)였는데, 까닭을 보면 **실행 조건부터 ST-T17이 아니었다**.

1. **배경 회차 몫까지 핫 파티션·핫 회차로 갔다**: `lib.mjs` `buildHotPlan`은 좌석·주문 총량에 배경 11회차 몫(각 핫의 1/10)을 더한다(`byRecord.seat = hotSeatTotal + bgSeatTotal`). 그런데 `records.mjs`의 `partitionOf(ctx, kind, index)`는 핫 모드에서 `kind`가 seat·order면 **무조건 0**을, `eventIdOf`는 **무조건 핫 회차 ID**를 돌려준다. 그래서 Kafka 오프셋으로 `trade.seats` 파티션 0에 11,340,000건(초당 6,300), `trade.orders` 파티션 0에 5,670,000건(초당 3,150)이 들어가고, 파티션 1~11의 좌석·주문은 0이었다. 핫 파티션 입력이 ST-T17 정의의 약 두 배였다.
2. **하네스가 이 어긋남을 못 봤다**: 집계기(`verify.mjs`)는 토픽 전체 오프셋 합과 매니페스트 총량만 견준다. 파티션별 건수나 회차별 건수를 보지 않으므로, 몫을 잘못 나눠도 총량이 같으면 조건 불일치가 드러나지 않는다. 정확성 표도 모든 좌석·주문을 한 회차로 센 채 '기대 = 실제'로 보였다.
3. **핫 파티션 밀림의 단위가 틀렸다**: `run.mjs` 샘플러는 `sample.hotLag`에 핫 파티션의 **밀린 건수**(높은 오프셋 − 커밋 오프셋)를 넣는다. 그런데 `verify.mjs` `freshnessFromSamples`가 그 값을 `judgeHotLag`에 넘기고, `judgeHotLag`는 `HOT_LAG_LIMIT_MS`(5,000)와 견주며 사유·보고서(`reportMarkdown`의 '인기 회차 파티션 밀림 p95: …ms')에 **ms**로 적는다. 정본의 5초는 시간이므로, 지금은 "밀린 4,999건"이 "4,999ms(통과)"로 읽힌다. 초당 3,000건 파티션에서 4,999건은 약 1.7초이고, 초당 300건 배경 파티션이라면 약 17초라 단위를 바꿔 읽으면 판정이 뒤집힐 수 있다.
4. **핫 모드인데 밀림 표본이 없으면 판정을 건너뛴다**: `verifyRun`은 `o.mode === 'hot' && f.hot.length`일 때만 `judgeHotLag`를 부른다. 표본이 하나도 없으면 `hot = null`이 되고 `judgeRun`은 핫 판정 없이 신선도·누락률·정확성만으로 `pass`를 낼 수 있다. ST-T17의 주 판정이 빠진 통과다.

그래서 이 실행은 판정에 쓰지 않는다(`docs/review/measurements/F-04-8.md` §10). 지금 하네스로 S4를 다시 돌려도 같은 조건 불일치가 되풀이된다.

## 2. 정확한 기대 규칙

정본 값(핫 회차 도착률, 배경 비율, 밀림 한도)은 이 계획에 옮겨 적지 않는다. 하네스는 지금처럼 명령 인자(`--hot-rate`·`--background-events`·`--partitions`)와 `lib.mjs`의 `HOT_LAG_LIMIT_MS`로 받는다. 아래 숫자는 모두 **그 인자로 계산한 결과**다.

### 2.1 핫 계획이 내는 몫(`buildHotPlan`)

- 지금의 도착률 계산(`hotSeatRate`·`hotOrderRate`·`bgSeatRate`·`bgOrderRate`와 반올림)과 `byRecord`·`total`·`expected`는 **바꾸지 않는다**. 2026-12-08 입력 총량(17,010,000건)은 맞았고, 틀린 것은 나누기다.
- 종류(seat·order)마다 몫 `split[kind] = { total, hot, perBackground }`를 더한다. `total = byRecord[kind]`, `hot`은 핫 회차 건수(`hotSeatTotal`·`hotOrderTotal`), `perBackground`는 배경 회차 하나의 건수(`round(bgRate × 초)`)다. 늘 `total = hot + perBackground × backgroundEvents`다.
- 토픽·파티션별 기대 건수 `byPartition = { 'trade.seats': { 0: …, 1: …, …, P−1: … }, 'trade.orders': { … } }`를 더한다. 파티션 0은 `hot`, 배경 회차 `e`(0부터)는 파티션 `1 + (e mod (P − 1))`에 `perBackground`씩 더한다. **0건인 파티션도 키를 둔다**(빈 파티션에 레코드가 새어 들어간 것도 잡기 위해서다).
  - 예(2026-12-08 인자, `--hot-rate 4500 --duration 1800 --background-events 11 --partitions 12`): 좌석 파티션 0 = 5,400,000, 파티션 1~11 = 각 540,000(합 11,340,000), 주문 파티션 0 = 2,700,000, 1~11 = 각 270,000(합 5,670,000). 파티션 0 좌석 ÷ 1,800초 = 초당 3,000.
  - 배경 회차 수가 `P − 1`보다 많으면 한 파티션에 여러 배경 회차가 겹치고(예: 파티션 8개·배경 11 → 파티션 1~4는 배경 둘, 5~7은 하나), 적으면 뒤 파티션은 0건이다. 어느 경우든 파티션 0에는 핫 회차만 간다.
- 회차 칸별 기대 `byEventSlot = { hot: { seat, order }, background: [{ seat, order } × backgroundEvents] }`를 더한다. 회차 ID는 실행마다 새로 만들므로 계획은 칸 번호로만 적고, ID와 잇는 일은 §2.4가 한다.
- `partitions < 2`는 지금처럼 오류다.

### 2.2 i번째 좌석·주문 레코드의 몫(`hotSlotOf`)

발생기는 종류마다 0부터 `total − 1`까지 전역 번호 `i`를 쓰고(샤드는 번호 구간을 나눠 가진다, `produce.mjs` `shardCounts`), 각 샤드는 자기 구간을 처음부터 끝까지 시간에 고르게 보낸다. 그래서 **어느 연속 구간을 잘라도 핫·배경 비율이 계획과 거의 같아야** 샤드마다·시간마다 핫 파티션 도착률이 고르다.

- `T = split[kind].total`, `H = split[kind].hot`, `N = backgroundEvents`.
- `i`보다 앞선 핫 레코드 수를 `hotBefore(i) = floor(i × H / T)`로 둔다. **`hotBefore(i + 1) > hotBefore(i)`이면 `i`는 핫 회차 몫**이다. 그러면 `[0, i)` 안의 핫 수가 정확히 `floor(i × H / T)`이고 전체 핫 수는 정확히 `H`다.
- 핫이 아니면 배경 차례 번호 `j = i − hotBefore(i)`(앞선 배경 레코드 수)를 구하고 **배경 회차 `e = j mod N`**이다. 배경 총수 `T − H = N × perBackground`이므로 회차마다 정확히 `perBackground`건이다.
- 성질: 길이 `L`인 어떤 연속 구간에서도 핫 수는 `floor(L × H / T)` 또는 `ceil(L × H / T)`다.
- 계산은 정수로 정확해야 한다. `i × H`가 `Number.MAX_SAFE_INTEGER`를 넘을 수 있으면 `BigInt`로 계산하거나 오류를 낸다(30분 기본 인자에서는 넘지 않지만 조용히 반올림되면 안 된다).
- `i`가 정수가 아니거나 `0 ≤ i < T`를 벗어나면 `RangeError`다. 발생기의 번호와 계획이 어긋난 것을 조용히 넘기지 않기 위해서다.

### 2.3 파티션과 회차 ID는 같은 몫을 따른다(`partitionOf`·`eventIdOf`)

- 핫 모드의 seat·order는 `hotSlotOf`로 몫을 정한 뒤 **핫이면 파티션 0·핫 회차 ID**, **배경 `e`면 파티션 `1 + (e mod (P − 1))`·`backgroundEventIds[e]`**다. 두 함수는 같은 `hotSlotOf` 결과를 써야 하고, 한 레코드의 파티션과 회차 ID가 어긋나면 안 된다(키가 회차라는 정본 규칙의 흉내).
- 핫 모드 문맥(`contextOf`)은 계획의 `split`(이름 `hotSplit`)을 받는다. 핫 모드인데 `hotSplit`이 없거나 `backgroundEventIds.length !== backgroundEvents`이면 **오류**다. 예전처럼 파티션 0으로 조용히 떨어지지 않는다.
- 핫 회차의 파티션 번호 0은 `lib.mjs`의 한 이름(`HOT_PARTITION`)으로 두고, `buildHotPlan`의 `hotPartition`·`partitionOf`·`run.mjs` 샘플러가 그 이름을 쓴다.
- 핫 모드가 아닐 때(`hash`·`spread`)와, 핫 모드의 seat·order 밖 종류는 **지금 동작 그대로**다(핫 계획은 그 종류를 만들지 않는다).

### 2.4 매니페스트의 파티션별·회차별 건수

- 발생기는 보내기에 **성공한** 레코드마다 매니페스트에 `byPartition[topic][partition]`과 `byEvent[eventId][kind]`(seat·order·…)를 하나씩 더한다. 이 셈은 순수 함수 `countSent(manifest, m)` 하나가 하고, 지금 `sendBatch`가 직접 더하던 `byRecord`·`sent`·`sums`·`results`도 그 함수로 옮긴다(셈이 한 곳에 있어야 시험이 실제 길을 본다).
- 핫 모드 매니페스트에는 계획의 `split`도 그대로 적는다(나중에 매니페스트만 보고 조건을 대조할 수 있게).
- `mergeManifests`는 샤드들의 `byPartition`·`byEvent`를 키별로 더한다. 모드가 아닌 실행(`normal`)도 두 칸을 적지만 판정에는 쓰지 않는다.

### 2.5 핫 실행의 조건 확인(무효 규칙)

집계기는 핫 모드에서 **실제로 ST-T17 조건대로 들어갔는지**를 판정 전에 확인한다. 기대는 매니페스트(발생기가 스스로 적은 값)가 아니라 **실행 인자로 다시 계산한 계획**(`buildHotPlan`)에서 온다. 매니페스트와 오프셋만 견주면, 나누기가 틀린 발생기가 틀린 값을 적고 그대로 맞아 보이기 때문이다(이번 결함이 그 경우다).

- 순수 함수 `hotConditionOf({ plan, eventIds: { hot, background }, manifest, start, end })`가 다음을 본다.
  1. `trade.seats`·`trade.orders`의 파티션 0..P−1마다 실제 건수(`expectedOffsets`와 같은 방식: 끝 `high` − 시작 `low`)가 `plan.byPartition`과 **정확히 같다**.
  2. 매니페스트 `byEvent`의 핫 회차 ID·배경 회차 ID(`eventIds.background[e]`) 건수가 `plan.byEventSlot`과 정확히 같다.
  3. `start`·`end`에 두 토픽이나 어느 파티션이 없으면 같지 않은 것으로 본다(빈 값은 맞음이 아니다).
- 하나라도 어긋나면 `{ valid: false, reasons, rows }`이고, `verifyRun`은 그 까닭을 **무효(invalid)** 까닭 앞에 '인기 회차 조건 불일치'로 붙인다. 이 실행의 밀림·신선도는 ST-T17 판정에 쓰지 않는다는 뜻이다. `rows`는 `{ topic, partition, expected, actual }` 줄들이다.
- `run.mjs`는 핫 모드에서 실행 인자로 계획을 만들어 `verifyRun`에 넘기고, `verify` 명령(`run.mjs verify`·`verify.mjs`)은 `run.json`의 `config`와 `eventId`·`backgroundEventIds`로 같은 계획을 다시 만든다. 핫 모드인데 계획이나 회차 ID를 만들 수 없으면 무효다.

### 2.6 회차별 관제 집계의 정확성

- 핫 모드의 `expectedAccuracy(manifest)`는 지금 칸에 더해 최상위 칸 `rtByEvent = { [eventId]: { seatSold, orderConfirmed } }`를 낸다. 값은 매니페스트 `byEvent`의 seat·order 건수다(다른 정확성 칸과 같은 관례: 기대는 성공한 보내기). 모드가 아니면 이 칸이 없고 지금 결과와 같다.
- `readAccuracy`는 핫 모드에서 `rt.sale_event`를 `event_id`·`source`·`type`으로 묶은 고유 `event_key` 수로 같은 모양의 `rtByEvent`를 낸다(`SEAT/SOLD` → `seatSold`, `ORDER/CONFIRMED` → `orderConfirmed`). 브론즈는 회차별로 보지 않는다(§7).
- `judgeAccuracy`는 지금처럼 중첩 객체를 걷는다. 그래서 배경 회차를 핫 회차로 몰아 센 실행은 배경 회차 ID 칸에서 '기대 n, 실제 0'으로 **정확성 실패**가 된다. 조건 불일치(§2.5, 무효)와 집계 오류(정확성, 실패)를 가르기 위해 둘을 따로 둔다.
- `reportMarkdown`은 `rt` 표 아래에 `rtByEvent` 표(회차 ID 앞 8글자, 핫/배경 표시, 기대·실제)를 더한다. 지금 `rt` 표의 `Object.keys` 반복에 객체가 섞이지 않게 `rtByEvent`는 `rt` 밖 최상위 칸이다.

### 2.7 핫 파티션 밀림은 시간(ms)으로 잰다

정본 한도는 시간이므로 밀린 건수를 시간으로 바꾼다. 도착률로 나누는 어림 대신 **오프셋–시각 보간**을 쓴다: 샘플러가 이미 2초마다 읽는 끝 오프셋(`kafkaOffsets`)을 시각과 함께 쌓아 두면, 소비자가 아직 못 읽은 가장 오래된 칸(커밋 오프셋 `c`)이 **언제 들어왔는지**를 그 기록에서 찾을 수 있다. 발생이 끝난 뒤(drain)에도 맞고, 도착률 가정이 필요 없다.

- 순수 함수 `offsetAgeMs(history, committed, now)`. `history`는 한 (토픽, 파티션)의 `[{ at, high }]`이고 `at` 오름차순, `high`는 줄지 않는다.
  - `history`가 비면 `null`.
  - `committed ≥ 마지막 high`면 0(밀림 없음).
  - `high > committed`인 첫 점 `k`를 찾는다. `k = 0`이면(기록이 시작되기 전에 들어온 칸) `null`이다. 알 수 없는 값을 0이나 하한으로 채우지 않는다.
  - 아니면 칸 `committed`가 들어온 시각을 `t = at[k−1] + (committed + 1 − high[k−1]) / (high[k] − high[k−1]) × (at[k] − at[k−1])`로 보간하고, `max(0, now − t)`를 돌려준다.
- 순수 함수 `hotLagOf({ lagging, history, now, hotTopics, hotPartition })`. `lagging`은 두 그룹(`analytics`·`rt`)의 `groupLag(...).partitions`를 그룹 이름을 붙여 합친 배열이고, `history`는 `{ [topic]: [{ at, high }] }`(핫 파티션 것)다. 핫 토픽·핫 파티션 줄만 골라
  - `records` = 밀린 건수의 최댓값(줄이 없으면 0),
  - `ms` = `offsetAgeMs`의 최댓값(줄이 없으면 0, 한 줄이라도 `null`이면 `null`),
  - `byGroup` = `{ analytics: ms, rt: ms }`(같은 규칙)을 낸다.
- 샘플러(`run.mjs` `startSampler`)는 끝 오프셋을 읽을 때마다 핫 토픽의 핫 파티션 `{ at, high }`를 `history`에 쌓고(시작 오프셋 `run.start`를 첫 점으로 넣는다), `hotLagOf`로 샘플에 `hotLagMs`·`hotLagRecords`·`hotLagByGroup`을 적는다. 예전 칸 `hotLag`는 더 쓰지 않는다. 쌓는 간격은 지금처럼 2초이고, 보간 오차는 그 간격 안의 도착률 흔들림만큼이다(§8).
- `freshnessFromSamples`의 `hot`은 **`hotLagMs`만** 읽는다. 예전 산출물의 `hotLag`(건수)를 ms로 읽지 않는다. 그래서 예전 산출물은 핫 표본 0개가 된다(아래 규칙으로 무효). 건수 p95는 참고값 `hotRecordsP95`로 따로 낸다.
- `judgeHotLag`·`HOT_LAG_LIMIT_MS`(엄격 미만, 최소 표본 5)는 그대로 쓴다. 이제 들어오는 값이 실제로 ms다.

### 2.8 핫 모드는 밀림 판정을 건너뛰지 않는다

- `judgeRun`은 `mode === 'hot'`인데 `report.hot`이 없으면 **무효**('인기 회차 밀림 결과가 없다')다.
- `verifyRun`은 핫 모드면 표본 수와 상관없이 늘 `hot: { samples: f.hot, … }`를 `judgeRun`에 넘긴다. 표본이 모자라면 `judgeHotLag`가 무효를 낸다.
- 보고서 줄은 '인기 회차 파티션 밀림 p95: <ms 표기>(건수 p95 <n>건, 표본 <k>개)'로 시간과 건수를 둘 다 적고, 조건 확인 줄 '인기 회차 조건: 맞음' 또는 '불일치 — <까닭 앞 넷>'을 그 위에 둔다. 모드가 아니면 두 줄 모두 없다.

## 3. 인터페이스와 키

### 3.1 `loadtest/analytics/lib.mjs`

| 이름 | 모양 | 규칙 |
| --- | --- | --- |
| `HOT_PARTITION` | `0` | 핫 회차의 파티션 번호 한 곳 |
| `buildHotPlan`(바꿈) | 지금 인자 그대로 → 지금 칸 + `split`·`byPartition`·`byEventSlot` | §2.1. 지금 칸의 값은 바뀌지 않는다 |
| `hotSlotOf` | `(split: { total, hot, perBackground }, backgroundEvents: number, index: number) => { hot: true, event: null } \| { hot: false, event: number }` | §2.2. 범위 밖·정수 아님은 `RangeError` |
| `hotConditionOf` | `({ plan, eventIds: { hot, background: string[] }, manifest, start, end }) => { valid, reasons: string[], rows: { topic, partition, expected, actual }[] }` | §2.5 |
| `offsetAgeMs` | `(history: { at, high }[], committed: number, now: number) => number \| null` | §2.7 |
| `hotLagOf` | `({ lagging, history, now, hotTopics, hotPartition }) => { records, ms, byGroup: { analytics, rt } }` | §2.7 |
| `judgeRun`(바꿈) | 지금과 같음 | §2.8. `mode !== 'hot'`이면 지금과 같은 결과 |

### 3.2 `loadtest/analytics/records.mjs`

| 이름 | 바뀌는 점 |
| --- | --- |
| `contextOf` | 핫 모드면 `hotSplit`·`backgroundEvents`를 받아 담고, 없거나 회차 ID 수가 다르면 오류(§2.3) |
| `partitionOf` | 핫 모드 seat·order는 `hotSlotOf` 결과로 파티션을 고른다(§2.3) |
| `eventIdOf` | 핫 모드 seat·order는 같은 `hotSlotOf` 결과로 회차 ID를 고른다(§2.3) |

### 3.3 `loadtest/analytics/produce.mjs`

| 이름 | 모양 | 규칙 |
| --- | --- | --- |
| `countSent` | `(manifest, m: { kind, topic, partition, eventId, amount, result, resultKind }) => void` | §2.4. `sendBatch`의 성공 뒤 셈을 모두 이 함수로 한다 |
| `main`(바꿈) | — | 핫 모드면 `contextOf`에 `hotSplit: plan.split`·`backgroundEvents`를 넘기고, 배치 항목에 `eventId`(= `value.eventId`)를 싣고, 매니페스트에 `byPartition`·`byEvent`(빈 객체로 시작)·`split`을 둔다 |

### 3.4 `loadtest/analytics/verify.mjs`

| 이름 | 바뀌는 점 |
| --- | --- |
| `mergeManifests` | `byPartition`·`byEvent`를 키별로 더한다(§2.4) |
| `expectedAccuracy` | 핫 모드면 `rtByEvent`(§2.6) |
| `readAccuracy` | 핫 모드면 `rt.sale_event`를 `event_id`·`source`·`type`으로 묶어 `rtByEvent`(§2.6) |
| `freshnessFromSamples` | `hot`은 `hotLagMs`만, 참고로 `hotRecords`(건수 배열)(§2.7) |
| `verifyRun` | 인자에 `plan`·`eventIds`. 핫 모드면 `hotConditionOf` 결과를 `report.hotCondition`에 싣고 무효 까닭에 더하며, `hot`을 늘 넘긴다. `report.hot`에 `recordsP95`를 더한다(§2.5·§2.8) |
| `reportMarkdown` | 인기 회차 조건 줄, ms·건수 밀림 줄, `rtByEvent` 표(§2.6·§2.8) |
| `main`(verify 명령) | `run.json`의 `config`·`eventId`·`backgroundEventIds`로 계획을 다시 만들어 넘긴다 |

### 3.5 `loadtest/analytics/run.mjs`

- 핫 모드면 `buildHotPlan`(실행 인자)을 만들어 `verifyRun`에 `plan`·`eventIds: { hot: eventId, background: backgroundEventIds }`와 함께 넘긴다. `run.mjs verify`도 같다.
- 샘플러에 `hotPartition: HOT_PARTITION`을 넘기고, 끝 오프셋을 읽을 때마다 핫 파티션 `history`를 쌓아 `hotLagOf`로 `hotLagMs`·`hotLagRecords`·`hotLagByGroup`을 적는다. `p.partition === 0` 글자 그대로의 비교는 없앤다.
- 바뀌는 파일: `lib.mjs`·`records.mjs`·`produce.mjs`·`verify.mjs`·`run.mjs`, 그리고 `loadtest/analytics/README.md`의 `hot` 설명과 산출물 표(`freshness.jsonl`에 `hotLagMs`·`hotLagRecords`, 매니페스트에 `byPartition`·`byEvent`, 보고서의 조건 줄). 새 모듈·새 의존성은 없다. 하네스 버전 `VERSION`은 `f048-2`로 올려 고친 하네스의 산출물을 가른다.
- 명령 인자·종료 코드(0·1·2·3)·산출물 경로는 바뀌지 않는다.

## 4. 시험

새 파일 `loadtest/test/f048-hot.test.mjs` 하나에 여덟 개를 둔다. CI는 `node --test "loadtest/test/*.test.mjs"`로 이미 집는다(`.github/workflows/loadtest-check.yml`). 실행은 저장소 뿌리에서 `node --test loadtest/test/f048-hot.test.mjs`. Docker·Kafka·ClickHouse·네트워크를 쓰지 않는다. 기존 `loadtest/test/analytics.test.mjs`(ST-T17 한 줄 포함 7개)는 고치지 않으며, 구현 뒤에도 그대로 통과해야 한다.

**불러오기 규칙**(실패 확인을 깨끗하게 하려고): 새 이름은 이름으로 가져오지 않고 `import * as lib from '../analytics/lib.mjs'`, `import * as records from '../analytics/records.mjs'`, `import * as verify from '../analytics/verify.mjs'`, `import * as produce from '../analytics/produce.mjs'`처럼 통째로 가져와 시험 안에서 `typeof … === 'function'`을 먼저 본다. 네 모듈은 불러오기만으로 Kafka·빌드 산출물을 읽지 않는다(`modules.mjs`는 부를 때만 읽고, `produce.mjs`·`verify.mjs`의 `main`은 명령줄 진입일 때만 돈다). 시험 값은 작은 인자로 만든 계획을 쓰되, 큰 실행(30분) 값은 반복하지 않고 식과 끝 번호만 본다. 기대 값은 시험 안에서 따로 계산하고 구현의 내부 상수를 가져와 되풀이하지 않는다(단, `HOT_LAG_LIMIT_MS` 같은 판정 한도는 기존 시험처럼 가져와도 된다).

1. `ST-T17 ① 핫 계획은 좌석·주문을 핫 회차와 배경 회차 몫으로 나누고 토픽·파티션별 기대 건수를 낸다`
   - `buildHotPlan({ hotRate: 4500, durationMs: 1_800_000, partitions: 12, backgroundEvents: 11 })`: `byRecord`·`total`이 지금 값(11,340,000·5,670,000·17,010,000)과 같고, `split.seat = { total: 11_340_000, hot: 5_400_000, perBackground: 540_000 }`, `split.order = { total: 5_670_000, hot: 2_700_000, perBackground: 270_000 }`. `byPartition['trade.seats']`가 키 0..11을 모두 갖고 0 = 5,400,000·1..11 = 540,000, 주문도 같은 꼴. 파티션 0 좌석 ÷ 1,800 = 3,000. `byEventSlot.background` 길이 11. `hotPartition === lib.HOT_PARTITION === 0`.
   - 파티션 8개·배경 11: 파티션 1~4는 배경 둘 몫, 5~7은 하나 몫. 파티션 16개·배경 11: 12~15는 키가 있고 0. 두 경우 모두 토픽별 합 = `byRecord`.
2. `ST-T17 ② i번째 좌석·주문 레코드의 회차 몫은 어느 구간에서나 고르게 섞이고 회차별 총량이 계획과 정확히 같다`
   - 작은 계획 `{ hotRate: 90, durationMs: 10_000, partitions: 12, backgroundEvents: 11 }`(좌석 핫 600·배경 각 60·합 1,260, 주문 핫 300·배경 각 30·합 630)에서 0..T−1 전부를 `hotSlotOf`로 돌려 핫 수·배경 회차별 수가 정확히 계획과 같다.
   - 좌석의 길이 100 연속 구간마다 핫 수가 47 또는 48(= `floor`·`ceil`(100 × 600 / 1,260))이다.
   - `produce.shardCounts`로 두 샤드에 나눈 번호 구간마다 핫 수가 그 구간 길이의 비율(`floor`·`ceil`) 안이다.
   - `-1`·`T`·`1.5`는 `RangeError`. 큰 계획(①의 좌석)의 마지막 번호 `T − 1`도 오류 없이 몫을 낸다(정수 넘침 없이).
3. `ST-T17 ③ 핫 모드의 partitionOf와 eventIdOf는 같은 몫을 따라 핫 회차는 파티션 0, 배경 회차는 1..P-1에 보낸다`
   - ②의 작은 계획으로 `records.contextOf({ partitions: 12, hot: true, hotEventId, backgroundEventIds(11개), hotSplit: plan.split, backgroundEvents: 11 })`. 모든 seat·order 번호에서 `eventIdOf`가 핫 ID ⇔ `partitionOf`가 0이고, 배경 `e`면 ID가 `backgroundEventIds[e]`·파티션이 `1 + e % 11`.
   - `partitionOf`로 센 토픽·파티션별 건수가 `plan.byPartition`과 `deepEqual`이다(2026-12-08 결함의 회귀 시험).
   - 핫 모드인데 `hotSplit`이 없으면, 회차 ID가 10개면 `contextOf`(또는 첫 `partitionOf`)가 오류. 핫 모드가 아니면 `hash` → 0, `spread` → `i % P`, `eventIdOf` → `hotEventId`로 지금과 같다.
4. `ST-T17 ④ 발생기는 보낸 레코드를 파티션별·회차별로 매니페스트에 세고 샤드 매니페스트를 합친다`
   - `produce.countSent`로 빈 매니페스트에 좌석 둘(파티션 0·핫 ID, 파티션 3·배경 ID)·주문 하나를 세면 `byRecord`·`sent`·`sums.orderAmount`와 `byPartition`·`byEvent`가 정확하다.
   - `verify.mergeManifests`가 두 샤드의 `byPartition`·`byEvent`를 키별로 더한다(한쪽에만 있는 키도 남는다).
   - 정적 확인: `produce.mjs`의 `sendBatch`가 `countSent(`를 부르고, `contextOf(` 호출에 `hotSplit`이 있고, 배치 항목에 `eventId`가 실린다.
5. `ST-T17 ⑤ 핫 실행은 토픽·파티션별 오프셋이 다시 계산한 계획과 다르면 조건 불일치로 무효다`
   - ②의 작은 계획과 그대로 맞는 `start`(모두 0)·`end`·매니페스트 → `valid: true`, `reasons` 빔.
   - 2026-12-08 꼴(좌석·주문 전부 파티션 0, 1..11은 0, 매니페스트 `byEvent`도 핫 ID 하나) → `valid: false`, 까닭에 `trade.seats`·파티션 0이 있고 `rows`에 기대·실제가 있다.
   - 좌석 파티션 5에 1건 더(빈 몫에 새어 듦) → 무효. 매니페스트 `byEvent`의 배경 회차 하나가 1건 모자람 → 무효. `end`에 `trade.orders`가 없음 → 무효(맞음이 아니다).
   - 정적 확인: `verify.mjs` `verifyRun`이 핫 모드에서 `hotConditionOf(`를 부르고, `run.mjs`가 `buildHotPlan(`으로 만든 계획을 `verifyRun`에 넘긴다.
6. `ST-T17 ⑥ 회차별 관제 집계의 기대는 매니페스트의 회차별 건수이고 한 회차로 몰아 센 실제는 정확성 실패다`
   - 핫 매니페스트(핫 ID 좌석 600·주문 300, 배경 ID 11개 각 좌석 60·주문 30)로 `expectedAccuracy`가 `rtByEvent`를 정확히 낸다. 같은 값을 실제로 주면 `judgeAccuracy` 통과, 배경 몫까지 핫 ID에 몰고 배경 ID가 0인 실제면 실패이고 까닭에 배경 ID가 있다.
   - `mode: 'normal'` 매니페스트면 `rtByEvent` 칸이 없고 결과가 지금과 같다.
   - 정적 확인: `readAccuracy`에 `rt.sale_event`를 `event_id`로 묶는 질의가 있다.
7. `ST-T17 ⑦ 핫 파티션 밀림은 오프셋–시각 기록으로 보간해 ms로 바꾸고 알 수 없으면 0이 아니라 null이다`
   - `history = [{at:0,high:100},{at:1000,high:1100},{at:2000,high:2100}]`, `committed 600`, `now 2000` → 1,499. `committed 2100` → 0. `committed 50` → `null`. 빈 기록 → `null`. `now`보다 늦게 들어온 칸은 음수가 아니라 0.
   - `hotLagOf`: 두 그룹의 밀린 줄(핫 토픽 파티션 0, 다른 파티션, 핫이 아닌 토픽 섞음)에서 핫 줄만 골라 `records`·`ms`·`byGroup`이 정확하다. 밀린 줄이 없으면 `{ records: 0, ms: 0 }`, 한 줄이라도 알 수 없으면 `ms: null`.
   - 정적 확인: `run.mjs` 샘플러가 `hotLagOf(`를 부르고 `hotLagMs`를 적으며, `p.partition === 0` 글자 비교가 없다.
8. `ST-T17 ⑧ 핫 판정은 ms 밀림 표본만 쓰고 표본이 없으면 통과가 아니라 무효이며 보고서는 시간과 건수를 따로 적는다`
   - `verify.freshnessFromSamples`가 `hotLag`(건수)만 있는 샘플은 `hot`에 넣지 않고, `hotLagMs`가 있는 샘플만 넣는다(`phase` 규칙은 지금과 같음).
   - 신선도·누락률·정확성이 모두 통과인 보고에 `mode: 'hot'`이고 `hot`이 없으면 `judgeRun`이 `invalid`, `hot.samples`가 ms 5개 이상·모두 한도 미만이면 `pass`, 하나가 한도 이상이 되어 p95가 한도 이상이면 `fail`. `mode: 'run'`은 `hot` 없이 지금처럼 `pass`.
   - `reportMarkdown`(시험 안에서 최소 보고 객체를 만든다): 핫 보고면 '인기 회차 조건' 줄과, 밀림 p95를 ms 표기로·건수 p95를 '건'으로 함께 적은 줄이 있다. 핫이 아니면 두 줄이 없다.
   - 정적 확인: `verifyRun`에 `f.hot.length ?` 조건으로 핫 판정을 건너뛰는 길이 없다.

## 실패 확인

- 기준 트리(이 계획 커밋)에는 `HOT_PARTITION`·`hotSlotOf`·`hotConditionOf`·`offsetAgeMs`·`hotLagOf`·`countSent`와 계획의 `split`·`byPartition`·`byEventSlot`, 매니페스트 합치기의 `byPartition`·`byEvent`, `rtByEvent`, §2.8 무효 규칙이 없다. 그래서 `node --test loadtest/test/f048-hot.test.mjs`는 **8개 모두 실패**해야 한다.
  - ①: `split`·`byPartition`이 없어서. ②: `hotSlotOf`가 없어서. ③: `hotSplit`을 줘도 `partitionOf`가 좌석·주문을 모두 파티션 0에 보내 `byPartition`과 다르다(실제 결함). ④: `countSent`가 없어서. ⑤: `hotConditionOf`가 없어서. ⑥: `rtByEvent`가 없어서. ⑦: `offsetAgeMs`·`hotLagOf`가 없어서. ⑧: 지금 `freshnessFromSamples`는 건수 칸 `hotLag`를 그대로 `hot`에 넣고(`hotLagMs`는 읽지 않는다), `judgeRun`은 `mode: 'hot'`인데 `hot`이 없는 보고를 `pass`로 낸다.
- 실패가 문법 오류·파일 없음·이름 가져오기 실패(모듈 연결 오류) 때문이면 실패로 세지 않는다. 새 시험 파일이 읽히고, 새 함수·규칙이 없어서 실패하는 것을 본다.
- 기존 `node --test loadtest/test/analytics.test.mjs`는 기준 트리에서 7/7 통과여야 하고, 시험 커밋 뒤에도 그대로여야 한다.
- 실제 명령·시험 수·실패 수·까닭 한 줄은 시험 커밋 본문과 최종 보고에 남긴다. 이 계획 파일은 시험 커밋에서 이 절만 고친다.
- 실행 결과(2026-12-08 09:03 KST, 기준 트리 2676e93d7 + 새 시험 파일만): `node --test loadtest/test/f048-hot.test.mjs` → 시험 8개, 통과 0, 실패 8(파일은 읽혔고 모듈 연결 오류 없음). 까닭 ① `plan.split`이 `undefined` ② `lib.hotSlotOf가 없다` ③ `seat 0번째는 배경 회차 0 몫`(hotSplit을 줘도 `eventIdOf`가 핫 ID `aaaaaaaa-…`를 돌려줌, 실제 결함) ④ `produce.countSent가 없다` ⑤ `lib.hotConditionOf가 없다` ⑥ `expectedAccuracy(...).rtByEvent`가 `undefined` ⑦ `lib.offsetAgeMs가 없다` ⑧ `freshnessFromSamples(...).hot`이 건수 칸 `[4999, 300]`(기대 ms 칸 `[1200, 800]`). 기존 `node --test loadtest/test/analytics.test.mjs` → 7/7 통과.
- 시험 리뷰 고침 뒤 실행 결과(2026-12-08 09:13 KST, 트리 bdd227b7a + 고친 시험 파일, TR-01·02·03·04 반영): `node --test loadtest/test/f048-hot.test.mjs` → 시험 8개, 통과 0, 실패 8, 모듈 연결·문법 오류 없음. 첫 실패 까닭은 위 줄과 같다(새로 더한 단언은 각 시험의 첫 실패 뒤에 있어 기준 트리에서는 닿지 않는다). 더한 `verifyRun` 대역 호출(ClickHouse `rows` → 빈 결과, Kafka `fetchOffsets` → 끝 오프셋까지 커밋)은 기준 트리의 `verifyRun`에서 따로 돌려 오류 없이 판정을 내는 것을 봤고, `verify.mjs` `main` 정적 확인은 기준 트리에서 `plan` 없음·`config.mode` 없음으로 실패한다. 기존 `node --test loadtest/test/analytics.test.mjs` → 7/7 통과.

## 리뷰

### 시험 리뷰

- 리뷰 담당: `claude-lane-measure-f048hot-test-review`(2026-12-08). 대상: 시험 커밋 `0a8c5f42c`의 `loadtest/test/f048-hot.test.mjs`를 이 계획 §2~§4와 정본(`docs/streaming.md` §10 ST-T17 줄·§7 '인기 회차 쏠림', `docs/review/plans/F-04-8.md` §6 S4·§7)에 대조했다.
- **결론: 높음 0·중간 2·낮음 4. 시험을 고정하지 않는다.** 중간 둘(F048HOT-TR-01·02)을 시험 담당이 고친 뒤 다시 리뷰한다.
- 직접 돌린 결과(2026-12-08 09:05, 저장소 뿌리, 트리 `0a8c5f42c`): `node --test loadtest/test/f048-hot.test.mjs` → 시험 8, 통과 0, 실패 8. 까닭은 '실패 확인' 결과 줄과 같다(① `plan.split` 없음, ② `hotSlotOf` 없음, ③ hotSplit을 줘도 seat 0번째가 핫 ID, ④ `countSent` 없음, ⑤ `hotConditionOf` 없음, ⑥ `rtByEvent` 없음, ⑦ `offsetAgeMs` 없음, ⑧ `hot`이 건수 칸 `[4999, 300]`). 문법·모듈 연결 오류는 없다. `node --test loadtest/test/analytics.test.mjs` → 7/7 통과. ⑧의 첫 단언 뒤 줄들은 기준 트리에서 따로 돌려 봤다: `mode: 'hot'`·`hot` 없음 → 지금 `pass`(고칠 규칙), 표본 5개 한도 미만 → `pass`, 다섯째가 한도 → `fail`, 표본 둘 → `invalid`, `mode: 'run'` → `pass`, `ms(1234)` → `1.23s`. 시험의 기대가 구현으로 맞출 수 있는 값이다.
- 확인한 것: 시험 이름 여덟 개가 §4와 글자까지 같고 §4 ①~⑧의 단언이 빠짐없이 있다. 기대 값은 시험 안에서 정본 도착률(3,000·1,500/초, 배경 1/10, 30분)과 §2.1·§2.2·§2.7의 식(`refSlot`·`refByPartition`, 보간 1,499·1,598·499ms를 손으로 다시 계산해 맞음)으로 따로 만들고, 구현 상수는 판정 한도 `HOT_LAG_LIMIT_MS`만 가져온다. 빈 결과는 `deepEqual`·길이·키 목록(0건 파티션 키 포함)으로 막히고, 밀림은 `hotLagMs`만 표본으로 들어가며 건수 칸 `hotLag`는 빠진다(⑧). 고정 대기·실제 포트·자식 프로세스·내부 로직 가짜·skip·`.only`가 없다.

| 번호 | 정도 | 지적 | 고칠 길(제안) |
| --- | --- | --- | --- |
| F048HOT-TR-01 | 중간 | `verifyRun`의 연결을 글자로만 본다. ⑤는 `verifyRun` 본문에 `hotConditionOf(` 호출이 **있는지**만 보므로, 부르고 결과를 버리거나 `report.hotCondition`에만 싣고 무효 까닭에 넣지 않는 구현도 여덟 개를 모두 통과한다. 그러면 2026-12-08 결함 2(하네스가 조건 어긋남을 못 봄, §1)가 그대로 남는다. §2.5 "무효 까닭 앞에 '인기 회차 조건 불일치'", §3.4 `report.hot.recordsP95`도 행동으로 보지 않는다. 판정 함수는 맞는데 부르는 쪽이 쓰지 않는 길이다. | `verifyRun`은 `ch`·`admin`을 주입받으므로 외부 경계 대역(`ch.rows` → 빈 배열, `admin.fetchOffsets` → 빈 배열)으로 핫 모드를 부른다. ⑤의 2026-12-08 꼴 `start`·`end`와 `plan`·`eventIds`를 주고 `report.hotCondition.valid === false`, `report.verdict === 'invalid'`, `reasons`에 '인기 회차 조건 불일치'가 있는지 단언한다(대역 때문에 다른 무효 까닭도 붙으니 그 문구로 가른다). 같은 호출에서 `samples` 0개면 `report.hot`이 `null`이 아니고 표본 부족 까닭이 있는지, `hotLagRecords`가 있는 샘플이면 `report.hot.recordsP95`가 맞는지도 본다. |
| F048HOT-TR-02 | 중간 | 계획·회차 ID가 없거나 모자랄 때의 무효(§2.5 마지막 문단, '빈 값은 맞음이 아니다')를 보지 않는다. (가) `hotConditionOf`에 `eventIds.background`가 빈 배열이거나 10개면, 배경 ID를 `eventIds` 쪽으로 도는 구현은 배경 회차 대조를 건너뛰고 `valid: true`를 낼 수 있다. (나) ⑤ 정적 확인은 `run.mjs`의 `verifyRun` 호출 둘만 보고 `verify.mjs` `main`(verify 명령, §3.4)은 보지 않는다. 지금 그 `main`은 `mode: run.mode`를 넘기는데 `run.json`에는 최상위 `mode`가 없고 `config.mode`만 있어(`run.mjs` 149줄), 이 길로 다시 집계하면 핫 조건 확인과 핫 판정이 통째로 빠진다. `verifyRun`이 `plan` 없는 핫 실행을 무효로 하는지도 시험이 없다. | (가) ⑤에 `eventIds.background`가 `[]`·10개, `eventIds.hot`이 없음 → 각각 `valid: false`를 더한다. (나) TR-01의 대역 호출로 `mode: 'hot'`인데 `plan`이 없으면 `invalid`이고 까닭이 있는지 본다. `verify.mjs` `main`의 `verifyRun` 호출도 `run.mjs`처럼 `plan`·`eventIds`가 있는지, `mode`를 `config`에서 읽는지(예 `config?.mode`) 정적 확인에 넣는다. |
| F048HOT-TR-03 | 낮음 | ②의 '정수 넘침 없이'는 실제로 넘치는 값을 쓰지 않는다. 큰 계획 끝 번호의 곱 `(T − 1) × H`는 약 6.1×10^13으로 안전 범위 안이라, §2.2의 'BigInt로 계산하거나 오류'(조용한 반올림 금지)를 어긴 구현도 통과한다. | `{ total: 200_000_000, hot: 100_000_000, perBackground: … }`처럼 곱이 2^53을 넘는 몫에서, 끝 번호 근처 결과가 `BigInt`로 따로 계산한 기대와 같거나 `RangeError`인지(둘 중 하나) 단언한다. |
| F048HOT-TR-04 | 낮음 | ④의 `countSent`는 좌석·주문만 센다. `sendBatch`에서 옮겨 오는 `results.hold`·`results.verdict`·`sums.paymentAmount` 셈(§2.4)을 빠뜨린 구현도 통과한다. 노멀 실행에서 정확성 실패로 드러나므로 조용한 통과는 아니다. | `hold`(`resultKind: 'hold'`, `result: 'HELD'`)·`verdict`·`payment` 한 건씩을 더 세어 `results`·`sums.paymentAmount`를 정확히 단언한다. |
| F048HOT-TR-05 | 낮음 | 정적 확인이 코드 모양에 묶여 있다. `eventId: value.eventId`는 파일에 한 번이면 되므로 배치를 만드는 두 자리(시간 맞춤 반복과 남은 몫 반복) 가운데 한 곳에만 넣어도 통과하고, `contextOf(` 모든 호출 인자에 `hotSplit` 글자가 있어야 하며(인자를 변수로 먼저 만드는 맞는 구현은 실패), `f\.hot\.length\s*\?`는 `f.hot.length > 0 ?`로 비켜 간다(이것은 ⑧의 `judgeRun` 규칙이 행동으로 덮는다). 샘플러 확인은 `history` 쌓기(`run.start` 첫 점)를 보지 않지만, 빠지면 `hotLagMs`가 `null` → 표본 0 → 무효라 통과로 새지 않는다. | 고치지 않아도 된다. 구현 담당은 두 배치 자리 모두에 `eventId`를 싣고(빠지면 `byEvent`가 어긋나 ⑤ 조건 확인이 무효로 잡는다), `contextOf` 호출 인자에 `hotSplit`을 글자로 둔다. |
| F048HOT-TR-06 | 낮음 | ③의 오류 단언이 `assert.throws(fn, '문자열')`이라 어떤 오류든 통과한다(예 `hotSplit` 없을 때 `undefined` 읽기 `TypeError`). §2.3이 요구하는 것은 '조용히 파티션 0으로 떨어지지 않음'이라 거짓 통과는 아니다. | 고치지 않아도 된다. 고친다면 오류 메시지에 `hotSplit`·회차 ID 수가 들어 있는지 정규식으로 본다. |

- **다시 리뷰(110380426): 높음 0·중간 0·낮음 3(TR-05·06 그대로, 새 TR-07), 시험 고정.** 시험 담당의 고침 커밋 `110380426`이 TR-01~04를 반영했다.
  - TR-01: ⑤·⑧이 진짜 `verifyRun`을 부른다. 외부 경계만 대역으로 둔다(`ch.rows` → 빈 배열, `admin.fetchOffsets` → 끝 오프셋까지 커밋한 kafkajs 반환 모양). 단언은 대역이 준 값이 아니라 `verifyRun`이 만든 판정을 본다. 2026-12-08 꼴은 `report.hotCondition.valid === false`이고 까닭에 '인기 회차 조건 불일치'가 있다. 맞는 실행에는 그 까닭이 없다. 표본 0개여도 `report.hot`이 실리고(`count 0`·`valid false`) 까닭에 '밀림 샘플이 0개'가 있다. 표본 20개에서는 `hot.p95 = 1,180`·`recordsP95 = 190`이다(가장 가까운 순위 19번째, `percentile` 정의대로 맞음). 조건 확인을 부르고 결과를 버리는 구현은 이제 실패한다. 닫힘.
  - TR-02: (가) `hotConditionOf`에 배경 ID 0개·10개, 핫 ID 없음 → 각각 `valid: false`. (나) `verifyRun`에 `plan` 없음·`eventIds` 없음 → 맞는 실행 보고보다 까닭이 하나 이상 더 붙는다. 조건 확인을 건너뛰는 구현은 같은 까닭만 남아 실패한다. `verify.mjs` `main`의 `verifyRun` 호출이 하나이고 거기에 `plan`·`eventIds`가 있으며, 모드를 `config.mode`에서 읽는지 정적으로 본다. 닫힘.
  - TR-03: 곱이 2^53을 넘는 몫(T 1,209,876,530·H 123,456,789, 합 식 확인)의 끝 60개 번호가 `BigInt` 기대와 같거나 `RangeError`다. 리뷰 담당이 따로 돌려 보니 이 60개 가운데 2개에서 `Number` 곱셈과 `BigInt`의 몫이 달라, 조용히 반올림하는 구현이 실제로 걸린다. 닫힘.
  - TR-04: `countSent`가 결제 금액 35,000, 홀드 `HELD`·`CONFLICT`, 판정 `PASS`, 결제 파티션, `byEvent.hold`까지 정확히 센다. 닫힘.
  - 직접 돌린 결과(2026-12-08 09:14, 저장소 뿌리, 트리 `110380426`): `node --test loadtest/test/f048-hot.test.mjs` → 시험 8, 통과 0, 실패 8. 까닭은 앞과 같이 새 함수·규칙 없음이다(① `split` 없음, ② `hotSlotOf` 없음, ③ 배경 몫이 핫 ID로 감, ④ `countSent` 없음, ⑤ `hotConditionOf` 없음, ⑥ `rtByEvent` 없음, ⑦ `offsetAgeMs` 없음, ⑧ `hot`이 건수 칸). 문법·모듈 연결 오류는 없다. `node --test loadtest/test/analytics.test.mjs` → 7/7 통과. 대역 호출이 기준 트리 `verifyRun`에서 던지지 않고 판정을 내는 것(`invalid`, 까닭 여섯)도 따로 확인했다.
  - 새 낮음 **F048HOT-TR-07**: 대역이 ClickHouse에 빈 결과를 주므로 기준 보고가 이미 `invalid`다(신선도 표본 0, 누락률 100%). 그래서 `verdict === 'invalid'` 단언은 늘 참이고, 실제로 가르는 단언은 까닭 문구와 `hotCondition`·`hot` 칸이다. 조건 불일치를 '무효'가 아니라 '실패' 까닭으로 넣는 구현도 문구만 맞으면 통과한다. §2.5는 무효를 요구하므로, 구현 담당은 `verifyRun`의 `invalidReasons` 쪽에 넣는다. 고치려면 대역이 신선도·커버리지 행을 돌려 기준 보고를 `pass`로 만든 뒤 `verdict`를 본다.
  - 새 거짓 통과·안티패턴 없음: 대역은 저장소·브로커 경계 둘뿐이다(진짜와 같은 메서드·반환 모양, 업무 로직은 진짜). 고정 대기·실제 포트·skip이 없고, `async` 시험의 모든 호출에 `await`가 있다.

## 시험 결과

- 구현(2026-12-08 09:29 KST, 트리 `e5c699ad0` + 구현 고침, 저장소 뿌리): `lib.mjs`(`HOT_PARTITION`·`buildHotPlan`의 `split`·`byPartition`·`byEventSlot`·`hotSlotOf`·`hotConditionOf`·`offsetAgeMs`·`hotLagOf`, `judgeRun` 핫 무효 규칙), `records.mjs`(`contextOf`가 `hotSplit`·`backgroundEvents`를 받고 없거나 회차 ID 수가 다르면 오류, `partitionOf`·`eventIdOf`가 같은 `hotSlotOf` 몫), `produce.mjs`(`countSent`, `contextOf` 호출 인자에 `hotSplit`, 배치를 만드는 두 자리 모두 `eventId: value.eventId`, 매니페스트 `byPartition`·`byEvent`·`split`), `verify.mjs`(`mergeManifests`가 `byPartition`·`byEvent`를 더함, `rtByEvent` 기대·실제, `freshnessFromSamples`는 `hotLagMs`만, `verifyRun`이 핫 모드면 늘 `hotConditionOf`·`judgeHotLag`를 부르고 조건 불일치를 **무효 까닭**(`invalidReasons`) 맨 앞에 '인기 회차 조건 불일치: …'로 붙임, `report.hot.recordsP95`, 보고서 조건 줄·ms·건수 밀림 줄·회차별 표, verify 명령이 `config.mode`·`config`로 계획을 다시 만듦), `run.mjs`(`buildHotPlan`으로 만든 계획과 회차 ID를 `verifyRun` 두 호출에 넘김, 샘플러가 핫 파티션 `{ at, high }` 기록을 `run.start`부터 쌓아 `hotLagOf`로 `hotLagMs`·`hotLagRecords`·`hotLagByGroup`을 적음, 그룹을 못 찾은 샘플은 null, `VERSION` `f048-2`), `README.md`의 `hot` 설명·판정·산출물 표. 리뷰 낮음 TR-05·TR-07의 요구(두 배치 자리의 `eventId`, `contextOf` 인자의 `hotSplit` 글자, 조건 불일치는 무효 쪽)를 지켰다. 시험 파일은 고치지 않았다.
- `node --test loadtest/test/f048-hot.test.mjs` → 시험 8, 통과 8, 실패 0.
- `node --test loadtest/test/analytics.test.mjs` → 시험 7, 통과 7, 실패 0. `loadtest/test/` 안에서 `loadtest/analytics/`를 가져오는 시험은 이 둘뿐이다.
- `pnpm exec eslint loadtest/analytics/*.mjs loadtest/test/f048-hot.test.mjs` → 오류·경고 0.
- `node loadtest/analytics/produce.mjs --help`·`run.mjs --help`·`verify.mjs --help` → 모두 종료 코드 0.
- 순수 함수로 발생기 길을 따로 흉내 냈다(작은 계획 `hotRate 90`·20초·파티션 8·배경 11, 샤드 셋, `schedulerOf`·`eventOf`·`partitionOf`·`countSent`·`mergeManifests`): 합친 매니페스트로 만든 오프셋이 `hotConditionOf`에서 `valid: true`이고 `rtByEvent` 회차가 12개였다.
- 하지 않은 것: 이 PC에서 브라우저 성능 측정이 곧 돌아 무거운 명령을 막았으므로 `node --test "loadtest/test/*.test.mjs"` 전체 실행, Docker 실측(스모크·hot)은 돌리지 않았다. 고친 하네스의 S4 실측은 측정 창 갈래 몫이다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | claude-lane-measure-f048hot-plan | claude-opus-5-5 | 2026-12-08T08:44+09:00 | 2026-12-08T08:56+09:00 |
| test | claude-lane-measure-f048hot-test | claude-opus-5-5 | 2026-12-08T08:57+09:00 | 2026-12-08T09:04+09:00 |
| review | claude-lane-measure-f048hot-test-review | claude-opus-5-5 | 2026-12-08T09:04+09:00 | 2026-12-08T09:16+09:00 |
| impl | claude-lane-measure-f048hot-impl | claude-opus-5-5 | 2026-12-08T09:16+09:00 | 2026-12-08T09:31+09:00 |

- 계획·시험·시험 리뷰·구현만 한다. 고친 하네스로 S4 30분을 다시 재는 일, `docs/review/measurements/F-04-8.md`·`docs/review/plans/F-04-8.md` §10·`docs/BUILD_ORDER.md`·장부·기록 갱신은 이 슬라이스에서 하지 않는다(측정 창 갈래·감독 몫).
- 구현 담당은 끝에 `node --test "loadtest/test/*.test.mjs"`(전체)와 `corepack pnpm exec eslint loadtest/analytics loadtest/test/f048-hot.test.mjs`를 돌려 결과를 적는다. Docker 실행(스모크 포함)은 하지 않는다. 다만 `node loadtest/analytics/produce.mjs --help`와 `node loadtest/analytics/run.mjs --help`가 0으로 끝나는지는 본다.

## 7. 하지 않는 것

- 제품 코드(`services/ops-rt`·`services/analytics-ingest`·`services/rt-pulse`·`packages/platform`·계약)와 정본 값(ST-T17 도착률·배경 비율·밀림 5초, NFR-009) 변경. 소비자의 파티션 안 동시 처리나 키 규칙(`docs/streaming.md` §7)을 바꾸는 일.
- 고친 하네스로 S4(ST-T17) 30분 측정, 측정 보고·계획 §10 고침, 성능 장부 반영. 측정 창 갈래가 이 슬라이스 뒤에 한다.
- 파드 하나의 핫 파티션 **처리량 상한·프로세스 CPU** 기록(ST-T17 판정 칸의 '성능 장부에 실측(PC)'). 지금 하네스는 호스트·ClickHouse CPU만 재고, 처리량은 측정 창 갈래가 커밋 오프셋으로 손 계산했다(§8).
- 브론즈 표의 회차별 대조(브론즈는 회차 칸이 페이로드 안에만 있다). 핫 모드의 좌석·주문 밖 종류(결제·발권·홀드·판정·대기열)를 넣는 일(정본 시나리오가 좌석·주문만 말한다).
- 노멀(`hash`·`spread`) 모드 동작, V-T19 사다리·강제 종료 실행, C-T14 `rt_freshness_seconds` 대조, 2026-12-08 07:48·07:53 실행의 세그폴트 원인 조사.
- 새 ADR·정본 문서. 새 의존성.

## 8. 막는 것과 열린 질문

- **보간 간격**: 핫 파티션 끝 오프셋을 지금처럼 2초마다 읽으면, 그 2초 안에서 도착률이 고르지 않을 때 밀림 시간 보간이 그만큼 어긋난다. 발생기는 5ms 단위 묶음으로 고르게 보내므로 작다고 보지만 [가정, F-04-8-hot 계획], 한도(5초 [가정])에 가까운 값이 나오면 측정 창 갈래가 핫 토픽만 1초마다 읽도록 바꿀지 정한다. 이 슬라이스는 간격을 바꾸지 않는다.
- **처리량·CPU 기록**: ST-T17은 파드당 그 파티션 처리량 상한과 CPU를 성능 장부에 남기라고 한다. 이 슬라이스는 밀림과 조건만 고친다. 2026-12-08 무효 실행에서 ops-rt의 핫 파티션 진척(좌석+주문 합 초당 약 2,800)이 핫 좌석 입력에 못 미칠 수 있다는 신호가 있었으므로(`docs/review/measurements/F-04-8.md` §10), 다시 잴 때 커밋 오프셋 진척과 작업자 프로세스 CPU를 하네스가 남길지 측정 창 갈래가 정한다. 필요하면 다음 슬라이스로 계획한다.
- **배경 회차 수와 파티션 수**: 기본(배경 11·파티션 12)은 배경 회차 하나가 파티션 하나를 맡아 정본 표현 '다른 회차 11개'와 '다른 11개 파티션'이 일치한다. 인자를 바꿔 둘이 다르면(§2.1의 겹침·빈 파티션) 그 실행은 하네스가 거르지 않는다. 정본 조건과 다른 인자로 잰 값을 ST-T17 판정에 쓸지는 측정 창 갈래가 보고서에 적는다.
- **예전 산출물**: 고치기 전 산출물(`.cache/f048/2026-12-08-hot-r2` 등)을 `verify` 명령으로 다시 집계하면 `hotLagMs`가 없어 핫 판정이 무효가 되고, 조건 확인도 불일치로 무효가 된다. 의도한 동작이다(예전 값을 새 규칙으로 통과시키지 않는다).
