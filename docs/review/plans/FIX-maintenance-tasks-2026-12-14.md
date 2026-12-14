# 작업 계획: FIX-maintenance-tasks-2026-12-14 — 정비 일이 실제 정비 역할로 실패 없이 돈다

- **묶음**: `FIX-maintenance-tasks-2026-12-14`(F-09-2·BAS-060), 등급 B(`Batch-Grade` 꼬리말 없음). 차례는 plan → test → review(시험 리뷰) → impl → 게이트 → 기록이다(docs/architecture.md §8.6, ADR-0372).
- **바탕**: 가지 `fix/maintenance-tasks-2026-12-14`, 기준 `1abc23e00`(F-09-2-maintenance-functions 구현). 그 묶음이 넘긴 것(그 계획 §8과 감독 결정)을 닫는다.
- **말 풀이**: **정비 일**은 릴레이 프로세스의 리더가 하루 한 번(또는 04:00~06:00 정비 시간에) 도는 지우기·파티션·통계 일이다. **정비 역할**은 그때 쓰는 DB 계정 `<서비스>_maintenance`, **서비스 역할**은 서비스가 업무 데이터를 다루는 계정이다. 42501은 권한 없음, 42P01은 없는 표를 뜻하는 DB 오류 번호다.

## 감독에게

1. **넘겨받은 사실보다 넓다. identity는 자기 정비 일 17개가 모두 42501이다.** 탈퇴 뒤 정리(`withdrawal-finish`), 본인확인 기록 파기, 만료 세션의 토큰 해시 지우기가 정비 역할로는 하나도 돌지 않는다. payment 웹훅 기록 지우기, ops 경보 기록 지우기, purchase 주문 이력 검사도 42501이다. 같은 결함이라 이 묶음에서 함께 고친다.
2. **[추천 적용] identity의 일 17개(라벨 키가 있으면 19~20개)는 권한을 늘리지 않고 서비스 역할 연결로 옮긴다**(§3.2). 릴레이가 `PEAKET_DATABASE_URL`을 더 받아야 한다. 운영 Secret `identity-svc-relay-secrets`에 그 키를 넣는 일은 배포 쪽 몫이고, 없으면 릴레이가 시작하지 않는다(payment·purchase 릴레이와 같다). 데모는 `demo-identity` Secret에 이미 있다.
3. **[추천 적용] core 멱등 기록은 정비 역할에 '24시간 지난 행만' 권한을 준다**(§3.3). ADR-0337 결정 3의 '정비 연결은 표 소유자로 돈다'가 F-09-2의 역할 나누기로 더는 사실이 아니라서, 새 ADR 대신 그 결정에 보충을 달았다.
4. **[합치는 차례] 새 마이그레이션은 core 0083 하나다.** 0082 뒤에 합친다. 나머지는 매 실행 끝에 다시 적용되는 `db/roles.sql`과 코드라 ops 0069 문제가 없다.

## 1. 지금 실제로 일어나는 일

2026-12-14에 서비스 여섯의 실제 마이그레이션을 PostgreSQL 18 컨테이너에 올리고, 주인도 슈퍼유저도 아닌 정비 로그인으로 정비 일을 하나씩 돌렸다(임시 파일, 지웠다). Outbox 파티션 일 둘은 여섯 서비스 모두 성공했다.

| 서비스 | 일 | 표 | 정비 역할 권한 | 지금 결과 | 고친 뒤 |
| --- | --- | --- | --- | --- | --- |
| core | `idempotency-records-delete` | 있음(행 보안) | 없음 | 42501 | 돈다(§3.3) |
| core | `held-events-delete` | 있음 | 있음 | 성공 | 그대로 |
| core | `stat-snapshot` | 있음 | 없음 | 42501 | 돈다(§3.1) |
| core | core 자기 일(명단·후기·알림 열 개) | 있음 | 있음 | 성공 | 그대로 |
| identity | 공용 셋(멱등·보류·통계) | 없음 | — | 42P01 셋 | 목록에서 뺀다 |
| identity | identity 자기 일 17개 | 있음 | `SELECT` 없음 | 42501 모두 | 서비스 역할로 돈다(§3.2) |
| ops | `idempotency-records-delete`·`held-events-delete` | 있음 | 있음 | **아무도 돌리지 않는다** | 릴레이가 돈다(§3.4) |
| ops | `stat-snapshot` | 없음 | — | 이미 뺐다 | 그대로 |
| ops | `ops_alert_record-retention` | 있음 | `FOR UPDATE`에 드는 권한 없음 | 42501 | 돈다(§3.1) |
| ops | `appeal-account-purge` | 있음 | 있음 | 성공 | 그대로 |
| payment | 공용 셋 | 없음 | — | 이미 뺐다 | 그대로 |
| payment | `payment-retention` | 있음 | 있음 | 성공 | 그대로 |
| payment | `webhook-receipts-delete` | 있음 | `DELETE`만, `SELECT` 없음 | 42501 | 돈다(§3.1) |
| purchase | `idempotency-records-delete` | `order_idempotency` | 있음 | 42P01(이름이 틀림) | 돈다(§3.4) |
| purchase | `held-events-delete`·`seat_hold-partitions-ensure` | 있음 | 있음 | 성공 | 그대로 |
| purchase | `stat-snapshot` | 있음 | 없음 | 42501 | 돈다(§3.1) |
| purchase | `order-history-check` | 있음 | `SELECT` 없음 | 42501 | 돈다(§3.1) |
| ticket | 공용 셋 | 없음 | — | 42P01 셋 | 목록에서 뺀다 |

- **묻히는가**: 실패한 일은 10분마다 다시 하므로 실패 수가 계속 늘어 `maintenance_task_failures`(SEV3)가 풀리지 않는다. 날마다 켜져 있는 경보라 새 실패가 생겨도 눈에 띄지 않는다.
- `maintenance_task_stale`(SEV2, 26시간)은 울리지 않는다. 한 번도 성공하지 못한 일은 마지막 성공 시각 자체가 없어서다. 경보 설명의 '26시간 stale 경보가 뒤따른다'는 이 경우에 틀리다.
- ops의 두 일은 실패조차 나지 않는다. `opsMaintenanceTasks`가 '서비스 프로세스 몫'이라며 뺐는데, 서비스 프로세스에 그 일이 없다. 24시간 뒤 지운다는 멱등 기록과 다시 처리한 보류 사건이 계속 쌓인다.
- 로컬·데모·CI 무대는 표 주인이나 슈퍼유저를 정비 주소로 써서 보이지 않았다.

## 2. 목표와 비목표

1. 서비스 여섯의 릴레이가 넘기는 정비 일 목록을 실제 정비 역할로 한 바퀴 돌려 실패가 0이고, 지울 행은 실제로 지워진다.
2. 정비 역할이 늘리는 권한은 그 일의 문장이 쓰는 칸뿐이다.
3. 새 파드의 첫 실패도 경보가 센다.

비목표: 일 이름·보존 기간·경보 식 바꾸기, 없는 표(identity·ops·payment·ticket의 `stat_snapshot`) 만들기.

## 3. 고침

### 3.1 `db/roles.sql`에 더하는 권한

| 파일 | 더할 문장(정비 역할) | 까닭 |
| --- | --- | --- |
| core·purchase | `GRANT SELECT ("taken_at"), INSERT, DELETE ON "stat_snapshot"` | 90일 지난 행 지우기, 오늘 것이 있는지 보기, 넣기. 다른 칸은 읽지 않는다 |
| ops | `GRANT UPDATE ("id") ON "ops_alert_record"` | `SELECT … FOR UPDATE`는 칸 하나의 `UPDATE` 권한이 있어야 한다(`payment`의 `UPDATE ("id")`와 같은 꼴) |
| payment | `GRANT SELECT ("pg", "dedup_key", "received_at") ON "webhook_receipt"` | 지우기 조건이 읽는 칸 |
| purchase | `GRANT SELECT ("order_id", "occurred_at", "seq", "to_status") ON "order_event"`, `GRANT SELECT ("id", "status", "event_seq") ON "purchase_order"` | 매일 이력 검사가 읽는 칸. 예매자 이름·전화번호는 열지 않는다 |

### 3.2 identity: 업무 일은 서비스 역할로

- `src/maintenance-tasks.ts`에 `identityRelayMaintenanceTasks(o: { maintenanceDatabase, serviceDatabase, clock, invRefs?, bridges?, knownSourceWindowMs? })`를 더한다. 정비 연결에는 `outbox-partitions-` 일 둘만, 서비스 연결에는 `identityMaintenanceTasks` 전부를 만든다. `src/relay.ts`는 이 함수의 결과만 넘긴다.
- `src/relay.ts`는 `PEAKET_DATABASE_URL`로 서비스 연결(일반 풀, 최대 2)을 만들고, 값이 없으면 이름을 적어 멈춘다. 종료 때 함께 닫는다. 값은 로그에 남기지 않는다.
- `deploy/workloads/identity-svc/values.yaml`과 `deploy/charts/peaket-service/values.yaml`의 주석(릴레이가 받는 주소 목록)에 더한다. 값은 파일에 두지 않는다(workloads 시험 ID-02가 이미 막는다).
- **고른 까닭**: 이 일들은 계정 상태를 바꾸고 이름·전화번호 칸을 비운다. 정비 역할에 주면 표 열넷 남짓의 읽기·고치기에 보존 전용 스키마까지 열려 서비스 역할과 다를 바 없다. payment·purchase 릴레이도 자기 업무 데이터는 서비스 역할로 다룬다.
- **고르지 않은 것**: 일부만 정비 역할에 남기기. 한 목록이 두 역할에 갈리면 새 일을 더할 때마다 같은 실수가 되풀이된다.

### 3.3 core 멱등 기록: 기한 지난 행만 보이는 권한

- `db/roles.sql`: `GRANT SELECT ("account_ref", "operation", "idempotency_key", "created_at"), DELETE ON "idempotency_record" TO "core_maintenance"`. 권한을 주지 않는다던 주석을 고친다.
- 마이그레이션 `0083_idempotency_record_maintenance.sql`: 정책 둘 `idempotency_record_maintenance_read`(SELECT)·`idempotency_record_maintenance_delete`(DELETE), 대상 `core_maintenance`, 식은 `created_at < now() - interval '24 hours'`. `DROP POLICY IF EXISTS`를 앞에 두는 0041의 꼴을 따른다. 주석은 UTF-8로 저장한다.
- 정비 역할은 `request_hash`·`result_ref`·`tenant_id`를 읽지 못하고, 24시간 안의 기록은 보지도 지우지도 못한다. 앱 시계가 DB 시계보다 빠르면 그 행은 다음 날 지워진다.
- 실제 DB에서 확인했다: 사흘 지난 행은 지워지고 방금 넣은 행은 남는다.
- **고르지 않은 것**: 주인 권한 함수(ADR-0458 꼴)는 공용 일이 core에서만 다른 문장을 쓰게 된다. `core_ops` 연결은 관제 작업 기록만 지울 수 있다.

### 3.4 서비스가 넘기는 목록

| 서비스 | 고침 |
| --- | --- |
| ticket | `src/relay-app.ts`가 `maintenanceTasks`로 `outbox-partitions-` 일 둘만 넘긴다 |
| purchase | `platformMaintenanceTasks(…, { idempotencyTable: 'order_idempotency' })`. 일 이름은 그대로다(F092F ⑥) |
| ops | 공용 일 가운데 `stat-snapshot`만 뺀다. 함수 주석의 '서비스 프로세스 몫'을 지운다 |
| core·payment | 그대로 |

### 3.5 실패 수 0으로 시작하기

- `MaintenanceRunner` 생성자가 넘겨받은 일마다 `failures.inc({ service, task }, 0)`을 부른다. 마지막 성공 시각은 미리 내지 않는다(0을 내면 시작하자마자 26시간 경보가 된다).
- `maintenance_task_failures` 식 `increase(…[1h]) > 0`은 그대로 맞다. 0이 한 번이라도 긁힌 뒤의 첫 실패를 잡는다. 첫 긁기 전에 난 실패는 10분 뒤 다시 실패할 때 잡힌다.
- 경보 설명만 고친다: 계속 실패하면 이 경보가 풀리지 않고, 시작한 뒤 한 번도 성공하지 못한 일에는 26시간 경보가 울리지 않는다.

### 3.6 정본

이 계획 커밋에서 맞췄다: docs/data.md §2 '정비 역할이 도는 일과 권한', ADR-0337 결정 3 보충, docs/security/authz-matrix.md §5.3·AZ-T17 ⑧, docs/observability.md 정비 잡 행, docs/security/asvs/delivery.md 13.2.2.

## 4. 시험 계획

이름 머리는 `BAS-060 FMT`다. 통합 시험은 서비스마다 새 파일 `test-int/maintenance-round.int.test.ts`이고, 무대는 `packages/platform/test-int/partition-service-stage.ts`의 `serviceStage`(실제 마이그레이션, 슈퍼유저도 주인도 아닌 정비 로그인)를 쓴다. 시계는 DB의 오늘 04:30(한국 시각)이다. 앱 시계와 DB 시계가 하루 안에서 어긋나므로, 한 바퀴의 씨앗은 사흘과 1시간처럼 두 시계 모두에서 답이 같은 나이로 둔다.

### 4.1 통합(중심)

**공통 단언**: `loginFacts`가 `expectedLogins`와 같다(무대가 주인으로 붙지 않았다). `MaintenanceRunner.tick()`의 `failed`가 `[]`이고 `ran`이 아래 이름 목록과 **같다**(빠진 일이 통과로 보이지 않게). 씨앗 행은 주인 연결로 넣고 남은 행을 주인 연결로 센다.

| 번호 | 서비스 | 도는 목록 | 더 보는 것 |
| --- | --- | --- | --- |
| ① | core | `relay.ts`와 같은 묶음: 공용 다섯 + `coreMaintenanceTasks(정비 연결).tasks` | 사흘 지난 멱등 기록(팬·관제·파트너 작업 하나씩)은 지워지고 1시간 된 것은 남는다. 91일 된 `stat_snapshot` 행은 지워지고 오늘 `table`·`index` 행이 있다. 정비 로그인이 직접 읽으면 DB 시계로 25시간 된 기록은 보이고 23시간 된 기록은 0행(조건 없는 지우기도 그 행을 남긴다), `result_ref`·`request_hash` 읽기와 넣기·고치기는 42501 |
| ② | identity | `identityRelayMaintenanceTasks`: 정비 연결은 정비 로그인, 서비스 연결은 주인 로그인(§5) | 기한 지난 `refresh_token_hash` 한 행이 지워진다 |
| ③ | ops | `opsMaintenanceTasks(정비 연결)` | 기한 지난 멱등 기록·다시 처리한 보류 행·403일 지난 경보 기록이 지워지고, 기한 안의 행과 다시 처리하지 않은 보류 행은 남는다 |
| ④ | payment | 릴레이가 넘긴 목록 가운데 정비 연결로 도는 넷 | 기한 지난 웹훅 기록만 지워진다. 정비 로그인의 다른 칸 읽기는 42501 |
| ⑤ | purchase | 릴레이가 넘긴 목록 가운데 정비 연결로 도는 일곱(공용 다섯, `seat_hold-partitions-ensure`, `order-history-check`) | 사흘 지난 `order_idempotency`만 지워진다. 어제 이력이 어긋난 주문 하나를 1건으로 센다. `stat_snapshot`은 ①과 같다. 정비 로그인의 예매자 이름·전화번호 칸 읽기는 42501 |
| ⑥ | ticket | 릴레이가 넘긴 목록 전부 | 이름이 Outbox 파티션 일 둘이다 |

④⑤⑥의 목록은 손으로 다시 짜지 않고, `test/seat-hold-partitions-wiring.test.ts`처럼 `startOutboxRelayProcess`만 바꿔 끼워 실제 조립이 넘긴 것을 받는다.

### 4.2 단위

| 번호 | 파일 | 단언 |
| --- | --- | --- |
| ⑦ | `packages/platform/test/maintenance.test.ts` | 만든 직후(리더 아님, `tick` 전) 일마다 `maintenance_task_failures_total{…} 0`이 있고 마지막 성공 시각은 없다. 실패하면 1이고 0으로 돌아가지 않는다 |
| ⑧ | `services/identity-svc/test/relay-maintenance-wiring.test.ts`(새) | 정비 연결을 쓰면 던지는 대역으로 업무 일 전부가 서비스 연결에만 닿고, Outbox 일 둘은 정비 연결에만 닿는다. 이름이 겹치지 않는다. `relay.ts`가 이 함수의 결과를 넘긴다(소스 글 확인, ops F011C ①-6과 같은 꼴) |
| ⑨ | `services/ops-svc/test/alert-record-retention.test.ts` 또는 새 파일 | 이름 목록이 `outbox-partitions-ensure`·`outbox-partitions-drop`·`idempotency-records-delete`·`held-events-delete`·`ops_alert_record-retention`·`appeal-account-purge`다 |

경보 식은 바꾸지 않으므로 promtool 시험은 그대로 둔다(OPS-140-S3-A2가 0 → 1을 이미 본다).

### 4.3 고칠 기존 시험

- `packages/platform/test/maintenance.test.ts` HOT153 '미룬 일': `failures_total` series가 **없다**는 단언을 값이 **0**이라는 단언으로 바꾼다. 실패로 세지 않는다는 뜻은 그대로다.
- `services/core-svc/test-int/idempotency-rls.int.test.ts` AZ-T17 ⑧: 정비 역할의 권한 없음 → §3.3의 네 칸 읽기와 지우기만. 정책 열 개 → 열둘. `core_search`는 그대로 없음.
- `services/core-svc/test-int/migrate-hooks.int.test.ts`의 정비 권한 목록과, 마이그레이션 목록을 박아 둔 시험이 있으면 0083.
- `tools/local/demo-objects.test.mjs`의 identity 릴레이 주소 목록에 `PEAKET_DATABASE_URL`.

### 4.4 걸려야 하는 틀린 구현

| 틀린 구현 | 걸리는 시험 |
| --- | --- |
| core에 권한만 주고 정책을 빠뜨림: 오류 없이 0건을 지운다 | ① 남은 행 |
| 정책 식이 `true`이거나 24시간보다 짧음 | ① 직접 읽기, AZ-T17 ⑧ |
| 멱등 기록 표 전체 `SELECT`, 웹훅·주문 표 전체 `SELECT` | ①④⑤ 42501 |
| 실패하는 일을 목록에서 빼서 통과시킴 | 공통 단언의 `ran` |
| `stat_snapshot`의 `INSERT`만 줌 | ①⑤ |
| purchase의 일을 지우거나 이름을 바꿈 | ⑤, F092F ⑥ |
| identity 업무 일에 정비 연결을 넘김, `relay.ts`가 옛 조립을 그대로 씀 | ②⑧ |
| ops에 `stat-snapshot`까지 켬 | ③⑨(42P01) |
| 마지막 성공 시각도 0으로 냄, 실패가 났을 때만 0을 냄 | ⑦ |

## 5. 확인과 위험

- 명령: 고친 서비스와 platform의 단위·통합 시험, `pnpm typecheck`, `pnpm lint`, `node --test "tools/ci/*.test.mjs"`, `tools/local`·`deploy/workloads/test` 시험, 마이그레이션 점검, `python tools/doc-check/check_all.py`. platform을 바꾸므로 여섯 서비스의 새 통합 시험을 모두 돌린다.
- §3.1·§3.3의 권한을 임시로 주고 같은 정비 로그인으로 다시 돌려 core·ops·payment·purchase의 실패가 없어지는 것을 봤다. identity의 17개는 주인 로그인으로 모두 성공했다. 행이 많은 때의 시간은 재지 않았다.
- **②의 서비스 연결이 주인 로그인인 까닭**: `identity_app`에 표 권한을 주는 문장이 저장소에 없다(데모는 `identity_app`이 표 주인이다). 앱 역할이 주인이 아닌 환경에서는 릴레이보다 서비스가 먼저 막히므로 이 묶음이 새로 만드는 문제는 아니다.
- **[가정] 서비스 역할의 문장 시간 한도 1초**(`deploy/data/generated/role-defaults.sql`)가 identity 정비 일에도 걸린다. 나눠 지우지 않는 일(예: `reauth-use-expired`)이 밀려 있으면 넘을 수 있고, 그러면 실패 수로 드러난다.
- 코드가 권한보다 먼저 나가면 지금처럼 실패하고 다음 깨어남에 풀린다. 권한이 먼저 나가면 아무 일도 없다.

**넘기는 것**(이 묶음 밖):

1. 서비스 네 곳(identity·payment·purchase·ticket)의 앱 역할에 표 권한을 주는 문장이 없다. DDL 역할과 앱 역할을 실제로 나누기 전에 정해야 한다.
2. identity 정비 역할에 남은 `DELETE` 네 개(`session`·`refresh_token_hash`·`session_create_key`·`verification_attempt`)는 쓰는 일이 없어진다. F-09-2 고정 시험이 있다고 단언하므로 거두는 일은 따로 한다.
3. core `kopis-report`가 기한을 넘기면 정비 연결로 Outbox에 쓰는데 `core_maintenance`에 Outbox 넣기 권한이 없다(코드로만 확인).
4. `stat_snapshot`은 정본이 모든 서비스 DB에 둔다고 했지만 core·purchase에만 있다.

## 실패 확인

시험 담당, 2026-12-14. 기준은 커밋 `f6a857d26`이고 제품 코드·`db/roles.sql`·마이그레이션은 바꾸지 않았다. 무대의 정비 로그인은 주인도 슈퍼유저도 아니다(시험마다 `loginFacts`를 먼저 단언한다).

**지금 실제로 실패하는 일**(시험이 일마다 SQLSTATE를 함께 낸다)

| 서비스 | 실패한 일 |
| --- | --- |
| core | `idempotency-records-delete`·`stat-snapshot` 42501 |
| identity | **자기 일 17개 모두 42501**(`verification-record-purge`·`withdrawal-finish`·`refresh-hash-expired` 포함), 공용 셋 42P01 |
| ops | `ops_alert_record-retention` 42501. 멱등 기록·보류 행 지우기는 목록에 없어 돌지 않는다 |
| payment | `webhook-receipts-delete` 42501 |
| purchase | `idempotency-records-delete` 42P01, `stat-snapshot`·`order-history-check` 42501 |
| ticket | 공용 셋 42P01 |

identity 줄은 `identityRelayMaintenanceTasks`가 없어 ②가 '구현 없음'으로 실패하므로, 지금 `relay.ts`의 조립을 그대로 옮긴 임시 함수를 넣어 본 것이다. ⑧은 손대지 않은 `relay.ts`에서도 일 20개가 모두 정비 연결을 쓰는 것을 보인다.

| 시험 | 지금 실패/전체 | 임시 고침 |
| --- | --- | --- |
| `test-int/maintenance-round.int.test.ts`(Docker, ①~⑥) | core 2/2, identity 1/2, ops 1/1, payment 1/1, purchase 1/1, ticket 1/1 | 모두 통과 |
| core `idempotency-rls.int`·`migrate-hooks.int`(Docker) | 4/15(AZ-T17 ⑧, BAS-060 ②·④-a·④-b) | 15/15 |
| identity `test/relay-maintenance-wiring.test.ts`(⑧) | 2/2 | 2/2 |
| platform `test/maintenance.test.ts`(⑦, HOT153 '미룬 일') | 2/15 | 15/15 |
| ops `test/alert-record-retention.test.ts`(⑨) | 1/7 | 7/7 |
| `deploy/workloads/test`·`tools/local/demo-objects.test.mjs` | 1/49(릴레이 Secret 안내) | 49/49 |

- **지금도 통과하는 새 단언**: identity 정비 로그인이 계정·세션·본인확인 표를 읽지 못한다(권한을 늘리는 고침을 막는다), 데모 `demo-identity` Secret에 `PEAKET_DATABASE_URL`이 있다(이미 있다).
- **임시 고침에서 더 돌린 것**: identity 단위 860/860, ticket 613/613, purchase 4,813/4,813, 여섯 서비스 타입 검사, `tools/ci`의 migration-check·partition-functions·f09-2-t3 48/48. payment 단위는 3,750 통과·2 실패이고 둘은 앞 묶음이 이미 올린 이의다(`payment-schema.test.ts`가 0043을 모름, F-09-2-maintenance-functions '시험 이의' 1). ops·core·platform 단위 전체와 `tools/ci` 전체는 돌리지 않았다.

**임시 고침에 넣어 본 틀린 구현**(모두 실패했다)

| 틀린 구현 | 걸린 시험 |
| --- | --- |
| core 정책을 빠뜨림 | ① 둘, AZ-T17 ⑧ |
| 정책 식이 `true`·12시간·48시간, 멱등 기록 표 전체 `SELECT` | ① 직접 읽기, AZ-T17 ⑧ |
| `stat_snapshot`의 `INSERT`만 줌(core, purchase) | ①, ⑤ |
| 주문 표·웹훅 표 전체 `SELECT` | ⑤, ④ |
| purchase의 멱등 일을 지움 | ⑤, F092F ⑥ |
| ops에서 실패하는 경보 일을 뺌 / `stat-snapshot`까지 켬 | ③ / ③⑨ |
| identity 업무 일에 정비 연결을 넘김 | ②⑧ |
| `relay.ts`가 정비 연결을 서비스 연결로 넘김, Outbox 일까지 서비스 연결로 돎, 주소가 없으면 정비 주소로 대신함 | ⑧ |
| 본인확인 기록 파기를 목록에서 뺌 / 정비 역할에 그 표의 권한을 줌 | ② |
| 마지막 성공 시각도 0, 실패했을 때만 0, 처음 깨어날 때 0 | ⑦ |
| 데모 Secret에서 `PEAKET_DATABASE_URL`을 뺌 | I-T34 ③ |

**시험이 정한 것**(계획보다 좁히거나 더한 것, 시험 리뷰가 본다)

1. ⑧은 소스 글 대신 `relay.ts`를 실제로 불러 조립시키고, 일마다 어느 연결을 쓰는지 적는다. DB 연결 만들기·릴레이 프로세스·Lease API·Kafka 생산자만 대역이다. 이음 설정이 늘 넘어가므로 일은 17개가 아니라 조사용 가명 셋을 더한 20개다.
2. 서비스 역할 주소 확인은 Kafka에 잇기 **전**이고, 빈 글도 없는 것으로 본다. 오류에 다른 주소의 값을 싣지 않는다.
3. 배포 값의 확인(감독 결정): 운영 Secret의 내용은 저장소에 없으므로 `deploy/workloads/identity-svc/values.yaml`의 `outboxRelay` 바로 위 안내가 정확히 네 키를 적는지 본다. 그 주석 덩어리에 다른 `PEAKET_` 이름을 적으면 실패한다.
4. ②에 본인확인 처리 기록(`retention.verification_record`)의 파기와 남김을 더했다(개인정보 파기).
5. ④⑤는 서비스 역할로 도는 일의 이름을 빼고 **나머지를 모두** 정비 연결로 돌린다. 새 일이 생기면 여기서 드러난다.
6. `migrate-hooks.int.test.ts`의 지우기 표 목록에 `idempotency_record`와 함께 `stat_snapshot`을 넣었다.

임시 고침·임시 마이그레이션·틀린 구현은 모두 지웠다.

**시험 리뷰 RV-01·RV-02 반영**(2026-12-15, 시험 담당. 둘 다 받아들였다)

| 지적 | 고친 것 | 넣어 본 틀린 구현(모두 그 시험만 실패) |
| --- | --- | --- |
| RV-01 | `maintenance-round.ts`의 `tablePrivileges`가 정비 로그인의 권한을 DB에서 읽은 모든 칸의 `SELECT`·`INSERT`·`UPDATE`와 표의 `DELETE`·`TRUNCATE`로 돌려준다. 표마다 시험 하나가 §3.1과 이미 있던 권한을 더한 값과 정확히 견준다(①③④ 하나씩, ⑤ 셋) | ops 경보 기록 `UPDATE` 표 전체, `order_event` `SELECT` 전체, `purchase_order` 금액 읽기와 상태 `UPDATE`, `webhook_receipt` `UPDATE`, `stat_snapshot` `SELECT` 전체(purchase)·`UPDATE`(core) |
| RV-02 | ②에 만 14세 미만으로 정리를 시작하고 사흘 지난 계정과 본인확인 행을 하나 뒀다. 계정이 `DELETED`이고 개인정보 칸이 비며, 본인확인 행은 없어지고 처리 기록만 보존 표에 남는다 | `withdrawal-finish`가 본인확인 지우기를 부르지 않음 |

`test-int/maintenance-round.int.test.ts`를 다시 센 결과: 지금은 core 3/3, identity 1/2, ops 2/2, payment 2/2, purchase 4/4가 실패하고(ticket은 바꾸지 않아 1/1 그대로), 임시 고침에서는 모두 통과한다. 앞에서 확인한 다른 틀린 구현은 되풀이하지 않았다.

## 리뷰

### 시험 리뷰

시험 커밋 `7775208bc`를 계획·정본과 견줘 읽었다(2026-12-15). 시험은 다시 돌리지 않았다. '통과한다'는 글을 따라가 판단한 것이다. 이 가지에는 앞 묶음의 시험 고침 `8b066eeec`(payment-schema의 0043)을 먼저 옮겨 담았다.

**지적**

- **RV-01 (중간) 정비 역할의 권한을 필요보다 넓혀도 통과하는 자리가 남는다.**
  - 자리: ops·purchase·payment·core의 `test-int/maintenance-round.int.test.ts`(③⑤④①). 멱등 기록 표만 AZ-T17 ⑧이 칸마다 정확히 본다.
  - 까닭: 목표 2는 '늘리는 권한은 그 일의 문장이 쓰는 칸뿐'인데, 새 권한 다섯 표는 몇 칸의 읽기 거절만 본다. ③에는 거절 단언이 하나도 없다.
  - 통과하는 틀린 구현:
    - ops `GRANT UPDATE ON "ops_alert_record"`(계획은 `UPDATE ("id")`): 정비 로그인이 경보 기록의 내용과 받은 시각을 고칠 수 있다.
    - purchase `GRANT SELECT ON "order_event"`(계획은 네 칸), `purchase_order`의 금액·좌석 칸 읽기나 `INSERT`·`UPDATE`: 예매자 이름·전화번호·계정 세 칸의 읽기만 막혀 있으면 통과한다.
    - payment `webhook_receipt`의 `UPDATE`, core·purchase `stat_snapshot`의 표 전체 `SELECT`나 `UPDATE`.
  - 고치는 법: 다섯 표(`ops_alert_record`·`order_event`·`purchase_order`·`webhook_receipt`·`stat_snapshot`)에서 정비 역할의 권한을 통째로 견준다. 표의 모든 칸 × `SELECT`·`INSERT`·`UPDATE`를 `has_column_privilege`로, `DELETE`·`TRUNCATE`를 `has_table_privilege`로 읽어 §3.1의 표와 정확히 같은지 본다. 칸 목록은 DB에서 읽어 새 칸이 생겨도 드러나게 하고, 읽는 함수는 `maintenance-round.ts`에 하나 두어 같이 쓴다. 지금 `roles.sql`에 이미 있는 권한(예: ops의 세 칸 읽기)도 기대값에 든다.
- **RV-02 (낮음) 탈퇴 뒤 정리의 둘째 연결은 보이지 않는다.** ⑧의 대역은 첫 질의에서 던지므로, `withdrawal-finish` 안에서 나중에 부르는 본인확인 지우기가 다른 연결을 써도 드러나지 않는다. ②에는 탈퇴 중인 계정이 없어 그 길이 돌지 않는다. 지금 `identityMaintenanceTasks`는 연결을 하나만 받으므로 그 모양을 바꾸지 않는 한 생기지 않고, 생겨도 42501로 실패해 조용하지 않다. 고치는 법: ②에 유예가 지난 탈퇴 계정과 본인확인 행을 하나 두고 정리되는지 본다.

**문제없다고 확인한 것**

- **오류 없이 0건만 지우는 구현**: core 멱등 기록은 권한만 있고 정책이 없으면 사흘 지난 행이 남아 ①이 걸린다. 같은 병이 다른 일에도 있는지 보았다. 행 보안이 켜진 표 가운데 정비 일이 쓰는 것은 공연·회차·판매 자격 명단이고, 정비 역할의 정책이 0008에 이미 있다. 이 묶음이 쓰는 ops·purchase·payment 표에는 행 보안이 없다.
- **빈 표라서 성공하는 일**: 한 바퀴 시험에 씨앗이 없는 일 가운데 여러 문장을 도는 것은 이미 정비 역할과 실제 행으로 본 시험이 있다(payment 보존, core 명단·후기). core 알림과 ops 소명 계정 지우기는 일마다 한 문장이라 빈 표에서도 권한이 확인된다.
- **실패하는 일을 목록에서 빼는 구현**: 이름 목록 전체를 정확히 견주고, ④⑤⑥은 실제 조립이 넘긴 것을 받는다. ops는 ⑨도 본다.
- **개인정보의 기한**: 본인확인 처리 기록과 리프레시 해시는 지난 것과 남은 것을 함께 두고 남은 행의 ID까지 본다. 멱등 기록은 DB 시계로 23시간·25시간 양쪽을 조건 없는 읽기와 지우기로 본다. 나이는 두 시계의 차이보다 넉넉하다.
- **identity의 연결**: ⑧이 실제 `relay.ts`를 불러 일 스물의 연결을 하나씩 보고, 두 주소를 바꾸거나 정비 주소로 대신하는 구현을 잡는다. ②는 정비 로그인이 여섯 표를 읽지 못하는 것도 본다.
- **실패 수 0**: 리더가 아니고 깨어나기 전의 파드에서도 0이 있고, 성공 시각은 내지 않는다.

**시험이 정한 것의 판단**(여섯 모두 본다)

1. `relay.ts`를 실제로 조립하는 쪽이 소스 글 확인보다 강하다. 이음 설정 때문에 스물인 것도 지금 코드와 맞다.
2. Kafka에 잇기 전에 멈추고 빈 글도 없는 것으로 보는 것은 다른 두 릴레이의 뜻과 같고, 잘못된 설정이 바깥에 흔적을 남기지 않아 옳다.
3. 운영 Secret은 저장소에서 볼 수 없으므로 안내의 키 넷을 정확히 견주는 것이 할 수 있는 가장 나은 확인이다. 실제 Secret에 키가 들었다는 증거는 아니다.
4. 본인확인 처리 기록을 더한 것은 꼭 필요했다.
5. 서비스 역할의 일만 빼고 나머지를 모두 도는 것이 옳다. 새 일이 조용히 빠지지 않는다.
6. `stat_snapshot`을 지우기 표에 넣은 것은 새 정본과 같다.

**구현 담당에게(시험이 고정된 뒤)**

- 권한은 §3.1의 글자 그대로 준다. ops는 `UPDATE ("id")`이고 표 전체가 아니다.
- `identityMaintenanceTasks`는 지금처럼 연결 하나만 받게 둔다.
- 시험이 보지 않는 것: identity 릴레이가 끝날 때 서비스 연결도 닫는지(§3.2), 경보 설명의 글(§3.5).
- 합칠 때는 앞 묶음의 리뷰 커밋 `c4324219f`도 함께 있어야 한다. 이 가지에는 시험 고침만 옮겨 담아, 앞 묶음의 시험 고정 기록이 빠져 있다.

판정: 높음 0, 중간 1(RV-01), 낮음 1. **고침 필요**, 시험을 고정하지 않는다. 시험 담당이 RV-01을 고치면 그곳만 다시 본다.

**RV-01·RV-02의 고침을 봤다**(2026-12-15, 시험 커밋 `71c6ada0b`). 시험은 다시 돌리지 않았다.

- **RV-01 닫힘.** 다섯 표의 모든 칸 × 읽기·넣기·고치기와 표의 지우기·비우기를 정확히 견준다. 칸 목록은 DB에서 읽고, 물려받은 권한과 `PUBLIC`에 열린 권한까지 든다. 기대값을 §3.1에 지금 `db/roles.sql`이 이미 준 권한을 더한 것과 글자로 대조했고 모두 같다. 다섯 표의 권한을 정비 역할에 주는 마이그레이션은 없다.

  | 표 | 이미 있는 권한(`roles.sql`) | §3.1이 더하는 것 | 시험의 기대값 |
  | --- | --- | --- | --- |
  | core·purchase `stat_snapshot` | 없음 | 읽기 `taken_at`, 넣기, 지우기 | 읽기 `taken_at`, 넣기 모든 칸, 지우기 |
  | ops `ops_alert_record` | 읽기 `id`·`alert_id`·`received_at`, 지우기 | 고치기 `id` | 읽기 그 셋, 고치기 `id`, 지우기 |
  | payment `webhook_receipt` | 지우기 | 읽기 `pg`·`dedup_key`·`received_at` | 읽기 그 셋, 지우기 |
  | purchase `order_event` | 지우기 | 읽기 `order_id`·`occurred_at`·`seq`·`to_status` | 읽기 그 넷, 지우기 |
  | purchase `purchase_order` | 지우기 | 읽기 `id`·`status`·`event_seq` | 읽기 그 셋, 지우기 |

  통계 모으기(`MAINTAIN`)는 견주지 않는다. 이 묶음이 바꾸지 않고, 표의 내용을 읽거나 고치는 권한이 아니다.
- **RV-02 닫힘.** 유예가 지난 탈퇴 계정이 `DELETED`가 되고 이름·전화번호·이메일 칸이 비며, 본인확인 행은 없어지고 처리 기록만 남는지 본다. 본인확인 지우기가 정비 연결을 쓰면 42501로 일이 실패해 걸린다.

판정: 새 지적 0. **시험을 고정한다**(시험 커밋 `71c6ada0b`). '구현 담당에게'는 그대로다.

## 시험 결과

2026-12-15, 구현 담당. 바탕은 시험을 고정한 `310f373cf`이고 시험 파일·건너뛰기 표시·시험 설정은 고치지 않았다. 통합 시험은 Docker 자리(`mtask-1214`)를 잡아 PostgreSQL 18에서 돌렸고 모두 첫 실행에 통과했다.

| 본 것 | 명령 | 결과 |
| --- | --- | --- |
| FMT ①~⑥과 관련 통합 시험 | `vitest run --config vitest.integration.config.mjs test-int/maintenance-round test-int/migrate-hooks …`(서비스마다) | 아래 표, 모두 통과 |
| FMT ⑦⑧⑨와 단위 시험 전체 | `vitest run --maxWorkers=8`(서비스 여섯과 platform) | platform 925(건너뜀 1), identity 860, ops 2,178, ticket 613, core 1,609, payment 3,753, purchase 4,813 통과 |
| core 마이그레이션 시험 | `node --test "test/migration-*.test.ts"` | 24/24 |
| 도구 시험 | `node --test tools/ci/{migration-check,partition-functions,alert-rules,f09-2-t3}.test.mjs deploy/workloads/test/workloads.test.mjs tools/local/demo-objects.test.mjs` | 118/118 |
| 마이그레이션 검사 | `node tools/ci/migration-check.mjs check`·`roles`·`n1 --base 310f373cf` | 셋 다 끝 코드 0. `squawk`는 이 PC에 실행 파일이 없어 돌리지 않았다(CI 몫) |
| 경보 검사 | `node tools/ci/alert-check.mjs` | 통과(경보 140개) |
| 형 검사·빌드·린트 | `pnpm exec turbo run typecheck build`(서비스 여섯과 platform), `pnpm lint` | 26/26, 통과 |
| 문서 | `python tools/doc-check/check_all.py` | 오류 0 |

| 서비스 | `maintenance-round`·`migrate-hooks`와 함께 돌린 파일 | 합 |
| --- | --- | --- |
| core | `idempotency-rls`·`idempotency-migration`·`notify-maintenance`·`rls` | 50/50 |
| identity | 없음 | 9/9 |
| ops | `appeal-account-purge` | 11/11 |
| payment | 없음 | 9/9 |
| purchase | `relay-app` | 19/19 |
| ticket | `f0511-relay` | 11/11 |

- ops 단위는 첫 실행에서 화면 원본을 읽는 파일 둘(10개)이 실패했다. 콘솔의 의존 패키지를 설치하지 않은 탓(`@peaket/validation`을 찾지 못함)이고, 설치한 뒤 그 둘만 다시 돌려 39/39다.
- **시험 이의**: 없음.
- **계획에 없던 것 하나**: `MaintenanceRunner`의 실패 로그가 쿼리 오류의 매개변수 값(계정 ID 등)을 그대로 남기고 있었다. identity의 정비 일이 이제 실제로 돌므로, 요청 로그와 같은 규칙(`queryErrorInfo`, ASVS v5.0.0-16.2.5)으로 쿼리 틀과 DB 오류 코드만 남긴다. 이 동작을 보는 시험은 없고, 임시 스크립트로 값이 빠지는 것만 봤다.
- **시험이 보지 않는 것**: 릴레이가 끝날 때 서비스 연결도 닫는 것은 코드로만 확인했다.
- **배포 전에 할 일**: 운영 Secret `identity-svc-relay-secrets`에 `PEAKET_DATABASE_URL`이 없으면 identity 릴레이가 시작하지 않는다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | fix-maintenance-tasks-plan | claude-opus-5-5 | 2026-12-14T19:38:40+09:00 | 2026-12-14T20:14:20+09:00 |
| test | fix-maintenance-tasks-test | claude-opus-5-5 | 2026-12-14T20:17:00+09:00 | 2026-12-14T23:58:10+09:00 |
| review | fix-maintenance-tasks-review | claude-opus-5-5 | 2026-12-14T23:59:00+09:00 | 2026-12-15T00:01:04+09:00 |
| test | fix-maintenance-tasks-test | claude-opus-5-5 | 2026-12-15T00:02:31+09:00 | 2026-12-15T00:15:36+09:00 |
| review | fix-maintenance-tasks-review | claude-opus-5-5 | 2026-12-15T00:17:04+09:00 | 2026-12-15T00:17:23+09:00 |
| impl | fix-maintenance-tasks-impl | claude-opus-5-5 | 2026-12-15T00:18:30+09:00 | 2026-12-15T00:48:30+09:00 |
