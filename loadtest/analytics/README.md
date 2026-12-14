# loadtest/analytics — F-04-8 측정 하네스

초당 3만 건 분석 이벤트를 Kafka에 넣고 `analytics-ingest`·`ops-rt`·`rt-pulse`를 실제로 돌려 ① 신선도 ② 누락률 ③ 강제 종료 뒤 정확성을 재는 도구다. 정본은 [docs/review/plans/F-04-8.md](../../docs/review/plans/F-04-8.md)이고, 시험 절차는 [docs/verification.md](../../docs/verification.md) §3.7·V-T19, 목표 숫자는 NFR-009다.

## 준비

- Node 24, Docker 엔진, 이미지 `apache/kafka:3.9.2`·`clickhouse/clickhouse-server:24.12`.
- 빌드(저장소 뿌리):
  ```bash
  pnpm exec turbo run build --filter=@peaket/contracts --filter=@peaket/platform \
    --filter=@peaket/analytics-ingest --filter=@peaket/ops-rt --filter=@peaket/rt-pulse
  ```
- Docker 잠금(측정 창은 두 자리 모두):
  ```bash
  bash D:/ticketpass-locks/lock.sh take docker-all lane6-F-04-8
  bash D:/ticketpass-locks/lock.sh drop docker-all lane6-F-04-8
  ```
- 스모크 한 번은 Docker 자리 하나(`docker`)로 충분하다. 끝나면 컨테이너를 지운다(`cleanup`).

## 명령

```bash
node loadtest/analytics/run.mjs smoke                 # 2,000건/초 × 30초, 10초에 분석·관제 SIGKILL
node loadtest/analytics/run.mjs run \\
  --rate 30000 --duration 1800 --partitions 12 --shards 4 --workers 2
node loadtest/analytics/run.mjs crash \\
  --rate 30000 --duration 600 --kill analytics,rt --kill-at 120
node loadtest/analytics/run.mjs hot \\
  --hot-rate 4500 --duration 1800 --background-events 11
node loadtest/analytics/run.mjs ladder \\
  --rates 30000,40000,50000,60000,75000,100000 --duration 300
node loadtest/analytics/run.mjs verify --out .cache/f048/<이름>   # 이미 끝난 실행을 다시 집계
node loadtest/analytics/run.mjs cleanup                           # 이름표 peaket.f048=1 컨테이너만 지운다
```

- `--partition-mode hash`(기본)는 한 회차의 사건을 토픽마다 파티션 0에 몰아 키 쏠림을 만든다. `spread`는 파티션을 돌려 처리량 상한을 볼 때 쓴다.
- `--workers 2`는 운영 복제 2개를 흉내 낸다(같은 소비자 그룹, 파티션 나눔).
- `--shards 4`는 발생기를 네 프로세스로 나눈다. 한 프로세스가 8,000~12,000건/초 [가정]을 낸다.
- `--keep`은 끝나도 컨테이너를 남긴다(디버깅). 끝나면 `cleanup`으로 지운다.
- `--run-id <ID>`는 실행 ID와 산출물 기본 폴더, 컨테이너 이름표(`peaket.f048.run`)를 함께 정한다. 드릴이 회차 컨테이너만 지울 때 쓴다.
- `hot`은 ST-T17이다. 핫 회차의 좌석·주문이 `--hot-rate`(기본 4,500건/초)이고, 배경 11회차는 각각 그 1/10이다. 총 입력은 약 9,450건/초가 된다. 핫 회차는 토픽마다 파티션 0에만, 배경 회차 `e`는 파티션 `1 + (e mod (파티션 수 − 1))`에 들어간다. 발생기는 레코드 번호마다 같은 규칙(`lib.mjs` `hotSlotOf`)으로 회차와 파티션을 함께 정하므로, 어느 구간을 잘라도 핫·배경 비율이 계획과 같다. 집계기는 실행 인자로 계획(`buildHotPlan`)을 다시 만들어 토픽·파티션별 오프셋 건수와 매니페스트의 회차별 건수가 계획과 정확히 같은지 먼저 보고, 다르면 '인기 회차 조건 불일치'로 무효다([F-04-8-hot 계획](../../docs/review/plans/F-04-8-hot.md)).

## 세그폴트 시작 드릴

2026-12-08에 하네스 본체가 작업자를 띄운 직후 출력 없이 종료 코드 139(세그폴트)로 세 번 죽었다. 드릴은 실패한 순서(스모크 → hot)를 10회(모두 20 실행) 한 번씩 띄워 "시작이 살아 끝까지 돌았나"만 가른다. 실패를 재시도로 덮지 않는다(`retries: 0`).

```bash
node loadtest/analytics/drill.mjs --reps 10 --out .cache/f048/segv-drill-<YYYYMMDD-HHmmss>
```

- 회차마다 `rNN-smoke`·`rNN-hot` 폴더와 `segv-drill-rNN-smoke|hot` 실행 ID를 쓴다. hot은 S4와 같은 모양(핫 4,500건/초·배경 11회차·파티션 12·작업자 2)에서 길이만 60초인 시작 드릴이고 ST-T17 판정이 아니다.
- 자식 하네스 본체에도 Node 치명 오류 보고서 깃발(`--report-on-fatalerror`·`--report-dir=<out>/crash`·`--report-compact`)을 붙인다. 작업자·발생기 보고서는 기존처럼 `.cache/f048/crash/`에 남는다.
- 분류 순서: 세그폴트(139·0xC0000005·SIGSEGV) → 시간 초과(`--timeout-min`, 기본 10분) → `run.json` status `pass`·`fail`·`invalid`면 `ok`(시작 생존) → 그 밖은 `failed`. `ok`는 S4 통과가 아니다.
- Docker를 못 쓰면 `status: 'error'`로 2, 호스트 CPU p95 ≥ 80%면 `status: 'refused'`로 3, SIGINT면 `status: 'interrupted'`로 130으로 끝난다. 실패·시간 초과 회차는 `cleanupContainers(item.runId)`로 그 회차 컨테이너만 지운다(`--keep`이면 남긴다).
- 산출물: `drill.json`(회차마다 갱신), `drill-runs.ndjson`, `admin-calls.ndjson`(회차 줄에 `runId`를 더해 합침), `logs/<runId>.log`, `crash/`.
- `drill.json`의 `summary.officialAllowed === true`이고 `hostGate.ok === true`일 때만 30분 S4를 시작한다. 세그폴트가 1회라도 나오면 `tool-defect`로 공식 S4를 하지 않고 다음 창으로 넘긴다.

## 판정

- **신선도**: `rt.pulse`를 파티션별 `max(produced_at)`로 묶어 누적 길(지금 − 발행)과 1초 칸 길(지금 − 그 초의 시작)을 구하고, **두 길 가운데 큰 값**을 1초마다 잰다. 1분 창마다 p95 < 5초, 전 구간 p95 < 5초. 기대 파티션이 빠지면 그 샘플은 무효다. 회복 구간(강제 종료 뒤 60초)은 신선도에서 뺀다. 브론즈 신선도는 참고값이고 정본 목표가 없다.
- **누락률**: `(못 읽은 오프셋 + 거절 + 발생기 최종 실패) ÷ (전체 오프셋 + 발생기 최종 실패)`. 0.1% 미만. 모집단이 1만 건 미만이면 0건만 통과다. 발생기 실패가 1건이라도 있으면 실행이 `invalid`다.
- **정확성**: 브론즈는 레코드별 `uniqExact(event_key)`·주문/결제 금액, rt는 `source/type`별 고유 `event_key`·결제 금액·홀드 결과·판정 범주가 발생기 기대와 **차이 0**. 원시 행 중복은 정상이고 고유 수로 판정한다.
- **인기 회차(ST-T17)**: 핫 파티션의 소비 밀림 p95 < 5초 [가정]. 밀림은 시간이다: 샘플러가 2초마다 읽는 핫 파티션 끝 오프셋을 시각과 함께 쌓아 두고, 소비자가 아직 못 읽은 가장 오래된 칸(커밋 오프셋)이 들어온 시각을 그 기록에서 보간해 '지금 − 그 시각'을 잰다(`hotLagOf`). 밀린 건수는 참고값이다. 핫 모드에서 밀림 표본이 모자라거나 없으면 통과가 아니라 `invalid`다.
- `invalid`(발생기 포화·실패, 샘플 부족, 그룹을 찾지 못함, 따라잡기 실패)는 통과도 실패도 아니다. `pass`는 모든 필수 항목이 참일 때만이다.

## 산출물

`.cache/f048/<실행>/`에 다음을 쓴다(커밋하지 않는다).

| 파일 | 내용 |
| --- | --- |
| `run.json` | 조건, 커밋, 시작·끝 오프셋, 강제 종료 시각, 따라잡기 시간, 판정 |
| `shard-<n>/manifest.json` | 발생 성공 건수·금액 합계·홀드/판정 결과·실패, 토픽·파티션별 건수 `byPartition`, 회차·종류별 건수 `byEvent`, 핫 모드면 계획의 몫 `split` |
| `freshness.jsonl` | 1초 샘플(관제·브론즈 신선도, 조회 시간, 그룹 밀림, 핫 파티션 밀림 `hotLagMs`(ms)·`hotLagRecords`(건수)·`hotLagByGroup`, 호스트·ClickHouse CPU) |
| `verify.json`·`report.json` | 기대·실제·판정·이유 |
| `report.md` | 사람이 읽는 요약(핫 모드면 '인기 회차 조건' 줄, 밀림 p95를 시간과 건수로 함께 적은 줄, 회차별 관제 집계 표) |
| `bench.json` | `tools/perf-ledger/collect.py --bench-summary`가 읽는 모양 |
| `infra.json` | PC·Docker·이미지·메모리 |
| `workers/*.log` | 작업자·발생기 로그 |

성능 장부에는 `bench.json`을 `--bench-summary`로 넣고 `--kpi NFR-009`로 적는다(측정 창에서).

## 알려진 한계

- Kafka·ClickHouse 한 대, 작업자 호스트 프로세스, PC 한 대다. 운영 MSK·관리형 ClickHouse의 복제·네트워크 지연은 빠진다.
- ClickHouse 구성이 `single`이라 2026-12-15(FIX-ch-dedup-loss)부터 작업자가 모아 쓰지 않고 요청마다 바로 쓴다([docs/streaming.md](../../docs/streaming.md) §4.4). 그 앞의 측정값은 모아 쓰기로 잰 것이고 운영도 모아 쓰므로, 견줄 때 쓰기 방식이 다르다고 적는다.
- `ops-rt`는 가짜 Schema Registry(같은 계약의 고정 ID)로 띄운다. 실제 레지스트리의 인증·네트워크 지연은 빠진다.
- 5,000건/초 스모크에서 신선도 p95가 4,717ms(통과)와 8,724ms(실패)로 갈렸고 ClickHouse CPU p95는 70.2%였다. 30,000건/초는 이 PC에서 포화될 수 있고, 그 값 자체가 V-T19의 한계다.
- 조사 사본(`investigation.requests`)·`inv-ingest`는 아직 저장소에 없어 입력에 넣지 않는다(ADR-0171 확장은 그 기능이 생긴 뒤).
