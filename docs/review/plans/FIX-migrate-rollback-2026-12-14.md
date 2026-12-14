# 작업 계획: FIX-migrate-rollback-2026-12-14 — 앱만 되돌려도 옛 이미지의 마이그레이션 잡이 막지 않게 한다

- **묶음**: FIX-migrate-rollback-2026-12-14(F-09-2, BAS-060, D-T55). B등급 코드 묶음이고 시험 먼저다(계획 → 시험 → 시험 리뷰 → 구현 → 기록, ADR-0372). `Batch-Grade`는 달지 않는다.
- **바탕**: `feature/F-09-2-maintenance-functions-r8`의 `c4324219f`, 작업 가지 `fix/migrate-rollback-2026-12-14`. 정비 묶음이 먼저 `develop`에 든 뒤 합친다.
- **정본**: `docs/devops.md` §6.7 3, §7.1 4·5, §7.2 '앱만 되돌릴 때의 마이그레이션 잡', §7.3 ③, §14 D-T55, RB-23·RB-24. 이 계획 커밋이 빈칸을 먼저 채웠다. 결정의 까닭은 새 ADR-0467이다.
- **말 풀이**: 'PreSync 잡'은 ArgoCD가 새 파드를 띄우기 전에 한 번 돌리는 작업, '적용 기록'은 DB의 `peaket_migration` 표, '앞선 DB'는 이미지가 모르는 뒤쪽 마이그레이션까지 적용된 DB, '축소'는 옛 앱이 쓰던 표·열·함수·권한을 없애는 변경, '되돌리기 하한'은 되돌려도 되는 가장 오래된 이미지를 가리키는 마이그레이션 이름이다.

## 목표와 비목표

1. 새 마이그레이션이 적용된 뒤 이전 이미지로 되돌리면 그 이미지의 잡이 아무것도 바꾸지 않고 성공한다.
2. 고쳐진 파일, 끼어든 번호, 갈라진 이미지는 지금처럼 실패한다.
3. 축소가 적용된 뒤 하한보다 앞선 이미지로 되돌리면 잡이 막는다.

비목표: 스키마 되돌리기(down), v1.0.0 이미지 바꾸기와 v1.0.1 내기, 축소 PR을 실제로 여는 예외(`n1`의 기존 네 규칙은 그대로 막는다), 동결 게이트 바꾸기, 스키마 등록 잡, `v0-monolith`, 새 지표·경보.

## 지금 모습(2026-12-14 다시 확인)

- **실행기**: `packages/platform/src/migrations.ts` `planMigrations`의 첫 줄이 적용 기록이 파일보다 많으면 `OUT_OF_ORDER`('적용 기록이 마이그레이션 파일 수보다 많다')를 던진다. 앞부분이 같은지는 보지 않는다.
- **직접 돌린 결과**: v1.0.0 태그의 마이그레이션 폴더와 이 바탕의 폴더로 `planMigrations`를 불렀다. v1.0.0의 실행기와 지금 실행기 모두 **서비스 여섯이 전부 `OUT_OF_ORDER`** 다. 여섯 모두 앞부분은 이름·SHA-256까지 같고, 뒤에 하나(core 0082, identity 0045, ops 0068, payment 0043, purchase 0050, ticket 0026)만 더 있다.
- **차트**: `deploy/charts/peaket-service/templates/migration-job.yaml`은 서비스와 같은 이미지로 `node scripts/migrate.mjs`를 부르는 PreSync 훅이고 `backoffLimit: 0`이다. 실패하면 동기화가 실패해 이전 다이제스트의 Rollout이 적용되지 않는다. Helm 훅은 `pre-install,pre-upgrade`라 `helm rollback`에서는 이 잡이 돌지 않는다.
- **ArgoCD 차례**: 자동 동기화에서는 ArgoCD 자체 롤백을 쓸 수 없고 같은 커밋의 실패한 동기화를 다시 하지 않는다(ArgoCD 문서 'Automated Sync', 2026-12-14 확인). 그래서 Git 되돌리기가 유일한 길이고 거기서 막힌다. 실제 클러스터에서는 돌려 보지 않았다.
- **역할 SQL**: 실행기는 대기 파일이 없어도 매 실행 끝에 `db/roles.sql`을 다시 적용한다. 잡만 통과시키면 옛 역할 SQL이 새 파드가 도는 동안 적용된다.

## 설계

### 판정(`planMigrations`)

`planMigrations(files, applied)`가 `{ pending, alreadyApplied, ahead }`를 돌려준다. `ahead`는 이미지가 모르는 뒤쪽 기록이고 보통은 빈 배열이다. 아래 차례로 보고 처음 걸린 것을 던진다.

| 차례 | 조건 | 결과 |
| --- | --- | --- |
| 1 | 파일이 0개인데 기록이 있다 | `OUT_OF_ORDER`(마이그레이션이 빠진 이미지) |
| 2 | 겹치는 앞부분에서 이름이 다르다 | 지금과 같다: 이미지에 없는 이름이면 `UNKNOWN_APPLIED`, 있으면 `OUT_OF_ORDER` |
| 3 | 겹치는 앞부분에서 SHA-256이 다르다 | `CHECKSUM_DRIFT` |
| 4 | 뒤 기록의 이름이 `NNNN_이름.sql` 꼴이 아니다 | `UNKNOWN_APPLIED` |
| 5 | 뒤 기록의 번호가 이미지의 마지막 번호보다 크지 않거나, 앞 기록보다 커지지 않는다 | `OUT_OF_ORDER` |
| 6 | 뒤 기록에 하한이 있는데 그 이름의 파일이 이미지에 없다 | `ROLLBACK_BLOCKED`. 글에 축소 파일 이름과 하한 이름을 모두 싣는다 |
| 7 | 그 밖 | `ahead`에 뒤 기록 전부, `pending`은 빈 배열 |

적용 기록이 파일보다 적거나 같으면 4~7은 해당이 없고 지금과 똑같다. 대기 파일과 모르는 기록이 함께 있으면 2에서 `UNKNOWN_APPLIED`로 멈춘다.

### 실행(`runMigrations`)

- `ahead`가 있으면 `[rollback] DB가 이 이미지보다 <N>개 앞서 있다(<이름들>). 이미지의 <M>개는 모두 같아 앱만 되돌린다. 마이그레이션·역할 SQL·훅을 건너뛴다` 한 줄을 남기고 `{ applied: [], adopted: [], pending: [], ahead: [이름들], dryRun: false }`로 끝낸다. 이름은 앞 10개까지만 쓰고 나머지는 개수로 적는다.
- 잠금 잡기와 풀기는 평소와 같다(새 판의 잡이 아직 도는 중이면 `LOCK_BUSY`). `BEGIN`·`INSERT`·`ALTER`·역할 SQL·`afterMigrate`는 부르지 않는다.
- 드라이런도 같은 판정이다. 글 앞에 `[dry-run] `을 붙이고 `ahead`를 돌려준다.
- `RunMigrationsResult`에 `ahead: string[]`을 더한다. 서비스 `scripts/migrate.mjs` 여섯은 고치지 않는다.

### 되돌리기 하한

- `readMigrationFiles`가 맨 위 주석 묶음(빈 줄과 `--`로 시작하는 줄이 이어지는 동안)에서 `-- peaket:rollback-floor <이름>` 한 줄을 읽어 `MigrationFile.rollbackFloor`에 둔다. 다음은 `ROLLBACK_FLOOR_INVALID`이고 DB를 건드리기 전에 던진다: 값이 없음, 같은 폴더에 없는 이름, 자기보다 뒤 이름, 두 줄 이상, 주석 묶음 밖의 표시, 트랜잭션 밖 파일의 표시.
- 적용 기록 표에 `rollback_floor text`(널 허용) 칸을 더한다. 대기 파일이 있을 때만, 첫 파일을 적용하기 전에 `ALTER TABLE peaket_migration ADD COLUMN IF NOT EXISTS rollback_floor text`를 한 번 한다. 적용 기록 넣기는 이름·SHA-256·하한 차례의 매개변수 셋이고 파일과 같은 트랜잭션이다.
- 읽기는 칸이 없는 DB(v1.0.0이 만든 표)에서도 되어야 한다. `SELECT * FROM peaket_migration ORDER BY applied_at, name`으로 읽고 칸이 없으면 하한 없음으로 본다.
- v1.0.0 실행기는 이름을 적어 둘만 읽고 쓰므로 칸이 늘어도 그대로 돈다.

### 검사기(`tools/ci/migration-check.mjs`)

- `check`(모든 파일): 하한 표시의 값과 자리를 실행기와 같은 규칙으로 본다.
- `n1`(바뀐 파일): `--` 주석과 `$$…$$` 본문을 뺀 글에 `DROP TABLE`·`DROP VIEW`·`DROP MATERIALIZED VIEW`·`DROP FUNCTION`·`RENAME TO`가 있으면 하한 표시를 요구한다. 기존 네 규칙(`DROP COLUMN` 등)은 표시가 있어도 지금처럼 막는다.
- 이 바탕의 실제 파일로 미리 세어 보니 걸리는 것은 이미 나간 core 0023(`DROP VIEW`), ops 0030(`DROP FUNCTION`), payment 0028(`RENAME TO`) 셋뿐이고, 새 파티션 함수 파일 여섯은 본문 안의 `DROP TABLE`이라 걸리지 않는다. `n1`은 바뀐 파일만 보므로 이미 나간 셋은 고치지 않는다(고치면 `CHECKSUM_DRIFT`).

### 이미 낸 v1.0.0

이 고침은 v1.0.0 이미지에 닿지 않는다. 새 마이그레이션이 든 첫 출시에서 v1.0.0으로 되돌릴 때만 남는 빈틈이다.

- 사람이 할 절차는 RB-23 '마이그레이션 잡이 되돌리기를 막을 때'에 적었다(앞부분·뒤 파일 확인, 동결 창 밖에서는 잡을 잠깐 끄기, 동결 창 안에서는 워크로드만 골라 동기화).
- **[소유자 결정 필요]** v1.0.0에 이 고침만 얹은 v1.0.1을 새 마이그레이션이 든 출시보다 먼저 낼지. 내면 되돌릴 곳이 v1.0.1이 되어 빈틈이 없어진다. 추천은 내기다. 이 묶음은 기다리지 않는다.

## 손댈 파일

| 파일 | 일 | 맡는 역할 |
| --- | --- | --- |
| `packages/platform/test/migrations.test.ts` | 단위 시험. 가짜 연결이 `rollback_floor`를 담고 돌려주게 넓힌다 | 시험 |
| `packages/platform/test-int/migrations.int.test.ts` | 실제 PostgreSQL 시험 | 시험 |
| `services/purchase-svc/test-int/migrate-rollback.int.test.ts`(새) | 실제 purchase 마이그레이션으로 한 판 되돌리기 | 시험 |
| `tools/ci/migration-check.test.mjs` | 검사기 시험 | 시험 |
| `packages/platform/src/migrations.ts` | 판정·실행·하한 | 구현 |
| `tools/ci/migration-check.mjs` | 검사기 규칙 | 구현 |
| `packages/platform/README.md` | `@peaket/platform/migrations` 줄에 앱만 되돌리기 한 문장 | 구현 |

## 시험 표

단언 값은 정본 §7.2에서 적는다. '옛 판'은 같은 파일들에서 뒤를 뺀 폴더다.

| 이름 | 파일 | 단언 |
| --- | --- | --- |
| `D-T55 ① 이미지의 파일이 모두 같고 뒤에만 더 있으면 앞선 기록으로 돌려준다` | platform 단위 | 파일 둘, 기록 넷: `pending` 0, `ahead`가 뒤 둘의 이름과 차례. 번호가 건너뛰어도(0001 다음 0005) 통과. 기록이 파일과 같거나 적으면 `ahead`가 빈 배열이고 `pending`은 지금과 같음 |
| `D-T55 ① 앞선 DB에서는 쓰기·역할 SQL·훅 없이 성공하고 한 줄을 남긴다` | platform 단위 | 역할 파일과 훅을 준다. `BEGIN`·`INSERT`·`ALTER`·`GRANT` 호출 0, 훅 0번, 잠금을 잡고 풂, 로그에 `[rollback]` 한 줄과 뒤 이름. 뒤가 12개면 이름 10개와 전체 개수 |
| `D-T55 ② 고쳐진 파일·끼어든 번호·갈라진 기록·빈 이미지는 앞선 DB로 보지 않는다` | platform 단위 | 모두 뒤에 기록이 더 있는 꼴. 첫 파일 SHA-256 다름 → `CHECKSUM_DRIFT`. 중간에 모르는 기록 → `UNKNOWN_APPLIED`. 이미지의 마지막이 0004인데 뒤 기록이 0003 → `OUT_OF_ORDER`. 같은 번호 다른 이름 → `OUT_OF_ORDER`. 뒤 기록이 0006, 0005 차례 → `OUT_OF_ORDER`. 꼴이 다른 이름 → `UNKNOWN_APPLIED`. 파일 0개 → `OUT_OF_ORDER`. 저마다 훅·역할 SQL 0번 |
| `D-T55 ③ 하한보다 앞선 이미지는 막고 하한을 가진 이미지는 보낸다` | platform 단위 | 기록 0000~0003, 0003의 하한이 0001. 이미지가 0000까지면 `ROLLBACK_BLOCKED`이고 글에 0003과 0001 이름. 이미지가 0001까지면 성공. 하한이 자기 이름이면 0002까지 가진 이미지도 막힘. 뒤 기록 둘 가운데 첫째에만 하한이 있어도 막힘. 하한이 이미지의 0001과 번호만 같고 이름이 다르면 막힘 |
| `D-T55 ④ 하한 표시가 틀리면 DB를 건드리기 전에 멈춘다` | platform 단위 | 값 없음, 없는 이름, 뒤 이름, 두 줄, SQL 아래의 표시, 트랜잭션 밖 파일의 표시 여섯 모두 `ROLLBACK_FLOOR_INVALID`, 연결 호출 0번. 첫 줄이 다른 주석이고 둘째 줄이 표시인 파일은 읽힘 |
| `D-T55 ① 드라이런도 앞선 DB를 같은 판정으로 보여 준다` | platform 단위 | 성공 꼴은 `ahead`와 `[dry-run] [rollback]` 글, 막는 꼴은 `ROLLBACK_BLOCKED`. 쓰기·잠금 0번 |
| `D-T55 ① 새 판을 올린 DB에서 옛 판 실행기가 아무것도 바꾸지 않고 성공한다` | platform 통합(실제 PostgreSQL) | 새 판(표 셋, 역할 파일이 시험 역할에 `GRANT`)을 적용한 뒤, 역할 파일이 그 권한을 `REVOKE`하는 옛 판을 돌린다. 성공, `ahead` 하나, `information_schema.columns` 전체·권한·`peaket_migration`의 모든 칸(`applied_at` 포함)이 앞뒤로 같음 |
| `D-T55 ② 실제 DB에서 고쳐진 파일과 끼어든 번호는 실패하고 스키마가 그대로다` | platform 통합 | `CHECKSUM_DRIFT`·`OUT_OF_ORDER` 하나씩. 앞뒤 스키마와 기록 같음 |
| `D-T55 ③ 축소 파일의 하한이 기록에 남아 앞선 판을 막는다` | platform 통합 | 0002가 `DROP TABLE b`와 하한 0001. 적용 뒤 `rollback_floor` 칸이 그 값이고 다른 행은 널. 0000까지의 판은 `ROLLBACK_BLOCKED`, 0001까지의 판은 성공. 0002가 실패하면(없는 표 지우기) 행도 하한도 남지 않음 |
| `D-T55 ⑤ 칸이 없던 적용 기록 표에서도 읽고, 되돌린 뒤 다시 올라간다` | platform 통합 | 시험이 칸 없는 옛 꼴 표와 행 둘을 만든다. ㉠ 파일이 하나인 판은 앞선 DB로 성공하고 칸이 생기지 않음 ㉡ 파일이 셋인 판은 셋째를 적용하고 칸이 생김 ㉢ 둘인 판으로 되돌렸다가 셋인 판을 다시 돌리면 대기 0, `ahead` 0 ㉣ v1.0.0과 같은 문장(`SELECT name, checksum …`, `INSERT … (name, checksum)`)이 칸이 생긴 표에서 그대로 됨 |
| `D-T55 ① 실제 purchase 마이그레이션에서 마지막 파일이 없는 판으로 되돌려도 정비 권한이 남는다` | purchase 통합 | `migratePurchase`로 모두 적용한 뒤, 폴더 사본에서 마지막 SQL과 저널의 마지막 항목을 빼고 `runMigrations`를 부른다. 역할 파일은 v1.0.0 꼴(파티션 함수 권한 없음)에 `purchase_maintenance`의 함수 실행 권한 거두기를 더한 사본. 성공, `ahead`가 뺀 파일 하나, `has_function_privilege`로 본 실행 권한과 적용 기록이 그대로. 이어서 `migratePurchase`를 다시 부르면 적용 0개로 성공 |
| `D-T55 ④ 하한 없는 지우기는 막고 함수 본문의 DROP TABLE은 막지 않는다` | `tools/ci/migration-check.test.mjs` | 임시 폴더로 다섯 문장 저마다 실패(끝 코드 1, 파일 이름), 맞는 하한이 있으면 통과, 주석과 `$$`·`$fn$` 본문 안은 통과. `DROP COLUMN`은 하한이 있어도 실패. 실제 새 파티션 함수 파일 여섯을 `--files`로 주면 통과 |
| `D-T55 ④ 하한 표시의 값과 자리가 틀리면 check가 막는다` | 같은 파일 | 실행기 시험과 같은 틀린 꼴 여섯이 모두 실패, 맞는 꼴은 통과 |

먼저 실패해야 하는 것: 위 열셋 모두(지금은 앞선 DB가 늘 `OUT_OF_ORDER`이고 하한이 없다). `D-T55 ②` 안에서 지금도 맞는 꼴(빈 이미지 등)은 지킴 단언이다. 있는 시험 `DB에만 있는 적용 기록은 멈춘다`와 `planMigrations는 적용 기록이 파일 순서의 앞부분일 때만 통과한다`는 고치지 않고 그대로 통과해야 한다.

## 틀린 구현

1. 기록이 더 많으면 앞부분을 보지 않고 성공 → `D-T55 ②`(고쳐진 파일, 갈라진 기록).
2. 이름만 견주고 SHA-256을 빼먹음 → `D-T55 ②` `CHECKSUM_DRIFT`(단위와 실제 DB).
3. 뒤 기록의 번호를 보지 않음 → `D-T55 ②` 끼어든 번호.
4. 앞선 DB에서 역할 SQL을 그대로 적용 → `D-T55 ①` 실제 DB 권한 단언과 purchase 시험.
5. 하한을 새 이미지의 파일에서만 보고 DB에 남기지 않음 → `D-T55 ③` 통합.
6. 뒤 기록의 마지막 행 하한만 봄 → `D-T55 ③` 단위의 첫째 행.
7. 하한을 번호 크기로만 견줌(그 이름의 파일이 이미지에 있는지 보지 않음) → `D-T55 ③` 단위의 '번호만 같고 이름이 다른 하한'.
8. 되돌리는 실행이 칸을 더함 → `D-T55 ⑤` ㉠.
9. 칸이 없는 표를 읽다가 42703으로 실패 → `D-T55 ⑤` ㉠.
10. 오류를 삼키고 잡을 늘 0으로 끝냄(스크립트나 차트에서) → `D-T55 ②`의 거절과 기존 `D-T44` 시험.

## 구현 뒤 확인

1. `pnpm --filter @peaket/platform test`와 `test:integration test-int/migrations.int.test.ts`, purchase의 새 통합 시험과 `migrate-hooks.int.test.ts`, 나머지 다섯 서비스의 `migrate-hooks.int.test.ts`.
2. `node --test tools/ci/migration-check.test.mjs`, `node tools/ci/migration-check.mjs check`, `n1 --base origin/develop`.
3. 이 계획의 '지금 모습'과 같은 방법으로 v1.0.0의 마이그레이션 폴더 여섯과 지금 폴더를 새 `planMigrations`에 넣어 여섯 모두 `ahead` 하나로 통과하는지 확인하고 결과를 적는다.
4. platform을 쓰는 서비스의 타입 검사, `pnpm lint`, 문서 점검.

ArgoCD가 든 실제 클러스터에서 Git 되돌리기를 해 보는 일은 이 묶음에서 하지 않는다(Game Day G-18 몫).

## 되돌리기

구현 커밋을 되돌리면 이전 동작(앞선 DB에서 늘 실패)으로 돌아간다. `rollback_floor` 칸은 남아도 예전 실행기가 읽지 않아 해가 없다.

## 남은 위험

- 하한 값이 실제 앱 호환과 맞는지는 기계가 모른다. 축소 PR의 리뷰가 본다. 권한을 거두는 `db/roles.sql` 변경은 검사기가 잡지 않는다(정본 §7.1 4만 있다).
- 적용 기록의 차례는 `applied_at`으로 읽는다. DB 장애 조치로 시계가 뒤로 가면 차례가 바뀌어 정상 DB도 실패할 수 있다. 지금도 같은 위험이고 이 묶음은 바꾸지 않는다.
- 동결 창 안에서 v1.0.0으로 되돌리는 길(워크로드만 골라 동기화)은 ArgoCD 문서로만 확인했다.

## 실패 확인

2026-12-14, 시험 담당. 바탕은 `c1ecb7182`다. 실제 DB는 시험이 띄운 PostgreSQL 18이다.

| 시험 | 구현 전 결과와 까닭 |
| --- | --- |
| platform 단위 여섯(`D-T55 ①` 셋, `②`, `③`, `④`) | 모두 실패. 앞선 DB가 늘 `OUT_OF_ORDER`('적용 기록이 마이그레이션 파일 수보다 많다')이고, 하한 표시를 읽지 않아 틀린 표시도 통과한다 |
| platform 통합 넷(`①`·`②`·`③`·`⑤`) | 모두 실패. 까닭은 단위와 같다. `②`의 고쳐진 파일도 지금은 `CHECKSUM_DRIFT`가 아니라 `OUT_OF_ORDER`로 나온다 |
| purchase 통합 `①` | 실패: `OUT_OF_ORDER` |
| 검사기 둘(`④`) | 모두 실패: 하한 없는 `DROP TABLE`과 값 없는 표시를 막지 않는다 |

있는 시험 `DB에만 있는 적용 기록은 멈춘다`와 `planMigrations는 적용 기록이 파일 순서의 앞부분일 때만 통과한다`는 고치지 않았고, 구현 전과 임시 구현에서 모두 통과한다.

- **올바른 임시 구현**(설계 그대로, 검사기 포함)에서 platform 단위 31개, platform 통합 13개, purchase 통합 1개, `migration-check.test.mjs` 39개가 모두 통과했다. 실제 저장소 전체의 `migration-check.mjs check`도 통과한다(하한 표시가 든 파일이 아직 없다). 확인한 뒤 지웠다.
- **틀린 구현 55가지가 모두 실패했다.** 계획의 열을 모두 담았다.

| 자리 | 틀린 구현 → 잡은 시험 |
| --- | --- |
| 진짜 어긋남을 되돌리기로 봄 | 개수만 봄, SHA-256을 안 봄(단위·실제 DB), 첫 파일의 SHA-256만 봄, 갈라진 기록도 받음, 뒤 번호를 안 봄(단위·실제 DB), 이미지의 마지막과 같은 번호를 받음, 뒤 기록끼리의 차례를 안 봄, 이름 꼴을 안 봄, 빈 이미지를 받음, 오류를 삼키고 성공, 하한을 먼저 봐서 고쳐진 파일을 다른 까닭으로 알림 → `②` |
| 앞선 DB에서 무언가 함 | 역할 SQL을 돌림(단위·실제 DB 권한·purchase의 정비 권한), 훅을 돌림, 적용 기록을 다시 씀, 칸을 더함, 잠금을 잡기 전에 판정, 로그가 없음, 이름을 모두 적음 → `①`·`⑤` |
| 축소 뒤의 되돌리기를 보냄 | 하한을 안 봄, 마지막 행만 봄, 첫 행만 봄, 번호로만 견줌, 하한을 DB에 안 남김, 축소면 무조건 막음, 막는 글에 하한 이름이 없음, 기록을 트랜잭션 밖에서 먼저 씀 → `③` |
| 칸 | 칸 이름을 적어 읽음(칸이 없는 표에서 42703), 칸을 더하지 않고 씀, 적용할 것이 없어도 칸을 더함 → `⑤` |
| 하한 표시 | 값 없음·없는 이름, 뒤 이름, 두 줄, SQL 아래(받음·못 본 척), 트랜잭션 밖을 저마다 허용, 첫 줄에서만 읽음, 자기 이름을 거절 → `④`. 드라이런이 앞선 DB를 말하지 않음 → `①` |
| 검사기 | 주석이나 본문을 안 뺌, 본문과 본문 사이까지 뺌, `$$`만 뺌, 다섯 문장이 저마다 빠짐, 하한 요구 없음, 하한이 있으면 기존 규칙까지 통과, 주석에 파일 이름만 적어도 하한으로 봄, `check`의 다섯 규칙이 저마다 빠짐 → 검사기 `④` 둘 |

- **계획에 없던 자리**: `RunMigrationsResult`에 `ahead`가 늘면 결과를 통째로 견주는 payment 통합 시험 넷(`settlement` 둘, `settlement-flow`, `settlement-portone`의 '다시 적용해도 같다')이 깨진다. 기대값에 `ahead: []`를 더했다. 그 시험들은 임시 구현에서 통과했고, purchase의 `migrate-hooks`도 통과했다. 구현 전에는 칸이 없어 실패할 것이다(구현 전 트리에서는 돌리지 않았다).
- **계획보다 더 본 것**: 새 판의 잡이 잠금을 쥐고 있으면 앞선 DB라도 `LOCK_BUSY`다. 적용 기록은 행 판(`xmin`)까지 보아 같은 값으로 다시 쓴 것도 잡는다. purchase 시험은 옛 역할 SQL을 직접 돌려 정비 권한이 정말 사라지는 것을 보여, 앞의 권한 단언에 보는 힘이 있음을 확인한다.
- Docker가 필요 없는 시험 여덟(`d728d1fb6`)을 먼저, 실제 PostgreSQL 시험을 다음 커밋으로 나눠 올렸다.
- **애매해서 이렇게 읽은 것**
  1. `planMigrations`가 받는 적용 기록에서 하한을 어떤 이름으로 싣는지는 계획에 없다. 시험은 정하지 않고 DB 행의 `rollback_floor`와 `runMigrations`로만 본다.
  2. 로그는 개수('N개 앞서', '이미지의 M개')와 이름의 차례만 보고 나머지 글은 고정하지 않는다. 나머지 개수를 적는 꼴도 '2개'가 있는지만 본다.
  3. 이미지가 이미 가진 축소 파일의 하한은 되돌리기와 상관없다. 앞선 기록의 하한만 본다고 읽었다.
  4. 이미 이관 표(`legacy`)를 쓰는 DB에서 앞선 기록이 나오는 경우는 다루지 않는다. 이관은 기록이 빈 첫 실행에만 돈다.

## 시험 이의

(구현 담당이 적는다. 없으면 비운다.)

## 리뷰

(시험 리뷰 담당이 적는다.)

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | migrate-rollback-2026-12-14-plan | claude-opus-5-5 | 2026-12-14T19:57+09:00 | 2026-12-14T20:09+09:00 |
| test | migrate-rollback-2026-12-14-test | claude-opus-5-5 | 2026-12-14T20:13+09:00 | 2026-12-14T22:42+09:00 |
