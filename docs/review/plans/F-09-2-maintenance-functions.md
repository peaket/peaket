# 작업 계획: F-09-2-maintenance-functions — 정비 역할이 함수로 파티션을 붙이고 지운다

- **묶음**: `F-09-2-maintenance-functions`(기능 행 F-09-2, 단계 줄 BAS-060), 등급 B(`Batch-Grade` 꼬리말 없음). 차례는 plan → test → review(시험 리뷰) → impl → 게이트 → 기록이다(docs/architecture.md §8.6, ADR-0372).
- **바탕**: 가지 `feature/F-09-2-maintenance-functions`, 기준 `origin/develop` `f30ca04da`.
- **결정**: 소유자 결정 2026-12-14, `docs/review/plans/F-09-2-t2.md` '감독에게' 4의 (가). 까닭과 견준 방법은 [ADR-0458](../../adr/0458-partition-maintenance-security-definer-functions.md), 함수의 이름·허용 표·날짜 범위·잠금 시간의 정본은 docs/data.md §2 '정비 역할의 파티션 함수'다. 이 계획은 값을 다시 정하지 않는다.
- **말 풀이**: **파티션**은 큰 표를 날짜로 나눈 조각, **부모 표**는 그 조각들을 묶은 표다. **표 주인**은 마이그레이션을 돌리는 DDL 역할이다. **SECURITY DEFINER 함수**는 부른 사람이 아니라 주인의 권한으로 도는 DB 함수다.

## 감독에게

1. **[합치는 차례] ops-svc 0068은 0065~0067을 쓰는 묶음이 먼저 들어간 뒤에 합친다.** 공용 실행기는 적용 기록이 파일 목록의 앞부분과 같아야 한다(`packages/platform/src/migrations.ts` `planMigrations`). 0068이 먼저 적용된 DB에 0065가 들어오면 `OUT_OF_ORDER`로 멈춘다. 나머지 다섯 서비스의 번호도 합치기 직전에 다시 본다.
2. **[추천 적용, 다르게 정하면 §3.5만 뺀다] `seat_hold`의 매일 만들기를 purchase 릴레이에 붙인다.** 정본은 매일 정비 잡이 만든다고 하는데 부르는 코드가 없다. 지금은 새 마이그레이션이 있을 때만 이번 달부터 3개월 앞까지 생겨서, purchase에 마이그레이션이 석 달 넘게 없으면 새 회차의 홀드 원장 쓰기가 실패한다.
3. **[추천 적용] core의 발송 기록 지우기 실패를 드러낸다.** `notification-delivery-purge`는 지우기가 실패해도 결과를 버려 성공으로 남는다. 권한 오류가 나도 경보가 울리지 않는다(§3.4).
4. **[넘김, 이 묶음 밖] 정비 역할로 돌면 실패할 다른 일이 더 있다.** §8의 '넘기는 것'을 본다. 운영 역할 나누기를 끝냈다고 말하려면 이것도 닫아야 한다.

## 1. 지금 길(코드로 확인)

파티션 표는 여덟이다. `scan_event`·`scanner_change`는 정본 목록에 있지만 ticket-svc 마이그레이션이 아직 파티션 표로 만들지 않았다.

| 서비스 | 표(부모를 만든 파일) | 마이그레이션 직후(표 주인) | 매일 만들기(정비 주소) | 정비 시간 지우기(정비 주소) |
| --- | --- | --- | --- | --- |
| core | `outbox`(0001) | `scripts/migrate.mjs` | `src/relay.ts` → `platformMaintenanceTasks` | 같은 곳 |
| core | `notification_delivery`(0046) | 같음 | `src/maintenance-tasks.ts` `notification-delivery-partitions` | `notification-delivery-purge`(실패를 버림) |
| identity | `outbox`(0002) | 같음 | `src/relay.ts` → `platformMaintenanceTasks` | 같은 곳 |
| ops | `outbox`(0024) | 같음 | `src/relay-app.ts` `opsMaintenanceTasks`(Outbox 파티션 일만 골라 씀) | 같은 곳 |
| payment | `outbox`(0000) | 같음 | `src/relay-app.ts`(Outbox 파티션 일만 골라 씀) | 같은 곳 |
| purchase | `outbox`(0003) | 같음 | `src/relay-app.ts` → `platformMaintenanceTasks` | 같은 곳 |
| purchase | `seat_hold`(0000) | 같음 | **없음**(감독에게 2) | 없음(F-01-11-s2가 미룸: 판매 종료 시각이 core DB에 있다) |
| ticket | `outbox`(0023) | 같음 | `src/relay-app.ts`가 정비 일을 넘기지 않아 기본 `platformMaintenanceTasks` | 같은 곳 |

- 실제 문장은 `packages/platform/src/outbox.ts`(`ensureOutboxPartitions`·`dropExpiredOutboxPartitions`)와 `partitions.ts`(`ensureMonthlyPartitions`·`dropMonthlyPartitions`)에 있다. 마이그레이션 직후 훅은 같은 일을 하는 `…OnClient` 둘을 DDL 연결로 부른다.
- 권한: 서비스 여섯 `db/roles.sql`은 정비 역할에 부모 표 `MAINTAIN`만 준다. 붙이기·떼기·지우기와, 지우기 전 `select 1 from <파티션> where sent_at is null`이 모두 42501이다.
- 무대: `tools/local/v1-objects.mjs`·`tools/local/e2e/relay-takeover.e2e.mjs`는 슈퍼유저, `tools/local/demo-objects.mjs`는 표 주인 로그인, 릴레이 통합 시험은 슈퍼유저를 정비 주소로 쓴다. 그래서 결함이 보이지 않았다.

## 2. 기술 제약과 푼 방법

PostgreSQL 18 문서와 소스(`REL_18_STABLE`)를 2026-12-14에 확인했다. 확인하지 못한 것은 [가정]이다. Docker가 꺼져 있어 실제로 돌려 보지는 않았다.

| 물음 | 확인한 것 | 정한 것 |
| --- | --- | --- |
| 함수 안의 `CONCURRENTLY` | 트랜잭션 블록과 함수 안에서 막는다(`utility.c` `T_AlterTableStmt`, ALTER TABLE 문서) | 함수 길은 보통 `DETACH` |
| 보통 `DETACH`의 잠금 | 부모와 그 파티션에 `ACCESS EXCLUSIVE`(`tablecmds.c` `AlterTableGetLockLevel`, `ATExecDetachPartition`). 기다리는 동안 뒤에 온 부모 읽기·쓰기도 줄을 선다 | 함수의 `lock_timeout` 0.3초 [가정]. 부모와 파티션을 따로 기다리므로 가장 길어도 약 0.6초와 검사 시간이다. 핫패스 역할 문장 한도 1초(`deploy/data/peaket-data.yaml`)보다 짧다 |
| `lock_timeout`으로 충분한가 | 잠금마다 따로 잰다. 함수에 단 `SET`은 그 함수가 도는 동안 부른 세션의 값을 덮는다. `statement_timeout`은 함수 안에서 바꿔도 이미 시작한 문장에 듣지 않으므로 역할 기본값 60초에 맡긴다 [가정] | 못 얻으면 55P03으로 전체가 되돌려진다. 정비 실행기가 10분 [가정]마다, 정비 시간 안에 열두 번쯤 다시 한다 |
| 릴레이와 겹침 | 릴레이는 `FOR UPDATE`로 Outbox를 잡은 채 Kafka 확인을 기다린다(`outbox-relay.ts`) | Kafka가 느리면 지우기가 55P03으로 실패하고 다음에 된다. 만들기는 `SHARE UPDATE EXCLUSIVE`라 부딪치지 않는다 |
| 떼기 → 지우기 | 큰 파일을 실제로 지우는 일은 커밋에서 잠금을 푼 뒤에 한다(`xact.c` `smgrDoPendingDeletes`가 잠금 풀기 뒤) | 한 트랜잭션에서 둘 다 한다. 중간에 실패하면 붙어 있는 처음 상태다 |
| 보내지 않은 행 | 검사와 떼기 사이에 행이 들어올 수 있다 | 잠그기 전에 한 번(오래 걸리는 훑기를 잠금 밖에서), 잠근 뒤에 한 번 더 본다 |
| 이미 떨어져 나간 표 | 부모의 파티션 목록에 없어 이름으로 찾아야 한다 | 같은 이름 꼴의 떨어진 표도 같은 검사를 거쳐 지운다. 부모에는 `SHARE UPDATE EXCLUSIVE`만 잡는다 |
| 끊긴 `CONCURRENTLY` | `FINALIZE`는 위 금지 검사에 걸리지 않고 부모에 `SHARE UPDATE EXCLUSIVE`, 파티션에 `ACCESS EXCLUSIVE`를 잡으며 옛 스냅샷을 기다린다 | 함수 안에서 `FINALIZE` → `DROP`. 옛 스냅샷 기다림에도 `lock_timeout`이 듣는다 [가정, F092F ⑧이 본다] |
| 동시 실행 | `SHARE UPDATE EXCLUSIVE`는 자기끼리 부딪친다 | 두 함수 모두 부모를 먼저 잠그고, 잠근 뒤 상태를 다시 읽는다. 진 쪽은 `exists`·`missing`을 받는다. 따로 advisory 잠금을 두지 않는다 |
| 함수 안전 | 문서 'Writing SECURITY DEFINER Functions Safely': `search_path` 끝에 `pg_temp`, 만들기와 `PUBLIC` 거두기를 한 트랜잭션에 | 그대로 따른다. 표는 모두 `public.`을 붙여 부른다 |

## 3. 만들 것

### 3.1 마이그레이션(서비스마다 한 파일)

| 서비스 | 파일 | 저널 |
| --- | --- | --- |
| core | `0081_partition_maintenance_functions.sql` | `_journal.json`에 줄 하나(`when`은 앞 줄보다 크게) |
| identity | `0045_partition_maintenance_functions.sql` | 있음 |
| payment | `0043_partition_maintenance_functions.sql` | 있음 |
| purchase | `0050_partition_maintenance_functions.sql` | 있음 |
| ticket | `0026_partition_maintenance_functions.sql` | 저널 없음 |
| ops | `0068_partition_maintenance_functions.sql` | 저널 없음(감독에게 1) |
| 템플릿 | `packages/platform/template/migrations/0004_partition_maintenance_functions.sql`(`outbox`만) | 없음 |

- 트랜잭션 파일이다(`-- peaket:no-transaction`을 쓰지 않는다). `CREATE FUNCTION` 둘과 `REVOKE ALL ON FUNCTION … FROM PUBLIC` 둘이 들어간다. `GRANT`는 넣지 않는다: identity·payment·purchase·ticket은 정비 역할을 `db/roles.sql`이 나중에 만든다.
- 두 함수: `LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = …`. `STRICT`를 쓰지 않는다(빈 값이 조용히 지나가지 않고 22023이 되게).
- 허용 표는 함수 몸의 `VALUES` 목록 하나다. 일곱 파일의 함수 몸은 주석 `-- 허용 표 시작`과 `-- 허용 표 끝` 사이만 다르고 나머지 글자는 같다(F092F ①이 견준다).

**`public.peaket_partition_attach(p_parent text, p_start date) RETURNS text`**

1. `p_parent`를 허용 표와 글자 그대로 견준다. 없거나 어느 인자든 NULL이면 `22023`.
2. 오늘은 `(now() AT TIME ZONE 'Asia/Seoul')::date`다. 날짜 범위와 '1일만'을 본다. 어긋나면 `22023`.
3. 이름(`outbox_pYYYYMMDD`, `<표>_pYYYYMM`)과 경계를 만든다. 세션의 `TimeZone`·`DateStyle`에 기대지 않게 `to_char`와 `AT TIME ZONE 'Asia/Seoul'`만 쓴다. UUID 경계는 밀리초를 16진수 12자리로 쓰고 0을 스무 자리 붙인 값이고, `uuidLowerBound`와 같아야 한다.
4. `LOCK TABLE ONLY public.<부모> IN SHARE UPDATE EXCLUSIVE MODE`.
5. 같은 이름의 표를 찾는다. 그 부모에 붙어 있으면 `exists`. 보통 표가 아니거나, 주인이 부모와 다르거나, 다른 부모에 붙어 있거나, 떼는 중이면 `55000`.
6. 없으면 `CREATE TABLE … (LIKE … INCLUDING DEFAULTS INCLUDING CONSTRAINTS)`, 그다음 `ATTACH PARTITION … FOR VALUES FROM … TO …`. `created`를 돌려준다. 식별자는 `%I`, 경계는 `%L`로 넣는다.

**`public.peaket_partition_drop(p_parent text, p_start date) RETURNS text`**

1. 위 1·3과 같다. 허용 표에 있어도 지우기를 허락하지 않은 표(`seat_hold`)면 `22023`.
2. 보존 기간(DB 시계)이 지나지 않았으면 `22023`. 검사는 표를 찾기 전에 한다.
3. 표를 찾는다. 없으면 `missing`. 종류·주인·다른 부모 검사는 위 5와 같다(`55000`). 이 검사가 끝나기 전에는 그 표를 읽지 않는다.
4. `outbox`면 `sent_at IS NULL` 행이 있는지 본다. 있으면 `blocked`.
5. 부모를 잠근다: 붙어 있으면 `ACCESS EXCLUSIVE`, 떨어졌거나 떼는 중이면 `SHARE UPDATE EXCLUSIVE`. 그다음 파티션을 `ACCESS EXCLUSIVE`로 잠근다. 차례는 늘 부모 먼저다.
6. 상태를 다시 읽는다. 없어졌으면(잠그는 중 `42P01` 포함) `missing`, 약하게 잠갔는데 붙어 있으면 `55000`. `outbox`면 보내지 않은 행을 다시 본다(`blocked`).
7. 붙어 있으면 `DETACH PARTITION`, 떼는 중이면 `DETACH PARTITION … FINALIZE`. 그다음 `DROP TABLE`(`CASCADE` 없이). `dropped`.

### 3.2 `db/roles.sql`(서비스 여섯)

`GRANT EXECUTE ON FUNCTION public.peaket_partition_attach(text, date), public.peaket_partition_drop(text, date) TO "<db>_maintenance";`와 같은 두 함수의 `REVOKE ALL … FROM PUBLIC`을 더한다(손으로 넓힌 권한을 다음 실행이 되돌린다). 앱 역할에서 이름을 들어 거두지 않는다: 데모에서는 앱 로그인이 주인이다. 정비 역할에 Outbox `SELECT`를 주지 않는다.

### 3.3 `packages/platform`

- `ensureOutboxPartitions`·`dropExpiredOutboxPartitions`·`ensureMonthlyPartitions`·`dropMonthlyPartitions`의 이름·인자·돌려주는 값은 그대로다. `…OnClient` 둘과 `outboxHealth`·`monthlyPartitionsAhead`는 바꾸지 않는다.
- **길 고르기**: 만들거나 지울 것이 하나라도 있을 때만 `database.db.execute`로 한 번 묻는다: `select pg_has_role(current_user, c.relowner, 'USAGE') as owns …`. `owns`가 **정확히 `false`일 때만** 함수 길이고, 그 밖에는 지금 길이다(빈 결과를 주는 기존 가짜 DB 시험이 그대로 돈다).
- **함수 길**: 파티션마다 `select public.peaket_partition_attach($1, $2::date) as result`(날짜는 `YYYY-MM-DD` 글)를 트랜잭션으로 감싸지 않고 부른다. 만들기는 `created`만 `created` 목록에 넣고 오류는 그대로 던진다. 지우기는 `dropped`·`blocked`를 그 목록에, `missing`은 어디에도 넣지 않고, 오류는 `failed`에 넣은 뒤 다음 파티션으로 간다. 이때 파티션을 직접 읽는 보내지 않은 행 검사는 하지 않는다. 월 표의 `canDrop`은 지금처럼 먼저 본다. 모르는 글이 오면 오류다.
- 함수가 없을 때 직접 길로 물러나지 않는다. 42883이 그대로 실패로 보인다.
- `DropResult`에 선택 칸 `errors?: Record<string, string>`(파티션 이름 → SQLSTATE)을 더한다. 실패가 있을 때만 채우고, 정비 일의 오류 글에 `outbox_p20261210(55P03)` 꼴로 싣는다. DB 오류의 긴 글은 싣지 않는다.

### 3.4 core `notification-delivery-purge`

`failed`가 비어 있지 않으면 파티션 이름과 SQLSTATE를 담아 던진다. 일 이름과 때(`window`)는 그대로다.

### 3.5 purchase `seat_hold-partitions-ensure`

`src/relay-app.ts`의 `maintenanceTasks`를 `(metrics) => [ … ]` 꼴로 바꾸고 `monthlyPartitionTasks(…, { table: 'seat_hold', key: 'uuidv7' }, async () => false, metrics)`에서 만들기 일만 골라 넣는다. 지우기 일은 넣지 않는다.

## 4. 배포 차례·되돌리기·경보

| 경우 | 어떻게 되나 |
| --- | --- |
| 옛 코드 + 새 함수(배포 중, 카나리, 이미지 되돌림) | 옛 코드는 함수를 부르지 않는다. 주인으로 붙으면 되던 대로 되고, 정비 역할이면 지금처럼 실패한다. 나빠지는 것이 없다 |
| 새 코드 + 함수 없음 | 마이그레이션 잡이 PreSync라 정상 배포에서는 생기지 않는다. 생기면 42883으로 실패해 경보가 울린다 |
| 새 코드 + 실행 권한 없음 | 42501로 실패한다. 마이그레이션 잡을 다시 돌리면 `db/roles.sql`이 권한을 다시 넣는다 |
| 함수에 결함 | 앞으로만 간다. 고치는 마이그레이션은 `CREATE OR REPLACE FUNCTION`(권한이 남는다)이다. 급하면 DDL 역할이 실행 권한을 거두고 RB-39 4대로 모자란 날을 만든다 |

스키마와 그것에 기대는 코드를 같은 배포에 넣는다. 함수를 더하기만 하고, 함수가 없어도 새 코드가 지금보다 나빠지지 않으므로 docs/devops.md §7.1의 '확장 먼저'를 어기는 위험이 없다.

새 경보는 만들지 않는다. `maintenance_task_failures`(첫 실패에 SEV3), `maintenance_task_stale`(26시간), `outbox_partitions_ahead_low`·`outbox_partitions_overdue`·`maintenance_partitions_ahead_low`(SEV2)가 이미 있고, 빠진 구멍은 실패를 버리던 §3.4와 지표가 없던 §3.5다. 사람이 볼 절차는 RB-39 즉시 조치 4에 적었다.

## 5. 시험 계획

이름 앞에 `BAS-060 F092F ①` 꼴을 달고, 권한을 보는 시험에는 `[ASVS v5.0.0-13.2.2]`, 잠금 한도를 보는 시험에는 `[ASVS v5.0.0-15.2.2]`를 함께 단다. 장부 ID는 새로 만들지 않는다(항목 10개 그대로).

**공통 준비(통합)**: 마이그레이션은 **슈퍼유저가 아닌** `CREATEROLE` 로그인이 주인인 새 DB에 돌린다(서비스 `migrate-hooks.int.test.ts` ④와 같은 꼴). 정비 로그인은 `NOSUPERUSER`이고 `<db>_maintenance` 하나에만 든다. 슈퍼유저로 돌리면 모든 시험이 거짓으로 통과하므로 준비 끝에 두 로그인의 `rolsuper = false`와 `pg_has_role(정비, 주인, 'USAGE') = false`를 먼저 단언한다. 날짜는 DB의 `now()`에서 셈하고, 지난 파티션은 주인 연결의 `ensureOutboxPartitions(…, 지난 시각의 fakeClock)`으로 만든다.

### 5.1 Docker 없이 도는 시험

| 번호 | 파일 | 단언 |
| --- | --- | --- |
| ① 파일 정적 검사 | 새 `tools/ci/partition-functions.test.mjs` | 일곱 파일이 있고, 허용 표 부분을 뺀 함수 몸이 서로 같다. 허용 표는 docs/data.md 표의 서비스별 목록과 같다. 두 함수 모두 `SECURITY DEFINER`, `search_path = pg_catalog, pg_temp`, `lock_timeout`이 있고 `STRICT`·`CASCADE`·`CONCURRENTLY`가 없다. `REVOKE ALL … FROM PUBLIC`이 같은 파일에 있고 no-transaction 표시가 없다 |
| ② 권한 정적 검사 | 같은 파일 | 서비스 여섯 `db/roles.sql`이 정비 역할에만 두 함수의 EXECUTE를 주고 `PUBLIC`에서 거둔다. 정비 역할에 Outbox `SELECT`·`DELETE`나 다른 역할의 구성원 자격을 주지 않는다 |
| ③ 길 고르기 | 새 `packages/platform/test/partition-functions.test.ts`(질의를 적는 가짜 `Database`) | `owns: false`면 DDL 글이 하나도 나가지 않고 함수만 표 이름·날짜 매개변수로 부른다. 날짜는 한국 시각 날짜다(UTC로 전날인 시각 포함). `owns: true`와 결과 없음은 지금 길이다. 만들 것이 없으면 소유 확인도 하지 않는다 |
| ④ 결과 옮기기 | 같은 파일 | `created`만 `created`에 들고 `exists`는 들지 않는다. `dropped`·`blocked`·`missing`·55P03 오류가 섞여도 나머지를 계속하고 목록과 `errors`가 맞다. 42883은 만들기에서 그대로 던지고 직접 길로 물러나지 않는다. 정비 시간 밖에서는 함수를 부르지 않는다 |
| ⑤ core 실패 드러내기 | `services/core-svc/test/notify-maintenance.test.ts`(더함) | 지우기 함수가 55P03이면 `notification-delivery-purge`가 파티션 이름과 `55P03`을 담아 거절된다. `blocked`만 있으면 성공이다 |
| ⑥ purchase 배선 | `services/purchase-svc/test/order-expiry.test.ts`:812의 정규식을 `(metrics) => [`도 받게 고치고, 새 `test/seat-hold-partitions-wiring.test.ts` | `seat_hold-partitions-ensure`가 공용 정비 지표로 들어가고 `seat_hold-partitions-drop`은 없다 |

### 5.2 함수 자체(새 `packages/platform/test-int/partition-functions.int.test.ts`, 템플릿 SQL, PostgreSQL 18)

| 번호 | 단언과 실패 상황 |
| --- | --- |
| ⑦ 만들기 | 정비 로그인이 부르면 `created`, 다시 부르면 `exists`다. 주인은 DDL 로그인이고, 경계 글은 `outboxPartitionOf`와 같으며, 기본 키와 보내지 않은 행 부분 인덱스가 있다. 그 날의 ID로 `writeOutbox`가 들어간다. 세션을 `TimeZone='America/Los_Angeles'`, `DateStyle='SQL, DMY'`로 바꿔도 같다. 주인이 만들어 둔 떨어진 같은 이름의 표는 붙인다 |
| ⑧ 지우기와 이어받기 | 다 보낸 지난 파티션은 `dropped`이고 표가 없다. 이미 떨어진 표, 끊긴 `DETACH … CONCURRENTLY`로 떼는 중인 파티션(다른 세션의 열린 읽기 트랜잭션으로 만들고, `inhdetachpending = true`를 먼저 단언)도 `dropped`다. 떼는 중에 옛 읽기 트랜잭션이 아직 열려 있으면 5초 안에 실패하고 상태가 그대로다. 없는 표는 `missing` |
| ⑨ 보내지 않은 행 | 한 행이라도 남으면 `blocked`이고 파티션이 붙은 채이며 행이 그대로다. 떨어진 표에 남아도 `blocked`다. 다른 세션이 보내지 않은 행을 넣고 커밋하지 않은 채로 지우기를 부르고, 지우기가 잠금을 기다리는 것을 `pg_stat_activity`로 본 뒤 커밋하면 `blocked`이고 행이 남는다(잠근 뒤 검사가 없는 구현은 `dropped`가 되어 사건을 잃는다). 커밋이 0.3초를 넘겨 55P03이 나오면 다른 날짜 파티션으로 다시 하고, 열 번 안에 한 번은 `blocked`를 봐야 한다 |
| ⑩ 보존 경계 | 끝이 오늘 0시 − 3일인 파티션은 지워지고, 하루 뒤 파티션·오늘·내일은 22023이며 표가 남는다. 만들기는 어제와 14일 뒤가 되고 그제와 15일 뒤가 22023이다. 부르는 쪽의 시계를 바꿔도 판정이 같다(DB 시계만 본다) |
| ⑪ 잠금 한도 [15.2.2] | 다른 세션이 Outbox에 넣고 커밋하지 않은 동안 지우기를 부르면 1초 안에 55P03이고, 파티션이 붙어 있고 남은 잠금이 없다. 부르는 세션이 `lock_timeout = 0`을 걸어도 같다. 시험 연결에 `statement_timeout` 5초를 걸어 한도가 없는 구현이 57014로 드러나게 한다. 커밋 뒤 다시 부르면 `dropped`다. 만들기는 같은 상황에서 기다리지 않고 `created`다 |
| ⑫ 동시 실행 | 두 정비 연결이 같은 날을 함께 만들면 결과가 `created` 하나와 `exists` 하나, 함께 지우면 `dropped` 하나와 `missing` 하나다. 오류가 없다. 만들기는 제3 세션이 부모에 `SHARE UPDATE EXCLUSIVE`를 잡아 둘 다 기다리는 것을 `pg_stat_activity`로 본 뒤 풀어 겹침을 확실히 한다. 지우기는 한도가 짧아 잡아 두지 않고 다섯 날짜를 되풀이한다 |
| ⑬ 이름·주입 거절 | `OUTBOX`, `public.outbox`, `outbox `(빈칸), `outbox_p20261210`, `held_event`, `pg_class`, `outbox"; DROP TABLE held_event; --`, `outbox' OR '1'='1`, 빈 글, NULL 표, NULL 날짜가 두 함수에서 모두 22023이고, 앞뒤 `pg_class` 이름 목록이 같다 |
| ⑭ 바꿔치기 | 정비 로그인이 임시 표 `outbox`를 만들고 `search_path`를 바꿔도 진짜 `public.outbox`에 붙는다. 다른 역할이 주인인 같은 이름의 표·보기(view)가 있으면 55000이고 그 표·보기가 남으며, 보기에 심은 함수가 불리지 않는다(부르면 남는 흔적 행이 0) |

### 5.3 서비스 여섯(새 `services/<서비스>/test-int/partition-functions.int.test.ts`)

| 번호 | 단언 |
| --- | --- |
| ⑮ 권한 [13.2.2] | 실제 `migrate<Svc>`만 돌린 DB에서 정비 로그인은 두 함수를 부를 수 있고, 앱·릴레이 로그인과 아무 역할도 없는 로그인은 42501이다. `proacl`에 `PUBLIC`이 없고 `proconfig`에 `search_path=pg_catalog, pg_temp`가 있다. 함수 주인 = 허용 부모 표의 주인. 정비 로그인의 직접 `DROP TABLE <파티션>`·`ALTER TABLE outbox DETACH PARTITION …`·`CREATE TABLE public.x`·`CREATE OR REPLACE FUNCTION`(두 함수)·Outbox `SELECT`는 모두 42501이다 |
| ⑯ 실제 정비 일 | 정비 로그인 연결로 `MaintenanceRunner`가 그 서비스의 `outbox-partitions-ensure`·`outbox-partitions-drop`을 04:30 KST 시계로 돌려 `failed`가 비고, 지워 둔 앞날 파티션이 다시 생기며, 다 보낸 지난 파티션은 없어지고 보내지 않은 행이 든 파티션은 남는다. 시계는 DB 날짜의 04:30으로 잡는다 |
| ⑰ 권한 되살리기 | 정비 역할의 EXECUTE를 거두고 `PUBLIC`에 준 뒤 `migrate<Svc>`를 다시 돌리면(대기 파일 0) 정비에는 돌아오고 `PUBLIC`에서는 없어진다 |
| ⑱ core만 | 정비 로그인으로 `notification_delivery`의 새 달을 만들고, 끝이 90일보다 앞인 달을 지운다. 끝이 90일 안쪽인 달과 1일이 아닌 날짜는 22023이다 |
| ⑲ purchase만 | 정비 로그인으로 `seat_hold`의 새 달을 만들고(그 달 UUIDv7 회차의 홀드가 들어간다), 지우기는 1년 전 달도 22023이다. 다른 서비스 다섯에서 `seat_hold`, core 밖에서 `notification_delivery`는 22023이다 |

### 5.4 기준 트리에서의 예상과 잡을 잘못된 구현

- 구현 전에는 ①~⑲가 파일·함수·배선이 없어 모두 실패한다. ③의 '지금 길'과 ⑤의 `blocked` 단언은 처음부터 통과할 수 있으니 같은 시험의 실패하는 단언과 묶는다. Docker가 없어 못 돌린 시험은 '실패 확인'에 못 돌렸다고 적는다.
- 잘못된 구현: 부른 사람 권한으로 도는 함수(⑮⑯), `PUBLIC`에 열린 함수(⑮⑰), 이름을 따옴표 없이 붙이기(⑬), 세션 시간대로 경계 만들기(⑦), 잠그기 전에만 검사하기(⑨), 한도 없이 기다리기(⑪), 떨어진 표를 빠뜨리기(⑧), 앱 시계로 보존 판정하기(⑩), 함수가 없으면 직접 길로 물러나기(④).

## 6. 손댈 파일

- **이 계획 커밋**: 이 파일, `docs/adr/0458-…`, `docs/data.md` §2, `docs/devops.md` §7.2, `docs/security/asvs/delivery.md`(13.2.2·15.2.2), `docs/runbooks/RB-39.md`, `docs/review/plans/F-09-2-t2.md`(결정됨 표시).
- **시험**: §5의 파일. 기존 시험은 `order-expiry.test.ts`:812 정규식 하나만 고친다.
- **구현**: §3의 마이그레이션 일곱과 저널 넷, `db/roles.sql` 여섯, `packages/platform/src/{outbox,partitions,maintenance}.ts`와 `README.md` 표 두 줄, core `src/maintenance-tasks.ts`, purchase `src/relay-app.ts`.
- **기록**: `docs/BUILD_ORDER.md` F-09-2 비고('남은 소유자 결정' 닫기), `docs/PROGRESS.md`, ASVS 13.2.2의 '구현 전'·'예정' 글 걷기.
- **손대지 않는 곳**: 적용된 마이그레이션, 차트, `tools/local`(주인 길 그대로), `scripts/migrate.mjs`, `v0-monolith`.

## 7. 게이트

```bash
node --test tools/ci/partition-functions.test.mjs tools/ci/migration-check.test.mjs
pnpm exec turbo run typecheck test --filter=@peaket/platform --filter=@peaket/core-svc --filter=@peaket/purchase-svc
pnpm exec turbo run typecheck --filter=...@peaket/platform
pnpm lint
node tools/ci/migration-check.mjs all --base origin/develop   # 실제 Squawk이 있어야 한다
# Docker가 켜진 뒤(platform build 먼저)
pnpm --filter @peaket/platform test:integration test-int/partition-functions.int.test.ts test-int/maintenance.int.test.ts test-int/outbox.int.test.ts
pnpm --filter @peaket/<서비스 여섯> test:integration test-int/partition-functions.int.test.ts test-int/migrate-hooks.int.test.ts
PYTHONIOENCODING=utf-8 python tools/doc-check/check_all.py
node tools/ci/ledger.mjs --batch F-09-2 --require
node tools/ci/roles-check.mjs
```

통합 시험을 실제로 돌리기 전에는 이 묶음을 완료로 적지 않는다.

## 8. 남는 위험과 넘기는 것

- 함수 문장은 문서와 소스로만 확인했다. 실제 동작은 ⑦~⑲가 처음 본다.
- 지우는 순간 그 서비스의 Outbox 쓰기가 최대 약 0.6초 멈출 수 있다 [가정]. 파티션이 여럿 밀렸으면 파티션마다 되풀이된다. 부하를 걸어 잰 값은 없다.
- Aurora에서는 확인하지 않았다(소유자 자원 없음).
- 함수 주인과 부모 표 주인이 다른 DB(옛 마이그레이션을 다른 로그인으로 돌린 DB)에서는 함수가 42501로 실패한다. ⑮는 시험 DB만 본다.
- 정비 로그인은 보낸 지 3일이 지난 파티션을 정비 시간 밖에서도 지울 수 있다. 시간은 앱이 지킨다.
- **넘기는 것(정비 역할로 돌면 실패할 다른 일, 코드만 읽고 찾음)**: ① `stat_snapshot`의 권한을 정비 역할에 주는 곳이 없다(core·purchase). ② identity·ticket DB에는 `stat_snapshot`·`held_event`·`idempotency_record` 표를 만드는 마이그레이션이 없는데 `platformMaintenanceTasks` 전체를 돌린다. ③ purchase는 멱등 표 이름이 `order_idempotency`인데 기본 이름으로 부른다. ④ core `idempotency_record`는 '정비 연결은 표 소유자로 지운다'(ADR-0337 결정 3)라 정비 역할과 어긋난다. ⑤ 부푼 인덱스 다시 만들기(`reindexTask`)를 부르는 서비스가 없다. 새 묶음으로 확인하고 고친다.

## 실패 확인

시험 담당이 적는다.

## 리뷰

리뷰 담당이 적는다.

## 시험 결과

구현 담당이 적는다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | f092-maintenance-functions-plan | claude-opus-5-5 | 2026-12-14T10:41:45+09:00 | 2026-12-14T11:01:50+09:00 |
