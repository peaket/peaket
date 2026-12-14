# 작업 계획: F-04-10-unknown-fields — 조사 요청의 정해 두지 않은 칸을 세기만 한다

- **묶음**: F-04-10-unknown-fields(B등급, F-04-10 행의 남은 것, LCH-240). 소유자 결정 2026-12-14: Kafka `investigation.requests`에 정해 두지 않은 칸이 오면 값은 저장하지 않고 수만 지표로 센다. 경보는 만들지 않고, `__proto__`·`constructor` 거절은 그대로 둔다.
- **차례**: 계획 → 시험 → 시험 리뷰 → 구현 → 기록. B등급이라 구현 리뷰는 없다(ADR-0372). 새 ADR도 없다(저장 방식과 계약은 그대로이고 정본에 한 줄을 더할 뿐이다).
- **바탕**: 가지 `feature/F-04-10-unknown-fields`, 기준 `origin/develop` `f30ca04da`.
- 검토 기록이고 규범이 아니다. 정본은 `docs/streaming.md` §6.4 '정해 두지 않은 칸'이다.

## 1. 지금 동작

- `services/inv-ingest/src/records.ts`의 `mapRequest`는 정한 칸만 골라 읽는다. 다른 칸은 이미 저장되지 않지만 왔다는 사실도 남지 않는다.
- 보내는 쪽 수집기(`deploy/platform/observability/collector/access-log.yaml`의 `keep_keys`)와 계약(asyncapi `InvestigationRequest`)의 칸은 같은 13개다. 그래서 평소 값은 0이고, 0이 아니면 둘 가운데 하나가 바뀐 것이다.
- 문서는 '거절한다'고 적어 실제와 달랐다(`F-04-10.md` §4·§5 10, §14.4 2).

## 2. 이 커밋에서 고친 문서

| 문서 | 고친 것 |
| --- | --- |
| `docs/streaming.md` §6.4 | '정해 두지 않은 칸' 줄(정본) |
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

정할 것은 모두 정했다(추천 적용 2026-12-14).

- **무엇을 세나**: 사건 수가 아니라 칸 수다. 맨 바깥 칸만 센다. 계약에 속 칸이 있는 값이 없어서다.
- **견주는 법**: `Object.keys`와 `Set`만 쓴다. `in`이나 객체 찾기는 `toString`처럼 객체가 원래 가진 이름을 아는 칸으로 잘못 본다.
- **객체가 아닌 본문**(배열·글자): 0으로 센다. 지금처럼 `MISSING_FIELD`로 거절된다.
- **거절된 사건의 칸도 센다**: 계약의 칸 이름이 바뀌면 그 사건은 `MISSING_FIELD`로 거절되는데, 그때가 이 수가 가장 필요한 때다.
- **다 쓴 뒤에 센다**: ClickHouse가 실패하면 실행기가 같은 묶음을 되풀이하므로 먼저 세면 수가 부푼다. 다 쓴 뒤 Kafka 위치를 남기기 전에 죽으면 한 번 더 셀 수 있지만, 정확한 수가 아니라 늘었는지 보는 값이라 받아들인다.
- **남기지 않는 것**: 칸 이름과 값은 라벨·로그·오류 글 어디에도 넣지 않는다.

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

기준 트리에서 ⑬-1~3·5~8은 실패해야 한다. ⑬-4는 거절을 지키는 시험이라 통과할 수 있다. 없는 모듈 때문에 파일이 통째로 실패하는 것은 실패 확인으로 세지 않으므로, `signals.ts`는 시험 안에서 동적으로 가져와 시험마다 실패하게 한다.

## 5. 실패 상황과 되돌리기

| 상황 | 결과 |
| --- | --- |
| 계약에 칸이 늘었는데 작업자가 모른다 | 적재는 이어지고 수가 는다. 계약이 바뀐 커밋에서는 ⑬-1이 먼저 실패한다 |
| 한 요청에 모르는 칸이 매우 많다 | 수만 커진다. 시계열은 하나 그대로다 |
| 배포를 되돌린다 | 지표만 사라진다. 표·마이그레이션·계약이 그대로라 커밋을 되돌리면 끝이다 |

## 6. 게이트

`pnpm --filter @peaket/inv-ingest test`·`typecheck`, `pnpm lint`, `node --test tools/ci/alert-rules.test.mjs tools/ci/alert-check.test.mjs`(경보 수가 그대로인지), `python tools/doc-check/check_all.py`, `node tools/ci/ledger.mjs --batch F-04-10 --require`, `node tools/ci/roles-check.mjs`. Docker 통합 시험은 새로 쓰지 않는다. 있는 `test-int`는 초안 PR CI가 돈다.

## 7. 남은 위험과 넘기는 것

- `main.ts`가 `createInvSignals`를 잇는 한 줄은 단위 시험이 보지 못한다. 배포 뒤 확인(운영 확인 표)이 본다.
- **따로 정할 일(이 묶음에서 고치지 않는다)**: 본문이 JSON `null`이면 `accountIdsOf`가 `null`의 칸을 읽다 오류를 던져 묶음 전체가 실패하고, 실행기가 같은 묶음을 되풀이해 그 파티션이 멈출 수 있다(코드를 읽어 찾았고 돌려 보지는 않았다). 이 토픽에는 수집기만 쓰므로 급하지 않다. 고친다면 `worker.ts`의 `decode`에서 객체가 아닌 본문을 `DESERIALIZE`로 거절하면 된다.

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
| plan | unknown-fields-plan | claude-opus-5-5 | 2026-12-14T10:42+09:00 | 2026-12-14T10:50+09:00 |
