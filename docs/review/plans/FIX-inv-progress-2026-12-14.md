# 작업 계획: FIX-inv-progress-2026-12-14 — 조사 적재 진행이 첫 적재에 머무는 결함을 고친다

- **묶음**: FIX-inv-progress-2026-12-14(B등급 버그 고침, F-04-10·F-04-11, LCH-240·LCH-250). 감독이 코드로 찾은 결함이다(2026-12-14).
- **차례**: 계획 → 시험 → 시험 리뷰 → 구현 → 기록. B등급이라 구현 리뷰는 없다(ADR-0372).
- **바탕**: 가지 `fix/inv-progress-2026-12-14`, 기준 `origin/develop` `f30ca04da`.
- 검토 기록이고 규범이 아니다. 정본은 data.md '적재 진행 표', forensic-replay §6.7.2 '기다리기', [ADR-0464](../../adr/0464-inv-ingest-progress-keeps-latest-row.md)다. 까닭과 다른 선택지는 ADR에 있다.

## 1. 결함

`inv.inv_ingest_progress`의 판 칸이 조사 기록 네 표의 식('먼저 온 것을 남긴다')을 베껴 써서, 병합 뒤 가장 이른 행이 남는다.

| 읽는 곳 | 지금 결과 | 고친 뒤 |
| --- | --- | --- |
| `services/inv-forensics/src/clickhouse.ts` 245(`FINAL`) | 30일 안의 첫 적재에 머문다. 늘 30분을 기다려 '늦은 적재'로 고정한다 | 읽은 데까지로 판단한다 |
| `services/inv-ingest/src/main.ts` 121(`max`, `FINAL` 없음) | 병합 전에는 맞고, 병합 뒤에는 그날 첫 적재로 돌아간다. 밀리지 않았는데 `inv_ingest_lag_high`가 울릴 수 있다 | 병합과 상관없이 맞다. 질의는 그대로다 |

감독의 설명과 다른 점이 하나 있다. `FINAL`은 날짜 파티션을 넘어 합치므로 고정 쪽은 '그날'이 아니라 **30일 안의** 첫 적재에 머문다.

**조사 기록 네 표는 고치지 않는다.** 가장 이른 행을 지키는 것이 판 해시의 약속이다(data.md '적재 시각과 고정 해시'). 파티션이 회차라 `FINAL`도 맞다.

## 2. 실제 ClickHouse에서 확인한 것

2026-12-14, ClickHouse 24.12.6, 저장소 밖 일회용 컨테이너 하나(안에 든 Keeper로 복제 표와 `ON CLUSTER`를 켬, 끝나고 지움). 같은 키의 행을 어제 1번, 오늘 2번부터 차례로 넣었다.

| 물음 | 결과 |
| --- | --- |
| 지금 식 | 병합 뒤 [1, 2]만 남고 `FINAL`은 1번이다(3번이 최신) |
| 판 칸의 기본값을 바꿀 수 있나 | 된다. 복제 표·`ON CLUSTER`에서 두 번 돌려도 같고, 돌고 있는 고쳐 쓰기(mutation)가 0이다 |
| 새 식 뒤 | 옛 행이 같은 날 파티션에 있어도 병합 뒤 [1, 5], `FINAL` 5번이다 |
| 적재 시각을 그대로 쓰는 쉬운 식 | 같은 날 파티션에서는 옛 행이 이겨 새 행이 지워진다([1, 2]). 그래서 고르지 않았다 |
| 칸 더하기와 기본값 바꾸기를 한 문장에 | 된다. 옛 행의 `read_to`는 0이다 |

복제본 둘 이상과 운영 판 26.8은 보지 못했다.

## 3. 바꿀 것(구현 담당)

| 파일 | 내용 |
| --- | --- |
| `data/clickhouse/inv/0004_inv_ingest_progress_latest.sql`(새 파일) | 한 문장: `ALTER TABLE inv.inv_ingest_progress ON CLUSTER '{cluster}' ADD COLUMN IF NOT EXISTS read_to DateTime64(3) DEFAULT toDateTime64(0, 3) AFTER ingested_at, MODIFY COLUMN ingest_rank DEFAULT bitNot(toUInt64(3471292800000 - toUnixTimestamp64Milli(ingested_at)))` |
| `data/clickhouse/inv/0001_inv_tables.sql` | 새 클러스터용 진행 표를 같은 모양으로 맞추고, 네 표와 반대인 까닭을 주석에 적는다(0003 때와 같은 방식). 네 표는 그대로 |
| `services/inv-ingest/src/sink.ts` | 진행 행마다 `read_to`: `records`의 `timestamp`와 `rejected`의 `kafkaTs` 가운데 가장 큰 값(ISO). 0보다 큰 수가 하나도 없으면 칸을 뺀다 |
| `services/inv-ingest/src/lag.ts`·`main.ts` | 지연 질의를 `lag.ts`의 `INGEST_LAG_SQL`로 옮긴다(글자 그대로). 시험이 실제 질의를 돌릴 수 있게 하려는 것이다 |
| `services/inv-forensics/src/clickhouse.ts` | `ingestProgressAt`의 질의를 아래로 바꾼다. 인자와 돌려주는 값의 모양은 그대로다 |

```sql
SELECT topic, partition, toUnixTimestamp64Milli(maxIf(read_to, event_id = '')) AS at
  FROM inv.inv_ingest_progress
 WHERE topic IN (…) AND event_id IN ('', {eventId:String})
 GROUP BY topic, partition
HAVING countIf(event_id = {eventId:String}) > 0
```

- 돌려주는 값은 `at`의 최솟값이다. 행이 없으면 0. **숫자가 아닌 값은 버리지 않고 0으로 본다**(지금은 걸러 낸다. 모르는 파티션을 빼면 이른 고정이 된다).
- `FINAL`은 쓰지 않는다. 같은 파티션에 병합 전 행이 여럿이어도 `maxIf`가 맞는 값을 준다.
- `freezeDecision`(T+65분, 30분 더 기다리기)과 ops-svc의 부르는 쪽은 바꾸지 않는다.

**비목표**: 파티션 끝 위치 보기, 행이 없는 파티션 세기(ADR-0464 '남는 한계'), 새 경보, 조사 기록 네 표, 객체 본문·모르는 칸(F-04-10-unknown-fields).

## 4. 시험(시험 담당)

| 이름 | 파일 | 단언 |
| --- | --- | --- |
| `ST-T21 ⑭-1 진행 표의 판 칸은 늦을수록 크고 조사 기록 네 표와 반대다` | `services/inv-ingest/test/schema.test.ts` | 0001의 진행 표와 0004의 기본값 식이 같다. 네 표의 DDL에는 기본값 식이 없다. 0004에 `DROP`·`RENAME`·`DELETE`·`TRUNCATE`가 없다 |
| `ST-T21 ⑭-2 진행 행에 묶음에서 읽은 가장 늦은 Kafka 시각을 쓴다` | `test/sink.test.ts` | 시각이 뒤섞인 레코드 셋이면 최댓값. 거절한 레코드가 가장 늦으면 그 시각. 전부 거절한 묶음도 쓴다. 시각이 `0`·빈 글자뿐이면 칸이 없다. 모든 진행 행(회차 행과 빈 행)이 같은 값. `ingested_at`은 그대로 작업자 시계 |
| `ST-T21 ⑭-3 옛 표를 이전한 뒤 병합해도 가장 늦은 행이 남고 두 번 돌려도 같다` | `test-int/inv-ingest.int.test.ts` | 옛 DDL로 만든 표에 행 셋 → 0004를 두 번 → 같은 날 행 둘 → `OPTIMIZE … FINAL`. 남은 최신이 마지막 행이고 `FINAL`도 같다. 옛 행의 `read_to`는 0. 새로 만든 표(0001)와 칸·기본값이 같다 |
| `ST-T21 ⑭-4 적재 지연은 병합 전과 뒤가 같다` | 같은 파일 | 같은 키에 시각이 다른 행 셋을 넣고 `INGEST_LAG_SQL`을 병합 전후로 돌린다. 둘 다 마지막 행의 시각이다 |
| `FX-T14 ⑩`(고침) | `services/inv-forensics/test/clickhouse.test.ts`, `test-int/inv-forensics.int.test.ts` | 이름은 '적재 진행은 회차의 파티션마다 읽은 데까지로 재고 가장 뒤진 것을 따른다'. 한 토픽의 두 파티션 가운데 뒤진 값. 다른 회차만 있는 파티션은 세지 않음. 모르는 토픽·빈 회차 거절과 없는 회차 0은 그대로. `at`이 숫자가 아니면 0 |
| `FX-T14 ⑪ 밀린 작업자가 옛 기록을 지금 실어도 고정하지 않는다` | `test-int/inv-forensics.int.test.ts` | `ingested_at`은 T+66분, `read_to`는 T+10분인 행이면 `freezeDecision`이 기다린다. `read_to`가 T+65분이면 '늦음' 없이 고정, 1밀리초 모자라면 기다린다. T+95분에는 늦음으로 고정 |
| `FX-T14 ⑫ 병합 전과 뒤, 이전 전 행이 섞여도 진행이 같다` | 같은 파일 | 같은 키의 행 여럿을 병합 전후로 읽어 같다. `read_to`가 없는 옛 행만 있는 파티션은 0(기다림) |

시험 행의 시각은 실제 시계에서 만든다(30일 TTL, FIX-test-clock-2026-12-14와 같은 법).

**기준 트리에서**: 모두 실패해야 한다. ⑭-1의 '네 표는 그대로'와 `FX-T14 ⑩`의 거절 단언만 지금도 맞다.

**틀린 구현(모두 실패해야 한다)**: 판 칸을 적재 시각 그대로 씀(⑭-3), 네 표의 식까지 바꿈(⑭-1), 0001만 고치거나 0004만 고침(⑭-1·3), 묶음의 첫 레코드 시각을 씀·거절한 레코드를 빼먹음(⑭-2), 파티션을 묶지 않고 토픽 최댓값을 씀(⑩), `ingested_at`으로 판단함(⑪), 회차 행의 `read_to`를 씀(⑩: 파티션 전체 행이 더 앞선 경우), 회차와 상관없이 모든 파티션을 셈(⑩), 숫자가 아닌 값을 거름(⑩), `FINAL`만 떼고 나머지를 그대로 둠(⑪).

## 5. 실패 상황, 배포, 되돌리기

| 상황 | 결과 |
| --- | --- |
| 이전만 하고 작업자는 옛 판 | 옛 작업자는 `read_to`를 쓰지 않아 0이다. 고정은 기다렸다가 늦음으로 간다 |
| 이전보다 새 읽기가 먼저 나간다 | 칸이 없어 질의가 실패하고 고정하지 않는다. 그래서 이전을 먼저 한다 |
| 작업자가 멈췄다 살아난다 | `read_to`가 옛 시각이라 다 읽을 때까지 기다린다 |
| 이미 실은 묶음을 다시 받는다 | `read_to`가 잠깐 뒤로 갈 수 있다. 늦은 쪽이라 안전하고 다음 묶음에 돌아온다 |
| 온세일 뒤 기록이 끊긴 파티션 | 30분을 기다려 늦음으로 고정한다(ADR-0464 '남는 한계') |

- **차례**: 이전(0004) → `inv-ingest` → `inv-forensics`. 진행 중인 온세일이 없을 때 한다.
- **경보**: 규칙은 그대로다. 병합 뒤 울리던 거짓 적재 지연 경보가 없어진다. '늦은 적재' SEV3는 줄지만 위 마지막 줄의 경우에는 남는다.
- **되돌리기**: 두 서비스를 되돌려도 표는 그대로 둔다(옛 코드는 새 칸을 모르고도 쓴다). 다만 옛 `inv-forensics`와 새 표가 만나면 쓴 시각으로 판단해 **이른 고정**이 될 수 있다. 그래서 `inv-forensics`를 되돌리는 동안에는 기록 고정을 멈춘다. 손으로 꼭 고정해야 하면 `freeze` 명령에 `--progress 1970-01-01T00:00:00.000Z`를 주어 늦은 쪽으로 판단하게 한다(ops-svc가 부르는 길에는 이 인자가 없다).

## 6. 게이트와 합치는 차례

- **F-04-10-unknown-fields와 FIX-test-clock-2026-12-14 뒤에 합친다.** 앞의 것은 `sink.ts`·`main.ts`와 같은 시험 파일을, 뒤의 것은 `FX-T14 ⑩`과 `inv-ingest` 통합 시험의 시각을 바꾼다. 시험 담당은 두 묶음이 든 트리에서 시작한다.
- `@peaket/inv-ingest`·`@peaket/inv-forensics`의 단위·통합·형 검사, ops-svc의 형 검사(명령 줄을 부른다), `pnpm lint`, `alert-check`(경보 수 그대로), `doc-check`, 장부 `--batch F-04-11 --require`, `roles-check`.

## 실패 확인

시험 담당이 적는다.

## 시험 이의

아직 없다.

## 시험 결과

구현 담당이 적는다.

## 리뷰

### 시험 리뷰

시험 리뷰 담당이 적는다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | inv-progress-plan | claude-opus-5-5 | 2026-12-14T15:41+09:00 | 2026-12-14T15:50+09:00 |
