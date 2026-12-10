# 작업 계획: CIFIX-f025-deadlock-2026-12-07(f025 정비 바퀴 Outbox 트리거 DDL 교착)

- **무엇**: PR #116 `node / node`가 `services/ops-svc/test-int/f025-apply-check.int.test.ts` ④에서 `error: deadlock detected`로 깨진 까닭을 재현·진단하고, 가장 작은 고침 순서를 적은 작업 목록이다(docs/architecture.md §8.6의 4). 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다.
- **바탕**: 작업 폴더 `D:/ticketpass-opencode-CIFIX-f025`, 가지 `bugfix/CIFIX-f025-deadlock-2026-12-07`, 기준 `origin/develop` `485e226e3`. CI 근거는 PR #116의 `node / node`(ops-svc 통합 379 통과·1 실패, `test-int/f025-apply-check.int.test.ts:700`). 원인은 이 계획 담당이 Docker/PostgreSQL 창에서 가렸다.
- **묶음**: 이 파일 이름이 ID. **시험만 고치는 묶음**이다(§8.6 '시험만 기능', 계획 커밋 `Batch-Kind: test-only`). 제품 코드·마이그레이션·정본은 바꾸지 않는다.
- **손대지 않는 곳**: `services/ops-svc/src`, `packages/platform/src`, `services/*/migrations`, `docs/api/`, 남의 미완 변경.

## 계획

### 1. 목표와 비목표

- **목표**: f025 ②③④가 Outbox INSERT 실패 트리거를 걸고 거두는 동안, 실제 릴레이(`startOpsRelay`)가 같은 Outbox를 청구·발행하고 있어도 `deadlock detected`(40P01)가 나지 않게 한다. CI `node / node`의 f025 ④ 실패를 없앤다.
- **비목표**: ① 릴레이의 청구 트랜잭션 모양(부모·파티션 `ROW SHARE`를 Kafka 발행 동안 쥐는 것)을 바꾸지 않는다. ② f025 ②③④의 단언(상태·사건·감사·적용 확인 행·Outbox가 남지 않는다)을 바꾸지 않는다. ③ 교착을 재시도로 덮지 않는다(잠금 차례 결함을 가린다). ④ kind·k6·AWS는 건드리지 않는다.

### 2. 재현과 관측

모두 이 PC의 Docker/PostgreSQL 18.6에서 돌렸다. 시험은 실제 `postgres:18-alpine`·`apache/kafka:3.9.2` 컨테이너를 쓴다(시험 하네스 그대로).

| 무엇 | 어떻게 | 결과 |
| --- | --- | --- |
| CI | PR #116 `node / node` | f025 ④, `test-int/f025-apply-check.int.test.ts:700`(`healOutbox()`), `error: deadlock detected`. ops-svc 통합 379 통과·1 실패 |
| 전체 파일 1차 | `test:integration test-int/f025-apply-check.int.test.ts` ×10 | **2/10 실행 실패**. 둘 다 ③의 `healOutbox()`(657줄, `post(...).finally(healOutbox)`). ④는 트리거가 남아 `issue`가 `FAILED`가 되어 이어서 실패(연쇄) |
| 전체 파일 2차 | 같은 명령 ×10 | 0/10 실패. 합계 **2/20 실행(10%)** |
| 겨냥한 스트레스 | 릴레이가 사는 동안 `failOutbox()`·`healOutbox()`를 15ms 간격으로 40번, Outbox에 5ms마다 행을 넣어 릴레이를 바쁘게 함 | 현재 코드 **1/1 실행에서 교착**(첫 `healOutbox()`) |
| 고침 적용 뒤 | 같은 스트레스 ×3(120번의 DDL) | **0/3 실행 교착** |
| 고침 적용 뒤 | 전체 파일 ×3 | **0/3 실행 실패** |

### 3. 원인

**제품 쪽(정상 동작)**: `packages/platform/src/outbox-relay.ts`의 `relayOnce`는 한 트랜잭션에서 `select id, seq, topic, msg_key, payload, headers from "outbox" where sent_at is null order by "outbox".seq limit $1 for update`로 보내지 않은 행을 최대 500개 잡는다. 이 문장은 부모 `outbox`와 **모든 일 파티션에 `ROW SHARE`**, 잡은 행에 행 잠금을 건다. 그 잠금을 쥔 채 Kafka로 보내고, 같은 트랜잭션에서 `update outbox set sent_at = ...`를 한다(130줄 주석: `SKIP LOCKED` 없이 앞 트랜잭션이 끝나기를 기다렸다가 조건을 다시 본다). 발행 중 잠금을 쥐는 것은 다른 릴레이의 이중 발행을 막는 의도된 동작이다.

**시험 쪽(원인)**: `f025-apply-check.int.test.ts`의 `failOutbox()`/`healOutbox()`가 **릴레이가 도는 동안** 부모 `outbox`에 `CREATE TRIGGER`/`DROP TRIGGER`를 한다. PostgreSQL은 파티션 부모의 행 트리거를 파티션마다 복제하므로, 이 DDL은 파티션을 하나씩 `ACCESS EXCLUSIVE`로 잠근다. DDL이 파티션을 도는 차례(트리거 복제본/카탈로그 차례, 관측: `outbox_p20261208` → `outbox_p20261207`)와 릴레이 청구 문장이 파티션을 잠그는 차례(실행기 차례, 관측: `20261207` → `20261208`)가 달라, 두 트랜잭션이 서로의 파티션을 쥔 채 기다리는 고리가 만들어진다.

실제 서버 로그(스트레스 실행, PostgreSQL 18.6):

```text
ERROR:  deadlock detected
DETAIL:  Process 75 waits for AccessExclusiveLock on relation 18077 of database 16384; blocked by process 77.
         Process 77 waits for RowShareLock on relation 18093 of database 16384; blocked by process 75.
         Process 75: DROP TRIGGER IF EXISTS f025_fail_outbox ON outbox
         Process 77: select id::text as id, seq::text as seq, topic, msg_key, payload, headers
                     from "outbox" where sent_at is null order by "outbox".seq limit $1 for update
```

같은 컨테이너의 `pg_class`에서 `18077 = outbox_p20261207`, `18093 = outbox_p20261208`이다. DDL은 08을 쥐고 07을 기다리는데, 릴레이는 07을 쥐고 08을 기다린다. 정확히 잠금 차례가 뒤집힌 고리다.

잠금을 따로 재 보면(두 세션 + 관측 세션):
- `DROP TRIGGER IF EXISTS ... ON outbox`는 부모에는 `AccessShareLock`만, 파티션마다 `AccessExclusiveLock`을 하나씩 잡는다. 그래서 릴레이가 부모에 쥔 `ROW SHARE`와는 부딪히지 않고 파티션에서만 부딪힌다.
- 릴레이는 부모와 모든 파티션에 `ROW SHARE`를 쥔다.
- 트리거 DDL은 파티션이 2개 이상이면 언제든 이 고리를 만들 수 있다. f025의 `beforeAll`은 `ensureOutboxPartitions`를 실제 시계와 가짜 시계로 두 번 불러 파티션이 16개다(`2026-11-26`~`12-03`, `2026-12-07`~`12-14`). 파티션이 많을수록 DDL이 파티션 사이를 도는 창이 넓어 재현율이 올라간다.

**아닌 것(배제)**:
- **시험 격리 문제가 아니다**: 실행마다 새 컨테이너이고, 실패는 남은 행·트리거를 읽는 단언이 아니라 DDL 문장 자체에서 난다. 트리거가 남는 것은 실패의 *결과*다(③의 `finally`가 교착으로 끝나 트리거가 남고, ④의 `issue`가 그 트리거에 막혀 `FAILED`가 된다).
- **제품 트랜잭션의 잠금 차례 결함이 아니다**: 명령·Outbox 쓰기 경로는 트리거 예외에서 트랜잭션 전체를 되돌린다(②가 그것을 본다). 제품이 실제로 돌리는 Outbox 파티션 DDL은 `ATTACH PARTITION`(부모 `SHARE UPDATE EXCLUSIVE`)과 `DETACH PARTITION ... CONCURRENTLY`(부모 `SHARE UPDATE EXCLUSIVE`)라 파티션 전체를 `ACCESS EXCLUSIVE`로 도는 이 모양이 아니다(`packages/platform/src/outbox.ts` 113~181줄).
- **제품 코드가 트리거 DDL을 하지 않는다**: `CREATE/DROP TRIGGER ... ON outbox`는 이 시험의 장치다. 같은 장치를 쓰는 `settings-outbox-relay.int.test.ts`는 릴레이를 DDL 뒤에 띄워 겹치지 않는다.

**결론: 시험만 고치는 문제다.** 제품 릴레이의 잠금은 의도된 것이고, 시험이 릴레이가 사는 동안 부모 전역 DDL을 겹쳐 돌린 것이 원인이다.

### 4. 고칠 쪽(시험만)

작은 고침 하나다. `failOutbox()`/`healOutbox()`를 한 트랜잭션으로 묶고, DDL 전에 **부모 표를 먼저 잠근다**:

```sql
BEGIN;
LOCK TABLE outbox IN ACCESS EXCLUSIVE MODE;
-- CREATE OR REPLACE FUNCTION ... / CREATE TRIGGER ... / DROP TRIGGER ...
COMMIT;
```

이유(측정):
- 릴레이의 청구 트랜잭션은 부모 `outbox`에 `ROW SHARE`를 먼저 잡는다. `LOCK TABLE ... ACCESS EXCLUSIVE`는 그 잠금과 부딪혀 **부모에서 기다린다**(관측: 기다리는 잠금이 `outbox`, `AccessExclusiveLock`, `granted=false`). 새 릴레이 트랜잭션도 부모에서 줄을 선다.
- 부모 잠금을 얻은 뒤에는 그 트랜잭션이 파티션 전체에 `ACCESS EXCLUSIVE`를 함께 쥔다(관측: `outbox`, `outbox_p20261126`, `outbox_p20261127`, `outbox_p20261207`, `outbox_p20261208` 모두 `AccessExclusiveLock`). 그동안 릴레이 청구 트랜잭션은 시작할 수 없으므로 파티션 잠금 차례가 엇갈릴 수 없다.
- 명령 접수(Outbox INSERT)도 같은 부모 잠금에서 잠깐 기다릴 뿐, 서로를 기다리는 고리는 만들지 않는다.

**파일**: `services/ops-svc/test-int/f025-apply-check.int.test.ts`의 두 지역 함수를 `services/ops-svc/test-int/outbox-trigger.ts`로 옮기고, 그 안에 `outboxDdl(admin, statements)`를 둔다. f025와 새 잠금 시험(CIFIXF025 ①·②)이 같은 구현을 쓴다. 트리거 이름·함수 이름은 인자로 받아 다른 시험이 재사용할 수 있게 한다.

**대안(고침이 다시 깨질 때만)**: `beforeAll`에서 릴레이를 띄우기 전에 `test_hooks.fail_outbox` 트리거를 한 번 만들고, 표식 행을 `INSERT`/`DELETE`로 토글한다(`payment-svc/test-int/settlement-flow.int.test.ts`의 `test_hooks.fail_outbox_key` 꼴). DDL을 시험 본문에서 없애므로 이 교착이 원천적으로 사라진다. 지금은 고침이 더 작아 1안을 쓴다.

**하지 말 것**: 40P01을 잡아 다시 시도하는 루프. 잠금 차례 결함을 가리고, CI에서 다른 교착을 숨긴다.

### 5. 시험 목록(시험 먼저, ADR-0372)

새 시험 이름은 `CIFIXF025 <번호> ...` 꼴로 단다. `peaket-test-antipatterns`를 먼저 읽는다.

| ID | 시험 이름·파일 | 담당 | 기준 트리(고침 전)에서 기대 결과 |
| --- | --- | --- | --- |
| CIFIXF025 ① | `CIFIXF025 ① Outbox 트리거 거두기는 릴레이 청구 트랜잭션이 쥔 부모 표 잠금 뒤에 시작한다` — `services/ops-svc/test-int/outbox-trigger.int.test.ts`. PostgreSQL만 띄우고 `migrateOps`·`ensureOutboxPartitions` 뒤 보내지 않은 행 하나를 둔다. 트리거를 먼저 걸고, 실제 `OutboxRelay.relayOnce`가 발행 중(부모·모든 파티션 `ROW SHARE`+`FOR UPDATE`)일 때 `healOutbox(admin)`을 부른다. 관측 세션으로 `pg_locks`를 폴링해 **DDL이 기다리는 첫 잠금이 부모 `outbox`의 `AccessExclusiveLock`**인지 본다(파티션이면 실패). 발행을 풀고 DDL이 끝난 뒤 트리거가 없어졌는지 본다 | 시험 | 실패(옛 헬퍼의 `DROP TRIGGER`는 파티션 `outbox_p...`에서 기다린다) |
| CIFIXF025 ② | `CIFIXF025 ② 릴레이 청구와 트리거 거두기를 동시에 10번 해도 40P01이 없다` — 같은 파일. 매 묶음 보내지 않은 행 하나를 넣고 트리거를 건 뒤, 실제 `relayOnce`와 `healOutbox`를 같은 때 시작한다(발행 게이트로 10ms 겹침). 10묶음 동안 `deadlock detected`가 없고 매번 트리거가 거둬졌는지 본다 | 시험 | 실패(옛 헬퍼에서 `묶음 1: deadlock detected`) |
| 회귀 | 기존 `[ASVS v5.0.0-2.3.3] ②③④`(f025 파일) — 트리거 걸기·거두기가 릴레이와 겹쳐도 10개 시험이 모두 통과해야 한다 | 시험(확인) | 고침 전 2/20 실행이 ③에서 교착. 고침 뒤 5회 연속 10/10 |

①은 "교착이 안 난다"를 시간으로 재지 않고 **잠금 대상(부모 대 파티션)**으로 단언해 결정적으로 만든다. ②는 실제 `40P01`을 10번 겹쳐 보는 확률적 확인이다.

### 6. 실패 확인

기준 트리 `485e226e3`과 고침 전 헬퍼에서 돌린 결과다.

| 무엇 | 명령 | 결과 | 까닭 |
| --- | --- | --- | --- |
| CI | PR #116 `node / node` | 실패 1(379 통과) | f025 ④ `healOutbox()` 700줄, `deadlock detected` |
| 전체 파일 ×10 | `pnpm --filter @peaket/ops-svc test:integration test-int/f025-apply-check.int.test.ts` | 2 실행 실패 | 둘 다 ③ 657줄 `healOutbox()`. 트리거가 남아 ④가 `FAILED`로 연쇄 |
| 전체 파일 ×10(2차) | 같은 명령 | 0 실행 실패 | 재현율이 타이밍에 달림(합계 2/20) |
| 스트레스 | `failOutbox`/`healOutbox` 40회 + Outbox 행 주입 | 1/1 실행 교착 | 서버 로그의 `DROP TRIGGER` 대 릴레이 `SELECT ... FOR UPDATE` 고리(3절) |
| CIFIXF025 ①(고침 전) | `pnpm --filter @peaket/ops-svc test:integration test-int/outbox-trigger.int.test.ts` | 실패(100ms) | `expected { relname: 'outbox_p20261214' } to match { relname: 'outbox' }` — DDL이 부모가 아니라 파티션에서 기다렸다 |
| CIFIXF025 ②(고침 전) | 같은 명령 | 실패(1.1초) | `묶음 1: deadlock detected` — 실제 40P01 |
| 고침 확인 | 같은 스트레스 ×3, 전체 파일 ×3 | 0/3, 0/3 | 부모 잠금이 파티션 DDL을 직렬화 |

### 7. 시험 결과

시험 담당(2026-12-07, 이 PC, PostgreSQL 18.6)이 고침 뒤에 돌린 결과다.

| 무엇 | 명령 | 결과 |
| --- | --- | --- |
| CIFIXF025 ①·② | `pnpm --filter @peaket/ops-svc test:integration test-int/outbox-trigger.int.test.ts` ×10 | 10/10 통과, `deadlock detected` 0 |
| f025 전체 | `pnpm --filter @peaket/ops-svc test:integration test-int/f025-apply-check.int.test.ts` ×5 | 5/5 통과(매회 10/10) |
| typecheck | `pnpm --filter @peaket/ops-svc typecheck` | exit 0 |
| lint | `corepack pnpm lint` | exit 0 |
| doc-check | `python -I -X utf8 tools/doc-check/check_all.py` | 오류 0(기존 경고 13) |

고침은 `services/ops-svc/test-int/outbox-trigger.ts` 하나와 f025의 지역 헬퍼 교체다. 제품 코드·마이그레이션은 바꾸지 않았다. 옛 헬퍼로 되돌리면 ①은 파티션 `outbox_p20261214`에서 기다려 실패하고 ②는 첫 묶음에서 `deadlock detected`로 실패한다(위 6절).

### 8. 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | opencode-cifix-f025-plan | deepseek-v4.1-flash | 2026-12-07T00:50+09:00 | 2026-12-07T01:35+09:00 |
| test | opencode-cifix-f025-test | deepseek-v4.1-flash | 2026-12-07T01:38+09:00 | 2026-12-07T02:15+09:00 |
| review | opencode-cifix-f025-review | deepseek-v4.1-flash | 2026-12-07T02:16+09:00 | 2026-12-07T02:34+09:00 |

시험 리뷰 담당은 새 세션으로 띄우고 이 표에 자기 줄을 더한다.

### 9. 차례

1. **계획**(커밋 완료). `Batch-Kind: test-only` 꼬리말을 더했다.
2. **시험**(커밋 완료). CIFIXF025 ①·②를 먼저 쓰고 옛 헬퍼에서 실패(① 파티션 대기, ② `deadlock detected`)를 확인했다. 이어서 `outbox-trigger.ts`에 부모 `LOCK TABLE` 한 트랜잭션을 넣고 f025의 지역 헬퍼를 그 구현으로 바꿨다. ①·② 10/10, f025 5/5(매회 10/10). **바꾼 파일은 `services/ops-svc/test-int/` 아래뿐이다**(시험만 묶음이므로 구현 커밋이 없다).
3. **시험 리뷰**(다음 세션): ①이 잠금 대상으로 단언하는지, ②가 실제 `relayOnce` 경로를 쓰는지, 헬퍼가 두 시험에서 같은 구현인지, 교착 재시도로 덮지 않았는지 본다. 지적은 시험 담당이 고치고 리뷰 담당이 확인하면 시험을 고정한다.
4. **게이트**(감독): 아래 10절을 돌리고, 합치기 전 `develop` 위로 다시 쌓은 트리에서 f025 전체 파일을 20회 돌린다. CI의 `node / node`가 초록인지 본다.
5. **기록**(감독): 묶음 결과를 기록 커밋에 적고 Docker 잠금을 놓는다.

### 10. 확인 명령(저장소 뿌리에서)

1. `corepack pnpm install --frozen-lockfile`
2. `pnpm exec turbo run build --filter=@peaket/ops-svc^...`
3. `pnpm --filter @peaket/ops-svc test:integration test-int/outbox-trigger.int.test.ts` — 10회
4. `pnpm --filter @peaket/ops-svc test:integration test-int/f025-apply-check.int.test.ts` — 20회, 매회 `deadlock detected`가 없는지 센다
5. `pnpm --filter @peaket/ops-svc typecheck`
6. `corepack pnpm lint`
7. `python -I -X utf8 tools/doc-check/check_all.py`
8. `node tools/ci/roles-check.mjs --base origin/develop --head bugfix/CIFIX-f025-deadlock-2026-12-07`
9. CI `node / node`(draft PR 또는 push 뒤) — f025 ④ 초록, ops-svc 통합 실패 0

Docker가 필요한 3·4번은 `D:/ticketpass-locks/docker` 잠금을 잡고 돌린다. kind·k6·AWS는 쓰지 않는다.

### 11. 잔여 위험

- **같은 모양의 DDL이 또 생길 수 있다**: `outbox` 부모에 파티션 전체를 도는 DDL(`CREATE/DROP TRIGGER`, 부모 `ALTER TABLE ...`의 일부)을 릴레이가 사는 동안 하는 시험은 같은 교착을 만든다. CIFIXF025 ①은 `outbox-trigger.ts` 하나만 지킨다. 새 시험이 이런 DDL을 넣으면 그 헬퍼를 쓰게 하는 것이 규칙이다(계획 파일이 아니라 `outbox-trigger.ts` 주석에 남긴다).
- **운영의 롤링 배포**: 마이그레이션은 PreSync로 새 파드 전에 돌지만, 옛 파드의 릴레이가 살아 있는 동안 부모 전역 DDL을 하는 마이그레이션이 생기면 이론적으로 같은 고리가 가능하다. 지금 마이그레이션에는 그런 문장이 없다. 새 마이그레이션이 `outbox` 부모를 크게 고칠 때는 부모 잠금을 먼저 잡거나 릴레이를 멈추는지 검토 대상으로 남긴다(제품 고침 아님, 관측 항목).
- **`finally`가 원래 오류를 덮는다**: ③의 `post(...).finally(() => healOutbox(admin))`는 `healOutbox`가 던지면 원래 HTTP 오류 대신 그 오류를 보여 준다. 이번처럼 정리 실패가 다음 시험까지 오염시킨다. 고침 뒤에는 재현되지 않지만, 낮은 값으로 `afterAll`에서 `DROP TRIGGER IF EXISTS`를 한 번 더 하는 안전망을 둘 수 있다(이번 묶음에서는 필수 아님).
- **재현율은 환경에 달렸다**: 이 PC에서 2/20(10%)이었고 CI는 1회 실패였다. 파티션 수·Docker 부하·Kafka 응답 시간에 따라 달라진다. 20회 0/20은 강한 증명이 아니라 회귀 감시선이다.
- **제품 영향은 관측되지 않았다**: 실패는 시험 장치의 DDL에서만 났고, 명령·Outbox 쓰기 경로의 원자성(②)은 통과했다. 제품 코드를 바꾸지 않는 이유다.

## 리뷰

시험 리뷰(2026-12-07, `opencode-cifix-f025-review`, deepseek-v4.1-flash). **지적 없음 — 시험 고정(수용).**

- **본 것**: `git show a2c17898c 26e836a7f`(계획·시험 두 커밋의 바뀐 파일과 꼬리말), `services/ops-svc/test-int/outbox-trigger.ts`, 같은 폴더의 `outbox-trigger.int.test.ts`, `f025-apply-check.int.test.ts`의 바뀐 호출부, `packages/platform/src/outbox-relay.ts`의 `relayOnce`(한 트랜잭션에서 부모·모든 파티션 `ROW SHARE`를 잡고 `FOR UPDATE`, Kafka 발행 동안 유지), `docs/architecture.md` §8.6, `peaket-test-antipatterns`. 두 커밋은 계획 문서와 `services/ops-svc/test-int/`의 시험 파일 셋만 바꿨다. 제품 코드·마이그레이션·계약 변경은 없고, `Batch-Kind: test-only`는 계획 커밋에만 있다.
- **원인과 고침**: 릴레이는 부모 `outbox`와 모든 파티션에 `ROW SHARE`를 먼저 잡는다. 고친 헬퍼는 `BEGIN` 뒤 `LOCK TABLE outbox IN ACCESS EXCLUSIVE MODE`로 **부모를 먼저** 기다린다. 부모를 쥔 뒤에야 파티션 `ACCESS EXCLUSIVE`를 잡으므로, 릴레이의 부모+파티션 잠금과 파티션 차례가 엇갈려 고리를 만들 수 없다. 새 릴레이 트랜잭션도 부모에서 줄을 선다. 제품 릴레이의 잠금 모양은 바꾸지 않았고, 40P01을 잡아 다시 시도하는 코드도 없다.
- **옛 헬퍼와의 대조(독립 확인)**: 이 PC의 일회용 PostgreSQL 18 컨테이너에서 릴레이 모양 트랜잭션(`SELECT ... FOR UPDATE`로 부모·파티션 `ROW SHARE`)을 쥔 채 두 DDL을 재 보았다. 옛 헬퍼(`DROP TRIGGER`만)는 파티션 `outbox_p2`의 `AccessExclusiveLock`에서 기다렸고, 새 헬퍼(부모 `LOCK TABLE` 먼저)는 부모 `outbox`의 `AccessExclusiveLock`에서 기다렸다. ①이 단언하는 잠금 대상이 옛 헬퍼에서는 파티션이 된다는 6절의 기록과 같다.
- **시험 품질**: ①은 실제 `OutboxRelay.relayOnce`가 발행 중(발행 게이트)일 때 `healOutbox`를 시작하고, `pg_locks`에서 그 DDL 세션의 **미허가 잠금**이 나타날 때까지 조건으로 기다려 부모 `outbox`·`AccessExclusiveLock`인지 본다. 시간 간격으로 통과를 만들지 않는다. ②도 실제 `relayOnce`와 `healOutbox`를 10번 겹치고, 실패하면 `묶음 N: <PostgreSQL 메시지>`로 그대로 드러낸다. `skip`·`.only`·설정 retry·40P01 재시도는 없다. ②의 10ms는 발행 게이트를 잡아 두는 겹침 장치이고, 합격 판정은 ①의 잠금 대상과 ②의 40P01 부재다.
- **돌린 것**: Docker 잠금(`D:/ticketpass-locks/docker`, owner `opencode-cifix-f025-review`)을 잡고 이 PC(PostgreSQL 18.6 컨테이너)에서 돌렸다. `pnpm --filter @peaket/ops-svc test:integration test-int/outbox-trigger.int.test.ts` **2/2 통과**, `... test-int/f025-apply-check.int.test.ts` **10/10 통과**(매회 `deadlock detected` 0). `pnpm --filter @peaket/ops-svc typecheck` exit 0, `corepack pnpm lint` exit 0, `python -I -X utf8 tools/doc-check/check_all.py` 오류 0(경고 13, 기존), `node tools/ci/roles-check.mjs --base origin/develop --head bugfix/CIFIX-f025-deadlock-2026-12-07`는 이 리뷰 커밋 전에 '리뷰 없음'으로 실패했고 커밋 뒤 같은 명령의 통과를 확인한다.
- **Docker 정리**: 시험이 띄운 PostgreSQL·Kafka 컨테이너와 확인용 컨테이너를 모두 지웠다(잔여 0). 다른 갈래의 컨테이너는 건드리지 않았다. 잠금은 커밋 뒤 놓는다.
- **수용**: 두 시험과 f025 회귀가 원인을 직접 겨냥하고, 재시도로 결함을 덮지 않는다. 지적 없이 시험을 고정하고 게이트(10절)로 넘긴다.
