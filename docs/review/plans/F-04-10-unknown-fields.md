# 작업 계획: F-04-10-unknown-fields — 조사 요청의 정해 두지 않은 칸을 세기만 한다

- **묶음**: F-04-10-unknown-fields(B등급, F-04-10 행의 남은 것, LCH-240). 소유자 결정 2026-12-14: Kafka `investigation.requests`에 정해 두지 않은 칸이 오면 값은 저장하지 않고 수만 지표로 센다. 경보는 만들지 않고, `__proto__`·`constructor` 거절은 그대로 둔다.
- **차례**: 계획 → 시험 → 시험 리뷰 → 구현 → 기록. B등급이라 구현 리뷰는 없다(ADR-0372). 새 ADR도 없다(저장 방식과 계약은 그대로이고 정본에 한 줄을 더할 뿐이다).
- **바탕**: 가지 `feature/F-04-10-unknown-fields`, 기준 `origin/develop` `f30ca04da`.
- 검토 기록이고 규범이 아니다. 정본은 `docs/streaming.md` §6.4 '정해 두지 않은 칸'과 '객체가 아닌 본문'이다.

## 1. 지금 동작

- `services/inv-ingest/src/records.ts`의 `mapRequest`는 정한 칸만 골라 읽는다. 다른 칸은 이미 저장되지 않지만 왔다는 사실도 남지 않는다.
- 보내는 쪽 수집기(`deploy/platform/observability/collector/access-log.yaml`의 `keep_keys`)와 계약(asyncapi `InvestigationRequest`)의 칸은 같은 13개다. 그래서 평소 값은 0이고, 0이 아니면 둘 가운데 하나가 바뀐 것이다.
- 문서는 '거절한다'고 적어 실제와 달랐다(`F-04-10.md` §4·§5 10, §14.4 2).

## 2. 계획 커밋에서 고친 문서

| 문서 | 고친 것 |
| --- | --- |
| `docs/streaming.md` §6.4 | '정해 두지 않은 칸' 줄(정본), '객체가 아닌 본문' 줄(정본, 감독 결정 2026-12-14) |
| `docs/observability.md` §5 조사 수집 신호 | 지표 이름, 라벨과 경보가 없는 까닭 |
| `docs/features/forensic-replay.md` 운영 확인 표 | 지표 한 줄 |
| `docs/security/asvs/forensic-replay.md` 1.5.2 | `inv-ingest`의 실제 동작 |
| `docs/review/plans/F-04-10.md` | '거절' 서술 셋 |

## 3. 바꿀 코드(구현 담당)

| 파일 | 내용 |
| --- | --- |
| `services/inv-ingest/src/records.ts` | `export const REQUEST_FIELDS: ReadonlySet<string>`(계약의 13칸). `MappedEvent`에 `unknownFields?: number`. `mapRequest`가 `__proto__`·`constructor` 검사 바로 뒤에 세고, 그 뒤의 모든 결과(실음·건너뜀·거절)에 붙인다. `BAD_JSON` 결과와 다른 레코드에는 붙이지 않는다 |
| `services/inv-ingest/src/sink.ts` | `InvSignals`에 `unknownRequestFields(n: number): void`. `write`가 묶음의 합을 모아, 진행 표까지 다 쓴 뒤 합이 0보다 크면 한 번 부른다 |
| `services/inv-ingest/src/signals.ts`(새 파일) | `export function createInvSignals(registry: Registry): InvSignals`. `main.ts`에 있던 `inv_event_date_missing_total`을 이름·설명 그대로 옮기고 `inv_request_unknown_fields_total`(Counter, 라벨 없음)을 더한다. 나머지 신호는 지금처럼 아무 일도 하지 않는다 |
| `services/inv-ingest/src/main.ts` | `signals: createInvSignals(registry)` |
| `services/inv-ingest/src/worker.ts` | `investigation.requests`의 `decode`가 읽은 값이 JSON 객체가 아니면 `{ kind: 'rejected', schemaId: null, reason: 'DESERIALIZE' }`를 돌려준다. 빈 객체 `{}`는 지금처럼 읽는다 |

정할 것은 모두 정했다(추천 적용 2026-12-14).

- **무엇을 세나**: 사건 수가 아니라 칸 수다. 맨 바깥 칸만 센다. 계약에 속 칸이 있는 값이 없어서다.
- **견주는 법**: `Object.keys`와 `Set`만 쓴다. `in`이나 객체 찾기는 `toString`처럼 객체가 원래 가진 이름을 아는 칸으로 잘못 본다.
- **객체가 아닌 본문을 `mapEvent`에 바로 넘기면**(배열·글자): 0으로 세고 `MISSING_FIELD`로 거절한다. 실제 길에서는 아래 줄대로 읽기에서 먼저 거절된다.
- **거절된 사건의 칸도 센다**: 계약의 칸 이름이 바뀌면 그 사건은 `MISSING_FIELD`로 거절되는데, 그때가 이 수가 가장 필요한 때다.
- **다 쓴 뒤에 센다**: ClickHouse가 실패하면 실행기가 같은 묶음을 되풀이하므로 먼저 세면 수가 부푼다. 다 쓴 뒤 Kafka 위치를 남기기 전에 죽으면 한 번 더 셀 수 있지만, 정확한 수가 아니라 늘었는지 보는 값이라 받아들인다.
- **남기지 않는 것**: 칸 이름과 값은 라벨·로그·오류 글 어디에도 넣지 않는다.

- **객체가 아닌 본문은 읽기에서 거절한다(범위 추가, 감독 결정 2026-12-14)**: `worker.ts`의 `decode`가 JSON `null`·배열·숫자·문자열·참거짓 본문을 깨진 JSON과 같은 `{ kind: 'rejected', schemaId: null, reason: 'DESERIALIZE' }`로 돌려준다(정본 `docs/streaming.md` §6.4 '객체가 아닌 본문', §2.4, §2.7). 그 건만 위치로 남고 묶음은 앞으로 나아간다. 그래서 실제 길에서는 이런 본문이 `mapRequest`에 닿지 않고, 위 `mapEvent` 줄은 매핑 함수만 부를 때의 방어로 남는다.

비목표: 경보, 대시보드 패널, 계약(asyncapi) 바꾸기, Avro 토픽, 다른 거절 사유의 지표.

## 4. 시험(시험 담당)

이름 앞에 `ST-T21`과 세부 번호를 단다. ⑫까지 쓰였으므로 ⑬부터다. ASVS를 보는 시험에는 `[ASVS v5.0.0-1.5.2]`도 단다. 있는 시험 `ST-T21 ⑧`은 그대로 통과해야 한다.

| 이름 | 파일 | 단언 |
| --- | --- | --- |
| `ST-T21 ⑬-1 정한 칸 목록이 계약과 같다` | `services/inv-ingest/test/mapping.test.ts` | `REQUEST_FIELDS`가 `@peaket/contracts/asyncapi`의 `InvestigationRequest.shape` 열쇠와 같은 집합이다. 13칸이 다 든 요청은 `unknownFields` 0 |
| `ST-T21 ⑬-2 정해 두지 않은 칸은 저장하지 않고 수만 센다` | 같음 | 칸 둘을 더하면 `LOADED`이고 `unknownFields` 2. `rows`가 그 칸이 없는 요청의 `rows`와 깊은 비교로 같다 |
| `ST-T21 ⑬-3 객체가 원래 가진 이름도 정해 두지 않은 칸으로 센다` | 같음 | `toString`·`hasOwnProperty` 칸을 JSON으로 보내면 2 |
| `ST-T21 ⑬-4 __proto__·constructor는 거절하고 세지 않는다` | 같음 | 둘을 따로 보낸다. 다른 모르는 칸이 함께 있어도 `REJECTED`·`BAD_JSON`이고 `unknownFields`가 없거나 0 |
| `ST-T21 ⑬-5 거절하거나 건너뛴 요청의 칸도 센다` | 같음 | `ip` 없음(`MISSING_FIELD`)과 `eventId` 없음(`NO_EVENT`)에서 각각 1. 배열·글자 본문은 0. `OrderEvent`에 모르는 칸이 있어도 세지 않는다 |
| `ST-T21 ⑬-6 묶음마다 합을 한 번 알리고 이름과 값은 어디에도 쓰지 않는다` | `services/inv-ingest/test/sink.test.ts` | 모르는 칸이 2·0·1인 요청 셋이면 `unknownRequestFields(3)` 한 번. INSERT에 넘긴 모든 행을 JSON으로 바꾼 글에 그 칸의 이름과 값이 없다. 모르는 칸이 없는 묶음은 부르지 않는다 |
| `ST-T21 ⑬-7 쓰기가 실패하면 세지 않고 다시 쓴 뒤 한 번만 센다` | 같음 | 첫 INSERT 실패와 진행 표 INSERT 실패를 각각 만든다. 실패한 `write`에서는 0번, 같은 묶음을 다시 써 성공하면 3이 한 번 |
| `ST-T21 ⑬-8 지표는 라벨 없이 0에서 시작한다` | `services/inv-ingest/test/signals.test.ts`(새 파일) | `createInvSignals(registry)` 직후 지표 글에 `inv_request_unknown_fields_total 0`, 3을 알리면 `… 3`. 그 이름의 값 줄이 하나이고 `{`가 없다. `inv_event_date_missing_total`도 0에서 시작하고 알린 만큼 는다 |
| `ST-T21 ⑬-9 본문이 객체가 아니면 그 건만 DESERIALIZE로 거절하고 나머지는 실으며 묶음이 앞으로 나아간다`(감독 결정 2026-12-14) | `services/inv-ingest/test/worker.test.ts`(새 파일), `test-int/inv-ingest.int.test.ts` | 정상·`null`·정상 세 건을 `startInvIngest`가 만든 `decode`와 싱크로 보낸다(배열·빈 배열·숫자·문자열·참거짓도 하나씩). 쓰기가 던지지 않고 앞뒤 두 건이 실리며 진행 위치가 끝 오프셋 + 1이고, 거절 위치는 그 한 건이다. 빈 객체 `{}`는 읽는다. 통합 시험은 실제 Kafka에서 다음 묶음까지 실리는지 본다 |

기준 트리에서 ⑬-1~3·5~9는 실패해야 한다. ⑬-4는 거절을 지키는 시험이라 통과할 수 있다. 없는 모듈 때문에 파일이 통째로 실패하는 것은 실패 확인으로 세지 않으므로, `signals.ts`는 시험 안에서 동적으로 가져와 시험마다 실패하게 한다.

## 5. 실패 상황과 되돌리기

| 상황 | 결과 |
| --- | --- |
| 계약에 칸이 늘었는데 작업자가 모른다 | 적재는 이어지고 수가 는다. 계약이 바뀐 커밋에서는 ⑬-1이 먼저 실패한다 |
| 한 요청에 모르는 칸이 매우 많다 | 수만 커진다. 시계열은 하나 그대로다 |
| 객체가 아닌 본문이 온다 | 그 건만 `stream_rejected_total{reason="DESERIALIZE"}`에 세고 위치를 남긴다. 나머지는 싣고 다음 묶음으로 나아간다. 이미 있는 '적재 거절 1건 이상' SEV3(observability §5)가 울릴 수 있다. 새 경보는 만들지 않는다 |
| 배포를 되돌린다 | 지표가 사라지고, 본문이 `null`이면 파티션이 멈추는 옛 결함이 돌아온다. 표·마이그레이션·계약이 그대로라 커밋을 되돌리면 끝이다 |

## 6. 게이트

`pnpm --filter @peaket/inv-ingest test`·`typecheck`, `pnpm lint`, `node --test tools/ci/alert-rules.test.mjs tools/ci/alert-check.test.mjs`(경보 수가 그대로인지), `python tools/doc-check/check_all.py`, `node tools/ci/ledger.mjs --batch F-04-10 --require`, `node tools/ci/roles-check.mjs`. Docker 통합 시험은 ⑬-9 하나를 있는 파일에 더했고 초안 PR CI가 돈다.

## 7. 남은 위험과 넘기는 것

- `main.ts`가 `createInvSignals`를 잇는 한 줄은 단위 시험이 보지 못한다. 배포 뒤 확인(운영 확인 표)이 본다.
- **객체가 아닌 본문(감독 결정 2026-12-14로 이 묶음에서 고친다)**: 본문이 JSON `null`이면 `accountIdsOf`가 `null`의 칸을 읽다 오류를 던져 묶음 전체가 실패하고, 실행기(`runBatchWorker`의 `writeOne`)가 횟수 상한 없이 같은 묶음을 되풀이해 그 파티션이 멈춘다. 기준 트리에서 확인했다(아래 '실패 확인'). 고치는 자리는 §3의 `worker.ts` 줄이다.

## 실패 확인

2026-12-14, 기준 커밋 750f5b55c(계획)의 트리. 명령은 `pnpm --filter @peaket/inv-ingest test`이고 41개 가운데 15개 실패, 26개 통과다(전부터 있던 24개는 모두 통과).

| 시험 | 구현 전 결과와 까닭 |
| --- | --- |
| ⑬-1 | 실패: `REQUEST_FIELDS`가 없다 |
| ⑬-2·⑬-3·⑬-5 | 실패: 결과에 `unknownFields`가 없다 |
| ⑬-4 | **통과**: 지금의 거절을 지키는 시험이다. 아래 틀린 구현에서 실패하는 것을 봤다 |
| ⑬-6, ⑬-7 둘 | 실패: `unknownRequestFields`를 부르지 않는다(`[]`과 `[3]`) |
| ⑬-8 둘 | 실패: `src/signals.ts`가 없다. 시험 안에서 가져와 시험마다 실패한다 |
| ⑬-9 `null` | 실패: 싱크가 `TypeError: Cannot read properties of null (reading 'accountId')`를 던진다. 같은 묶음을 다섯 번 다시 써도 다섯 번 모두 같은 오류이고 INSERT는 0번이라, 파티션이 멈추는 결함이 실제로 있다 |
| ⑬-9 배열·빈 배열·숫자·문자열·참거짓 | 실패: 멈추지는 않지만 `DESERIALIZE` 거절이 아니라 레코드로 읽힌다(뒤에서 `MISSING_FIELD`가 되어 `stream_rejected_total`에 세지 않는다) |
| ⑬-9 빈 객체·깨진 JSON | **통과**: 지금 동작을 지키는 시험이다(객체까지 막는 과한 고침을 막는다) |
| ⑬-9 통합(`test-int/inv-ingest.int.test.ts`, 실제 Kafka·ClickHouse 24.12, 15:22) | 4개 중 1개 실패: `null`이 든 묶음에서 파티션이 멈춰 커밋 위치가 90초 안에 나아가지 않는다. 나머지 셋(⑩, ST-T24 ⑤⑧)은 통과한다 |

- **올바른 임시 구현**(§3 그대로)에서 41개가 모두 통과했다. 확인한 뒤 지웠다.
- **틀린 구현 열셋이 모두 실패했다**: `in`으로 견줌(⑬-3), 계약 칸 하나 빠짐(⑬-1), 배열·글자의 자리 번호를 셈(⑬-5), 실은 요청만 셈(⑬-6), 사건마다 알림(⑬-6·7), 진행 표 앞에서 알림(⑬-7), 0도 알림(⑬-6), `null`만 막음(⑬-9), 배열을 안 막음(⑬-9), 읽기는 그대로 두고 싱크에서만 막음(⑬-9), 지표에 라벨(⑬-8), `constructor` 거절을 뺌(⑬-4), `BAD_JSON`에도 수를 붙임(⑬-4).
- 형 검사 오류 일곱은 모두 구현이 없어서다(`REQUEST_FIELDS`, `unknownFields`, `signals.ts`, `unknownRequestFields`). `pnpm lint`는 통과했다.
- **시험 리뷰 RV-01·RV-02 반영(2026-12-14 14:26~15:30)**. 구현 전 트리에서 단위 시험은 42개 가운데 16개가 실패한다(새 로그 시험 하나가 늘었다). 올바른 임시 구현에서는 42개와 통합 4개가 모두 통과했다.
  - RV-01: `worker.test.ts`의 `assemble`이 로그 인자를 모으고, 새 ⑬-9 시험이 모르는 칸이 든 객체·배열·문자열·깨진 JSON을 읽고 쓴 뒤 칸의 이름·값, IP, 계정 ID가 로그에 없는지 `util.inspect`로 본다. 깨진 JSON은 `JSON.parse`의 오류 글에 본문 조각이 섞여서 더했다. 틀린 구현 넷(거절하며 본문을 적음, 칸 이름을 적음, 값을 적음, 읽기 오류를 그대로 적음)이 모두 잡혔다.
  - RV-02: 작업자의 시계와 공연일을 실제 시각에서 만든다. 감독 결정으로 `st-t22-cross-access.int.test.ts`의 진행 행 시각도 같은 커밋에서 고쳤고 단언은 그대로다.
  - 시계를 앞으로 돌린 조건: 시험에 남은 고정 날짜를 반년 앞당기고 TTL 병합을 강제한 일회용 사본으로 봤다(실제 시각에서 만든 값은 그대로라 반년 뒤에 돌리는 것과 같다). 고친 두 파일은 모두 통과했고, 고치기 전 두 파일은 실패했다(⑩·⑬-9, ST-T22 쓰기 거절). 사본은 지웠다.
  - ⑬-9 통합은 진행 표의 오프셋 대신 Kafka 커밋 위치로 기다린다. 정본 §6.4가 말하는 것도 커밋 위치다. 시계를 실제 시각으로 바꾸자 진행 표로는 올바른 구현도 실패했기 때문이다(아래).
- **제품 결함을 찾았다(이 묶음 밖, 감독 판단 필요)**: `inv.inv_ingest_progress`는 병합되면 같은 키의 **가장 이른** 행만 남긴다. 판 칸 `ingest_rank`가 적재 시각을 뒤집은 값이기 때문이다(`data/clickhouse/inv/0001_inv_tables.sql` 128·130줄). 실제 ClickHouse에 오프셋 10·20·30을 차례로 쓰자 `FINAL`로 읽을 때와 병합 뒤에 모두 10만 남았다. 그래서 하루 안에서는 `ingestProgressAt`(`services/inv-forensics/src/clickhouse.ts`, `FINAL`)이 처음 적재 시각에 머물고, `inv_ingest_lag_seconds`는 병합될 때마다 실제보다 크게 나올 수 있다. 고정 시계가 이 결함을 가리고 있었다.

## 시험 이의

아직 없다.

## 시험 결과

2026-12-14 15:41~16:05, 시험 고정 커밋 `786094dbd` 위에서 구현했다. 시험·시험 설정은 바꾸지 않았고 시험 이의는 없다.

| 명령 | 결과 |
| --- | --- |
| `pnpm --filter @peaket/inv-ingest test` | 파일 8개, 42개 모두 통과 |
| `pnpm --filter @peaket/inv-ingest test:integration`(실제 Kafka·ClickHouse 24.12) | 파일 2개(`inv-ingest`, `st-t22-cross-access`), 7개 모두 통과. 끝난 뒤 컨테이너와 볼륨 목록이 돌리기 전과 같다 |
| `pnpm exec turbo run typecheck --filter=@peaket/inv-ingest --filter=@peaket/inv-forensics` | 통과. `inv-forensics`는 통합 시험이 `inv-ingest`의 `migrate.ts`를 가져온다. 원본을 가져오는 다른 서비스는 없다 |
| `pnpm exec turbo run build --filter=@peaket/inv-ingest` | 통과 |
| `pnpm lint` | 통과 |
| `node --test tools/ci/alert-rules.test.mjs tools/ci/alert-check.test.mjs` | 34개 모두 통과(경보 수 그대로) |
| `python tools/doc-check/check_all.py` | 오류 0, 경고 23(이 묶음이 바꾼 파일에는 없다) |
| `node tools/ci/ledger.mjs --batch F-04-10 --require` | 통과. 자동 시험 3, 빈칸 0 |

- **RV-03 확인**: 빌드한 `dist/main.js`를 `PEAKET_ENV=local`로 띄워 `/metrics`를 읽었다. `inv_request_unknown_fields_total 0`과 `inv_event_date_missing_total 0`이 한 줄씩 나온다. Kafka와 ClickHouse 주소는 일부러 닿지 않는 곳으로 주어 `/ready`는 503이었다. 이 확인은 지표 등록과 `main.ts`의 연결만 본 것이고, 실제 적재는 위 통합 시험이 본다.
- `main.ts`의 옛 카운터와 `Counter` 가져오기는 지웠다. 거절·건너뜀·모르는 칸에 로그를 더하지 않았다.
- 계획에 없던 작은 점 하나: 읽기와 세기가 같은 '객체인가' 판정을 쓰도록 `records.ts`의 `isObj`를 내보냈다.

## 리뷰

### 시험 리뷰

시험 커밋 `4065332a1`과 정본 고침 `b4843669c`를 읽고 판정했다(2026-12-14). 시험은 돌리지 않았다. 지적은 중간 2건, 낮음 1건이다.

**지적**

- **RV-01 (중간) 칸의 이름·값이나 본문을 로그에 적는 구현이 모두 통과한다.**
  - 자리: `services/inv-ingest/test/worker.test.ts` 33~44줄(`assemble`), `services/inv-ingest/test/sink.test.ts` 122~137줄(⑬-6).
  - 까닭: 정본 `docs/streaming.md` §6.4는 이름도 값도 '로그에 적지 않는다', 객체가 아닌 본문은 '남기지 않는다'고 정했다. 그런데 `assemble`은 `logger`를 넘기지 않고, ⑬-6은 INSERT와 다른 신호의 인자만 본다. ⑬-6의 이름은 '어디에도 쓰지 않는다'이지만 로그를 보는 단언은 하나도 없다. 본문에는 IP와 계정 ID가 들어 있다.
  - 통과하는 틀린 구현: `decode`가 거절하면서 `o.logger?.warn({ body: 본문 }, …)`을 부르거나, 모르는 칸의 이름을 같은 길로 적는다. `decode`는 `o.logger`를 바로 쓸 수 있어 한 줄이면 생긴다.
  - 고치는 법: `assemble`이 인자를 모으는 `logger: { warn }`을 넘긴다. 표시 글자를 넣은 본문 셋(모르는 칸이 든 객체, 배열, 문자열)을 읽고 쓴 뒤, 모은 인자를 `util.inspect`(깊이 제한 없음)로 바꾼 글에 그 이름과 값이 없는지 본다. `JSON.stringify`는 `Error`의 글을 빠뜨리므로 쓰지 않는다. 로그가 0건이라고 단언하지는 않는다(위치 로그는 허용이다).
- **RV-02 (중간) 새 통합 시험이 2026-12-31 19:00(한국 시각)부터 깨질 수 있다.**
  - 자리: `services/inv-ingest/test-int/inv-ingest.int.test.ts` 235~244줄(⑬-9), 원인은 93·95줄(`beforeAll`의 고정 날짜와 고정 시계).
  - 까닭: 작업자의 시계가 `2026-12-01T10:00Z`로 고정되어 진행 행의 `ingested_at`도 그 값이다. `inv.inv_ingest_progress`의 TTL(정한 시간이 지나면 행을 지우는 규칙)은 `ingested_at` + 30일이라(`data/clickhouse/inv/0001_inv_tables.sql` 133줄), 그 뒤에는 방금 쓴 진행 행을 백그라운드 병합이 지운다. ⑬-9는 그 행의 오프셋으로 기다리므로, 옳은 구현인데도 시간 초과로 실패한다. 같은 꼴의 결함을 이 파일 152~153줄이 이미 적고 있다(2026-12-02 재현). 이번에는 DDL과 시험을 읽어 찾았고 돌려 보지 않았다.
  - 고치는 법: `beforeAll`의 `clock`을 실제 시각으로, `eventDates`의 공연일을 실제 시각에서 만든 날짜로 바꾼다. 요청의 `ts`(`T0`)는 그대로 두어도 된다. 같은 실행을 쓰는 ⑩도 함께 낫는다(140·142줄이 진행 행을 센다).
- **RV-03 (낮음) `main.ts`가 새 신호를 잇지 않아도 시험은 통과한다.**
  - 자리: `services/inv-ingest/src/main.ts` 82~86·97~102줄을 보는 시험이 없다.
  - 까닭: 두 틀린 구현이 남는다. `unknownRequestFields`를 빈 함수로 두면 지표가 나오지 않고, 옛 `Counter`를 지우지 않은 채 `createInvSignals`를 부르면 같은 이름이 겹쳐 시작할 때 던진다. 칸을 아예 빠뜨리면 형 검사가 잡는다. 계획 §7이 이미 받아들인 위험이라 시험은 고치지 않아도 된다. 구현 담당이 아래대로 확인한다.

**문제없다고 확인한 것**

- 저장·지표: ⑬-2가 행을 깊은 비교로, ⑬-6이 INSERT 인자와 거절 까닭까지, ⑬-8이 라벨 없는 값 줄 하나를 본다.
- 다시 쓰기: ⑬-7의 진행 표 실패가 그보다 앞서 알리는 구현을 모두 잡고, 싱크에 쌓아 두는 구현은 3이 아니라 6이 되어 실패한다.
- 앞으로 나아가기: ⑬-9는 진짜 `BatchPartition`과 싱크로 쓰기가 던지지 않는 것, 앞뒤 두 건, 끝 오프셋 + 1, 거절 위치를 모두 본다. 커밋 위치는 실행기가 끝 오프셋으로 정하므로(`packages/platform/src/batch-consumer.ts`의 `commitOffset`) 거절된 건이 막지 않는다.
- 지나치게 묶는 단언은 찾지 못했다. `runBatchWorker`만 바꾼 것은 Kafka 경계라 괜찮다. ⑬-4가 구현 전에 통과하는 까닭(있는 거절을 지킴)도 맞다.

**구현 담당 주의**

- 합은 `mapEvent` 바로 뒤, `REJECTED`·`SKIPPED`의 `continue`보다 앞에서 모은다. 싱크 시험은 건너뛴 요청(`eventId` 없음)의 칸까지 보지 않는다.
- 거절·건너뜀·모르는 칸에 로그를 더하지 않는다. 위치 로그는 실행기가 이미 남긴다.
- `main.ts`의 옛 `eventDateMissing` 카운터와 `Counter` 가져오기를 지우고 `createInvSignals(registry)`만 남긴다. 작업자를 한 번 띄워 `/metrics`에 `inv_request_unknown_fields_total 0`과 `inv_event_date_missing_total 0`이 한 줄씩 나오는지 본다. 띄우지 못하면 그렇게 적는다.

**이 묶음 밖에서 본 것**: `services/inv-ingest/test-int/st-t22-cross-access.int.test.ts` 117~119줄도 진행 행의 시각이 `2026-12-01`로 고정되어 RV-02와 같은 날부터 깨질 수 있다.

판정: 중간 2건(RV-01·RV-02)으로 **고침 필요**. 시험은 아직 고정하지 않는다. 시험 담당이 고치면 고친 곳만 다시 본다.

**고친 시험을 다시 봤다**(2026-12-14, 시험 커밋 `65edabc58`). `ec34598d3` 뒤에 바뀐 부분만 읽었고 시험은 돌리지 않았다. 돌린 결과는 위 '실패 확인'에 시험 담당이 적은 것이다.

- **RV-01 닫힘.** `assemble`이 로그 인자를 모으고, 새 시험이 모르는 칸이 든 객체·배열·문자열·깨진 JSON을 읽고 쓴 뒤 칸의 이름·값, IP, 계정 ID를 찾는다. `inspect`가 깊이·길이 제한 없이 펴므로 `Error`의 글에 섞인 본문 조각도 잡는다. 로그가 0건이라고 묶지 않아 위치 로그를 막지 않는다.
- **RV-02 닫힘.** 작업자의 시계와 공연일이 실제 시각에서 나와 TTL이 시험 도중 행을 지우지 않는다. `T0`는 업무 시각에만 남았고 TTL에 쓰이지 않는다. `st-t22-cross-access.int.test.ts`는 시각만 바뀌고 단언은 그대로다.
- **Kafka 커밋 위치로 기다리는 것이 맞다.** 정본 §6.4가 말하는 '앞으로 나아간다'가 바로 커밋 위치다. 실행기는 쓰기가 성공한 묶음만 끝 오프셋 + 1로 커밋하므로(`runBatchWorker`의 `writeOne`), 파티션이 멈춘 구현은 이 기다림을 지나지 못한다. 보낸 건수와 **같은지** 보고, 이어서 세 요청이 실렸는지 표에서 보므로 위치만 넘기고 행을 잃는 구현도 실패한다. 진행 표의 오프셋(끝 오프셋 + 1)은 단위 시험 ⑬-9가 계속 본다. 약해진 단언은 없다.
- **RV-03 열림(낮음, 고정하는 데 걸리지 않는다).** 구현 담당이 위 '구현 담당 주의'대로 확인한다.

진행 표가 가장 이른 행만 남기는 결함은 이 묶음의 시험이 기대지 않는다. 별도 묶음 `FIX-inv-progress`가 고친다. 새 지적은 없다.

판정: **시험을 고정한다**.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | unknown-fields-plan | claude-opus-5-5 | 2026-12-14T10:42+09:00 | 2026-12-14T10:50+09:00 |
| plan | unknown-fields-plan | claude-opus-5-5 | 2026-12-14T14:10+09:00 | 2026-12-14T14:14+09:00 |
| test | unknown-fields-test | claude-opus-5-5 | 2026-12-14T11:07+09:00 | 2026-12-14T11:33+09:00 |
| review | unknown-fields-review | claude-opus-5-5 | 2026-12-14T14:16+09:00 | 2026-12-14T14:20+09:00 |
| test | unknown-fields-test | claude-opus-5-5 | 2026-12-14T14:26+09:00 | 2026-12-14T15:32+09:00 |
| review | unknown-fields-review | claude-opus-5-5 | 2026-12-14T15:30+09:00 | 2026-12-14T15:31+09:00 |
| impl | unknown-fields-impl | claude-opus-5-5 | 2026-12-14T15:38+09:00 | 2026-12-14T16:06+09:00 |
