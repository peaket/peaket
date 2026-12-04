# F-04-20-entry 계획 — QueueEntryRecord A-T26 ④ 계약 판 시험 보강 (OPS-190, 시험만 기능)

- **무엇**: 기능 행 F-04-20의 OPS-190 몫이다. 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다. 같은 행의 `QueueAggregate` 몫은 이미 `services/queue-svc/test/queue-aggregate.test.ts`의 `A-T26 ④` 시험이 있어 건드리지 않는다.
- **등급·종류**: B등급. **시험만 기능**(`Batch-Kind: test-only`, `docs/architecture.md` §8.6 '시험만 기능'): 계획·시험·리뷰·검증 커밋이 있고 구현 커밋은 없다. 제품 코드는 바꾸지 않는다.
- **원천**: BUILD_ORDER `- [ ] OPS-190` 꼬리 '목표 안 남은 것(ADR-0418)' T1 — `QueueEntryRecord`의 A-T26 ④ 시험 보강. 같은 꼬리의 '판단 남음(ADR-0418 결정 7, 소유자 확인 전)'은 하지 않으므로 이 줄은 체크하지 않고 꼬리의 T1만 지운다(기록 담당 몫).

## 1. 정본 근거

| 무엇 | 정본 | 이 계획이 쓰는 부분 |
| --- | --- | --- |
| 판정 기준 | `docs/features/analytics.md` 시험 표 A-T26(L638) | ④ `telemetry.queue` `QueueEntryRecord`(끝난 사유마다)·`QueueAggregate`가 '공통 판정 넷'을 만족하고, 같은 대기표의 끝 기록을 다시 만들면 `eventKey`가 같다. 공통 판정: 앞 다섯 바이트가 매직 0과 설정(`schema-ids`)의 그 주제 ID, 필수 칸이 모두 있고 `x-present-when`이 맞는 칸은 값이 있음, 열거에 `UNRECOGNIZED` 없음, 계약에 없는 칸의 값이 바이트에 없음 |
| 계획 약속 | `docs/review/plans/OPS-190.md` §5 'OPS-190 ⑦' | `QueueEntryRecord` Avro가 A-T26 ④ 공통 판정을 만족한다(단위·계약). 그 계획 §7은 '실제 Avro 코덱 시험이 ADMITTED와 여섯 종료 사유를 계약 판 바이트로 만든다'고 적었으나 지금 시험(`OPS-190 ⑤`)은 첫 바이트(0)와 길이(>5)만 본다 |
| 계약 | `docs/api/avro/peaket/telemetry/QueueEntryRecord.avsc`(asyncapi `telemetry.queue`), 생성물 `@peaket/contracts/avro` | 필드 15개(`eventKey`·`verifyRoute`·`removeReason` 등), 열거 `QueueEntryRecordEntryMode`·`RemoveReason`·`VerifyRoute`는 `UNRECOGNIZED`를 기본으로 가진다 |
| 종료 사유 | ADR-0398 | 일곱: `ADMITTED`(입장 확정, `removeReason`이 null)와 `LEFT`·`NO_CONFIRM`·`BLOCKED`·`DUPLICATE`·`SALE_END`·`SOLD_OUT` |

## 2. 지금 코드와 도우미

- 만드는 곳: `services/queue-svc/src/modules/entry-record/domain/queue-entry-record.ts`의 `queueEntryRecordOf(meta, end)`(`eventKey`는 `queueEntryId`). 주제 `telemetry.queue`, 레코드 `peaket.telemetry.QueueEntryRecord`, 스키마 ID 이름 `telemetry.queue-peaket.telemetry.QueueEntryRecord`(`${TELEMETRY_QUEUE_TOPIC}-${record}`).
- 인코더: `createAvroEncoder({ schemaIds: localSchemaIds, schemas: avroSchemas, produces: [...] })`(`@peaket/platform/avro`, `@peaket/contracts/avro`). 기존 `queue-entry-record.test.ts` `OPS-190 ⑤`와 `queue-aggregate.test.ts`가 이미 쓴다.
- 풀기 도우미: `packages/platform/test/produced-avro.ts`의 `decodeProduced(bytes, record)`(머리 5바이트 검사, 계약 판 `.avsc`로 푸는 avsc, 필수 칸·`x-present-when`·`UNRECOGNIZED` 위반 목록 `violations`)와 `countUtf8(bytes, text)`. purchase-svc 시험이 `../../../packages/platform/test/produced-avro.js` 상대 경로로 읽는 것과 같게 queue-svc 시험도 읽는다(avsc는 platform에만 의존 선언이 있다; queue-svc의 tsconfig는 `test`를 포함한다). 쓰기 불편하면 `queue-aggregate.test.ts`처럼 `createAvroReader`(`@peaket/platform/stream-worker`)로 풀되 그때는 `unrecognized`가 비었는지와 필수 칸 단언을 시험이 직접 한다.
- 시험 위치: 기존 `services/queue-svc/test/queue-entry-record.test.ts`에 `describe`를 더한다(`meta`·인코더 설정을 이미 가진다). 새 파일은 만들지 않는다.

## 3. 시험 목록

모두 단위(Docker 없음). 일곱 종료 사유는 `ADMITTED`(`reason: null`, `admissionJti`·`firstEtaSec`·`turnAtMs` 채움)와 여섯 사유(`removedAt` 채움)를 사유 표 하나로 돌려 빈 목록이 통과로 새지 않게 사유 수 7을 먼저 단언한다.

| 시험 이름 | 단언 |
| --- | --- |
| `A-T26 ④ QueueEntryRecord는 일곱 종료 사유마다 공통 판정을 만족한다(OPS-190 ⑦)` | 사유마다 인코더로 만든 바이트의 앞 다섯 바이트가 `[0,0,0,0,id]`이고 `id`가 `localSchemaIds['telemetry.queue-peaket.telemetry.QueueEntryRecord']`와 같다. `decodeProduced`가 던지지 않고 `violations`가 `[]`(필수 칸·`UNRECOGNIZED` 없음). 푼 값에 `removeReason`·`verifyRoute`·`entryMode`가 계약 열거 값이고 `UNRECOGNIZED`가 아니다 |
| `OPS-190 ⑦ 푼 값이 계약 판과 같다` | 일곱 사유마다 푼 값이 `queueEntryRecordOf`의 입력과 맞는다. 시각 칸(`enteredAt`·`turnAt`·`admittedAt`·`removedAt`)은 밀리초 수, 값이 없는 칸은 null. `ADMITTED`면 `admittedAt`=끝 시각·`admissionJti`·`firstEtaSec`가 차고 `removedAt`·`removeReason`은 null, 여섯 사유면 `removedAt`=끝 시각·`removeReason`=그 사유·`admittedAt`·`admissionJti`·`firstEtaSec`는 null. 번호가 있는 대기와 번호 없는 로비(`number` null, `entryMode` `LOBBY`)를 각각 한 번. `verifyRoute` 다섯 가운데 계약에 든 값(DIRECT·CHALLENGE_PASSED·CHALLENGE_FAILED·BLOCKED)을 사유와 섞어 한 번씩 본다 |
| `A-T26 ④ QueueEntryRecord 바이트에는 계약에 없는 칸의 값이 없다` | 계약 밖 값 `tokenHash`(`meta.tokenHash`의 64글자)·`verificationRequired`를 단서로, 바이트 안에 `tokenHash` 글이 0번 나온다(`countUtf8`). 짝 통과: 계약 안 값(`pid`·`queueEntryId`·`eventId`)은 각 1번 나온다. 입력에 계약 밖 칸을 직접 얹은 레코드(`as unknown as`)로 인코더가 그 칸을 바이트에 싣지 않는 것도 한 번 본다 |
| `A-T26 ④ 같은 대기표의 끝 기록을 다시 만들면 eventKey와 바이트가 같다` | 같은 `meta`·같은 끝으로 두 번 만든 바이트가 같고 `eventKey`는 `queueEntryId`(UUID 버전 8 꼴)이며 일곱 사유 모두 같은 `eventKey`를 갖는다(같은 대기표는 어느 사유로 끝나도 하나) |

기존 `OPS-190 ⑤`는 그대로 둔다(고치지 않고 이 `describe`가 더 센 단언을 더한다). 시험 이름에 `A-T26 ④`(장부)와 `OPS-190 ⑦`(계획 약속)를 모두 담는다.

## 4. 지금 코드로 통과하는가

통과할 것으로 본다. 근거: 계약 필드가 `queueEntryRecordOf` 반환 칸과 같고(15칸), 기존 `OPS-190 ⑤`가 일곱 레코드를 이미 인코딩에 성공하며, `QueueAggregate`의 같은 시험이 같은 도우미 구성으로 통과한다. 그래서 **시험만 기능**이다. 시험 담당이 시험을 쓰다 인코더가 계약 밖 칸을 싣거나 풀린 값이 어긋나는 결함을 발견하면 구현을 하지 말고 감독에게 보고한다(그러면 이 묶음이 코드 기능으로 바뀌고 구현 몫은 `queue-entry-record.ts`·`queue-aggregate-wiring.ts`다. queue-svc는 손대도 되는 곳이다).

## 5. 장부 notes 처리

`docs/review/ledger-notes.md`의 `## F-04-2에서 뗀 몫(2026-11-23)` 절(머리 문장과 A-T26 ④ '다른 단계' 행 하나뿐인 절)을 **이 plan 커밋에서 지운다.** 까닭: A-T26 ④는 이미 `queue-aggregate.test.ts`의 `A-T26 ④` 시험이 있어 장부가 시험 이름을 '자동 시험'으로 센다(notes가 시험보다 앞서 '다른 단계'로 막고 있었다). 지운 뒤 `node tools/ci/ledger.mjs --batch F-04-20 --require`가 '자동 시험 1, 다른 단계 0'으로 통과함을 확인했다. 지워서 빈칸이 생기지 않는다(시험 이름이 이미 있다). 단, 이 시험의 `QueueEntryRecord` 몫은 이 묶음의 새 시험 전까지 보강이 약하다는 점은 이 계획이 맡는다. `docs/review/ledger/README.md`의 '다시 볼 notes' 표 A-T26 ④ 줄은 생성물이라 기록 담당이 ledger 생성기로 갱신한다.

## 6. 실행·게이트

```bash
pnpm --filter @peaket/queue-svc test test/queue-entry-record.test.ts   # 지금 5/5(보강 뒤 더해진 수)
pnpm exec turbo run typecheck --filter=@peaket/queue-svc
pnpm --filter @peaket/queue-svc test                                     # queue 단위 전체
node tools/ci/ledger.mjs --batch F-04-20 --require
python -X utf8 tools/doc-check/check_all.py                              # 오류 0
node tools/ci/roles-check.mjs                                            # 시험만 기능 구성
```

시험 담당은 '## 실패 확인'에, 시험이 정말 계약을 보는지 보이도록 **임시로** (예) 시험 안 인코더 입력의 `removeReason`을 계약에 없는 글로 바꾸거나 `queueEntryRecordOf` 결과에 `tokenHash`를 얹었을 때 해당 시험이 실패함을 한 번 확인하고 되돌린다(커밋하지 않는다).

## 실패 확인

### 2026-12-05 웨이브 2 시험 담당

- 기준 트리(제품 코드 그대로): `pnpm --filter @peaket/queue-svc test test/queue-entry-record.test.ts` 9/9 통과(기존 5 + 새 4). queue-svc typecheck 통과, queue-svc 단위 전체 55개 파일 747/747 통과, `node tools/ci/ledger.mjs --batch F-04-20 --require` 통과(자동 시험 1, 미검증 0, 다른 단계 0). 진짜 결함은 나오지 않았다(제품 코드 변경 없음).
- eslint: 뿌리 설정이 `services/*/test`를 대상으로 두지 않아 'File ignored' 경고만 나온다(오류 0).
- 임시 결함(제품 코드 `queue-entry-record.ts`를 바꿔 돌리고 `git checkout --`로 되돌림, 커밋 없음, `git status`로 시험 파일 말고는 깨끗함 확인):
  - ① `removeReason`에 계약에 없는 `WINDOW_END`(SALE_END일 때): 새 시험 넷 모두 실패(인코더가 계약 열거 밖 값을 거부한다). 기존 ④⑤도 실패.
  - ② 레코드에 계약 밖 칸 `tokenHash` 얹기: 새 '푼 값이 계약 판과 같다'(OPS-190 ⑦)가 실패. 인코더가 계약 밖 칸을 바이트에 싣지 않으므로 '계약에 없는 칸의 값이 없다' 시험은 통과한다. 그 시험이 인코더 방어를 직접 보여 주는 쪽이다(입력에 계약 밖 칸을 얹어도 바이트에 0번).
  - ③ `eventKey`를 사유마다 다르게: '같은 대기표 … eventKey와 바이트가 같다'와 '푼 값이 계약 판과 같다'가 실패.

## 리뷰

### 2026-12-05 시험 리뷰

본 것: 시험 커밋 8db10c4de, 정본 A-T26 ④(`docs/features/analytics.md` L638), 계약 `QueueEntryRecord.avsc`, ADR-0398, OPS-190 계획 §5 ⑦, 비교 기준 `queue-aggregate.test.ts`. 돌린 것: `pnpm --filter @peaket/queue-svc test test/queue-entry-record.test.ts` 9/9 통과, `node tools/ci/ledger.mjs --batch F-04-20 --require` 통과(자동 시험 1, 미검증 0).

확인한 것(문제 없음):
- 판정 기준 대조: 앞 다섯 바이트(매직 0과 `localSchemaIds`의 ID)·필수 칸·`x-present-when`·`UNRECOGNIZED` 없음(`violations` 빈 목록)·계약 밖 값 없음·같은 대기표 `eventKey` 같음이 정본 문구와 하나씩 맞고, 시험 이름만 단 것은 없다. `OPS-190 ⑦`은 계획 §5가 약속한 '일곱 사유 계약 판 바이트'를 실제로 채운다(기존 ⑤의 첫 바이트·길이 검사보다 세다).
- 일곱 사유: ADMITTED + LEFT·NO_CONFIRM·BLOCKED·DUPLICATE·SALE_END·SOLD_OUT. ADR-0398·계약 `removeReason` 열거(UNRECOGNIZED 뺀 여섯)와 같고 빠짐·덧붙음 없다. 개수 7과 이름 중복 없음을 먼저 단언해 빈 목록 통과가 막힌다.
- 풀기 도우미 `packages/platform/test/produced-avro.ts`는 `@peaket/contracts/avro`(docs/api/avro 원본의 생성물)와 avsc로 풀고 제품 인코더를 거치지 않는다. 시험이 스스로 만든 스키마가 아니어서 순환이 아니다.
- 바이트 검색: 짝 통과(pid·eventId 각 1번, 입력에 얹은 `c`*64 칸은 1번)가 있어 '값을 못 세서 0'이 되는 거짓 통과를 막는다. 모두 64글자·고유 값이라 우연히 겹쳐 거짓 실패할 일이 없다.
- 상대 경로 가져오기(`../../../packages/platform/test/produced-avro.js`): purchase-svc·trust-svc 시험 여섯 파일이 이미 같은 방식을 쓰고 avsc 의존 선언은 platform에만 있다. 시험 파일이라 빌드 산출물에는 안 들어가고 queue-svc 단위 시험·typecheck가 통과한다. 다만 CLAUDE.md '의존 선언 밖 상대 경로' 목록에는 purchase-svc의 payment-svc·pg-simulator 원본만 적혀 있고 이 평범한 도우미 가져오기는 없다(RV-01).
- 안티패턴: 내부 업무 로직 모킹 없음(제품 `queueEntryRecordOf`·인코더 그대로), 고정 대기·건너뛰기·시각 의존 없음(고정 시각), 사유마다 `c.name` 메시지로 어느 사유가 실패했는지 드러난다.

| ID | 심각도 | 곳 | 문제 | 고칠 법 |
| --- | --- | --- | --- | --- |
| RV-01 | 낮음 | CLAUDE.md '의존 선언 밖 상대 경로' 목록 | queue-svc(와 이미 있는 purchase-svc·trust-svc)의 시험이 `packages/platform/test/produced-avro`를 상대 경로로 읽는데 목록에 없다. platform 시험 도우미를 바꾸면 가져오는 서비스 시험이 깨지는데 `--affected`가 못 잡을 수 있다. | 시험 고정은 막지 않는다. 기록 담당이 목록에 '서비스 시험이 `packages/platform/test/produced-avro`를 읽는다(purchase·trust·queue)'를 더할지 소유자 결정으로 올린다(이 묶음 시험은 고치지 않는다). |
| RV-02 | 낮음 | `queue-entry-record.test.ts` '바이트에는 계약에 없는 칸의 값이 없다' 앞 반복문 | 반복문의 `countUtf8(bytes, c.meta.tokenHash)`는 `queueEntryRecordOf`가 `tokenHash`를 레코드에 넣지 않는 한 늘 0이고, 설령 넣어도 인코더가 계약 밖 칸을 버려 0이다. 그래서 이 단언은 제품 코드의 누출을 못 잡는다(시험 담당 실패 확인 ②에서도 이 시험은 통과하고 '푼 값이 계약 판과 같다'가 잡았다). 얹은 `verificationRequired`는 바이트에서 확인하지 않는다. | 낮음이라 고정을 막지 않는다. 누출 방어는 `OPS-190 ⑦`의 `toEqual({...input})`과 뒤쪽 '얹은 칸을 인코더가 버린다' 단언이 맡고 있어 합쳐 보면 충분하다. 다음에 손볼 때 이름·주석에 '인코더가 계약 밖 칸을 안 싣는다'를 시험하는 것이라고 밝히고 `verificationRequired`도 칸 이름 부재로 본다. |
| RV-03 | 낮음 | 같은 시험 파일 'eventKey와 바이트가 같다'의 마지막 단언 | 일곱 사례가 모두 같은 `meta.queueEntryId`를 쓰므로 `cases.filter(queueEntryId === meta.queueEntryId)`는 전체와 같아 `Set` 단언이 앞 반복문의 되풀이다. 같은 입력으로 두 번 만든 바이트 비교는 순수 함수라 사실상 항상 참이다. | 낮음이라 고정을 막지 않는다. 정본 ④의 '다시 만들면 eventKey가 같다'는 앞 단언(UUID 버전 8 꼴·사유마다 같은 `eventKey`)이 이미 보인다. |

판정: 통과 — 시험 고정(지적은 모두 낮음 RV-01~03이고 고정을 막지 않는다)

## 검증

### 2026-12-05 검증

HEAD b93fb8233에서 직접 돌렸다.

- `pnpm --filter @peaket/queue-svc test test/queue-entry-record.test.ts test/queue-aggregate.test.ts`: 파일 2개 통과, 14/14 통과(실패 0).
- `pnpm exec turbo run typecheck --filter=@peaket/queue-svc`: 7/7 작업 성공(전부 캐시 적중, 입력 변화 없음).
- `node tools/ci/ledger.mjs --batch F-04-20 --require`: 'A-T26 ④' 항목 1개, 자동 시험 1, 미검증 0, 다른 단계 0, 등급 B 1. 장부 확인 통과.
- `node tools/ci/ledger.mjs --check`: 종료 코드 0. 다만 notes 절을 지운 상태라 생성물 `docs/review/ledger/README.md`와 `docs/review/ledger/analytics.md`가 '다시 쓴다'로 나온다(생성물이 지금 장부와 다름). 다시 쓰기는 기록 담당 몫이라 여기서는 쓰지 않았다. 그 밖에 authz-matrix·verification의 기존 경고만 있다.
- 리뷰 절 RV-01~03(낮음)은 감독 결정으로 이번에 고치지 않고 남긴다(RV-01은 CLAUDE.md 목록 문제라 감독이 보고한다).

판정: 통과

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | claude-w2ledger-plan | claude-sonnet-5-5 | 2026-12-05T06:35+09:00 | 2026-12-05T06:50+09:00 |
| test | claude-w2ledger-test | claude-sonnet-5-5 | 2026-12-05T06:40+09:00 | 2026-12-05T06:48+09:00 |
| review | claude-w2ledger-review | claude-sonnet-5-5 | 2026-12-05T06:47+09:00 | 2026-12-05T06:48+09:00 |
| verify | claude-w2ledger-verify | claude-sonnet-5-5 | 2026-12-05T06:48+09:00 | 2026-12-05T06:50+09:00 |
