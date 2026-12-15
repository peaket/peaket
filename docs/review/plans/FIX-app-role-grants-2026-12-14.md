# 작업 계획: FIX-app-role-grants-2026-12-14 — 네 서비스의 앱 역할에 쓰는 만큼의 표 권한을 준다

- **묶음**: `FIX-app-role-grants-2026-12-14`(F-09-2·BAS-060), 등급 B(`Batch-Grade` 꼬리말 없음). 차례는 plan → test → review(시험 리뷰) → impl → 게이트 → 기록이다(docs/architecture.md §8.6, ADR-0372).
- **바탕**: 가지 `fix/app-role-grants-2026-12-14`, 기준 `f6a857d26`. `db/roles.sql`을 함께 고치므로 FIX-maintenance-tasks-2026-12-14 뒤에 합친다.
- **말 풀이**: **앱 역할**은 서비스가 업무 데이터를 읽고 쓸 때 쓰는 DB 역할 `<서비스>_app`이다. **DDL 역할**은 표를 만드는 마이그레이션 잡의 역할이고, 만든 표의 **주인**이 된다. 주인은 권한을 따로 받지 않아도 모든 일을 할 수 있다. 42501은 권한 없음을 뜻하는 DB 오류 번호다.

## 감독에게

1. **맡은 줄이 없다.** 이 일은 BAS-060 몫이었다. F-09-2 계획 P4가 '서비스별 `db/roles.sql`(앱 DML·릴레이·정비 역할)'이라고 적었지만 앱 몫은 만들지 않았고, BAS-060은 `[x]`다. FIX-invariant-m3의 RV-03도 '표마다 권한을 주는 단계(BAS-060)'로 넘겼다. 남은 줄 INF-050·F-09-12·F-09-1에는 이 말이 없다. 그래서 묶음을 만든다.
2. **[추천 적용] 권한은 표마다 동사(읽기·넣기·고치기·지우기)까지만 좁힌다.** 칸까지 좁히는 것은 보존 전용 표 하나뿐이다(§3.1). 네 서비스는 앱 역할이 하나라 칸을 더 좁혀도 막는 것이 적고, 칸이 늘 때마다 고쳐야 한다.
3. **[이 묶음 밖, 소유자·F-09-12 몫] 로그인 사용자를 만드는 길이 없고 정본끼리 이름이 어긋난다.** docs/devops.md §8.3은 '로그인하지 않는 그룹 역할에 권한을 주고 사용자 둘을 구성원으로 둔다'인데, `infra/modules/db-secrets/secrets-plan.json`·`deploy/data`는 그룹 이름인 `<서비스>_app`을 로그인 사용자로 쓴다. 이 묶음은 그룹에 권한을 주므로 어느 쪽으로 정해도 그대로 쓴다(§6).
4. **[알림, 다른 묶음] 이미 있는 통합 시험 하나가 깨져 있다.** ticket `account-merge-reads.int.test.ts` 'IR-01 ②'는 0025가 마지막 파일이라고 보고 적용 기록에서 0025만 지운다. F-09-2-maintenance-functions의 0026이 더해져 '적용 순서가 파일 순서와 다르다'로 실패한다. 그 묶음의 시험 담당 몫이다.

## 1. 사실

### 1.1 지금 무엇으로 붙는가

| 무대 | identity·payment·purchase·ticket | core·ops | 근거 |
| --- | --- | --- | --- |
| 로컬 데모 | `<서비스>_app` 로그인이 **DB와 표의 주인**이다. 권한 문장이 없어도 된다 | 마이그레이션은 슈퍼유저가 하고, 앱은 `core_app` 등의 구성원 로그인으로 붙는다 | `tools/local/demo-objects.mjs` `demoDatabaseInitSql`·`demoCoreRolesSql` |
| 로컬 v1·kind e2e | 슈퍼유저 `postgres` | 띄우지 않거나 슈퍼유저 | `tools/local/v1-objects.mjs`, `tools/local/e2e/*.e2e.mjs` |
| CI·로컬 통합 시험 | 슈퍼유저 `postgres`. 새 정비 시험만 실제 로그인 | 대부분 슈퍼유저, 행 보안 시험은 앱 로그인 | `test-int/postgres.ts` |
| 스테이징·운영 | **값이 아직 없다**(README뿐). Secret 이름과 사용자 이름 `<서비스>_app`만 정해져 있다 | 같음 | `deploy/envs/{staging,prod}`, `secrets-plan.json` |

### 1.2 앱 역할이 실제로 가진 권한

주인도 슈퍼유저도 아닌 DDL 역할로 여섯 마이그레이션을 새 PostgreSQL 18에 올리고, 앱 역할의 구성원 로그인으로 셌다(2026-12-14, 파티션 조각은 빼고 실행기 기록 표는 넣음).

| 서비스 | 표·보기 | 읽기 | 넣기 | 고치기 | 지우기 | `outbox_seq` |
| --- | --- | --- | --- | --- | --- | --- |
| identity | 34 | 0 | 0 | 0 | 0 | 없음 |
| payment | 44 | 0 | 0 | 0 | 0 | 없음 |
| purchase | 32 | 0 | 0 | 0 | 0 | 없음 |
| ticket | 31 | 0 | 0 | 0 | 0 | 없음 |
| core | 70 | 57 | 28 | 26 | 13 | 있음 |
| ops | 81 | 81 | 78 | 70 | 47 | 있음 |

core는 0004의 기본 권한(새 표 읽기)과 표마다의 문장으로, ops는 0015의 기본 권한(새 표 네 동사)과 되돌리는 문장으로 준다.

### 1.3 정본이 요구하는 것

- 마이그레이션 잡은 DDL 역할, 앱은 DML 역할만 쓴다(docs/devops.md §7.2 '실행 잠금과 권한', ASVS v5.0.0-13.2.2). 표는 마이그레이션 역할이 갖고 권한은 그룹 역할에 준다(§8.3).
- `order_event`는 덧붙이기만 한다(ADR-0113 결정 2). 보존 전용 스키마 `retention`은 서비스 역할이 읽지 못한다(docs/data.md §6).
- 네 서비스의 표마다 앱이 무엇을 할 수 있는지는 어디에도 없다.

### 1.4 AWS에 처음 올리면

- **확인한 것**: 마이그레이션 잡은 성공한다. 그 뒤 앱 역할의 첫 읽기가 `42501 permission denied for table account`다. 네 서비스의 DB 질의가 모두 이렇게 된다. Outbox 릴레이와 정비 일은 자기 권한이 있어 돈다(identity의 업무 정비 일은 서비스 역할로 옮기므로 함께 막힌다).
- **코드로만 본 것**: identity는 본인확인 제공자를 켜면 시작 때 키 판을 DB에서 세므로(`assertKeyVersions`) 파드가 뜨지 않는다.
- **추측**: 나머지 셋은 파드가 뜬 뒤 예매·결제·발권 요청이 5xx가 된다. DB를 보지 않는 준비 확인이면 카나리까지 정상으로 보일 수 있다.
- **그보다 먼저 막히는 것**: 로그인 사용자를 만들어 그룹에 넣는 SQL이 저장소에 없다(§6).

## 2. 목표와 비목표

1. DDL 역할로 올린 새 DB에서 네 서비스가 앱 역할만으로 자기 일을 모두 한다.
2. 앱 역할은 코드에 문장이 있는 표와 동사만 갖는다.
3. 새 표나 새 문장을 더하면서 권한을 빠뜨리면 DB 없이 도는 CI 검사에서 막힌다.

비목표: core·ops의 권한 방식 바꾸기, 로그인 사용자와 비밀, 로컬 데모의 앱 로그인을 주인에서 떼기(§6), 행 보안.

## 3. 고침

### 3.1 권한의 자리와 꼴

네 서비스의 `db/roles.sql`에 앱 절을 더한다. 매 마이그레이션 실행 끝에 한 트랜잭션으로 다시 적용되므로 **새 마이그레이션 번호가 없다**.

```sql
-- 앱 역할의 표 권한(docs/data.md §2 '앱 역할의 표 권한'). 새 표는 여기나 '앱이 쓰지 않는 표'에 적는다(tools/ci/app-role-grants.mjs가 본다).
DO $$ BEGIN  -- 손으로 넓힌 권한과 이제 쓰지 않는 권한을 거둔다. 앱 역할이 표 주인인 데모에서는 거두지 않는다
  IF NOT pg_has_role('ticket_app', (SELECT relowner FROM pg_class WHERE oid = 'public.outbox'::regclass), 'USAGE') THEN
    REVOKE ALL ON ALL TABLES IN SCHEMA public FROM "ticket_app";
  END IF;
END $$;
GRANT SELECT, INSERT, UPDATE ON "ticket" TO "ticket_app";
-- …표마다 한 줄, 이름순
GRANT INSERT ON "outbox" TO "ticket_app";
GRANT USAGE ON SEQUENCE "outbox_seq" TO "ticket_app";
-- 앱이 쓰지 않는 표: peaket_migration(마이그레이션 실행기)
```

- **주인 확인이 꼭 있어야 한다.** 실제 DB에서 확인 없이 돌리면 데모처럼 앱 역할이 주인인 DB에서 주인 자신이 `outbox`를 읽지 못한다(42501). 확인을 넣으면 그대로 돌고, DDL 역할이 주인인 DB에서는 손으로 준 `DELETE`가 거둬진다.
- `GRANT ALL`, `GRANT … ON ALL TABLES`, `ALTER DEFAULT PRIVILEGES`, `PUBLIC`, `WITH GRANT OPTION`, `TRUNCATE`·`REFERENCES`·`TRIGGER`는 쓰지 않는다. 기본 권한은 새 표의 문제를 조용히 덮고, ops처럼 되돌리는 문장이 쌓인다.
- 문장의 첫 낱말만 봐서는 모르는 권한 다섯을 함께 준다.

| 경우 | 필요한 것 | 확인한 예 |
| --- | --- | --- |
| `ON CONFLICT … DO UPDATE` | 고치기와 읽기 | ticket `scanner_seq`·`scanner_readiness`·`scanner_queue_report`, identity `account_hold`·`admin_known_source`, payment `seller_kyc`·`toss_seller` |
| `SELECT … FOR UPDATE`(`FOR SHARE` 등 다른 행 잠금도) | 고치기 | identity `account_hold` 지난 행 지우기 |
| `returning`이나 지우기의 `where` | 그 칸 읽기 | identity `reauth_token_use` |
| 부른 사람 권한으로 도는 트리거 | 트리거가 쓰는 표의 동사 | ticket `ticket_event_start`(넣기·고치기·지우기), purchase `order_event`(읽기) |
| `security_invoker` 보기 | 보기와 바탕 표 둘 다 | payment `receivable_move`·`receivable_movement` |

- identity `retention.verification_record`: `USAGE ON SCHEMA retention`, `INSERT`, `DELETE`, `SELECT ("account_id", "delete_at")`. 탈퇴 때 옮겨 넣고 기한 뒤 지우는 데 드는 만큼이고, 옮긴 기록 `source_record`는 읽지 못한다.
- 정비·릴레이 연결로만 도는 문장(예: payment `webhook_receipt` 지우기)은 앱에 주지 않는다. 덧붙이기만 하는 표(`order_event`, 감사 표)의 고치기·지우기도 주지 않는다. 문장이 있는데 정본이 막는 표가 나오면 권한을 주지 말고 감독에게 올린다.

### 3.2 표 × 권한을 뽑는 법

두 길로 뽑아 서로 맞춘다. 2026-12-14에 원형으로 돌려 봤다.

1. **소스에서(빠짐을 막는다)**: `src/`의 Drizzle 호출(`insert`·`update`·`delete`·`from`·조인)과 SQL 글을 표 × 동사로 모은다. 표 이름은 Drizzle 표 정의와 마이그레이션의 표 만들기·이름 바꾸기·지우기로 맞춘다. 플랫폼 공용 문장(Outbox·보류·멱등 기록)도 넣는다. `ON CONFLICT DO UPDATE`와 행 잠금은 고치기로 센다.
2. **실제 문장에서(이유를 밝힌다)**: 통합 시험의 서비스 연결에 PostgreSQL 설정 `debug_print_rewritten=on`과 `client_min_messages=log`를 켠다. 그러면 서버가 문장마다 필요한 권한(표, 동사, 읽고 쓰는 칸)을 알림으로 준다. 트리거와 보기 안쪽까지 나온다.

- 결과: ticket 30개 표와 identity 33개 표는 모든 동사가 두 길에서 같았다. 다른 것은 위 표의 경우와 시험이 직접 넣고 읽은 것뿐이다. payment는 시험 파일 43개 가운데 16개까지만 돌고 PC가 바빠 멈췄으며, 돈 만큼은 어긋나지 않았다. purchase는 소스만 봤다(표·보기 43개와 31개).
- 2는 구현 담당이 목록을 처음 만들 때 쓰는 **일회용 방법**이다. 저장소에 남기지 않는다.

### 3.3 빠지지 않게 막는 검사

`tools/ci/app-role-grants.mjs check`를 더하고 `.github/workflows/migration-check.yml`의 `roles` 다음 단계로 부른다. DB 없이 돈다. 네 서비스마다:

1. 마이그레이션을 차례로 읽어 남는 표·보기가 앱 절의 `GRANT`나 '앱이 쓰지 않는 표' 가운데 **꼭 한 곳**에 있다. 없는 표를 적어도 실패다.
2. 소스의 표 × 동사가 모두 권한 안에 있다.
3. 권한에 있는데 소스에 문장이 없으면 같은 줄에 까닭(`-- 까닭: …`)이 있다.
4. §3.1의 금지 문장이 없고, 덧붙이기만 하는 표에 고치기·지우기가 없고, 주인 확인이 있다.

끝 코드는 0 같음, 1 위반(표·동사·파일 줄을 적는다), 2 파일·인자 오류다.

### 3.4 통합 시험을 앱 역할로 돌리기

- `packages/platform/test-int/app-role.setup.ts`를 네 서비스의 `vitest.integration.config.mjs` `setupFiles`에 건다. 시험 파일은 고치지 않는다.
- 하는 일: 슈퍼유저 주소이면서 `application_name`이 있는 연결(`createDatabase`가 만든 서비스 연결)은 그 DB의 마이그레이션이 끝났으면 `role=<서비스>_app`으로 연다. 이름이 없는 `pg.Client`(씨앗·확인용)와 마이그레이션 연결은 그대로 둔다. purchase·payment 시험처럼 여러 서비스의 DB를 쓰면 DB에 있는 표로 역할을 고른다.
- 시험이 서비스 연결로 트리거·함수·표를 만드는 장애 주입은 그 문장만 슈퍼유저로 돌린다. 서비스 코드는 DDL을 보내지 않고, 검사 3.3이 `src/`의 DDL을 거절한다.
- 첫 연결 때 슈퍼유저로 Outbox 파티션을 만들어 둔다(운영에서는 릴레이가 만든다).
- 앱 역할로 돌 수 없는 파일은 `PENDING` 목록에 까닭과 함께 둔다. 목록에 없는 파일이 슈퍼유저로 돌면 실패하고, 목록에 있는데 앱 역할로 통과하는 파일도 실패한다(줄기만 한다).
- 원형으로 ticket 전체를 돌린 결과: 37개 파일 가운데 19개가 손대지 않고 통과했다(통과 206, 실패 28, 건너뜀 48). **서비스 문장이 권한이 없어 실패한 것은 없었다.** 실패는 시험의 트리거 만들기 등 DDL 15곳, 시험이 서비스 연결로 만들던 Outbox 파티션 없음 9곳, 파티션 함수·릴레이·시스템 표를 서비스 연결로 만진 시험, 다른 연결의 잠금 기다림을 세는 시험이다. 둘은 기준 트리에서도 실패한다(위 알림 4, `apps/web` 의존 미설치).

### 3.5 배포 차례

1. DDL 역할은 표 주인이고 역할을 만들 권한(`CREATEROLE`)이 있다. 슈퍼유저는 아니다.
2. 마이그레이션 잡(PreSync)이 표 → 파티션 → `db/roles.sql` 차례로 돈다. 새 표와 권한이 새 파드보다 먼저 생긴다.
3. 로그인 사용자를 그룹에 넣는다(처음 한 번, F-09-12).
4. 역할 기본값(`deploy/data/generated/role-defaults.sql`)을 넣고 파드를 올린다.

**권한을 줄일 때는 한 배포 늦춘다.** `roles.sql`은 옛 파드가 도는 동안 적용되므로, 문장을 지운 판을 먼저 내고 다음 판에서 권한을 뺀다. 검사 3.3의 3은 그동안 `-- 까닭: 앞 판이 쓴다`로 지난다.

## 4. 시험 계획

이름 머리는 `BAS-060 FAG`, 권한 시험에는 `[ASVS v5.0.0-13.2.2]`를 단다.

| 번호 | 파일 | 단언 |
| --- | --- | --- |
| ① | `tools/ci/app-role-grants.test.mjs`(새) | 실제 저장소 네 서비스가 끝 코드 0이고, 본 표의 수가 마이그레이션에서 따로 센 수와 같다(0개를 보고 통과하지 않게) |
| ② | 같은 파일 | 작은 가짜 서비스로 §3.3의 1~4를 어긴 것마다 끝 코드 1이고 표·동사 이름이 나온다. 이름 바꾼 표, 지운 표, 여러 줄에 걸친 Drizzle 정의, `${표}`로 쓴 SQL, 주석 속 SQL을 가른다 |
| ③ | 네 서비스 `test-int/app-role-grants.int.test.ts`(새) | `serviceStage`의 실제 앱 로그인으로, DB가 말하는 표 × 네 동사(와 칸 권한)가 `roles.sql`에 적힌 것과 **정확히 같다**. 슈퍼유저·주인이 아니고 `TRUNCATE`·표 만들기는 42501이다. 정비·릴레이 역할의 권한은 그대로다 |
| ④ | ③과 같은 파일 | 손으로 준 권한은 다음 마이그레이션 실행이 거두고, 앱 역할이 주인인 DB(데모 꼴)에서는 실행 뒤에도 주인이 `outbox`를 읽는다 |
| ⑤ | ③과 같은 파일 | 서비스마다 위험한 경우 하나: ticket 넣기의 트리거, identity 보존 표(넣기·기한 지우기는 되고 `source_record` 읽기는 42501), payment `receivable_move` 넣기, purchase `order_event` 고치기·지우기 42501 |
| ⑥ | `packages/platform/test-int/app-role.setup.int.test.ts`(새) | 서비스 연결의 `current_user`가 앱 역할이고 씨앗 연결은 슈퍼유저다. 마이그레이션 전 DB와 `PENDING` 파일은 그대로다 |
| ⑦ | 네 서비스의 기존 통합 시험 | 설정만 바꿔 앱 역할로 통과한다. CI의 지금 잡이 그대로 돈다 |

**걸려야 하는 틀린 구현**

| 틀린 구현 | 걸리는 시험 |
| --- | --- |
| `GRANT … ON ALL TABLES`나 기본 권한으로 한 번에 줌 | ②③ |
| 새 표를 만들고 권한을 빠뜨림 | ①② |
| `ON CONFLICT DO UPDATE`·`FOR UPDATE`·`returning`·트리거·보기 바탕 표의 권한을 빠뜨림 | ⑤⑦ |
| 시퀀스 권한을 빠뜨림 | ⑦(Outbox에 넣는 모든 시험) |
| 주인 확인 없이 거둠 | ④ |
| 정비 문장의 지우기를 앱에도 줌, `order_event` 고치기를 줌 | ③⑤ |
| 앱 역할로 바꾸지 못하면 조용히 슈퍼유저로 돎 | ⑥, `PENDING` 검사 |
| 보존 표 전체 읽기 | ⑤ |

## 5. 확인과 위험

- 명령: `node tools/ci/app-role-grants.mjs check`, `node --test "tools/ci/*.test.mjs"`, 네 서비스와 platform의 통합 시험, `node tools/ci/migration-check.mjs roles`, `node --test tools/local/demo-db-roles.test.mjs`, `pnpm typecheck`, `pnpm lint`, `python tools/doc-check/check_all.py`.
- 어림 2일 [가정]. 큰 몫은 purchase(통합 시험 파일 93개)와 `PENDING` 정리다. 2일을 넘으면 §3.4를 purchase·payment 몫과 identity·ticket 몫으로 나눈다. §3.1·§3.3은 나누지 않는다.
- 소스 읽기는 정규식이라 변수에 담긴 SQL 조각은 놓칠 수 있다. 그런 문장은 ⑦이 잡는다. 시험도 없는 문장은 둘 다 놓친다.
- `REVOKE` 뒤 `GRANT`가 한 트랜잭션이라 다른 연결은 빈 권한을 보지 않는다 [가정, ④에서 도는 연결 하나로 본다].
- 데모의 앱 역할은 계속 주인이라 이 묶음만으로 데모가 앱 권한으로 돌지는 않는다.

## 6. 넘기는 것

1. **로그인 사용자와 이름(F-09-12·F-09-4)**: 로그인 둘을 만들고 그룹에 넣는 SQL, 그룹 이름과 로그인 이름 가르기. `role-defaults.sql`의 시간 한도는 로그인 사용자에게 걸어야 듣는다(역할 설정은 구성원에게 이어지지 않는다). core의 파트너·관제·검색·알림 역할과 `ops_partner`의 로그인은 `secrets-plan.json`에 없다.
2. **로컬 데모를 앱 역할로 돌리기**: DB 주인을 `<서비스>_ddl` 로그인으로 나누고 앱 로그인에서 `CREATEROLE`을 뺀다. 릴레이의 Outbox·정비 주소와 시드도 함께 바뀌고 kind 실행이 있어야 한다. F-09-2-demo-roles의 고정 시험(F092D)도 고친다. AWS에 올리기 전에 이것으로 끝에서 끝까지 한 번 보는 것을 권한다.
3. **시작 때 역할 확인**: core의 `assertDatabaseRole`처럼 주인·슈퍼유저로 붙으면 시작을 멈추는 확인을 네 서비스에도 둔다. 데모를 바꾼 뒤에 할 수 있다.

## 실패 확인

### ①② 검사 스크립트(`tools/ci/app-role-grants.test.mjs`)

명령은 `node --test tools/ci/app-role-grants.test.mjs`다. Docker가 필요 없다.

- **구현 전**: 28개 모두 실패. 검사 스크립트가 없고(27개) CI 단계가 없다(1개).
- **올바른 임시 구현**(검사 스크립트, 네 서비스의 앱 절, CI 단계): 28개 모두 통과. 본 표의 수는 identity 34·payment 44·purchase 32·ticket 31로 §1.2와 같다. 임시 구현은 커밋하지 않았다.
- **틀린 구현 31개**: 29개를 잡았다. 남은 둘은 결과가 같은 변경이다. 기본 권한 금지를 지워도 `TABLES`가 없는 표로 걸려 1로 끝나고, 폴더 없음 확인을 지워도 다음 확인이 2로 끝낸다.
- **쓰는 중에 고친 거짓 통과**: 처음 쓴 '금지한 꼴' 10개가 구현 없이도 통과했다. node는 스크립트 파일이 없어도 1로 끝나는데 시험이 끝 코드만 봤다. 지금은 네 서비스의 `<서비스>-svc: 표 N개` 줄이 모두 있고 그 서비스 이름이 든 까닭 줄이 있어야 막은 것으로 센다.

시험이 고른 꼴(계획에 없던 것): 표 수는 `<서비스>-svc: 표 N개`, 위반은 `<서비스>-svc`·표·동사·소스 자리(`src/…`)를 한 줄에 적는다. 앱이 쓰지 않는 표는 `-- 앱이 쓰지 않는 표: 이름(까닭), 이름(까닭)` 한 줄이다.

### ③~⑥ 실제 PostgreSQL 시험 — 썼으나 아직 한 번도 돌리지 않았다

Docker 자리를 다른 작업에 양보해(감독 지시, 2026-12-14) 구현 전 실패도, 올바른 임시 구현의 통과도, 틀린 구현의 실패도 **보지 못했다**. 본 것은 형 검사뿐이다(platform과 네 서비스의 `tsc --noEmit`, 오류 0). 실패를 보기 전에는 시험 리뷰·고정으로 넘기지 않는다.

- ③~⑤: 네 서비스의 `test-int/app-role-grants.int.test.ts`와 공용 자 `packages/platform/test-int/app-role-stage.ts`
- ⑥: `packages/platform/test-int/app-role.setup.int.test.ts`. 보는 것은 `app-role-connection.ts`(연결 가로채기)·`app-role.setup.ts`·`app-role-pending.ts`다. 마지막 시험은 ⑦의 `setupFiles` 연결이 있어야 통과한다.
- 명령(파일 하나씩): 그 폴더에서 `npx vitest run --config vitest.integration.config.mjs --maxWorkers 1 test-int/<파일>`

### ⑦ 기존 통합 시험 — 미완

네 서비스 `vitest.integration.config.mjs`의 `setupFiles` 연결만 따로 커밋했다. 기존 시험은 하나도 앱 역할로 돌리지 않았고 `PENDING`도 비어 있다. 이 연결만 합치면 기존 통합 시험이 깨질 수 있으니 ⑦을 마칠 때까지 합치지 않는다.

### 정하지 못한 것

1. 소스에 있지만 정비 연결만 부르는 문장(payment `webhook_receipt` 지우기)을 검사 스크립트가 예외로 아는 표기가 §3.3에 없다. 임시 구현은 `-- 앱이 하지 않는 일: 표 동사(까닭)` 주석을 썼고, ①②에는 이 표기의 시험이 없다.
2. §3.4의 '`PENDING`에 있는데 앱 역할로 통과하면 실패'는 그 파일을 앱 역할로 한 번 더 돌려야 알 수 있다. 시험에 넣지 않았다.
3. 덧붙이기만 하는 표는 `order_event`만 시험한다. 감사 표의 이름 목록이 계획에 없다.

## 리뷰

### 시험 리뷰

- **판정: 시험 고정.** 계획과 시험 커밋 `5000fc8a0`·`5f187917a`·`4b7f19fbf`·`c5ca6ba52`을 대조했고, 시험 파일은 고치지 않는다. B등급 코드 묶음이므로 구현 리뷰 커밋은 두지 않는다.
- **구현 전 기준선(2026-12-16, 이 작업 트리, Docker Desktop을 띄우지 못한 환경)**:
  - `node --test tools/ci/app-role-grants.test.mjs`: 시험 28개 가운데 0 통과·28 실패. `tools/ci/app-role-grants.mjs`가 없어 가짜 저장소 시험이 모두 실패하고, CI `migration-check.yml`에 `app-role-grants.mjs check` 단계가 없어 CI 단계 시험도 실패한다. 0개를 보고 통과하는 거짓 통과가 아니며 구현 전 실패가 확인된다.
  - `node --test tools/ci/partition-functions.test.mjs`: 5개 모두 통과. `db/roles.sql`에 앱 절을 더할 때도 정비 역할의 파티션 함수 실행 권한·Outbox MAINTAIN만 남기는지 이 시험이 지킨다.
  - `node tools/ci/migration-check.mjs roles`: 통과. `node --test tools/local/demo-db-roles.test.mjs`: 2개 통과.
  - 통합 시험(`packages/platform/test-int/app-role.setup.int.test.ts`, 네 서비스 `test-int/app-role-grants.int.test.ts`)은 Docker Desktop이 "unable to start"로 실패해 실행하지 못했다. 이 시험들의 형 검사(`tsc --noEmit`)는 `node_modules`가 없는 작업 트리라 아직 돌리지 못했고 구현 뒤 의존성을 갖춘 뒤 확인한다. FAG ③~⑦의 실제 실행 결과는 `## 시험 결과`에 정직히 남긴다.
- **계획과 시험의 일치 확인**:
  - ①의 표 수는 시험의 `remainingTables`가 마이그레이션 글에서 따로 세고 검사기는 실행기 기록 표 `peaket_migration`을 더해 센다. 두 수가 같아야 하므로 0개를 보고 통과하는 일을 막는다.
  - ②의 가짜 저장소는 `GRANT ALL`·`ON ALL TABLES`·`ALTER DEFAULT PRIVILEGES`·`PUBLIC`·`WITH GRANT OPTION`·`TRUNCATE`·`REFERENCES`·`TRIGGER`·주인 확인 없는 `REVOKE`를 막고, 표·동사·소스 자리(`src/…`)를 위반 줄에 요구한다. 구현은 위반이 있어도 네 서비스의 `<서비스>-svc: 표 N개` 줄을 모두 찍고 끝 코드 1로 끝내야 한다(시험이 서비스 넷을 본 줄로 막힘을 세므로).
  - ③~⑤의 기대값은 `grantsIn`이 `db/roles.sql`의 `GRANT` 글을 읽어 만든 `{tables, sequences, schemas}`이고, 실제값은 `has_table_privilege`·`has_sequence_privilege`·`has_schema_privilege`가 앱 로그인으로 답한다. 표마다 정확히 한 곳(`GRANT` 또는 `-- 앱이 쓰지 않는 표: 이름(까닭)`)에 있어야 하며 `outbox`는 `INSERT`만, `outbox_seq`는 `USAGE`만, 파티션 조각은 권한 없음, 정비·릴레이 로그인은 기존 권한 그대로를 단언한다. identity 보존 표의 `SELECT ("account_id", "delete_at")`와 `retention` 스키마 `USAGE`, payment `receivable_move` 보기, purchase `order_event` 덧붙이기 전용, ticket 트리거 권한까지 시험 단언과 계획 §3.1이 어긋나지 않는다.
  - ⑥은 연결 가로채기·마이그레이션 전 연결·시험 전용 DDL 한 문장만 슈퍼유저·역할 전환 실패·`PENDING`·설정 `setupFiles`·서비스 소스의 `applicationName`이 씨앗(`admin`·`locker`)으로 보이지 않음을 본다. 계획 §"정하지 못한 것" 2대로 `PENDING`에 있는데 통과하는 파일을 거르는 단언은 시험에 없다(관찰, 차단 아님).
  - 기존 통합 시험(⑦)은 설정 `setupFiles` 연결만 있고 `PENDING`은 비어 있다. Docker를 쓸 수 있게 되면 네 서비스 통합 시험을 실제로 돌려 앱 역할로 돌 수 없는 파일과 까닭을 확인해야 한다. 이 리뷰는 그 실제 실행을 대신하지 못한다.
- **남은 위험**: 소스 읽기 정규식이 변수에 담긴 SQL 조각을 놓칠 수 있다는 계획 §5의 위험, 로그인 사용자를 만드는 길·그룹과 로그인 이름의 어긋남(계획 §6·감독에게 3), 데모의 앱 역할이 계속 표 주인이라는 점(비목표)은 그대로다. 제품 코드를 임의로 바꾸지 않는다.
- **안티패턴 없음**: 새 시험에 `skip`·`only`·고정 대기·재시도·업무 로직 모킹이 없다. 실패는 파일·스크립트 부재에서 나오며 0개 통과를 막는 단언이 있다.

## 시험 결과

구현 담당(2026-12-16, 가지 `fix/lane6-app-role-grants-2026-12-16`)이 실제로 돌린 결과다. 구현 커밋은 시험 파일(`*.test.*`·`test/`·`test-int/`·`vitest.integration.config.mjs`)을 고치지 않았다.

### 정적 검사와 빌드

| 명령 | 결과 |
| --- | --- |
| `node tools/ci/app-role-grants.mjs check` | 끝 코드 0. `identity-svc: 표 34개`, `payment-svc: 표 44개`, `purchase-svc: 표 32개`, `ticket-svc: 표 31개` |
| `node --test tools/ci/app-role-grants.test.mjs` | 28개 모두 통과 |
| `node --test tools/ci/partition-functions.test.mjs` | 5개 모두 통과 |
| `node --test tools/ci/migration-check.test.mjs` | 39개 모두 통과 |
| `node --test tools/ci/check-workflows.test.mjs` | 72개 가운데 71 통과·0 실패(1 건너뜀) |
| `node --test tools/ci/platform-security.test.mjs` | 56개 모두 통과 |
| `node --test "tools/ci/*.test.mjs"` | 1621개 가운데 1611 통과·4 실패·6 건너뜀. 실패 4개는 이 변경과 무관한 환경 실패다: `prom-rules.test.mjs` 2개는 Docker Desktop을 띄우지 못해 `promtool` 부재(`PEAKET_PROMTOOL`)로, `unit-isolation.test.mjs` 2개는 Windows 셸의 `return: numeric argument required`로 실패했다. `app-role-grants`·`partition-functions`·`roles-check` 시험은 통과했다 |
| `node tools/ci/migration-check.mjs check`·`roles` | 둘 다 끝 코드 0 |
| `node --test tools/local/demo-db-roles.test.mjs` | 2개 모두 통과 |
| `corepack pnpm exec turbo run build --filter=@peaket/identity-svc --filter=@peaket/payment-svc --filter=@peaket/purchase-svc --filter=@peaket/ticket-svc --filter=@peaket/platform` | 11 작업 모두 통과 |
| `corepack pnpm exec turbo run typecheck --filter=@peaket/identity-svc --filter=@peaket/payment-svc --filter=@peaket/purchase-svc --filter=@peaket/ticket-svc --filter=@peaket/platform` | 18 작업 모두 통과(시험 파일 형 검사 포함) |
| `corepack pnpm lint` | 끝 코드 0 |
| `python tools/doc-check/check_all.py` | 오류 0, 경고 23(기존 경로·API 경고) |

구현 내용은 네 서비스 `db/roles.sql`의 앱 절(표별 동사, `outbox_seq` `USAGE`, identity `retention` 스키마 `USAGE`와 보존 표 칸별 `SELECT`, 주인 확인 `REVOKE`), `tools/ci/app-role-grants.mjs` 검사기, `.github/workflows/migration-check.yml`의 `roles` 다음 단계 배선이다. 정비 연결만 쓰는 `webhook_receipt` `DELETE`는 `-- 앱이 하지 않는 일:`로 표시해 앱에 주지 않았고, `receivable_move` 보기 바탕 표와 ticket 트리거 `ticket_event_start` 권한은 같은 줄의 까닭과 함께 적었다.

### 실제 PostgreSQL 통합 시험(FAG ③~⑦) — 실행하지 못했다

`docker version`이 `Error response from daemon: Docker Desktop is unable to start`로 실패해 컨테이너를 띄우지 못했다. 그래서 아래 시험은 이 가지에서 **한 번도 실행하지 못했다**.

- FAG ③~⑤: `services/{identity,payment,purchase,ticket}-svc/test-int/app-role-grants.int.test.ts`
- FAG ⑥: `packages/platform/test-int/app-role.setup.int.test.ts`
- FAG ⑦: 기존 네 서비스 통합 시험을 앱 역할로 돌리는 실행. `vitest.integration.config.mjs`의 `setupFiles` 연결은 시험 커밋에 있고 `PENDING`은 비어 있으나, 실제 통과 여부와 목록에 남길 파일은 Docker를 쓸 수 있을 때 확인해야 한다.

명령(파일 하나씩): 그 폴더에서 `npx vitest run --config vitest.integration.config.mjs --maxWorkers 1 test-int/<파일>`

### 남은 위험

- Docker를 띄우지 못해 FAG ③~⑦의 실제 실행 결과가 없다. 소스 정규식이 변수에 담긴 SQL 조각을 놓치거나, 기존 통합 시험이 앱 역할로 만드는 직접 SQL·파티션 조작에서 걸리면 FAG ⑦에서 드러난다. `PENDING` 목록도 아직 비어 있다.
- 계획 `감독에게` 3대로 로그인 사용자를 만드는 길과 그룹(`<서비스>_app`)·로그인 이름의 어긋남은 이 묶음 밖(소유자·AWS·F-09-12)이다. 이 묶음은 그룹 역할에 권한만 주므로 그대로 쓴다.
- 로컬 데모의 앱 역할은 계속 DB와 표의 주인이라(비목표) 이 묶음만으로 데모가 앱 권한으로 돌지 않는다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | fix-app-role-grants-plan | claude-opus-5-5 | 2026-12-14T20:17:47+09:00 | 2026-12-14T21:00:36+09:00 |
| test | fix-app-role-grants-test | claude-opus-5-5 | 2026-12-14T21:04:00+09:00 | 2026-12-14T22:42:49+09:00 |
| review | fag-20261216-review | deepseek-v4.1-flash | 2026-12-16T00:35:00+09:00 | 2026-12-16T00:44:00+09:00 |
| impl | fag-20261216-impl | deepseek-v4.1-flash | 2026-12-16T00:45:00+09:00 | 2026-12-16T01:25:00+09:00 |
