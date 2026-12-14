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

5. **[계획 고침 2026-12-14, 알림] 지우기의 줄 세우기는 시험 담당이 적은 '고칠 길'(부모를 `SHARE UPDATE EXCLUSIVE`로 먼저 잠그기)이 아니라 advisory 잠금으로 정했다.** 그 차례도 지우기끼리는 풀지만, 마이그레이션 실행기가 교착의 희생자가 되는 것을 실제 DB에서 보았다(§2.1). 다른 결정은 '계획 확인 필요'의 고칠 길을 따랐다.

**감독 결정(2026-12-14)**: core 번호는 0081이 아니라 0082다(0081은 F-07-9-partner-result가 쓴다. 1과 같은 까닭으로 core는 0081이 먼저 들어간 뒤에 합친다). 2와 3은 승인, 4와 §8의 '넘기는 것'은 이 묶음에 넣지 않는다.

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

PostgreSQL 18 문서와 소스(`REL_18_STABLE`)를 2026-12-14에 확인했다. 확인하지 못한 것은 [가정]이다. 처음 판은 돌려 보지 않았고, 고친 판은 아래 §2.1처럼 PostgreSQL 18.6에서 돌렸다.

| 물음 | 확인한 것 | 정한 것 |
| --- | --- | --- |
| 함수 안의 `CONCURRENTLY` | 트랜잭션 블록과 함수 안에서 막는다(`utility.c` `T_AlterTableStmt`, ALTER TABLE 문서) | 함수 길은 보통 `DETACH` |
| 보통 `DETACH`의 잠금 | 부모와 그 파티션에 `ACCESS EXCLUSIVE`(`tablecmds.c` `AlterTableGetLockLevel`, `ATExecDetachPartition`). 기다리는 동안 뒤에 온 부모 읽기·쓰기도 줄을 선다 | 함수의 `lock_timeout` 0.3초 [가정]. 부모와 파티션을 따로 기다리므로 **잠금을 얻을 때까지는** 길어도 약 0.6초와 검사 시간이다(둘 다 기다리게 만들어 잰 쓰기 멈춤은 약 0.51초). 여기에 지우기가 이긴 때의 커밋 시간이 더해진다: 부모의 `ACCESS EXCLUSIVE`는 커밋 기록을 디스크에 쓴 뒤에야 풀린다(`xact.c` `CommitTransaction`). 이 시간은 `lock_timeout`도 `statement_timeout`(커밋 앞에서 꺼진다, `postgres.c` `finish_xact_command`)도 묶지 못해 **상한을 보장하지 못한다**. 디스크가 바쁘면 핫패스 역할 문장 한도 1초(`deploy/data/peaket-data.yaml`)를 넘을 수 있다 |
| `lock_timeout`으로 충분한가 | 잠금마다 따로 잰다. 함수에 단 `SET`은 그 함수가 도는 동안 부른 세션의 값을 덮는다. `statement_timeout`은 함수 안에서 바꿔도 이미 시작한 문장에 듣지 않으므로 역할 기본값 60초에 맡긴다 [가정] | 못 얻으면 55P03으로 전체가 되돌려진다. 정비 실행기가 10분 [가정]마다, 정비 시간 안에 열두 번쯤 다시 한다 |
| 릴레이와 겹침 | 릴레이는 `FOR UPDATE`로 Outbox를 잡은 채 Kafka 확인을 기다린다(`outbox-relay.ts`) | Kafka가 느리면 지우기가 55P03으로 실패하고 다음에 된다. 만들기는 `SHARE UPDATE EXCLUSIVE`라 부딪치지 않는다 |
| 떼기 → 지우기 | 큰 파일을 실제로 지우는 일은 커밋에서 잠금을 푼 뒤에 한다(`xact.c` `smgrDoPendingDeletes`가 잠금 풀기 뒤) | 한 트랜잭션에서 둘 다 한다. 중간에 실패하면 붙어 있는 처음 상태다 |
| 보내지 않은 행 | 검사와 떼기 사이에 행이 들어올 수 있다 | 잠그기 전에 한 번(오래 걸리는 훑기를 잠금 밖에서), 잠근 뒤에 한 번 더 본다 |
| 이미 떨어져 나간 표 | 부모의 파티션 목록에 없어 이름으로 찾아야 한다 | 같은 이름 꼴의 떨어진 표도 같은 검사를 거쳐 지운다. 부모에는 `SHARE UPDATE EXCLUSIVE`만 잡는다 |
| 끊긴 `CONCURRENTLY` | `FINALIZE`는 위 금지 검사에 걸리지 않고 부모에 `SHARE UPDATE EXCLUSIVE`, 파티션에 `ACCESS EXCLUSIVE`를 잡으며 옛 스냅샷을 기다린다 | 함수 안에서 `FINALIZE` → `DROP`. 옛 스냅샷 기다림에도 `lock_timeout`이 듣는다 [가정, F092F ⑧이 본다] |
| 동시 실행 | `SHARE UPDATE EXCLUSIVE`는 자기끼리 부딪친다. `lock_timeout`은 advisory 잠금 기다림에도 듣는다(돌려서 확인) | 만들기는 부모의 `SHARE UPDATE EXCLUSIVE`로, 지우기는 아무 표도 잠그기 전에 잡는 advisory 잠금으로 줄을 세운다. 줄을 선 뒤에 표를 찾으므로 진 쪽은 `exists`·`missing`을 받는다(§2.1) |
| 격리 수준 | `VOLATILE` 함수가 질의마다 새 화면(스냅샷)을 읽는 것은 `READ COMMITTED`에서만이다 | 두 함수의 첫 줄에서 `read committed`가 아니면 25000. 정비 일은 트랜잭션으로 감싸지 않은 한 문장이라 늘 통과한다 |
| 날짜 한계 | `to_char`는 기원전 해를 부호 없이 적고, `date`는 무한대와 587만 년까지 담는다 | 이름·경계·덧셈보다 먼저 범위를 본다. 비교는 모두 `(조건) IS NOT TRUE`면 거절로 적어 빈 값도 거절된다 |
| 함수 안전 | 문서 'Writing SECURITY DEFINER Functions Safely': `search_path` 끝에 `pg_temp`, 만들기와 `PUBLIC` 거두기를 한 트랜잭션에 | 그대로 따른다. 표는 모두 `public.`을 붙여 부른다 |

### 2.1 지우기의 잠금 차례(2026-12-14 고침, 실제로 돌린 근거)

처음 차례는 파티션을 읽은 잠금(`ACCESS SHARE`)을 쥔 채 부모를 기다려, 함께 지우는 둘이 서로를 막았다. 두 고침을 PostgreSQL 18.6에 임시로 넣고 같은 겹침을 돌렸다(파일은 커밋하지 않고 지웠다).

| 겹침 | 부모 `SHARE UPDATE EXCLUSIVE` 먼저 → 올리기 | advisory 먼저 → 부모 바로 `ACCESS EXCLUSIVE`(고른 것) |
| --- | --- | --- |
| 셋이 같은 날을 함께 지우기, 20일 | 19일 정상, 1일은 둘이 55P03 | 20일 모두 `dropped` 하나, `missing` 둘 |
| 지우기가 기다리는 중에, 파티션 표를 만든 훅 트랜잭션이 `ATTACH` | **훅이 곧바로 40P01** | 훅 4ms에 성공, 지우기도 `dropped` |
| 지우기가 기다리는 중에, Outbox에 쓴 트랜잭션이 `ALTER TABLE outbox` | **마이그레이션이 곧바로 40P01** | 0.2초 기다려 성공, 지우기가 55P03 |
| 릴레이의 `FOR UPDATE` 뒤 `UPDATE` | 2ms | 3ms |
| 새 Outbox 쓰기의 멈춤(부모만 오래 걸릴 때 / 파티션만 / 둘 다) | 약 0.25초 / 재지 않음 / 재지 않음 | 약 0.25초 / 약 0.25초 / 약 0.51초 |

- **왜 갈리나**: PostgreSQL은 줄을 설 때, 내가 쥔 잠금을 기다리는 상대가 나도 막고 있으면 기다리지 않고 바로 교착으로 끝낸다(`proc.c` `JoinWaitQueue`의 early deadlock). 먼저 잡고 올리는 차례에서는 지우기가 부모 잠금을 쥔 채 기다리므로, 부모를 조금이라도 만진 트랜잭션이 더 센 잠금을 청하는 순간 **상대가** 희생된다. advisory 차례에서는 지우기가 기다리는 동안 부모에 아무것도 쥐지 않아 상대가 앞질러 간다.
- **만들기 함수**: 부모에 `SHARE UPDATE EXCLUSIVE`를 가장 먼저, 한 번만 잡는다. 쥔 것 없이 기다리므로 교착이 없다. 지우기와 겹치면 지우기가 55P03이 되고 만들기는 된다(10번 중 1번).
- **마이그레이션 실행기**: 잠금 한도가 3초라 0.3초인 지우기가 늘 먼저 물러난다. 파티션까지 잠그는 DDL과 서로 물려도 같다.
- **Outbox 쓰기·릴레이**: 부모를 먼저, 그다음 파티션을 잠근다. 지우기가 먼저 쥐는 `ACCESS SHARE`와 부딪치지 않는다. 쓰기가 막히는 것은 `ACCESS EXCLUSIVE`를 청한 뒤부터이고, 보내지 않은 행을 처음 훑는 시간은 들어가지 않는다. 처음 차례보다 길어지지 않는다.
- **autovacuum**: 그 파티션에 `SHARE UPDATE EXCLUSIVE` 하나만 쥐므로 서로 물리지 않는다. 겹치면 지우기가 55P03으로 물러난다. 한도 0.3초가 `deadlock_timeout` 1초보다 짧아 autovacuum을 취소시키지도 않는다.
- **advisory 잠금의 약점**: DB에 붙은 로그인이면 누구나 같은 숫자를 잡아 지우기를 막을 수 있다. 막히면 55P03 실패로 경보가 울리고 자료는 잃지 않는다. Outbox에 쓰고 커밋하지 않는 것으로도 할 수 있는 방해라 새 힘이 아니다.

## 3. 만들 것

### 3.1 마이그레이션(서비스마다 한 파일)

| 서비스 | 파일 | 저널 |
| --- | --- | --- |
| core | `0082_partition_maintenance_functions.sql` | `_journal.json`에 줄 하나(`when`은 앞 줄보다 크게) |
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

1. `current_setting('transaction_isolation')`이 `read committed`가 아니면 `25000`. 그다음 `p_parent`를 허용 표와 글자 그대로 견준다. 없거나 어느 인자든 NULL이면 `22023`.
2. 오늘은 `(now() AT TIME ZONE 'Asia/Seoul')::date`다. 날짜 범위를 먼저, '1일만'을 그다음에 본다. 어긋나면 `22023`. 이 검사 앞에서는 `p_start`로 셈하거나 글을 만들지 않는다.
3. 이름(`outbox_pYYYYMMDD`, `<표>_pYYYYMM`)과 경계를 만든다. 세션의 `TimeZone`·`DateStyle`에 기대지 않게 `to_char`와 `AT TIME ZONE 'Asia/Seoul'`만 쓴다. UUID 경계는 밀리초를 16진수 12자리로 쓰고 0을 스무 자리 붙인 값이고, `uuidLowerBound`와 같아야 한다.
4. `LOCK TABLE ONLY public.<부모> IN SHARE UPDATE EXCLUSIVE MODE`.
5. 같은 이름의 표를 찾는다. 그 부모에 붙어 있으면 `exists`. 보통 표가 아니거나, 주인이 부모와 다르거나, 다른 부모에 붙어 있거나, 떼는 중이면 `55000`.
6. 없으면 `CREATE TABLE … (LIKE … INCLUDING DEFAULTS INCLUDING CONSTRAINTS)`, 그다음 `ATTACH PARTITION … FOR VALUES FROM … TO …`. `created`를 돌려준다. 식별자는 `%I`, 경계는 `%L`로 넣는다.

**`public.peaket_partition_drop(p_parent text, p_start date) RETURNS text`**

1. 만들기 1과 같다. 허용 표에 있어도 지우기를 허락하지 않은 표(`seat_hold`)면 `22023`.
2. `p_start`가 2000-01-01부터 오늘까지가 아니면 `22023`. 월 표는 1일만이다. 그다음에야 파티션 끝·이름을 만들고(만들기 3), 보존 기간(DB 시계)이 지나지 않았으면 `22023`. 일 표는 한국 시각 날짜끼리, 월 표는 `now() - interval '2160 hours'`로 센다(`'90 days'`는 세션의 서머타임에 흔들린다).
3. `pg_advisory_xact_lock((1346458196::bigint << 32) | <부모 oid>::bigint)`. 이 앞에서는 파티션도 부모도 잠그거나 읽지 않는다. 숫자는 글자 `PART`다.
4. 표를 찾는다. 없으면 `missing`. 종류·주인·다른 부모 검사는 만들기 5와 같다(`55000`, 떼는 중은 받아들인다). 그다음 그 표를 `ACCESS SHARE`로 잠그고, 잠그다 `42P01`이 나면 `missing`이다. 잠근 뒤 같은 찾기와 검사를 한 번 더 한다(그 사이 이름이 다른 표로 바뀐 경우). 여기부터는 표가 사라질 수 없다. 이 검사가 끝나기 전에는 그 표를 읽지 않는다.
5. `outbox`면 `sent_at IS NULL` 행이 있는지 본다. 있으면 `blocked`.
6. 부모를 잠근다: 붙어 있으면 `ACCESS EXCLUSIVE`, 떨어졌거나 떼는 중이면 `SHARE UPDATE EXCLUSIVE`. 그다음 파티션을 `ACCESS EXCLUSIVE`로 잠근다. 상태를 다시 읽어 4에서 읽은 것과 다르면 `55000`이고, `outbox`면 보내지 않은 행을 다시 본다(`blocked`).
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

**공통 준비(통합)**: 마이그레이션은 **슈퍼유저가 아닌** `CREATEROLE` 로그인이 주인인 새 DB에 돌린다(서비스 `migrate-hooks.int.test.ts` ④와 같은 꼴). 정비 로그인은 `NOSUPERUSER`이고 `<db>_maintenance` 하나에만 든다. 슈퍼유저로 돌리면 모든 시험이 거짓으로 통과하므로 준비 끝에 두 로그인의 `rolsuper = false`와 `pg_has_role(정비, 주인, 'USAGE') = false`를 먼저 단언한다. 날짜는 DB의 `now()`에서 셈하고, 지난 파티션은 주인 연결이 직접 붙인다. 무대는 `packages/platform/test-int/partition-stage.ts`와 `partition-service-stage.ts`이고 서비스 여섯이 함께 쓴다. 단위 시험의 가짜 연결은 `packages/platform/test/scripted-postgres.ts`다(진짜 풀·Drizzle에 질의만 적는다).

### 5.1 Docker 없이 도는 시험

| 번호 | 파일 | 단언 |
| --- | --- | --- |
| ① 파일 정적 검사 | 새 `tools/ci/partition-functions.test.mjs` | 일곱 파일이 있고, 허용 표 부분을 뺀 함수 몸이 서로 같다. 허용 표는 docs/data.md 표의 서비스별 목록과 같다. 두 함수 모두 `SECURITY DEFINER`, `search_path = pg_catalog, pg_temp`, `lock_timeout`이 있고 `STRICT`·`CASCADE`·`CONCURRENTLY`가 없다. `REVOKE ALL … FROM PUBLIC`이 같은 파일에 있고 no-transaction 표시가 없다. 두 함수 몸에 `interval '… day(s)'`가 없다(세션 시간대로 세는 것을 막는다) |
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
| ⑨ 보내지 않은 행 | 한 행이라도 남으면 `blocked`이고 파티션이 붙은 채이며 행이 그대로다. 떨어진 표에 남아도 `blocked`다. 다른 세션이 보내지 않은 행을 넣고 커밋하지 않은 채로 지우기를 부르고, 지우기가 잠금을 기다리는 것을 `pg_stat_activity`로 본 뒤 커밋하면 `blocked`이고 행이 남는다(잠근 뒤 검사가 없는 구현은 `dropped`가 되어 사건을 잃는다). 커밋이 0.3초를 넘겨 55P03이 나오면 다른 날짜 파티션으로 다시 하고, 열 번 안에 한 번은 `blocked`를 봐야 한다. 부르는 쪽이 `REPEATABLE READ`·`SERIALIZABLE`로 옛 스냅샷을 쥐어도 지워지지 않고, 그 답은 두 함수 모두 정확히 `25000`이다 |
| ⑩ 보존 경계 | 끝이 오늘 0시 − 3일인 파티션은 지워지고, 하루 뒤 파티션·오늘·내일은 22023이며 표가 남는다. 기원전 날짜·무한대로 오늘·내일 파티션을 가리켜도 지워지지 않는다. 기원전 오늘과 보존이 지난 날의 기원전 날짜, `-infinity`, `5874897-12-31`, 1만 년 뒤 같은 날, `1999-12-31`이 지우기에서 정확히 `22023`이고, `2000-01-01`은 `missing`이다. 만들기는 모두 `22023`이다(22008 같은 셈 오류가 아니다). 만들기는 어제와 14일 뒤가 되고 그제와 15일 뒤가 22023이다. 부르는 쪽의 시계를 바꿔도 판정이 같다(DB 시계만 본다) |
| ⑪ 잠금 한도 [15.2.2] | 다른 세션이 Outbox에 넣고 커밋하지 않은 동안 지우기를 부르면 1초 안에 55P03이고, 파티션이 붙어 있고 남은 잠금이 없다. 부르는 세션이 `lock_timeout = 0`을 걸어도 같다. 시험 연결에 `statement_timeout` 5초를 걸어 한도가 없는 구현이 57014로 드러나게 한다. 커밋 뒤 다시 부르면 `dropped`다. 만들기는 같은 상황에서 기다리지 않고 `created`다 |
| ⑫ 동시 실행 | 두 정비 연결이 같은 날을 함께 만들면 결과가 `created` 하나와 `exists` 하나, 함께 지우면 하나만 지운다. 만들기는 제3 세션이 부모에 `SHARE UPDATE EXCLUSIVE`를 잡아 둘 다 기다리는 것을 `pg_stat_activity`로 본 뒤 풀어 겹침을 확실히 한다. 지우기는 둘로 본다. (가) 앞의 것이 지우고 커밋만 남겼을 때 뒤의 것은 advisory 잠금을 기다리다 커밋 뒤 `missing`이다. (나) 앞의 것이 부모를 기다릴 때 뒤의 것은 advisory만 기다리고, 막는 쪽은 앞의 것 하나이며, 부모와 파티션에 쥔 잠금이 없다. 회차마다 두 답의 짝, 표가 정말 없어졌는지, 55P03의 `where`를 본다. 아래 '잠금 차례 시험' 셋을 더한다 |
| ⑬ 이름·주입 거절 | `OUTBOX`, `public.outbox`, `outbox `(빈칸), `outbox_p20261210`, `held_event`, `pg_class`, `outbox"; DROP TABLE held_event; --`, `outbox' OR '1'='1`, 빈 글, NULL 표, NULL 날짜가 두 함수에서 모두 22023이고, 앞뒤 `pg_class` 이름 목록이 같다 |
| ⑭ 바꿔치기 | 정비 로그인이 임시 표 `outbox`를 만들고 `search_path`를 바꿔도 진짜 `public.outbox`에 붙는다. 다른 역할이 주인인 같은 이름의 표·보기(view)가 있으면 55000이고 그 표·보기가 남으며, 보기에 심은 함수가 불리지 않는다(부르면 남는 흔적 행이 0) |

**잠금 차례 시험(⑫에 더한다, §2.1의 근거를 지킨다)**

- `BAS-060 F092F ⑫ 지우기가 부모를 기다리는 동안 파티션 표를 만든 마이그레이션 훅의 붙이기가 교착 없이 된다`: 주인 연결이 `BEGIN` → `SET LOCAL lock_timeout = '2s'` → 앞날 파티션 표를 `LIKE`로 만들고, 정비 로그인이 지우기를 불러 잠금을 기다리는 것을 본 뒤, 주인이 `ATTACH`한다. `ATTACH`는 `ok`(40P01이 아니다), 지우기는 `dropped`나 55P03이다. 기다리는 것을 보지 못했으면 다른 날짜로 다시 하고 열 번 안에 한 번은 봐야 한다.
- `[ASVS v5.0.0-15.2.2] BAS-060 F092F ⑫ 지우기가 기다리는 동안 Outbox에 쓴 트랜잭션의 DDL이 교착 없이 되고 지우기가 물러난다`: 주인이 `BEGIN` → `SET LOCAL lock_timeout = '3s'` → Outbox에 행을 넣고, 지우기가 기다리는 것을 본 뒤 `ALTER TABLE public.outbox ADD COLUMN`. DDL은 `ok`, 지우기는 55P03이고 파티션이 붙어 있다. 부모를 약하게 잡고 올리는 구현은 두 시험에서 40P01로 걸린다.
- `BAS-060 F092F ⑫ 줄을 서는 동안 주인이 지운 표는 missing이다`: 주인이 떨어진 지난 표를 `BEGIN` → `DROP TABLE`하고, 지우기가 기다리는 것을 본 뒤 커밋한다. 답은 `missing`이다(42P01이 새어 나오지 않는다). 커밋이 늦어 55P03이면 다른 날짜로 다시 한다.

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
- 잘못된 구현: 부른 사람 권한으로 도는 함수(⑮⑯), `PUBLIC`에 열린 함수(⑮⑰), 이름을 따옴표 없이 붙이기(⑬), 세션 시간대로 경계 만들기(⑦), 잠그기 전에만 검사하기(⑨), 한도 없이 기다리기(⑪), 떨어진 표를 빠뜨리기(⑧), 앱 시계로 보존 판정하기(⑩), 함수가 없으면 직접 길로 물러나기(④), 부모를 약하게 잡고 올리기(⑫), 격리 수준·날짜 한계를 보지 않기(⑨⑩).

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

- **합치는 차례**: core 0082는 0081(F-07-9-partner-result)이, ops 0068은 0065~0067이 먼저 들어간 뒤에 합친다. 거꾸로면 이미 0082가 적용된 DB에서 실행기가 `OUT_OF_ORDER`로 멈춘다. core는 저널의 `when`도 0081보다 커야 한다. 0081 없이 이 가지를 시험하면 core 저널과 ①은 0081이 들어온 뒤 한 번 더 돌린다.
- 고친 SQL은 임시 파일로 ⑦~⑭ 19개 중 18개를 두 번 통과했다. 남은 하나(⑩의 앞선 시계)는 `packages/platform`의 함수 길이 아직 없어서다. ⑮~⑲는 고친 판으로 돌리지 않았다.
- 지우는 순간 그 서비스의 Outbox 쓰기가 멈춘다. 잠금 기다림으로 약 0.6초까지와 검사 시간에, 지우기가 이기면 커밋의 디스크 쓰기 시간이 더해진다. 이 마지막 시간에는 상한이 없다(§2). WAL(커밋 기록을 쓰는 파일)을 많이 쓰는 부하를 붙인 시험에서는 이긴 지우기가 디스크를 기다리다 전체 440~565ms에 끝났다(쓰기가 멈춘 시간을 잰 것은 아니다, '실패 확인'). 멈춤이 핫패스 문장 한도 1초를 넘으면 그때의 주문·결제 트랜잭션이 시간 초과로 되돌려진다. 사건만 잃는 일은 없다(업무 변경과 Outbox 행이 한 트랜잭션이다). 파티션이 여럿 밀렸으면 파티션마다 되풀이된다. 잠금 기다림만 겹치게 만들어 잰 멈춤은 약 0.51초이고(§2.1), 실제 판매 부하에서 잰 값은 없다.
- 정비 로그인이 트랜잭션을 열고 함수를 부른 뒤 커밋하지 않으면 부모 잠금이 남는다. 부모 표의 `MAINTAIN` 권한이면 `LOCK TABLE`로 이미 할 수 있는 일이라(LOCK 문서) 새 위험은 아니고, 앱은 트랜잭션으로 감싸지 않는다(§3.3).
- Aurora에서는 확인하지 않았다(소유자 자원 없음).
- 함수 주인과 부모 표 주인이 다른 DB(옛 마이그레이션을 다른 로그인으로 돌린 DB)에서는 함수가 42501로 실패한다. ⑮는 시험 DB만 본다.
- 정비 로그인은 보낸 지 3일이 지난 파티션을 정비 시간 밖에서도 지울 수 있다. 시간은 앱이 지킨다.
- **넘기는 것(정비 역할로 돌면 실패할 다른 일, 코드만 읽고 찾음)**: ① `stat_snapshot`의 권한을 정비 역할에 주는 곳이 없다(core·purchase). ② identity·ticket DB에는 `stat_snapshot`·`held_event`·`idempotency_record` 표를 만드는 마이그레이션이 없는데 `platformMaintenanceTasks` 전체를 돌린다. ③ purchase는 멱등 표 이름이 `order_idempotency`인데 기본 이름으로 부른다. ④ core `idempotency_record`는 '정비 연결은 표 소유자로 지운다'(ADR-0337 결정 3)라 정비 역할과 어긋난다. ⑤ 부푼 인덱스 다시 만들기(`reindexTask`)를 부르는 서비스가 없다. 새 묶음으로 확인하고 고친다.

## 계획 확인 필요(시험 담당, 2026-12-14)

시험 이의가 아니다. §3.1의 단계를 글자 그대로 옮긴 SQL을 시험용 PostgreSQL 18(`postgres:18-alpine`)에 임시로 넣어 보았다(커밋하지 않고 지웠다). 1~3은 그대로 만들면 괄호 안의 시험이 실패한다. **구현 전에 §3.1(과 정본 docs/data.md §2)을 고쳐야 한다.** '고칠 길'대로 바꾼 SQL은 ⑦~⑭ 19개를 두 번 모두 통과했다.

1. **[높음, 재현됨] 함께 지우면 둘 다 55P03이 된다(⑫)**. 다섯 날짜 가운데 첫 날짜부터 `55P03`·`55P03`이었다. 지우기 4단계가 파티션을 읽으며 잡은 `ACCESS SHARE`는 트랜잭션 끝까지 남는다(문서 §13.3.1). 이긴 쪽은 진 쪽의 파티션 읽기 잠금을, 진 쪽은 이긴 쪽의 부모 잠금을 기다리다 둘 다 0.3초 한도에 걸린다. '차례는 늘 부모 먼저'(5단계)와도 어긋난다. 고칠 길: 부모를 `SHARE UPDATE EXCLUSIVE`로 먼저 잠가 정비끼리 줄을 세우고, 표를 다시 찾은 뒤 훑고, 붙어 있으면 `ACCESS EXCLUSIVE`로 올린다.
2. **[높음, 재현됨] 부르는 쪽이 `REPEATABLE READ`면 보내지 않은 행이 든 파티션이 지워진다(⑨의 셋째)**. `VOLATILE` 함수가 질의마다 새 스냅샷을 얻는 것은 `READ COMMITTED`에서만이라 잠근 뒤의 검사가 옛 스냅샷을 본다. 사건을 잃고 ADR-0458 결정 3과 어긋난다. 고칠 길: 격리 수준이 `read committed`가 아니면 거절한다(임시 SQL은 25001을 썼다. SQLSTATE를 정본에 더한다). 시험은 'dropped가 아니고 행이 남는다'만 본다.
3. **[높음, 재현됨] 기원전 날짜로 오늘 파티션이 지워진다(⑩의 넷째)**. `to_char(…, 'YYYY')`는 기원전 해를 부호 없이 적는다. `'2026-12-14 BC'`는 보존 검사를 지나고 이름은 `outbox_p20261214`가 된다. 고칠 길: 아래 한계를 둔다(임시 SQL은 2000-01-01 앞을 22023으로 거절했다). 지우기의 `-infinity`도 같이 걸러진다(정본에 답이 없어 시험하지 않았다).
4. **[낮음, 읽고 찾음] 90일을 세션 시간대로 셀 수 있다**. `now() - interval '90 days'`는 세션의 `TimeZone`에서 날짜를 세어, 서머타임이 있는 시간대면 한 시간 어긋난다. 서울 시각이나 시간 단위(2,160시간)로 센다. 한 달 경계에 걸리는 날에만 보여 시험은 두지 않았다.
5. **[낮음, 읽고 찾음] 4단계의 읽기도 `42P01`이 날 수 있다**. 3단계와 4단계 사이에 표가 없어진 때다. 6단계는 '잠그는 중'만 `missing`이라 적었다. 1의 고칠 길이면 생기지 않는다.

§2의 [가정] 가운데 '옛 스냅샷 기다림에도 `lock_timeout`이 듣는다'는 ⑧에서, 함수 안의 `FINALIZE` → `DROP`은 ⑧에서, '함수의 한도가 세션 값 0을 덮는다'는 ⑪에서 성립하는 것을 보았다.

**계획의 답(2026-12-14, 고친 판)**: 1은 §3.1 지우기 3~6과 §2.1(고칠 길과 다른 차례를 골랐다), 2는 두 함수의 1(25000), 3은 지우기 2(2000-01-01~오늘, 22023), 4는 지우기 2(2,160시간), 5는 지우기 4(`42P01`은 `missing`)에서 정했다. 정본은 docs/data.md §2, 까닭은 ADR-0458 결정 3·5다. §5의 [더할 …] 표시는 시험 담당이 모두 더했다(아래 '고친 설계의 시험').

## 실패 확인

기준 트리는 계획 커밋 `86f05f42e`에 시험만 더한 것이다(2026-12-14). 더한 시험은 모두 구현이 없어서 실패한다. Docker는 소유자 승인 뒤 `lock.sh` 자리(`maint-1214`, 13:43~14:01)를 잡고 썼다.

| 번호 | 명령 | 기준 트리 | 실패 까닭 |
| --- | --- | --- | --- |
| ①② | `node --test tools/ci/partition-functions.test.mjs` | 5개 중 4개 실패 | 마이그레이션 일곱 파일이 없다(①), `db/roles.sql` 여섯에 두 함수의 권한이 없다(②). 통과한 하나는 판정 함수 자체를 맞는 글 하나와 넓힌 글 여덟으로 보는 시험이다 |
| ③④ | `pnpm --filter @peaket/platform test test/partition-functions.test.ts` | 10개 모두 실패 | 주인이 아닌 연결도 DDL을 보내고 함수를 부르지 않는다. `errors` 칸이 없다 |
| ⑤ | `pnpm --filter @peaket/core-svc exec vitest run test/notify-maintenance.test.ts` | 더한 1개 실패 | 함수를 부르지 않고, 실패를 버려 성공으로 끝난다 |
| ⑥ | `pnpm --filter @peaket/purchase-svc test test/seat-hold-partitions-wiring.test.ts` | 2개 모두 실패 | `seat_hold-partitions-ensure` 일이 없다 |
| ⑦~⑭ | `pnpm --filter @peaket/platform test:integration test-int/partition-functions.int.test.ts` | 19개 모두 실패 | 준비의 `0004_partition_maintenance_functions.sql` 단언(파일이 없다). 단언마다의 실패는 아래 잘못된 SQL로 보았다 |
| ⑮~⑲ | `pnpm --filter @peaket/<서비스>-svc test:integration test-int/partition-functions.int.test.ts` | 28개 모두 실패(core·purchase 6개씩, 나머지 넷은 4개씩) | 함수가 없다(42883). 정비 일은 지금의 권한 오류로 `failed`에 든다 |

임시 구현(커밋하지 않고 지웠다)으로 시험을 쟀다.

- **맞는 구현**: ①~⑥ 모두 통과. 계획 그대로의 SQL은 ⑦~⑭ 19개 중 16개(위 '계획 확인 필요' 1~3의 셋이 실패)와 ⑮~⑲ 28개 모두 통과. 고칠 길대로 바꾼 SQL은 ⑦~⑭ 19개(두 번)와 core·purchase 12개 모두 통과.
- **잘못된 구현 40개가 모두 걸렸다**:
  - ①② 8개: 부른 사람 권한, 한 파일만 다른 몸, 지우기 잠금 2초, 앱 역할에도 준 실행 권한, 거두지 않은 `PUBLIC`, 넓힌 허용 표, `search_path`의 `public`, 정비 역할의 Outbox 읽기.
  - ③④ 16개: 주인 확인을 빼먹고 늘 직접 길, 늘 함수 길, 모르면(null·빈 결과) 함수 길, UTC 날짜, 실패를 성공(`dropped`)으로 기록, 실패를 삼킴, `exists`·`missing`을 한 것으로 셈, 모르는 글을 받아들임(만들기·지우기), 42883에 직접 길로 물러남, 싸인 오류의 SQLSTATE를 못 읽음, 오류 글에 SQLSTATE 없음, 만들 것이 없어도 소유 확인, 첫 실패에서 멈춤, 월 지우기의 조건을 건너뜀.
  - ⑤ 3개: 실패를 버림, SQLSTATE를 뺌, 아직 지울 때가 아닌 달도 실패로 봄. ⑥ 3개: 지우기 일도 넣음, 지표를 넘기지 않음, 릴레이 DB로 만듦.
  - ⑦~⑰ SQL 10개: 부른 사람 권한(⑦ 등 13개 실패), 잠근 뒤 검사 없음(⑨), 잠금 한도 없음(⑧⑪), 세션 시간대 경계(⑦⑩), 떨어진 표를 빠뜨림(⑦⑧⑨⑭), 주인 확인 없음(⑭), 보존 하루 짧음(⑩), `FINALIZE` 없음(⑧), `search_path`를 고정하지 않고 `public.`도 뺌(⑭), `PUBLIC`을 거두지 않음(⑮⑰).
- **기존 시험**: platform 단위 925개 가운데 새 10개 말고 실패한 6개와 파일 하나(`slo-exceeded`)는 PC가 바쁠 때의 5초·60초 시간 초과이고 따로 돌리면 통과한다(`metric-rules` C-T76 ①은 한도를 60초로 늘려야 통과했다. 이 묶음이 고친 파일이 아니다). purchase 4,813개·core 1,609개는 새 시험 3개만 실패한다. `tools/ci`는 `roles-check.test.mjs`가 20분 넘게 걸려 멈췄고 나머지는 새 시험 4개만 실패한다.
- **형 검사·린트·문서 점검**: platform과 core·ops·payment·purchase·ticket은 오류 0이다(구현이 없어 나는 오류도 없다. 시험이 새 이름을 가져오지 않는다). identity의 `scripts/seed-demo.mjs` 오류 넷은 자기 `dist`를 빌드하지 않아 나는 기존 오류다. `pnpm lint` 통과, `check_all.py` 오류 0.

### 고친 설계의 시험(계획 `092f9db50` 뒤)

같은 날 §3.1 고친 판을 글자 그대로 SQL로 옮겨 PostgreSQL 18에 임시로 넣고 다시 쟀다(커밋하지 않고 지웠다). ⑦~⑭는 22개가 됐다(⑫에 셋을 더했다).

- **구현 전**: ① 3개·② 1개와 ⑦~⑭ 22개가 위 표와 같은 까닭으로 실패한다.
- **고친 설계**: ①② 5개와 ⑮~⑲ 28개가 모두 통과했다. ⑦~⑭ 22개는 시험을 다듬은 마지막 꼴로 세 번 모두 통과했다.
- **다듬은 시험 하나**: ⑫ '함께 지우기'는 리뷰 RV-04대로 위 §5.2의 (가)·(나)로 다시 바꿨다(아래 '시험 리뷰 지적 반영').
- **잘못된 구현 13개가 모두 걸렸다**:
  - 부모를 약하게 먼저 잡고 올리기(⑫의 붙이기와 DDL이 40P01), advisory 잠금 없음(⑫ 함께 지우기), 파티션을 읽은 뒤에 advisory 잠금(⑫ 함께 지우기).
  - 격리 수준을 보지 않음: 두 함수 모두와 만들기만(⑨). 잠근 뒤 검사 없음(⑨).
  - 날짜의 아래 한계 없음, 1999-12-31까지 받음, 2000-01-01을 거절함(⑩). 줄 서다 사라진 표의 42P01이 새어 나옴(⑫).
  - 날 단위 interval 세 꼴(①).
- 겹침은 잠 시간이 아니라 `pg_locks`·`pg_stat_activity`의 기다림으로 확인하고, 겹친 것을 보지 못한 회차는 통과로 세지 않는다.

### 시험 리뷰 지적 반영(2026-12-14)

⑦~⑭는 28개가 됐다. 고친 설계의 임시 SQL로 두 번 모두 통과했고, 아래 잘못된 구현 11개는 모두 걸렸다(커밋하지 않고 지웠다). 구현 전 트리의 실패는 다시 돌리지 않았다(준비가 같아 0004 파일 단언에서 멈춘다). ⑮~⑲의 시험 글은 바꾸지 않아 다시 돌리지 않았다.

| 지적 | 고친 시험 | 걸린 잘못된 구현 |
| --- | --- | --- |
| RV-01 | ⑪ 둘: 지난 파티션을 쥐고 놓지 않으면(센 잠금·읽기 잠금) 55P03이고 붙은 그대로. 앞선 지우기가 커밋하지 않으면 55P03(`where`가 advisory 줄), 되돌리면 표와 행이 그대로이고 다시 부르면 `dropped` | `WHEN OTHERS`를 `missing`으로, advisory의 한도 초과를 `missing`으로 |
| RV-02 | ⑨: 떼는 중인 파티션에 보내지 않은 행이 있으면 `blocked`이고 상태와 행이 그대로, 다 보내면 `dropped` | 떼는 중이면 검사 앞에서 `FINALIZE`하고 지우기 |
| RV-03 | ⑩ 두 경계를 UTC·`Pacific/Kiritimati`·`Etc/GMT+12`에서 | 두 함수의 `current_date`, 지우기만 `now()::date` |
| RV-04 | ⑫ (가)·(나). '스무 번에 다섯 번' 꼴은 없앴다 | 파티션을 읽은 뒤 advisory, advisory 없음, 부모를 약하게 먼저 잡고 올리기(각 ⑪⑫ 셋 이상) |
| RV-05 | ⑪: 같은 연결의 다음 질의가 끝난 뒤 `pg_locks`를 읽는다 | (시험의 흔들림이라 잘못된 구현이 없다) |
| RV-06 | ①: 지우기 몸이 `interval '2160 hours'`를 쓴다 | 2,400시간 |
| RV-07 | ⑦: 떼는 중인 날의 만들기는 55000. ⑫: 줄 서는 동안 다른 부모의 파티션으로 바뀌면 55000 | 떼는 중을 `exists`로, 잠근 뒤 두 번째 검사 없음 |

**앞서 본 55P03의 까닭(RV-04)**: 이긴 쪽이 디스크 쓰기(WAL)를 기다리느라 0.3초를 넘긴 것이라는 추정과 맞는다. 처음의 엄격한 꼴에 `where`와 `pg_stat_activity` 표본을 붙여 다시 돌렸다.

- 조용할 때는 200회(새 DB 40개 × 5일)에 한 번도 나오지 않았고 100ms를 넘긴 회차도 없었다.
- 같은 컨테이너에 WAL을 많이 쓰는 연결 셋을 붙이자 72회 중 4회 나왔다. 네 번 모두 진 쪽의 `where`는 `pg_advisory_xact_lock`이고(303~306ms), 이긴 쪽은 잠금이 아니라 `WalSync`·`WALWrite`를 기다리다 440~565ms에 `dropped`로 끝났다. 서로 막은 흔적은 없다.
- 처음 두 번의 55P03은 `where`를 남기지 않아 같은 까닭이었는지까지는 증명하지 못한다.
- 운영에서도 커밋의 디스크 쓰기가 0.3초를 넘으면 겹친 뒤의 지우기는 55P03이 되고 다음 깨어남에 다시 한다. 잃는 자료는 없다.

**감독 결정(2026-12-14)**: 실패 수 지표를 0으로 미리 내지 않아 새 파드의 첫 실패에 경보가 울리지 않을 수 있는 문제(리뷰 '운영에서…')는 이 묶음에서 고치지 않는다. §8의 남은 정비 권한 문제와 함께 후속 묶음으로 낸다. 시험에도 넣지 않았다.

### 통합 가지에서 깨진 ticket 시험(INT-R5-1, 2026-12-14)

- **실패**: 0026이 더해진 뒤 `services/ticket-svc/test-int/account-merge-reads.int.test.ts`의 `F-05-11-merge IR-01 ②`가 9개 중 1개 실패했다. 0025를 마지막 파일로 보고 적용 기록에서 그 줄만 지워, 실행기가 `OUT_OF_ORDER`(0026의 적용 순서가 파일 순서와 다르다)로 멈췄다. 제품은 옳다.
- **고친 뒤**: 같은 컨테이너의 새 DB에 0025 앞 파일만 적용하고 INVALID 인덱스를 남긴 다음, 실제 실행기(`migrateTicket`)가 0025부터 이어 적용하게 했다. 0025는 이름으로 가리켜 뒤에 파일이 더해져도 깨지지 않는다. 9개 모두 통과(PostgreSQL 18). 0025에서 `DROP INDEX`를 뺀 사본을 끼우면 인덱스가 INVALID로 남아 이 시험만 실패한다.
- **같은 꼴**: `services/*/test-int`에서 적용 기록을 지우는 곳은 여기뿐이다. 앞부분만 적용하는 다른 시험은 번호나 이름으로 자르고 있어 고칠 것이 없다.

## 리뷰

### 시험 리뷰

시험 커밋 `ba2884f8d`·`683f60130`과 그 사이 계획 `092f9db50`을 읽어서 봤다(2026-12-14). Docker·설치·전체 시험은 쓰지 않았다. 아래의 '통과한다'는 시험 글과 §3.1을 따라가 판단한 것이고 돌려 본 것이 아니다.

**지적**

- **RV-01 (중간) 잠금 한도에 걸려 지우지 못한 것을 `missing`으로 돌려줘도 통과한다.**
  - 자리: `packages/platform/test-int/partition-functions.int.test.ts` 318~351줄(⑪), 371~394줄(⑫ 함께 지우기), 444~464줄(⑫ 줄을 서는 동안).
  - 까닭: §3.1 지우기는 세 곳에서 기다린다: advisory 잠금(3), 파티션 읽기 잠금(4), 부모·파티션의 센 잠금(6). ⑪은 6만 본다. 3과 4에서 한도에 걸린 답이 `55P03`인지, 그때 표가 남는지를 보는 시험이 없다. ⑫ 둘은 `missing`과 `55P03`을 모두 받고, 표가 정말 없어진 경우만 만든다.
  - 통과하는 틀린 구현: 4단계의 `42P01` 처리를 `EXCEPTION WHEN OTHERS THEN RETURN 'missing'`으로 넓힌 것, advisory 기다림의 `lock_not_available`을 `missing`으로 바꾼 것. 앱은 `missing`을 어디에도 적지 않으므로(④) 그날 일은 성공으로 끝나 다시 하지 않고 실패 수도 오르지 않는다. 파티션은 남는다(`outbox_partitions_overdue`가 나중에야 알린다).
  - 고치는 법: 둘 다 시간에 기대지 않고 만들 수 있다. ① 주인이 `BEGIN; LOCK TABLE public.<지난 파티션> IN ACCESS EXCLUSIVE MODE`를 쥔 채 지우기를 부르고, 답이 돌아올 때까지 놓지 않는다 → 정확히 `55P03`, 표는 붙은 그대로. ② 정비 연결 A가 `BEGIN` 뒤 지우기를 불러 `dropped`를 받고 커밋하지 않는다. B의 지우기는 정확히 `55P03`이다. A를 `ROLLBACK`하면 표와 행이 그대로이고, B가 다시 부르면 `dropped`다.
- **RV-02 (중간) 떼는 중인 파티션의 보내지 않은 행을 지워도 통과한다.**
  - 자리: 같은 파일 181~202줄(⑧ 둘째), 206~218줄(⑨ 첫째).
  - 까닭: 보내지 않은 행은 붙은 파티션과 떨어진 표에서만 본다. 떼는 중(`inhdetachpending`) 시험은 보낸 행만 넣는다. 정본은 세 상태 모두 '보내지 않은 행이 없을 때'만 지운다.
  - 통과하는 틀린 구현: 떼는 중이면 검사 앞에서 `FINALIZE` → `DROP` → `dropped`로 빠지는 갈래. 남은 사건을 잃는다. 이 상태는 주인 연결의 `CONCURRENTLY`가 끊겼을 때만 생겨 드물다.
  - 고치는 법: ⑧과 같은 방법으로 떼는 중을 만들고 보내지 않은 행을 하나 둔다. 옛 읽기를 끝낸 뒤 불러 `blocked`, 떼는 중 상태와 행 수가 그대로인지 본다. 그 행을 보낸 것으로 바꾸면 `dropped`다.
- **RV-03 (중간) '오늘'을 부르는 세션의 시간대로 정해도 낮에는 통과한다.**
  - 자리: 같은 파일 267~288줄(⑩ 첫째·둘째), `tools/ci/partition-functions.test.mjs` 127~128줄.
  - 까닭: 세션 시간대를 바꾸는 시험은 ⑦의 만들기뿐이고, 고른 날짜(오늘 + 9·10일)가 범위 한가운데라 하루 어긋나도 `created`다. ⑩의 경계는 컨테이너 기본값(UTC)에서만 본다. UTC와 한국의 날짜가 같은 09시~24시에는 틀린 셈도 맞는 답을 낸다. 정적 검사는 날 단위 `interval`만 막는다.
  - 통과하는 틀린 구현: `current_date`나 `now()::date`로 오늘을 정한 것. 정비 로그인이 `SET timezone = 'Pacific/Kiritimati'`로 보존 기한을 하루 당길 수 있어 ADR-0458 결정 3('세션 시간대와 상관없이')과 어긋난다. 새벽에 돌린 CI에서만 빨강이라 흔들리는 시험으로도 보인다.
  - 고치는 법: ⑩의 두 경계 시험을 `Pacific/Kiritimati`(한국보다 5시간 빠름)와 `Etc/GMT+12`(21시간 느림)에서도 돌린다. 하루 어느 때 돌려도 둘 가운데 하나는 한국과 날짜가 다르다(앞의 것은 19시부터, 뒤의 것은 21시까지).
- **RV-04 (중간) ⑫ '함께 지우기'는 상호 막힘은 잡지만, 나머지 회차의 답을 너무 넓게 받고 까닭을 남기지 않는다.**
  - 자리: 같은 파일 371~394줄, `packages/platform/test-int/partition-stage.ts` 119~122줄(`callFunction`), 이 파일 '고친 설계의 시험'의 '다듬은 시험 하나'.
  - 숨기지 않는 것: 처음 설계의 상호 막힘. 둘 다 파티션의 읽기 잠금을 쥐고 부모를 기다리면, 이긴 쪽은 진 쪽이 한도에 걸려 물러나야만 나아간다. 그래서 `dropped,missing`은 한 번도 나오지 않고 '스무 번에 다섯 번'으로도 반드시 걸린다.
  - 숨길 수 있는 것: 스무 번 가운데 열다섯 번까지 `55P03,55P03`·`55P03,missing`·`missing,missing`이어도 통과하고, 회차마다 표가 실제로 없어졌는지 보지 않는다. RV-01의 틀린 구현이 여기서도 지나간다. 가끔만 서로 막히는 구현도 지나간다.
  - 55P03의 까닭: '이긴 쪽이 0.3초를 넘겼다'는 확정되지 않았다. 같은 기록을 내는 다른 길이 있다. 쓰는 쪽이 늦게 놓으면 **줄 맨 앞**이 부모를 기다리다 `55P03`이 되고 뒤가 `dropped`가 된다. 지우기가 8~21ms면 어느 쪽이든 약 280ms의 멈춤이 필요하고, 그것이 시험 프로세스인지 DB 커밋인지는 모른다. 답을 정렬하고 SQLSTATE만 남겨 어느 쪽이 졌는지 알 수 없다.
  - 확정하는 법: PostgreSQL 오류의 `where`(함수의 몇째 줄, 어느 문장)를 함께 적으면 advisory에서 졌는지 부모에서 졌는지 바로 갈린다. `log_lock_waits`는 `deadlock_timeout`(기본 1초)보다 짧은 0.3초 기다림을 적지 않아, 쓰려면 그 값을 낮춘 컨테이너가 필요하다.
  - 고치는 법: 겹침을 둘로 나눈다.
    - (가) RV-01 ②의 무대에서 A를 `ROLLBACK` 대신 `COMMIT`한다. B가 advisory 잠금을 기다리는 것을 본 뒤 커밋하면 B는 `missing`이다. 이긴 쪽의 떼기·지우기 시간이 B의 0.3초에 들어가지 않는다. 늦어 `55P03`이면 다른 날짜로 다시 하되, 그때는 `where`가 advisory 줄이어야 한다.
    - (나) 지금 무대(쓰는 트랜잭션)는 A가 부모를 기다리는 것을 본 뒤에 B를 부른다. 둘 다 기다릴 때 B는 `advisory`를 기다리고, `pg_blocking_pids(B)`가 A 하나이며, B가 부모와 그 파티션에 얻은 잠금이 0개인지 `pg_locks`로 본다. 처음 설계와 '파티션을 읽은 뒤 advisory'는 여기서 시간과 상관없이 걸린다.
    - 회차마다 답의 짝을 좁힌다: A `dropped`면 B는 `missing`이나 `55P03`이고 표가 없다. A `55P03`이면 B는 `dropped`(표가 없다)나 `55P03`(표가 붙은 그대로)이다. 다른 짝은 실패다.
- **RV-05 (낮음) ⑪의 남은 잠금 검사가 아주 드물게 흔들릴 수 있다.** 같은 파일 333줄. 서버는 오류를 보낸 뒤에 트랜잭션을 되돌리고, `pg` 8.23은 오류 메시지를 받자마자 돌려준다. 되돌리기가 끝나기 전에 다른 연결이 `pg_locks`를 읽으면 잠금이 남아 보인다. 사이에 질의가 하나 있어 실제로 나올 일은 거의 없다(추측). 고치는 법: 읽기 전에 정비 연결로 `select 1`을 한 번 보내거나 `until`로 빈 목록을 기다린다.
- **RV-06 (낮음) 발송 기록의 90일을 달 하나의 폭으로만 본다.** `services/core-svc/test-int/partition-functions.int.test.ts` 32~39·77~93줄. 2026-12-14에 돌리면 8월은 지우고 9월은 남기는지만 보므로 75~104일 사이 어느 값이어도 통과한다. 고치는 법: ①에 두 함수 가운데 지우기 몸이 `2160 hours`를 쓰는지 한 줄 더한다.
- **RV-07 (낮음) 정본·계획의 거절 둘에 시험이 없다.** 떼는 중인 파티션에 만들기를 부르면 `55000`(§3.1 만들기 5), 지우기가 줄을 서는 사이 같은 이름이 다른 부모의 파티션으로 바뀌면 `55000`(지우기 4의 두 번째 검사). 둘 다 표 주인만 만들 수 있는 상황이다. 뒤의 것은 ⑫ '줄을 서는 동안'에서 `DROP` 뒤 같은 트랜잭션에 `f092f_other`의 파티션으로 다시 만들면 된다.

**운영에서 이 55P03이 실패 경보가 되는가**

- 평소에는 겹치지 않는다. 릴레이 복제는 둘이지만 정비는 Lease 리더 하나만 돈다(`packages/platform/src/maintenance.ts` `tick`). 정상 종료는 정비를 멈춘 뒤 Lease를 놓는다.
- 겹치는 때는 리더가 Lease를 잃은 직후다. 지우기 반복은 멈춤 신호를 받지 않아 옛 리더가 남은 파티션을 끝까지 돌고, 새 리더는 바로 깨어난다. 옛 리더의 실패는 신호가 끊겼으면 세지 않는다. 새 리더가 `55P03`을 받으면 `maintenance_task_failures_total`이 오른다. RB-39를 따라 사람이 함수를 부를 때도 같다.
- 실패 수가 오르면 `maintenance_task_failures`(한 시간 증가 > 0, `for: 0m`)가 SEV3로 바로 울린다. 다음 깨어남에 되면 한 시간 뒤 꺼진다. 자료는 잃지 않는다.
- 반대로 **새로 뜬 파드의 첫 실패는 울리지 않을 수 있다.** 실패 수를 0으로 미리 내는 코드가 없어 계열이 1로 처음 나타나고, Prometheus의 `increase`는 그 1을 증가로 세지 않는다. 경보 시험은 0에서 1이 되는 계열만 본다. §4의 '첫 실패에 SEV3'과 §2.1의 '막히면 경보가 울리고'는 10분 뒤 두 번째 실패부터 맞는 말이다. 이 묶음 앞부터 있던 일이라 시험 고정에는 걸지 않는다. 계획 담당이 글을 고치거나 따로 넘긴다.

**문제없다고 확인한 것**

- 슈퍼유저로 거짓 통과: 플랫폼은 시험마다, 서비스 여섯은 파일마다 주인·정비 로그인이 슈퍼유저가 아니고 정비가 주인 권한을 물려받지 않는지 실제로 붙어서 본다. `SET ROLE`도 42501이다. 슈퍼유저 연결은 상태 읽기와 남의 표 심기에만 쓴다.
- 권한: `PUBLIC`·앱·릴레이·역할 없음, 함수 주인, `search_path`, 함수 바꾸기, 임시 표, 남의 표·보기, 따옴표·스키마 이름을 정적 검사와 실제 DB 양쪽에서 본다. 일곱 파일의 몸이 같은 글인지 보므로 ⑦~⑭의 결과가 서비스에도 닿는다.
- 주인 확인: 정비 로그인을 직접 길로 보내는 질의는 ⑯에서 42501로 걸린다. 주인을 함수 길로 보내는 질의는 함수가 없는 DB에 슈퍼유저로 붙는 기존 `outbox.int.test.ts`·`maintenance.int.test.ts`가 42883으로 잡는다. 두 파일에는 새 마이그레이션 0004를 더하지 않아야 이 그물이 남는다.
- advisory 잠금 번호: `1346458196`은 `0x50415254`(`PART`)가 맞고 64비트 양수 안이다. 마이그레이션 실행기는 두 숫자 꼴(`0x5045414b`, `0x4554`)이라 한 숫자 꼴과 자리가 다르다. core의 `2710165`·`7301172`, ops의 `6283`, `hashtext` 값도 윗 32비트가 달라 겹치지 않는다. `hashtextextended`와 겹칠 확률은 2^64분의 1 꼴이다. 잠금은 DB마다 따로라 서비스끼리 섞이지 않고, 부모마다 아랫자리가 다르다.
- 보내지 않은 행: 잠근 뒤 다시 보기(⑨ 둘째), 높은 격리 수준(⑨ 셋째), 보존 경계 양쪽과 기원전 날짜(⑩)는 실제로 남는지까지 단언한다.
- 새 코드와 함수 없음: 42883이 그대로 던져지고 직접 길로 물러나지 않는다(④). 옛 코드는 함수를 부르지 않는다.
- CI: 여섯 서비스와 platform의 `test:integration`이 모두 `ci-node.yml`에서 돈다.

**구현 담당 주의**(시험이 고정된 뒤)

- 지우기 4단계는 `WHEN undefined_table`만 받는다. `OTHERS`를 쓰지 않고, 어느 기다림의 `55P03`도 `missing`으로 바꾸지 않는다.
- 보내지 않은 행 검사는 붙음·떼는 중·떨어짐이 갈라지기 **앞**에 둔다.
- '오늘'은 `(now() AT TIME ZONE 'Asia/Seoul')::date` 하나로만 정한다.
- `outbox.int.test.ts`·`maintenance.int.test.ts`의 준비에 0004를 더하지 않는다.
- 기록 담당: 서비스 여섯이 `packages/platform/test-int/partition-*.ts`를, core·purchase가 `packages/platform/test/scripted-postgres.ts`를 상대 경로로 가져온다. `CLAUDE.md`의 '의존 선언 밖 상대 경로 가져오기' 목록에 더한다.

판정: 높음 0, 중간 4(RV-01~04), 낮음 3. **고침 필요**, 시험을 고정하지 않는다. 시험 담당이 RV-01~04를 고치면 고친 곳만 다시 본다. RV-05~07은 함께 고치면 좋고 고정에는 걸리지 않는다.

**고친 시험을 다시 봤다**(2026-12-14, 시험 커밋 `0aba99120`). 범위는 `e13fc70f1` 뒤에 바뀐 부분이다. Docker는 쓰지 않았다. 통합 시험의 통과·실패 수는 시험 담당이 적은 것이고, 여기서는 글로 따라갔다.

- **RV-01 닫힘.** 파티션을 센 잠금으로 쥐고 놓지 않는 경우와 앞선 지우기가 커밋하지 않은 경우가 정확히 `55P03`이고 표와 행이 남는지 본다. `WHEN OTHERS`와 advisory 한도를 `missing`으로 바꾼 구현은 둘 가운데 하나에 반드시 걸린다. 상대가 끝까지 놓지 않으므로 빠르기에 기대지 않는다.
- **RV-02 닫힘.** 떼는 중 + 보내지 않은 행이 `blocked`이고 상태와 행 수가 그대로다. 검사 앞에서 `FINALIZE`하는 구현은 `dropped`가 되어 걸린다.
- **RV-03 닫힘.** 두 함수의 경계를 세 시간대에서 본다. 한국 시각 어느 때든 뒤의 둘 가운데 하나는 날짜가 다르다.
- **RV-04 닫힘.** 아래에 따로 적는다.
- **RV-05 닫힘.** 같은 연결의 다음 질의는 앞 트랜잭션의 되돌리기가 끝나야 답이 온다.
- **RV-06 닫힘.** ①이 지우기 몸의 `interval '2160 hours'`를 요구한다.
- **RV-07 닫힘.** 떼는 중인 날의 만들기와 줄 서는 동안 부모가 바뀐 표가 모두 55000이다.

**⑫의 새 꼴이 흔들리는가**

- (가)는 앞의 지우기가 떼고 지우기를 마친 뒤에 뒤의 것을 부른다. 뒤의 0.3초에는 기다림을 본 시간과 커밋만 들어간다. 커밋이 늦으면 advisory에서 난 `55P03`만 받고 다른 날짜로 다시 한다(열 번 안에 한 번 `missing`).
- (나)의 합격 조건은 답이 아니라 둘 다 기다리는 순간의 잠금 모양이라 디스크가 느려도 바뀌지 않는다. 겹침을 보지 못한 회차는 세지 않는다. 서로 막는 구현은 뒤의 것이 `relation`을 기다리거나 파티션을 쥔 채라 한 회차만으로 걸린다. 회차마다 답의 짝과 표의 상태도 본다.
- 남은 틈은 하나다. 시험 프로세스가 0.3초 가까이 멈춘 바로 그때 앞의 것이 한도에 걸리면, 물러난 뒤의 모양을 겹침으로 셀 수 있다. 앞의 것의 오류가 먼저 도착해 `first.ended`가 거르므로 실제로 나올 일은 거의 없다고 본다(추측).

**55P03의 까닭 서술**: 근거와 맞는다. 적힌 네 번은 진 쪽이 advisory에서 303~306ms에 물러나고 이긴 쪽은 잠금이 아니라 `WalSync`·`WALWrite`를 기다려 440~565ms에 끝났다. advisory 잠금은 커밋 기록을 디스크에 쓴 뒤에야 풀리므로 이 차례가 설명된다. WAL 부하를 일부러 걸어 만든 결과이고, 처음 두 번이 같은 까닭인지는 증명하지 못한다고 적은 것도 옳다. 리뷰가 든 다른 길(놓는 쪽이 늦음)은 이 네 번에는 해당하지 않는다.

**새 지적(낮음 둘, 고정에 걸리지 않는다)**

- **RV-08 (낮음) 드문 갈래에서만 SQL 글자를 본다.** `partition-functions.int.test.ts`의 `PARENT_WAIT`는 `LOCK TABLE ONLY public.outbox IN ACCESS EXCLUSIVE MODE`라는 글을 요구하지만, 앞의 것이 부모에서 한도에 걸린 회차에서만 본다. 글이 다른 구현은 평소에 통과하다가 바쁜 PC에서만 빨강이 된다. 시험은 그대로 두고 구현이 이 글을 쓴다.
- **RV-09 (낮음, 문서) Outbox 쓰기가 멈추는 시간에 커밋의 디스크 쓰기가 빠져 있다.** 위 근거대로면 이긴 쪽은 부모의 센 잠금을 쥔 채 디스크를 기다린다. §2의 '가장 길어도 약 0.6초와 검사 시간', §8의 '최대 약 0.6초', ADR-0458 '결과'의 나쁜 점에는 이 시간이 없고, 0.3초 한도는 이것을 묶지 못한다. 계획이나 기록 담당이 '커밋의 디스크 쓰기 시간'을 더한다.

**무대 파일이 ⑮~⑲에 주는 영향**: 읽어서는 없다. `callFunction`은 이름·인자·돌려주는 글이 같고 안에서 `callWhere`를 부를 뿐이다. 이를 쓰는 곳은 `partition-service-stage.ts`와 core·purchase의 시험이고, 모두 시험이 도는 동안에만 부른다. 나머지는 더한 것이다. 다른 폴더에 깔린 TypeScript로 ⑦~⑭ 시험과 두 무대 파일을 형 검사해 보니, 이 파일들에서 난 오류는 `vitest`를 찾지 못한 것 하나다(이 worktree에 설치하지 않았다. 정식 형 검사를 대신하지 않는다). 무대를 나눈 뒤에 ⑮~⑲를 돌린 기록은 없다.

**구현 담당이 꼭 할 것**

- **⑮~⑲ 28개를 서비스 여섯에서 모두 다시 돌린다.** 시험 담당의 통과 기록은 무대 파일을 나누기 전 것이라 완료 근거로 쓰지 않는다. ⑦~⑭ 28개와 ①~⑥도 실제 구현으로 돌리고, 형 검사도 정식으로 돌린다.
- 부모 잠금은 `LOCK TABLE ONLY public.<부모> IN ACCESS EXCLUSIVE MODE`로, 줄 세우기는 `pg_advisory_xact_lock`으로 쓴다(RV-08, ⑪⑫가 오류의 `where`에서 이 글을 찾는다).
- 첫 리뷰의 '구현 담당 주의'는 그대로다.

판정: 중간 이상 0, 낮음 2(RV-08·09). **시험을 고정한다**(시험 커밋 `0aba99120`).

**시험 이의 1을 고친 곳을 봤다**(2026-12-14, 시험 커밋 `8b066eeec`). `services/payment-svc/test/payment-schema.test.ts`만 봤다. 시험은 돌리지 않았고, 옛 목록·새 목록·실제 파일을 스크립트로 견줬다.

- **이의는 타당하다.** 옛 시험은 마이그레이션을 0042까지 정확히 적어 두었으므로, 계획 §3.1과 ①이 요구하는 0043을 더하면 어떤 구현이든 실패한다. 구현의 잘못이 아니다.
- **지키던 성질은 약해지지 않았다.** 세 목록(기록, SQL 파일, 스냅샷 파일)은 원래 같은 37개였고, 합친 목록은 그 37개에 0043 하나만 더한 것이다. 목록을 손으로 적어 두었으므로 이름이 바뀌거나 빠지면 여전히 드러난다. 예외 번호는 31 하나 그대로다.
- **없앤 단언 하나는 겹친 것이었다.** 마지막 태그를 보던 줄은 기록 전체가 목록과 같은지 보는 단언이 대신한다. 0042가 0041보다 뒤인지는 남은 줄이, 0043이 0042보다 뒤인지는 마지막 둘을 견주는 줄이 본다.
- **더한 시험도 맞다.** 0043 스냅샷은 앞 번호로 0042를 가리키고 나머지는 같다. SQL은 함수 둘과 `PUBLIC` 거두기뿐이다.

판정: 새 지적 0. **시험 고정을 확인한다**(시험 커밋 `8b066eeec`).

**통합 가지에서 깨진 ticket 시험을 고친 곳을 봤다**(INT-R5-1, 2026-12-14, 시험 커밋 `3229b567a`). `services/ticket-svc/test-int/account-merge-reads.int.test.ts`를 옛 판, 공용 실행기 `packages/platform/src/migrations.ts`, `scripts/migrate.mjs`, 0025와 견줬다. Docker 자리가 차 있어 **통합 시험은 돌리지 않고 코드로 판정했다**. 9/9 통과와 변이(0025에서 `DROP INDEX`를 뺌)의 실패는 시험 담당의 기록이다. ticket-svc `tsc --noEmit`은 끝 코드 0이다.

- **까닭이 맞다.** 실행기의 `planMigrations`를 실제 파일 목록으로 불러 봤다. 옛 방식(0025 기록만 지움)은 0026이 있으면 `OUT_OF_ORDER`이고, 0025가 마지막이면 돈다.
- **지키던 성질은 그대로다.** 0025 앞까지만 기록되고 같은 이름의 INVALID 인덱스가 남은 상태에서, 실제 실행기(`migrateTicket`)가 0025를 다시 적용한다. 0025가 먼저 지우지 않으면 `IF NOT EXISTS`가 INVALID 인덱스를 건너뛰어 `valid: true` 단언이 실패한다.
- **약해진 단언은 없다.** 끝 상태(쓸 수 있음, 두 칸의 차례)와 앞 상태(INVALID)는 같은 값으로 본다. 적용 기록은 0025의 수(0 → 1) 대신 전체 이름 목록을 정확히 견줘 더 세졌다. 인덱스가 없을 때 빈 목록을 받는 `to_regclass`로 바뀌었지만 두 단언 모두 빈 목록이면 실패한다.
- **0027이 더해져도 깨지지 않는다.** 0025를 이름으로 찾고 기대 목록을 폴더에서 읽는다. 0027을 더한 목록으로 불러 보니 대기 목록이 0025·0026·0027이었다.
- **치우기**: 임시 폴더와 연결은 `finally`에서 닫는다. 만든 DB는 따로 지우지 않지만, 컨테이너가 이 파일 전용이고 `afterAll`이 볼륨까지 지우므로 남지 않는다. 주 DB를 더는 건드리지 않아 같은 파일의 다른 시험에 주는 영향도 줄었다.
- **RV-10 (낮음, 고정에 걸리지 않는다) 임시 폴더를 `try` 밖에서 만든다.** 그 뒤의 `create database`나 연결이 실패하면 빈 폴더 하나가 운영체제 임시 폴더에 남는다. 다음에 이 시험을 고칠 때 만드는 줄을 `try` 바로 앞으로 옮기면 된다.

판정: 중간 이상 0, 낮음 1(RV-10). **시험을 고정한다**(시험 커밋 `3229b567a`).

## 시험 이의

1. **`services/payment-svc/test/payment-schema.test.ts`의 둘이 마이그레이션 0043을 모른다(2026-12-14, 구현 담당).** 이 파일은 payment 마이그레이션의 태그·SQL 파일·스냅샷 파일 목록을 0042까지 글자로 적어 두고 정확히 같은지 본다. 계획 §3.1과 고정된 F092F ①이 요구하는 `0043_partition_maintenance_functions`을 더하면 어떤 구현이든 실패한다. 시험 담당의 '실패 확인'은 마이그레이션을 더하지 않은 트리에서 단위 시험을 돌려 이것이 보이지 않았다.
   - 실패하는 시험: `PRF182_PRF183_기록은 0000~0027 차례이고 …`(기록 37개를 기대하는데 38개), `PRF180_migrations 폴더의 SQL과 스냅샷은 기록에 있는 것뿐이다`.
   - 고칠 곳: `TAG_0043 = '0043_partition_maintenance_functions'`를 더하고 기록·SQL 파일 목록, 마지막 태그 단언(`known.at(-1)`), 스냅샷 목록(`0043_snapshot.json`)에 하나씩 더한다. 예외 번호(`RESERVED_ELSEWHERE`)에 43을 넣는 길은 검사가 빠지므로 쓰지 않는다.
   - 구현 담당은 시험을 고치지 않고 이 항목을 멈췄다. 고치기 전에는 payment 단위 시험이 빨강이라 합칠 수 없다.
   - **답(시험 담당, 2026-12-14): 타당하다.** 0043은 함수 둘과 `PUBLIC` 거두기뿐이고, 0042와 0043 스냅샷은 `id`·`prevId`만 다르다. 시험이 지키는 성질은 '적용한 마이그레이션의 번호·이름이 바뀌거나 빠지지 않고, SQL·스냅샷 파일이 기록과 하나씩 맞는다'이다. 그대로 두고 0043을 더했다.
   - 같은 목록을 세 번 적던 것을 `KNOWN_MIGRATIONS` 하나로 모았다. 다음부터는 태그와 그 목록의 한 줄만 더한다. 파일이나 기록에서 목록을 만들어 내지는 않는다(이름이 바뀌어도 드러나지 않게 된다).
   - 0043 스냅샷의 표가 0042와 같은지 보는 시험을 하나 더했다.
   - 일부러 어긋나게 해 보았다: 스냅샷을 뺌, 기록에 없는 SQL을 둠, 이미 적용한 0041의 이름을 파일과 기록에서 함께 바꿈. 셋 다 실패한다.
   - payment 단위 시험 전체(`--maxWorkers=8`)는 3,753개 모두 통과했다. 다른 서비스의 마이그레이션 목록 시험도 통과했다(core 62와 `node --test` 24, ops 35, purchase 144, ticket 4, identity의 계약 시험 하나, platform 30).

## 시험 결과

2026-12-14, 구현 담당. 바탕은 시험을 고정한 `e7f346523`이고 시험 파일·건너뛰기 표시·시험 설정은 고치지 않았다. 통합 시험은 서비스마다 Docker 자리(`maint-1214`)를 따로 잡아 PostgreSQL 18에서 돌렸다.

| 본 것 | 명령 | 결과 |
| --- | --- | --- |
| F092F ①② | `node --test tools/ci/partition-functions.test.mjs` | 5/5 |
| ③④ | `pnpm --filter @peaket/platform test test/partition-functions.test.ts` | 10/10 |
| ⑤ | `pnpm --filter @peaket/core-svc exec vitest run test/notify-maintenance.test.ts test/migrations-journal.test.ts` | 8/8 |
| ⑥ | `pnpm --filter @peaket/purchase-svc test test/seat-hold-partitions-wiring.test.ts test/purchase-schema.test.ts test/order-expiry.test.ts` | 159/159 |
| ⑦~⑭ | `pnpm --filter @peaket/platform test:integration test-int/partition-functions.int.test.ts` | 28/28, 첫 실행에 통과 |
| ⑮~⑲ 28개와 관련 통합 시험 | `pnpm --filter @peaket/<서비스>-svc test:integration test-int/partition-functions.int.test.ts test-int/migrate-hooks.int.test.ts …` | 모두 통과. 아래 표 |
| platform의 기존 통합 시험 | `… test-int/{partition-functions,maintenance,outbox,migrations,template,relay-process,held-events}.int.test.ts` | 63/63(⑦~⑭ 28개는 두 번째 통과) |
| 단위 시험 전체 | `pnpm --filter @peaket/<이름> test --maxWorkers=4` | platform 924(건너뜀 1), ticket 613, identity 858, ops 2,177, purchase 4,813 통과. payment 3,750 통과·**2 실패**('시험 이의' 1). core 1,601 통과·건너뜀 8, 파일 둘은 준비의 10초 시간 초과로 시작하지 못했고(다른 묶음의 시험과 겹친 때) 둘만 다시 돌려 8/8 통과 |
| 형 검사 | `pnpm exec turbo run typecheck --filter=...@peaket/platform` | 48/48(platform에 기대는 패키지 모두) |
| 빌드·린트 | `pnpm exec turbo run build`(서비스 여섯과 의존), `pnpm lint` | 13/13, 통과 |
| 마이그레이션 검사 | `node tools/ci/migration-check.mjs all --base f30ca04da --squawk <고정 이미지 2.74.0을 부르는 껍데기>` | 끝 코드 0 |
| CI 도구 시험 | `node --test tools/ci/{changes,migration-check,partition-functions,unit-isolation,f0811-runbooks}.test.mjs`, `f09-8-t3.test.mjs`, `tools/local/demo-db-roles.test.mjs` | 모두 통과 |
| 장부·문서 | `node tools/ci/ledger.mjs --batch F-09-2 --require`, `python tools/doc-check/check_all.py` | 통과(미검증 0), 오류 0 |

| 서비스 | F092F | 함께 돌린 파일(모두 통과) | 합 |
| --- | --- | --- | --- |
| core | ⑮~⑱과 ⑲의 거절 6 | `migrate-hooks`·`notify-maintenance`·`idempotency-migration` | 16 |
| purchase | ⑮~⑰·⑲ 6 | `migrate-hooks`·`purchase-migration`·`relay-app` | 109 |
| identity | 4 | `migrate-hooks`·`staff-assignment-maintenance` | 16 |
| ops | 4 | `migrate-hooks`·`alert-record-retention`·`appeal-account-purge`·`settings-outbox-relay` | 19 |
| payment | 4 | `migrate-hooks`·`payment-retention`·`payment-grpc` | 107 |
| ticket | 4 | `migrate-hooks`·`f0511-relay` | 14 |

**구현에서 정한 것(계획에 없던 세부)**

- 함수 부르기와 결과 옮기기는 새 파일 `packages/platform/src/partition-functions.ts`에 두었다. 일 파티션과 월 파티션이 같은 코드를 쓴다. `DropResult`도 여기로 옮겼고 패키지 바깥에서 가져오는 이름은 그대로다. 실패 목록을 글로 적는 `describeDropFailures`를 패키지 밖에 내놓아 core의 발송 기록 지우기가 함께 쓴다.
- `errors`의 값은 SQLSTATE이고, DB 오류가 아니면 그 오류의 코드(`ECONNRESET` 등), 코드가 없으면 `UNKNOWN`이다.
- Drizzle 스냅샷은 표가 그대로라 앞 것을 복사하고 ID만 새로 달았다(payment `0043`, purchase `0050`). core·identity는 얼마 전부터 스냅샷을 두지 않아 더하지 않았다.
- core 저널은 `idx` 82, `when` 1796000000028이다(다른 묶음의 0081은 1796000000027). 공용 실행기는 번호가 아니라 저널·파일 이름의 차례만 보므로 빈 번호(core 0081, ops 0065~0067)가 있어도 새 DB에서 막히지 않는다. 먼저 적용된 DB에 빈 번호가 뒤늦게 들어오면 `OUT_OF_ORDER`로 멈추는 것은 §8 그대로다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | f092-maintenance-functions-plan | claude-opus-5-5 | 2026-12-14T10:41:45+09:00 | 2026-12-14T11:01:50+09:00 |
| test | f092-maintenance-functions-test | claude-opus-5-5 | 2026-12-14T11:12:00+09:00 | 2026-12-14T14:02:23+09:00 |
| plan | f092-maintenance-functions-plan | claude-opus-5-5 | 2026-12-14T14:06:00+09:00 | 2026-12-14T14:15:20+09:00 |
| test | f092-maintenance-functions-test | claude-opus-5-5 | 2026-12-14T14:16:00+09:00 | 2026-12-14T15:11:22+09:00 |
| review | f092-maintenance-functions-review | claude-opus-5-5 | 2026-12-14T15:18:16+09:00 | 2026-12-14T15:26:25+09:00 |
| test | f092-maintenance-functions-test | claude-opus-5-5 | 2026-12-14T15:28:00+09:00 | 2026-12-14T16:42:57+09:00 |
| review | f092-maintenance-functions-review | claude-opus-5-5 | 2026-12-14T16:46:29+09:00 | 2026-12-14T16:49:05+09:00 |
| impl | f092-maintenance-functions-impl | claude-opus-5-5 | 2026-12-14T16:52:00+09:00 | 2026-12-14T19:29:04+09:00 |
| test | f092-maintenance-functions-test | claude-opus-5-5 | 2026-12-14T19:31:00+09:00 | 2026-12-14T19:40:12+09:00 |
| review | f092-maintenance-functions-review | claude-opus-5-5 | 2026-12-14T19:45:37+09:00 | 2026-12-14T19:46:23+09:00 |
| plan | f092-maintenance-functions-plan | claude-opus-5-5 | 2026-12-14T16:52:48+09:00 | 2026-12-14T16:53:16+09:00 |
| test | integrate-2026-12-14-r2-test | claude-opus-5-5 | 2026-12-14T21:17:56+09:00 | 2026-12-14T22:22:21+09:00 |
| review | integrate-2026-12-14-r2-review | claude-opus-5-5 | 2026-12-14T22:28:11+09:00 | 2026-12-14T22:29:45+09:00 |
