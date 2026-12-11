# 작업 계획: F-09-2-migration-tests — 마이그레이션 도구의 로컬 시험 빈틈 닫기

- **묶음**: `F-09-2-migration-tests`(기능 행 F-09-2, 단계 줄 BAS-060). 등급 B(`Batch-Grade` 없음). 차례는 계획 → 시험 → 시험 리뷰 → 구현 → 기록이다(docs/architecture.md §8.6 4의 3). 이 문서는 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다. 정본 값은 옮겨 적지 않고 자리(문서:줄, 이 커밋 기준)만 가리킨다.
- **바탕**: 작업 폴더 `D:/ticketpass/.claude/worktrees/lane-f09-2-migration`, 가지 `feature/f092-migration-tests`, 출발점 `origin/develop` `6a2927ebd`(2026-12-11 결합 열차). 지시서 `node tools/ci/brief.mjs --batch F-09-2`(같은 커밋). 앞 기록: `docs/BUILD_ORDER.md:153`(F-09-2, 일부 완료), `docs/lanes/lane1-cleanup.md:326-333`(RV092-09~16), `docs/review/plans/F-09-2.md`(원 계획·RV092-01~16·구현), `docs/review/plans/F-09-2-t1.md`(R-891)·`F-09-2-t2.md`(R-963)·`F-09-2-n1.md`.
- **왜 이 묶음인가**: F-09-2-t2가 BAS-050 판정과 BAS-060 T2(훅을 DDL 역할 연결에서, 역할 SQL 매 실행 적용, 서비스 여섯 실제 PostgreSQL 31/31)를 끝냈다. 남은 것은 소유자 결정 둘(정비 잡의 파티션 붙이기·떼기 권한, 로컬 데모 마이그레이션 권한)과, 2026-11-27 리뷰가 `docs/lanes/lane1-cleanup.md`로 넘긴 로컬 시험 빈틈이다. 이 묶음은 뒤쪽만 닫고 앞쪽은 시작하지 않는다. 그래서 F-09-2는 계속 `일부 완료`다.
- **정본**: docs/devops.md:492-502(§5.4 설정의 세 종류·릴리스 플래그), :600-640(§7.1~7.3, 특히 :618-623 실행기·도구 판정·:626 연결 경로·:634-637 검사), :953-957(D-T8·D-T9·D-T10·D-T44), docs/data.md:3301(파티션 표 규칙, '같은 연결'), docs/BUILD_ORDER.md:153·:592-594(BAS-060과 넘겨받은 몫), docs/security/asvs/delivery.md:75(13.2.2)·:134(16.3.4), ADR-0037 결정 6·ADR-0083·ADR-0086·ADR-0114·ADR-0116·ADR-0054·ADR-0373·ADR-0386, `.github/workflows/migration-check.yml`·`ci.yml`·`tools/ci/changes.mjs`.
- **하지 않는 것**: 실제 Aurora·PgBouncer·AWS, Docker·kind·PostgreSQL 통합 실행(현재 Docker 잠금은 데모가 쓴다), 실제 Squawk 이미지 실행, 30k/s·100만·K1/K2/K7 수치, 정비 잡의 파티션 ATTACH·DETACH 권한 결정, 로컬 데모의 DB 소유자 마이그레이션 권한 결정, 출시 환경 릴리스 플래그.

## 감독에게

1. **이 묶음이 닫는 것**: RV092-09(Squawk `--base` 실제 선택), RV092-10(릴리스 플래그 공급자 계약), RV092-11(`afterMigrate`가 받은 같은 연결을 훅이 쓰는가), RV092-13(워크플로 시험이 `ci-summary.needs`·잡 범위·`changes.mjs`를 보는가), RV092-15(드라이런이 적용 기록을 읽는가), 그리고 RV092-06이 남긴 차트 `migration.enabled` 가드 시험. RV092-14는 문서 한 줄(D-T44 ⑤ = §7.2 ④)로 닫는다.
2. **RV092-12는 이 묶음에서 닫지 않는다(추천).** 릴리스 플래그는 v1에 소비자가 없다(ADR-0386 결정 5). 차트 ConfigMap 마운트와 앱 읽는 곳만 넣으면 아무도 읽지 않는 죽은 배선이 되고, '앱(꺼짐)→켜기'를 로컬 kind에서 보는 일은 Docker 잠금 뒤다. 대신 docs/devops.md:502를 "v1 로컬은 `@peaket/platform/flags`의 프로세스 안 파일 평가기와 `ReleaseFlagsProvider` 계약까지, OpenFeature SDK·flagd 공급자·ConfigMap 마운트·앱 배선은 첫 소비자와 함께"로 고쳐 남은 몫을 정본에 밝힌다. 이 묶음이 끝나도 F-09-2가 `일부 완료`인 까닭 하나다.
3. **Docker 연기**: 이 묶음의 게이트는 단위·정적 시험까지다. 아래 셋은 Docker 잠금이 풀린 뒤 별도 차례에 다시 돌리고, 이 계획에는 `미실행`으로 적는다. ① `packages/platform/test-int/migrations.int.test.ts` 9/9 ② 서비스 여섯 `test-int/migrate-hooks.int.test.ts` 31/31(특히 `afterMigrate`를 같은 client로 바꾼 뒤) ③ 실제 Squawk 실행 파일로 `migration-check.mjs squawk` 0. `helm template`으로 `migration.enabled` false/true를 보는 확인도 helm이 있는 정적 차례로 미룬다(이 묶음은 템플릿 첫 줄 조건을 글로 본다).
4. **소유자 결정은 그대로 둔다**: (가) 정비 잡의 파티션 붙이기·떼기 권한(F-09-2-t2 '감독에게' 4의 가·나·다), (나) 로컬 데모가 DB 소유자로 마이그레이션할 때 `db/roles.sql`의 `CREATE ROLE`·`CREATE EXTENSION pgstattuple`에서 멈출 수 있는 권한. 둘 다 이 묶음은 건드리지 않고, F-09-2 행의 `일부 완료`와 `감독에게`에 남긴다.
5. **다음 열차**: 이 가지는 push하지 않는다. 기록 뒤 감독이 `origin/develop`(지금 `6a2927ebd`)에서 새로 여는 다음 통합 열차 위로 계획·시험·리뷰·구현·기록 커밋을 rebase해 넣는다. 계획 커밋은 이 파일 하나만 바꾸므로 그때 충돌은 없다. 시험·구현이 만지는 `docs/devops.md`, `tools/ci/migration-check.test.mjs`, `packages/platform/*`, 서비스 여섯 `scripts/migrate.mjs`는 다른 갈래와 겹칠 수 있으니, 다음 열차에서 그 넷만 다시 확인한다.
6. **기록 R**: `node tools/ci/records.mjs --next-r`가 이 계획 시점에 **R-1018**을 냈다. 기록 담당은 기록 직전에 다시 돌려 번호를 확정하고(다른 갈래가 먼저 먹을 수 있다), `docs/BUILD_ORDER.md` F-09-2 비고·`docs/lanes/lane1-cleanup.md` RV092-09~15 줄·`docs/PROGRESS.md`·`docs/review/consistency-review.md`·`docs/00-summary.md` §4를 R-1018로 맞춘다.

## 계획

### 1. 범위

- **P1 Squawk `--base` 실제 선택(RV092-09)**: 시험만 고친다. 비-git 임시 폴더에서 `--base HEAD`를 쓰던 시험을 `--files` 시험으로 바꾸고, `git init`·기준 커밋·바뀐 SQL을 만든 실제 저장소에서 가짜 Squawk가 받은 인자를 본다. 코드는 바꾸지 않는다(이미 `changedSqlFiles`가 `git diff <base>...HEAD`를 쓴다). `--base`가 실패해 전체로 물러서는 동작은 D-T8 ⑯이 정본이므로 건드리지 않는다.
- **P2 릴리스 플래그 공급자 계약(RV092-10)**: `provider?: unknown`을 지우고 `ReleaseFlagsProvider`(OpenFeature Provider의 `resolveBooleanEvaluation`과 같은 모양)로 좁힌다. 공급자가 있으면 그 값을 쓰고, 던지면 꺼짐이다. 파일 평가기의 `targeting.account` 평가는 그대로 둔다. 새 의존성은 넣지 않는다.
- **P3 `afterMigrate` 같은 연결(RV092-11)**: 실행기가 이미 훅에 `MigrationClient`를 넘긴다(`packages/platform/src/migrations.ts:84`). 서비스 여섯 훅은 그 client를 무시하고 `createDatabase`로 새 연결을 연다(예 `services/core-svc/scripts/migrate.mjs:25-40`). `ensureOutboxPartitionsOnClient`·`ensureMonthlyPartitionsOnClient`를 더해 같은 client의 `query`로 파티션 DDL을 실행하고, 여섯 스크립트가 그 함수에 `client`를 넘기게 한다. 기존 `Database` 기반 함수는 정비 잡·통합 시험이 쓰므로 그대로 둔다.
- **P4 워크플로 시험 강화(RV092-13)**: `ci.yml`을 문자열이 아니라 YAML로 파싱해 `ci-summary.needs`에 `migration-check`가 있는지, `migration-check` 잡의 `if`가 `needs.changes`의 js/tools/ci 출력을 보는지 본다. `changes.mjs`를 git fixture에서 돌려 `services/*/migrations`만 바뀐 커밋이 `js=true`가 되는지도 본다. 코드는 바꾸지 않는다.
- **P5 드라이런 적용 기록 읽기(RV092-15)**: `runMigrations({ client, dryRun: true })`이면 `peaket_migration`을 **읽기만** 해 대기 목록을 정확히 보여 준다. 표가 없으면 빈 DB로 보고 로그에 남긴다. 연결이 없으면 지금처럼 빈 DB 가정을 로그에 남긴다. 쓰기·잠금·역할 SQL·훅은 하지 않는다.
- **P6 차트 가드 시험(RV092-06 잔여)**: `migration-job.yaml` 첫 줄이 `{{- if .Values.migration.enabled }}`인지, 차트 기본값이 false인지, DB 서비스 여섯만 true인지 읽는 시험을 더한다. 템플릿·값은 바꾸지 않는다.
- **P7 문서(RV092-14·RV092-12 경계)**: docs/devops.md §7.2에 `D-T44 ⑤ = §7.2 ④` 매핑과 "⑤는 하네스가 강제하므로 판정은 ③만으로도 선다"를 한 줄씩 적는다. §5.4 구현 문장은 v1 로컬 범위(파일 평가기·계약까지)와 첫 소비자 뒤로 미루는 몫(SDK·flagd·ConfigMap·앱)을 구분한다. 드라이런 문장도 §7.2에 한 줄 더한다.
- **어림**: 시험 0.5일, 구현 0.5일, 리뷰·기록 0.25일. B라 한 묶음으로 둔다. 구현이 1일을 넘으면 P3의 서비스 여섯 배선을 별도 묶음으로 나눈다(플랫폼 helper와 서비스 배선은 파일이 겹치지 않는다).

### 2. RV092 판정표

| RV | 판정 | 닫는 것 | 비고 |
| --- | --- | --- | --- |
| RV092-09 | 이 묶음 | F092M ① 시험 | 코드 변경 없음. 기존 시험은 `--files`로 바꾼다 |
| RV092-10 | 이 묶음 | F092M ② 시험 + `flags.ts` | `provider?: unknown` 제거 |
| RV092-11 | 이 묶음(단위·정적) | F092M ③ 시험 + platform helper·여섯 스크립트 | 실제 DB 같은 세션 확인은 Docker 뒤 |
| RV092-12 | **닫지 않음(추천)** | 문서만 §5.4 경계 정리 | 소비자 없음·kind는 Docker 뒤. F-09-2가 일부 완료인 까닭 |
| RV092-13 | 이 묶음 | F092M ④ 시험 | 코드 변경 없음 |
| RV092-14 | 이 묶음(문서) | D1 docs/devops.md §7.2 | 시험 없음. doc-check로 본다 |
| RV092-15 | 이 묶음 | F092M ⑤ 시험 + `migrations.ts` | 드라이런 읽기 전용 |
| RV092-06 잔여 | 이 묶음 | F092M ⑥ 시험 | 차트 템플릿 가드. 템플릿은 바꾸지 않는다 |

### 3. 바른 동작과 근거

- **3.1 Squawk는 바뀐 SQL만 본다**: `migration-check.mjs squawk --base <ref>`는 `git diff <ref>...HEAD -- services`로 바뀐 `.sql`만 골라야 한다(docs/devops.md:637, 계획 F-09-2 §3.3). 지금 시험은 임시 폴더가 git 저장소가 아니라 `changedSqlFiles`가 `undefined`를 돌려받고 `sqlFiles(ROOT)` 전체로 물러선다(`tools/ci/migration-check.test.mjs:156-172`). 그래서 '바뀐 파일만'을 실제로 고르는지 보지 못한다. 새 시험은 `git init`한 저장소에서 기준 커밋 뒤에 SQL 하나를 더하고, 가짜 Squawk가 받은 인자가 그 파일 하나인지 본다. `--files` 시험은 규칙 시험으로 따로 둔다. 없는 기준·0 채움 기준이 전체로 물러서는 동작은 D-T8 ⑯의 정본이므로 바꾸지 않는다.
- **3.2 릴리스 플래그 공급자**: 정본은 OpenFeature 서버 SDK·flagd 공급자를 감싸고 네트워크 없이 평가하며 실패하면 꺼짐이라고 한다(docs/devops.md:500-502). v1은 릴리스 플래그가 로컬 한정이고 소비자가 없다(ADR-0386 결정 5, 계획 F-09-2 §3.4). 그래서 이 묶음은 무거운 SDK를 더하지 않고, OpenFeature Provider와 같은 모양의 작은 계약만 고정한다: `resolveBooleanEvaluation(flagKey, defaultValue, context) => { value: boolean }`. 공급자가 던지면 꺼짐, 없으면 파일의 `targeting.account`로 평가한다. `fetch`는 계속 부르지 않는다.
- **3.3 `afterMigrate`는 같은 연결**: 정본은 실행기가 마이그레이션을 끝낸 뒤 같은 연결에서 `ensureOutboxPartitions`·`ensureMonthlyPartitions`를 부른다고 한다(docs/data.md:3301, docs/devops.md:623). 지금 실행기는 `afterMigrate(client)`로 연결을 넘기지만(`packages/platform/src/migrations.ts:84`), 서비스 훅은 `createDatabase`로 새 연결을 열고 그 연결로 파티션을 만든다(예 `services/core-svc/scripts/migrate.mjs:25-40`). 같은 DDL 역할이라 주인은 맞지만 '같은 연결'은 아니다. `ensureOutboxPartitionsOnClient(client, clock, opts)`·`ensureMonthlyPartitionsOnClient(client, clock, spec)`는 `client.query`만 쓴다. 파티션마다 `BEGIN` → `SET LOCAL lock_timeout` → `CREATE TABLE … (LIKE …)` → `ALTER TABLE … ATTACH PARTITION` → `COMMIT`(실패 시 `ROLLBACK`)이고, 월 파티션은 만든 뒤 `ANALYZE`한다. 기존 `Database` 기반 함수의 동작·반환 모양은 바꾸지 않는다. 서비스 훅은 `PEAKET_MAINTENANCE_DATABASE_URL`을 읽지 않는다.
- **3.4 워크플로 범위**: `ci.yml`의 `migration-check` 잡은 `changes`의 js/tools/ci 출력이 true이거나 범위를 고르지 못했을 때 돈다(`ci.yml:65-70`). `ci-summary.needs`에 들어 있어야 필수 검사가 된다(`ci.yml:200-215`). `changes.mjs`의 `js` 규칙은 `services/`를 포함하므로 `services/*/migrations`만 바뀌어도 잡이 돈다(`changes.mjs:28`). 시험은 이 셋을 YAML·실행 결과로 단언한다. 주석 한 줄로 통과하지 않게 한다.
- **3.5 드라이런**: 드라이런은 연결 없이 순서만 보여 주고 아무것도 쓰지 않는다(계획 F-09-2 §3.2). 지금은 `client`가 있어도 기록을 읽지 않아 일부 적용된 DB에서도 모든 파일을 대기로 보여 준다(`packages/platform/src/migrations.ts:396-403`, 시험 `packages/platform/test/migrations.test.ts:408-422`). `client`가 있으면 `peaket_migration`을 `SELECT`만 해 적용 기록을 읽고, `planMigrations`로 대기 목록을 만든다. 표가 없으면(42P01 또는 `to_regclass` null) 빈 DB로 보고 로그에 남긴다. `BEGIN`·`INSERT`·역할 SQL·`afterMigrate`는 부르지 않는다. `client`가 없으면 지금처럼 빈 DB 가정을 로그에 남긴다.
- **3.6 차트 가드**: `migration.enabled` 기본값은 false이고 DB가 있는 서비스 여섯만 true다(계획 F-09-2 §3.5, `deploy/charts/peaket-service/values.yaml`). 템플릿은 `{{- if .Values.migration.enabled }}`로 감싸 false면 Job이 렌더되지 않아야 한다(`deploy/charts/peaket-service/templates/migration-job.yaml`). 지금 시험은 이 가드를 보지 않는다(`tools/ci/migration-check.test.mjs:229-260`는 환경 값만 본다). 새 시험은 첫 줄·마지막 `{{- end }}`·기본 false·여섯 true를 함께 본다.
- **3.7 문서**: docs/devops.md:618의 요구 목록은 넷(④가 DDL 직접 연결)인데 D-T44·계획은 다섯(⑤가 직접 연결)이다. §7.2에 "`D-T44 ⑤` = 이 절의 ④"와 "⑤는 도구가 아니라 호출하는 쪽(스크립트·차트·실행기)이 강제하므로 판정은 ③만으로도 선다"를 적는다(RV092-14). §5.4에는 v1 로컬 범위와 첫 소비자 뒤의 몫(SDK·flagd·ConfigMap·앱 배선)을 구분한다(RV092-12 경계).

### 4. 손댈 파일

| 파일 | 담당 | 무엇 |
| --- | --- | --- |
| `tools/ci/migration-check.test.mjs` | 시험 | F092M ①(Squawk git fixture), ③의 스크립트 정적 배선, ④(워크플로·changes), ⑥(차트 가드). 기존 156-172 시험을 `--files`로 바꾼다 |
| `packages/platform/test/flags.test.ts` | 시험 | F092M ② 공급자 성공·실패·계정 targeting·네트워크 미호출 |
| `packages/platform/test/migrations.test.ts` | 시험 | F092M ⑤ 드라이런 기록 읽기·빈 DB·쓰기 없음 |
| `packages/platform/test/migration-hooks.test.ts`(새) | 시험 | F092M ③ client 기반 Outbox·월 파티션 helper의 질의·트랜잭션·ANALYZE |
| `packages/platform/src/flags.ts` | 구현 | `ReleaseFlagsProvider` 계약, `provider?: unknown` 제거, `resolveBooleanEvaluation` 호출 |
| `packages/platform/src/index.ts` | 구현 | 새 타입·helper 내보내기 |
| `packages/platform/src/migrations.ts` | 구현 | 드라이런 읽기 전용 기록 조회·빈 DB 로그 |
| `packages/platform/src/outbox.ts`·`partitions.ts` | 구현 | `ensureOutboxPartitionsOnClient`·`ensureMonthlyPartitionsOnClient` |
| `services/{core,identity,ops,payment,purchase,ticket}-svc/scripts/migrate.mjs` | 구현 | `afterMigrate: async (client)`에서 client 기반 helper를 부르고 `createDatabase` 훅 연결을 없앤다(ticket은 월 파티션 둘도) |
| `docs/devops.md` | 구현(문서) | §7.2 D-T44 ⑤ 매핑·판정 문장·드라이런 한 줄, §5.4 로컬 범위·첫 소비자 경계 |
| `docs/review/plans/F-09-2-migration-tests.md` | 계획·시험·리뷰·구현 | 이 파일의 `실패 확인`·`시험 결과`·`리뷰`·`담당 표` |

- **손대지 않는 곳**: `services/*/migrations/*.sql`(지난 SQL), `deploy/charts/peaket-service/{templates,values.yaml}`와 `deploy/workloads/*/values.yaml`(P6은 시험만), `deploy/envs/{demo,staging,prod}`, `tools/ci/migration-check.mjs`(P1·P4는 시험만), `packages/platform/test-int/*`(Docker 뒤), `v0-monolith`, 계약·화면.
- RV092-12로 차트 마운트·앱 읽기를 넣지 않는다. 넣으면 소비자 없는 죽은 배선이 된다.

### 5. 공개 인터페이스(시험이 이 모양으로 쓴다)

- `@peaket/platform/flags`:
  - `interface ReleaseFlagsProvider { resolveBooleanEvaluation(flagKey: string, defaultValue: boolean, context: { targetingKey?: string; account?: string }): { value: boolean; reason?: string }; }`
  - `CreateReleaseFlagsOptions.provider?: ReleaseFlagsProvider`(그 밖의 옵션은 그대로).
  - 공급자가 있으면 `resolveBooleanEvaluation`의 `value`를 쓰고, 던지면 false다. 없으면 파일 `targeting.account`를 평가한다.
- `@peaket/platform`:
  - `ensureOutboxPartitionsOnClient(client: MigrationClient, clock: Clock, options?: { daysAhead?: number }): Promise<{ created: string[] }>`
  - `ensureMonthlyPartitionsOnClient(client: MigrationClient, clock: Clock, spec: MonthlyPartitionSpec): Promise<{ created: string[] }>`
  - 두 함수는 `client.query`만 쓰고, 기존 `ensureOutboxPartitions`·`ensureMonthlyPartitions`(Database 판)의 반환 모양과 파티션 이름 규칙은 그대로다.
- `runMigrations(options)`:
  - `dryRun: true`이고 `client`가 있으면 `peaket_migration`을 읽기만 한다. 반환 `pending`은 아직 적용되지 않은 파일 이름, `applied`는 빈 배열, `dryRun`은 true다.
  - `client`가 없거나 기록 표가 없으면 빈 DB 가정을 로그에 남기고 모든 파일을 `pending`으로 돌려준다.
  - 드라이런은 잠금·`BEGIN`·`INSERT`·`rolesFile`·`afterMigrate`를 하지 않는다.

### 6. 시험 목록

시험 이름에 `F092M <번호>`를 단다. 단언 값은 정본에서 적고 코드 상수를 가져오지 않는다.

| ID | 파일 | 시험 이름 | 단언 | 기준 트리 예상 |
| --- | --- | --- | --- | --- |
| F092M ① | `tools/ci/migration-check.test.mjs` | `F092M ① Squawk --base는 실제 git 저장소에서 기준 뒤에 바뀐 SQL만 부른다` | `git init` 저장소에 기준 커밋(0000·0001)과 바뀐 0002를 만들고 `squawk --base <기준>`을 가짜 Squawk로 돌린다. 기록된 인자에 `0002_c.sql`만 있고 0000·0001은 없다. 같은 기준(HEAD)이면 가짜 Squawk를 부르지 않고 끝 코드 0이다. 기존 시험은 `--files`로 바꿔 규칙 시험으로 남긴다 | 통과(보호 시험). 지금 코드도 실제 git 저장소에서는 바뀐 파일만 고른다(D-T8 ⑭ n1 시험이 같은 함수를 본다). 기존 시험이 git이 아닌 폴더에서 `--base`를 써서 이 동작을 보지 못했던 것을 고친다 |
| F092M ② | `packages/platform/test/flags.test.ts` | `F092M ② 릴리스 플래그 공급자는 resolveBooleanEvaluation 계약으로 부르고 계정 targeting은 네트워크 없이 평가한다` | `{ resolveBooleanEvaluation }` 공급자가 `checkout.new`·기본값 false·`{ account: 'test-account' }`로 불리고 `value: true`를 돌려주면 true다. 공급자가 던지면 false다. 공급자가 없으면 파일 `targeting.account`가 맞을 때만 true이고 `fetch`는 0회다 | 실패. 지금은 `provider?: unknown`이고 `evaluate`만 부른다. 새 공급자의 `resolveBooleanEvaluation`은 무시되어 true 기대가 false가 된다 |
| F092M ③ | `packages/platform/test/migration-hooks.test.ts`(새), `tools/ci/migration-check.test.mjs` | `F092M ③ afterMigrate가 받은 같은 client로 Outbox·월 파티션을 만들고 새 연결을 열지 않는다` | 가짜 client가 빈 파티션 목록을 돌려줄 때 `ensureOutboxPartitionsOnClient(client, clock, { daysAhead: 0 })`가 오늘(KST) 파티션 하나를 `created`로 돌려주고, 기록된 질의가 모두 그 client에 있고 `BEGIN`·`CREATE TABLE`·`ATTACH PARTITION`·`COMMIT` 순서다. `ensureMonthlyPartitionsOnClient`도 같은 client로 월 파티션 하나와 `ANALYZE`를 한다. 서비스 여섯 `scripts/migrate.mjs`의 `afterMigrate` 블록이 `async (client)`이고 `ensureOutboxPartitionsOnClient(client`(core·ticket·purchase는 월 파티션도)를 부르며 `createDatabase`·`PEAKET_MAINTENANCE_DATABASE_URL`을 쓰지 않는다 | 실패. `ensure…OnClient`가 없고, 여섯 훅이 `createDatabase`로 새 연결을 연다 |
| F092M ④ | `tools/ci/migration-check.test.mjs` | `F092M ④ migration-check는 ci-summary의 필수 검사이고 바뀐 services 마이그레이션에서 돈다` | `ci.yml`을 파싱해 `ci.jobs['ci-summary'].needs`에 `migration-check`가 있다. `ci.jobs['migration-check'].if`가 `!cancelled()`와 `needs.changes.outputs.js`·`tools`·`ci`를 본다. `changes.mjs`를 git fixture(기준 커밋 뒤 `services/core-svc/migrations/0001_x.sql`만 바뀜)에서 돌리면 `js=true`·`docs=false`·`ci=false`다. `migration-check.yml`은 `workflow_call`이고 check·roles·n1·squawk 단계가 있다 | 통과(보호 시험). 지금 `ci.yml`·`changes.mjs`는 그렇게 되어 있다. 기존 시험은 `ci.yml`에 'migration-check' 글자가 있는지만 봐서 주석 한 줄로도 통과한다 |
| F092M ⑤ | `packages/platform/test/migrations.test.ts` | `F092M ⑤ 드라이런은 읽기 전용으로 적용 기록을 읽어 대기 목록을 정확히 보여 준다` | 가짜 client의 `peaket_migration`에 0000이 적용되어 있으면 `dryRun: true`의 `pending`은 0001뿐이고 `applied`는 빈 배열이다. client 질의에 `SELECT`는 있고 `BEGIN`·`INSERT`·`afterMigrate`·역할 SQL은 없다. 기록 표가 없으면 모든 파일이 pending이고 로그에 빈 DB 가정이 있다. client가 없으면 질의 0회·모든 파일 pending·빈 DB 가정 로그다 | 실패. 지금 드라이런은 client 호출 0회, 모든 파일 pending이다 |
| F092M ⑥ | `tools/ci/migration-check.test.mjs` | `F092M ⑥ 차트 migration.enabled가 false면 Job이 렌더되지 않고 DB 서비스 여섯만 true다` | `migration-job.yaml` 첫 줄이 `{{- if .Values.migration.enabled }}`이고 마지막이 `{{- end }}`다. 차트 `values.yaml`의 `migration.enabled`는 false이고, `deploy/workloads/{core,identity,ops,payment,purchase,ticket}-svc/values.yaml`만 true다. Job은 `argocd.argoproj.io/hook: PreSync`·`hook-delete-policy: BeforeHookCreation`·`node scripts/migrate.mjs`·DDL/정비 Secret 두 키만 쓴다(기존 시험과 겹쳐도 된다) | 통과(보호 시험). 템플릿·값은 이미 그렇게 되어 있다. 기존 시험은 가드를 보지 않는다 |
| D1(시험 없음) | `docs/devops.md` | RV092-14 문서 | §7.2에 `D-T44 ⑤ = §7.2 ④` 매핑과 '⑤는 하네스가 강제, 판정은 ③만으로도 선다'가 있다. §5.4에 v1 로컬 범위와 첫 소비자 뒤의 몫이 구분되어 있다. §7.2 드라이런 한 줄이 있다 | 문서 점검만. `python tools/doc-check/check_all.py` 오류 0 |

- **기준 트리에서 실패를 볼 수 없는 시험**: F092M ①④⑥은 이미 있는 동작을 지키는 보호 시험이다. 까닭을 위 표에 적었고, 시험 리뷰가 이 까닭을 확인한다. F092M ②③⑤는 구현 전 트리에서 실패를 본다.
- **자주 놓친 결함**: ①은 인자 목록을 실제로 본다(끝 코드만 보지 않는다). ②는 성공·실패·공급자 없음 세 갈래를 둔다. ③은 '새 연결을 열지 않았는가'를 정적·단위 양쪽에서 본다. ④는 YAML 파싱과 `changes.mjs` 실행 결과를 본다(문자열 검색 아님). ⑤는 쓰기 질의가 하나도 없는지 본다. ⑥은 첫 줄 조건과 기본값을 함께 본다.

### 7. 차례·어림

1. 계획(이 커밋): 이 파일만. `docs/devops.md` 정본 고침은 구현 차례로 미룬다(계획 커밋은 계획 파일만 바꾸는 규칙).
2. 시험: 위 시험을 쓰고 기준 트리에서 돌려 `## 실패 확인`을 실제 결과로 채운다. 새 시험 파일 `packages/platform/test/migration-hooks.test.ts`를 더한다. Docker는 쓰지 않는다. 작업 폴더에 의존성이 없으면 `corepack pnpm install --frozen-lockfile`을 먼저 한다.
3. 시험 리뷰: 시험·구현을 맡지 않은 새 세션이 계획·시험·정본·장부를 보고 `## 리뷰`를 채운다. 지적은 시험 담당이 `Fix-By: test`로 고친다.
4. 구현: `flags.ts` → `outbox.ts`/`partitions.ts` → 여섯 스크립트 → `migrations.ts` 드라이런 → `docs/devops.md` 순서. 시험 파일은 고치지 않는다. `## 시험 결과`에 돌린 명령·수·실패를 적는다.
5. 기록: R-1018(기록 직전 `--next-r` 재확인). `docs/BUILD_ORDER.md` F-09-2 비고(여전히 일부 완료, 닫은 RV·남은 RV092-12·소유자 결정 둘), `docs/lanes/lane1-cleanup.md` RV092-09~15 줄(12는 남김), `docs/PROGRESS.md`·`docs/review/consistency-review.md`·`docs/00-summary.md` §4. PROGRESS가 40KB를 넘으면 `docs/progress-archive.md`로 옮긴다.
6. 다음 열차: push하지 않는다. 감독이 다음 통합 열차 위로 rebase해 넣는다.

- **어림**: 시험 0.5일, 구현 0.5일, 리뷰·기록 0.25일. 1.25일 [가정]. B라 구현 리뷰·검증 커밋은 없다.

### 8. 완료의 정의와 게이트

1. `packages/platform` 단위 시험 통과: `pnpm --filter @peaket/platform test`(F092M ②③⑤ 포함). 새 `migration-hooks.test.ts`도 통과.
2. `node --test tools/ci/migration-check.test.mjs tools/ci/release-flags.test.mjs` 통과(F092M ①④⑥ 포함, 기존 46개 + 새 시험).
3. `pnpm exec turbo run typecheck --filter=@peaket/platform --filter=@peaket/core-svc --filter=@peaket/identity-svc --filter=@peaket/ops-svc --filter=@peaket/payment-svc --filter=@peaket/purchase-svc --filter=@peaket/ticket-svc` 0. `flags.ts`의 `provider` 타입이 `unknown`이 아님을 타입 검사가 확인한다.
4. `pnpm lint` 0, `python -I -X utf8 tools/doc-check/check_all.py` 오류 0.
5. `node tools/ci/ledger.mjs --batch F-09-2 --require` 0(항목 10·자동 시험 10·빈칸 0 그대로). 새 시험은 F092M 이름이라 장부 항목을 늘리지 않는다.
6. `node tools/ci/migration-check.mjs all --base origin/develop` 0(이 묶음은 `services/*/migrations`를 바꾸지 않아 Squawk 대상 0개다. 실제 Squawk 실행은 Docker/도구가 있는 차례로 미룬다), `node tools/ci/release-flags.mjs --check --local-only` 0.
7. `node tools/ci/records.mjs --check` 0, `node tools/ci/roles-check.mjs --base <묶음 시작 전 커밋> --head HEAD` 0. 계획·시험·리뷰·구현·기록 세션이 서로 다르고 차례가 계획 < 시험 < 리뷰 < 구현이다.
8. **Docker 연기(미실행으로 기록)**: `packages/platform/test-int/migrations.int.test.ts` 9/9, 서비스 여섯 `test-int/migrate-hooks.int.test.ts` 31/31, 실제 Squawk, `helm template` false/true. Docker 잠금이 풀리면 다음 차례에 돌리고, 그전에는 F-09-2를 완료로 올리지 않는다.
9. RV092-12는 닫지 않았음을 `docs/BUILD_ORDER.md` F-09-2 비고와 `docs/lanes/lane1-cleanup.md`에 남긴다.

### 9. 남는 위험과 연기

- **Docker 잠금**: 이 PC의 Docker는 로컬 데모가 쓴다. 통합 시험 9+31, 실제 Squawk, kind 확인은 이 묶음에서 돌리지 않는다. `afterMigrate`를 같은 client로 바꾸는 P3는 마이그레이션 실행기의 핵심 경로라, Docker가 풀리면 서비스 여섯 `migrate-hooks.int.test.ts`를 먼저 돌려야 한다. 그전에는 단위·정적 시험만으로 닫고 F-09-2는 `일부 완료`다.
- **정비 잡의 파티션 권한(소유자 결정)**: `afterMigrate`가 DDL 역할로 첫 파티션을 붙이는 것은 이 묶음이 지킨다. 매일 도는 정비 잡이 정비 역할로 ATTACH·DETACH하는 권한은 F-09-2-t2 '감독에게' 4의 가·나·다 결정 전까지 운영에서 실패할 수 있다(로컬·kind는 슈퍼유저라 가려진다). 이 묶음은 그 결정을 시작하지 않는다.
- **로컬 데모 마이그레이션 권한(소유자 결정)**: 데모가 DB 소유자로 마이그레이션하면 `db/roles.sql`의 `CREATE ROLE`·`CREATE EXTENSION pgstattuple`에서 멈출 수 있다. 이 묶음은 데모를 띄우지 않고, 권한 규칙도 바꾸지 않는다.
- **RV092-12**: 릴리스 플래그 소비자가 v1에 없다. 차트 마운트·앱 읽기·kind 확인은 첫 소비자와 함께 별도 묶음으로 한다. 그때 정본 §5.4의 'OpenFeature SDK·flagd 공급자' 문장을 실제 구현과 다시 맞춘다.
- **Squawk 실제 실행**: 가짜 실행 파일 시험은 인자 선택·결과 해석을 보지만, 실제 Squawk 2.74의 JSON 출력·예외 표는 Docker/도구 차례에 다시 본다. `squawk-exceptions.json`의 만료·규칙도 그때 확인한다.
- **차트 가드 시험의 한계**: 템플릿 첫 줄 조건을 글로 본다. Helm 렌더 결과(Job 0개/1개)는 helm이 있는 차례에 `helm template`으로 확인한다. 이 묶음은 Docker를 쓰지 않는다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | ses_d9bd12cbfffed5EGegDlwqT2BO | deepseek-v4.1-flash | 2026-12-11T17:20+09:00 | 2026-12-11T18:00+09:00 |
| test | ses_d9bc1ed95ffeAGjwUJi7b3zu4o | deepseek-v4.1-flash | 2026-12-11T17:35+09:00 | 2026-12-11T18:00+09:00 |
| review | ses_d9bab3859ffeq5IiRLeuB0CZh6 | deepseek-v4.1-flash | 2026-12-11T18:00+09:00 | 2026-12-11T18:12+09:00 |
| test | ses_d9bc1ed95ffeAGjwUJi7b3zu4o | deepseek-v4.1-flash | 2026-12-11T18:14+09:00 | 2026-12-11T18:30+09:00 |
| review | ses_d9bab3859ffeq5IiRLeuB0CZh6 | deepseek-v4.1-flash | 2026-12-11T18:20+09:00 | 2026-12-11T18:30+09:00 |
| impl | ses_d9b91e947ffe0w28Bhe7r163X9 | deepseek-v4.1-flash | 2026-12-11T18:30+09:00 | 2026-12-11T18:50+09:00 |

- 시험·리뷰·구현·기록 담당은 새 세션으로 띄우고 이 표에 줄을 더한다. 같은 세션이 두 역할을 맡지 않는다(ADR-0270·ADR-0372). 둘째 test 줄은 시험 리뷰 RV-M01~03을 고친 같은 역할의 후속이고, 둘째 review 줄은 그 고침을 다시 본 같은 역할의 후속이며 새 역할을 맡은 것이 아니다.

## 실패 확인

시험 담당이 시험을 쓴 뒤 기준 트리(계획 커밋 `319680638`, 제품 코드는 `6a2927ebd` 그대로)에서 돌린 실제 결과다. Docker·kind·PostgreSQL 통합은 쓰지 않았다.

- **도구 시험(RV-M01~03 수정 뒤)**: `node --test tools/ci/migration-check.test.mjs` → **37개 중 36 통과, 1 실패**. 실패는 F092M ③ 정적 절반 하나(`core-svc: 훅이 실행기 연결을 받지 않는다`, 실제 `afterMigrate: async () =>`에 `createDatabase`로 새 연결)다. F092M ①④⑥은 기준 트리에서 통과하는 보호 시험임을 확인했다. RV-M01로 F092M ④는 이제 `needs.changes.outputs.<scope> == 'true'`·`needs.changes.result != 'success'`·`ci-summary.if always()`까지 본다. `release-flags.test.mjs`까지 함께 돌리면 **50개 중 49 통과, 1 실패**다.
- **플랫폼 단위(세 시험 파일만, RV-M01~03 수정 뒤)**: `corepack pnpm --filter @peaket/platform exec vitest run test/flags.test.ts test/migrations.test.ts test/migration-hooks.test.ts` → **35개 중 28 통과, 7 실패**. 리뷰 전 6 실패에 RV-M03이 더한 1개가 늘었다.
  - F092M ② 2개 + 기존 BAS-060 공급자 실패 시험 1개 = 3개 실패: `resolveBooleanEvaluation`이 0회 불리고(`toHaveBeenCalledTimes(1)`), `false`를 답한 공급자를 무시해 파일 targeting의 `true`가 나온다. 같은 계약으로 고친 기존 BAS-060 시험도 기준 트리에서는 `true`가 나와 함께 실패한다(구현 뒤 셋 다 통과해야 한다).
  - F092M ③ 2개 실패: `ensureOutboxPartitionsOnClient`·`ensureMonthlyPartitionsOnClient`가 없어 `TypeError: ... is not a function`. RV-M02의 대소문자·첫 질의 고정 완화 뒤에도 helper 부재가 첫 실패 까닭임을 확인했다.
  - F092M ⑤ 2개 실패: 하나는 적용 기록 `0000_a.sql`이 있는데도 드라이런 `pending`에 `0000_a.sql`이 함께 나오고(드라이런이 기록을 읽지 않는다), 다른 하나는 기록 표 없음 시험의 '읽기 시도' 단언이 기준 트리에서 `false`다(RV-M03).
- **플랫폼 단위(전체, 리뷰 전 트리)**: `corepack pnpm --filter @peaket/platform test` → 1차 실행 **915개 중 21 실패·848 통과·46 건너뜀**(실패 20개 파일), 2차 실행 **915개 중 9 실패·905 통과·1 건너뜀**(실패 5개 파일). 2차의 9 실패는 위 6개(기존 BAS-060 포함)와 무관한 `grpc-server`·`metric-rules`의 `Test timed out in 5000ms` 3개다. 그 두 파일만 따로 돌리면 **17/17 통과**라, 시간 초과는 전체 81개 파일을 한꺼번에 변환·실행하는 이 PC의 부하다. **RV-M01~03 수정 뒤 전체 915개는 다시 돌리지 않았다.** 구현 담당이 전체 게이트를 다시 돌리고, 같은 시간 초과가 반복되면 기계 부하(첫 변환)인지 먼저 확인한다.
- **RV-M01~03 수정**: RV-M01은 F092M ④가 `needs.changes.outputs.<scope>` 이름만 보던 것을 `== 'true'`·`needs.changes.result != 'success'`·`ci-summary.if always()`로 고쳤다. RV-M02는 F092M ③ 단위의 `CREATE TABLE`·`ALTER TABLE`·`ANALYZE` 정규식에 `i`를 넣고 `sql[0]`의 `pg_class` 고정을 뺐다(`SET LOCAL lock_timeout = '2s'`는 계획 §3.3·U-03이 고른 값이라 유지). RV-M03은 F092M ⑤의 '기록 표 없음' 시험이 `to_regclass` 또는 `FROM "peaket_migration"` 읽기 시도를 단언하게 해 기준 트리에서 실패하고, 쓰기 금지 정규식을 `CREATE TABLE`로 넓히며 인용부호 있는 `FROM "peaket_migration"`도 받는다. RV-M04~07은 기록·후속으로 남기며 구현을 막지 않는다.
- **실패를 볼 수 없는 시험의 까닭**: F092M ①은 `changedSqlFiles`가 이미 `git diff ...HEAD`를 쓰고, F092M ④는 `ci-summary.needs`·잡 `if`·`changes.mjs`의 `services/` 규칙이 이미 있으며, F092M ⑥은 템플릿 가드·기본 false·여섯 true가 이미 있다. F092M ⑤의 '연결 없음' 하위 시험도 기존 드라이런 동작(빈 DB 가정·모든 파일 pending)을 지키는 보호 시험이다. 이 넷은 기존 시험이 그 동작을 보지 못했던 빈틈을 고정하는 보호 시험이다(계획 §6). 반면 F092M ⑤의 '기록 표 없음' 하위 시험은 RV-M03 뒤 기준 트리에서 실패한다(읽기 시도가 없다).
- **게이트(시험 고침 차례)**: `python -I -X utf8 tools/doc-check/check_all.py` **오류 0·경고 23**, `git diff --check` **0**. `node tools/ci/ledger.mjs --batch F-09-2 --require`는 리뷰 전 **0**(자동 시험 10 그대로)이고 이 고침은 장부 항목을 늘리지 않는다. `pnpm lint`도 리뷰 전 **0**이며 이 고침은 루트 린트 범위 밖의 시험 파일만 바꾼다. `node tools/ci/roles-check.mjs --base origin/develop --head HEAD`는 **1**로, `[차례] 시험 파일을 고친 마지막 시험 쪽 커밋 뒤에 review 커밋이 없다`와 `[구성] 코드 묶음에 impl 커밋이 없다`를 낸다. 이 고침을 다시 확인할 review 커밋과 구현 커밋이 아직 없으므로 예상된 실패다.
- **구현 뒤 닫힘(2026-12-11)**: 위 기준 트리 실패는 도구 F092M ③ 정적 1개와 플랫폼 세 파일 7개였다. 구현 뒤 도구 **37/37**, 플랫폼 세 파일 **35/35**로 모두 통과했다. 실제 명령·수는 `## 시험 결과`에 있다. Docker 연기 항목은 여전히 `미실행`이다.

## 시험 이의

시험 리뷰·구현 담당이 판단할 지점이다. 계획과 다르거나 계획이 열어 둔 갈래를 시험이 어떻게 고정했는지 밝힌다.

- **U-01(files·flags)**: 기존 `BAS-060 공급자 평가가 실패하면 기본값(꺼짐)으로 동작한다` 시험은 옛 `evaluate` 공급자를 넘겼다. 계획 P2가 공급자 타입을 `ReleaseFlagsProvider`로 좁히므로 그대로 두면 구현 뒤 타입 검사가 깨진다. 같은 뜻을 유지하며 `resolveBooleanEvaluation`이 던지는 공급자로 바꿨다. 이 시험은 기준 트리에서도 실패한다(옛 코드가 `resolveBooleanEvaluation`을 무시해 파일 targeting의 `true`가 나온다). 구현 뒤 F092M ②와 함께 통과해야 한다.
- **U-02(files·flags)**: F092M ②의 호출 단언은 셋째 인자를 `expect.objectContaining({ account })`로 본다. 공개 인터페이스의 `{ targetingKey?, account? }`를 구현이 채워도 통과하게 하려는 것이다. 첫째·둘째 인자(`checkout.new`, `false`)는 정확히 본다.
- **U-03(migration-hooks)**: 단위 시험은 계획 §3.3의 순서를 그대로 고정한다. `BEGIN` → `SET LOCAL lock_timeout = '2s'` → `CREATE TABLE ... (LIKE ...)` → `ALTER TABLE ... ATTACH PARTITION ...` → `COMMIT`, 월 파티션은 `COMMIT` 뒤 `ANALYZE`. `select set_config('lock_timeout', ...)`로 구현하면 이 시험이 실패한다. 계획 §3.3이 `SET LOCAL`을 골랐으므로 구현이 계획을 따른다.
- **U-04(migration-check)**: F092M ③ 정적 시험은 `createDatabase`를 `afterMigrate` 블록 안에서만 금지한다. purchase-svc의 `ensureSeatHoldPartitions`·`ensurePurchaseOutboxPartitions`는 계획 §3.3대로 기존 `Database` 판으로 남고 통합 시험이 부르므로, 파일 전체 `createDatabase` 0을 요구하지 않는다. ticket-svc는 계획 §6의 '월 파티션 둘'(scan_event·scanner_change)을 훅이 두 표 이름으로 다루는지로 보고, 호출 횟수로 고정하지 않는다(한 루프로 구현해도 통과).
- **U-05(migrations)**: F092M ⑤의 '기록 표 없음' 시험은 가짜 client가 `to_regclass`에 null을 답하는 길과, `peaket_migration` SELECT에 42P01을 던지는 길을 모두 받는다. 계획 §3.5가 둘 중 하나를 허용하기 때문이다. 드라이런이 `BEGIN`·`INSERT`·`CREATE TABLE`·`lock_timeout`·`GRANT`를 쓰지 않는지도 함께 본다.
- **U-06(migration-check)**: 기존 `Squawk는 바뀐 파일만 부르고 위반이면 막는다` 시험을 `--files` 규칙 시험으로 바꿨다. `--base`의 실제 선택은 새 F092M ①이 git fixture로 맡는다. D-T8 ⑯(없는 기준이면 전체로 물러섬)은 건드리지 않았다.
- **U-07(전체 플랫폼 시험)**: 첫 전체 실행의 무관한 15개 시간 초과는 이 묶음의 변경 밖이다. 시험 리뷰는 세 시험 파일만 따로 돌린 결과(위)를 기준으로 보고, 전체 게이트는 구현 담당이 다시 돌린 결과로 판정한다.
- **U-08(RV-M01, 시험 고침)**: F092M ④는 이제 `needs.changes.outputs.js·tools·ci` 각각에 `== 'true'`가 붙었는지, `needs.changes.result != 'success'` 대체 경로가 있는지, `ci-summary.if`가 `always()`인지 본다. `== 'false'`로 뒤집은 변형은 `'true'` 정규식에 걸리지 않는다.
- **U-09(RV-M02, 시험 고침)**: F092M ③ 단위의 `CREATE TABLE`·`ALTER TABLE`·`ANALYZE` 정규식에 `i`를 넣었고, `sql[0]`이 `pg_class`여야 한다는 고정을 뺐다. 파티션 목록 조회가 트랜잭션 안이거나 다른 카탈로그 질의여도, 모든 질의가 같은 가짜 client에 기록되고 `created`·DDL 순서가 맞으면 통과한다. `SET LOCAL lock_timeout = '2s'`는 계획 §3.3·U-03이 고른 값이라 유지했고 그 까닭을 시험 주석에 적었다.
- **U-10(RV-M03, 시험 고침)**: F092M ⑤의 '기록 표 없음' 시험은 `to_regclass` 또는 `FROM "peaket_migration"` 읽기 시도를 단언한다. 기준 트리는 드라이런이 기록을 아예 읽지 않아 이 시험이 실패한다(리뷰 전에는 통과했다). 첫 시험의 쓰기 금지 정규식은 `CREATE TABLE` 전체로 넓혔고, `FROM` 뒤 인용부호가 있어도 읽기로 인정한다. '연결 없음' 하위 시험은 기존 동작의 보호 시험이라 `## 실패 확인`의 '실패를 볼 수 없는 시험'에 넣었다.
- **U-11(RV-M04~07, 남김)**: RV-M04(정적 블록 경계·import), RV-M05(여섯만 true 음성 확대), RV-M06(D-T44 ⑤=§7.2 ④는 RV092-16, 기록), RV-M07(Docker 연기)은 이 고침에서 손대지 않는다. 기록·후속 몫이며 RV-M01~03처럼 구현을 막지 않는다.

## 시험 결과

구현 담당(`ses_d9b91e947ffe0w28Bhe7r163X9`, deepseek-v4.1-flash)이 2026-12-11에 돌린 결과다. Docker·kind·실제 Squawk·helm은 쓰지 않았다.

- **플랫폼 단위(세 시험 파일)**: `corepack pnpm --filter @peaket/platform exec vitest run test/flags.test.ts test/migrations.test.ts test/migration-hooks.test.ts` → **35/35 통과**. 기준 트리에서 실패했던 F092M ②2·기존 BAS-060 공급자 1·F092M ③2·F092M ⑤2가 모두 통과했다.
- **도구 시험**: `node --test tools/ci/migration-check.test.mjs` → **37/37 통과**(14.2초). `tools/ci/release-flags.test.mjs`까지 함께 → **50/50 통과**(14.1초). F092M ③ 정적 절반도 여섯 스크립트가 같은 client helper를 부르도록 바뀌어 통과했다.
- **플랫폼 전체**: `corepack pnpm --filter @peaket/platform test` → **915개 중 896 통과·18 실패·1 건너뜀**(81 파일, 56.8초). 18 실패는 모두 `Test timed out in 5000ms`이고 바뀐 네 파일 밖이다(`auth-guard`·`control`·`database`·`metric-rules` 등). 실패한 16 파일만 따로 돌리면 **209/209 통과**(14.8초)라, 전체 81 파일을 한꺼번에 변환·실행하는 이 PC의 병렬 부하로 본다. 기준선의 `grpc-server`·`metric-rules` 시간 초과와 같은 성질이며 이 묶음의 변경과 무관하다.
- **타입 검사**: `corepack pnpm exec turbo run typecheck --filter=@peaket/platform --filter=@peaket/identity-svc --filter=@peaket/ticket-svc --filter=@peaket/purchase-svc --filter=@peaket/payment-svc --filter=@peaket/core-svc --filter=@peaket/ops-svc` → **20/20 작업 성공**. `provider` 타입이 `unknown`이 아님을 `tsc`가 확인했다. 새 작업 폴더에 `identity-svc`의 `dist`가 없어 첫 실행이 `scripts/seed-demo.mjs`의 `../dist` import로 실패했고, `turbo run build --filter=@peaket/identity-svc` 뒤 다시 돌려 통과했다(이 묶음 변경과 무관한 작업 폴더 준비 조건).
- **게이트**: `corepack pnpm lint` **0**, `python -I -X utf8 tools/doc-check/check_all.py` **오류 0·경고 23**, `git diff --check` **0**, `node tools/ci/ledger.mjs --batch F-09-2 --require` **0**(항목 10·자동 시험 10·빈칸 0), `node tools/ci/records.mjs --check` **0**(기존 경고만), `node tools/ci/migration-check.mjs all --base origin/develop` **0**(Squawk 대상 0개), `node tools/ci/release-flags.mjs --check --local-only` **0**, `node --check services/{core,identity,ops,payment,purchase,ticket}-svc/scripts/migrate.mjs` **0**.
- **미실행(Docker 연기)**: `packages/platform/test-int/migrations.int.test.ts` 9/9, 서비스 여섯 `test-int/migrate-hooks.int.test.ts` 31/31(특히 `afterMigrate` 같은 client), 실제 Squawk 실행 파일로 `migration-check.mjs squawk` 0, `helm template`의 `migration.enabled` false/true. 계획 §8 8·§9대로 Docker·helm 잠금 뒤 별도 차례에 돌린다.

## 리뷰

### 시험 리뷰(독립 세션, 2026-12-11)

계획·시험을 쓰지 않은 새 세션(`ses_d9bab3859ffeq5IiRLeuB0CZh6`, deepseek-v4.1-flash)이 계획 전체, 바뀐 시험 네 파일, 구현 대상(`tools/ci/migration-check.mjs`, `packages/platform/src/{flags,migrations,outbox,partitions}.ts`, 서비스 여섯 `scripts/migrate.mjs`, 차트 템플릿), `docs/devops.md` §5.4·§7, `docs/data.md` §2, ADR-0281·ADR-0386, `docs/lanes/lane1-cleanup.md` RV092-09~16을 읽고 대조했다. 시험·제품 코드는 고치지 않았다.

**확인한 것(문제 없음)**

- **빨간불의 까닭이 맞다.** ②는 지금 코드가 `resolveBooleanEvaluation`을 부르지 않아 `toHaveBeenCalledTimes(1)`이 0회로 깨지고, `{ value: false }`를 무시해 파일 targeting의 `true`가 나온다. 같은 계약으로 고친 기존 BAS-060 공급자 실패 시험도 함께 빨간불이다. ③은 단위 둘이 `TypeError: ensureOutboxPartitionsOnClient is not a function`·`...Monthly...`로 깨지고, 정적 절반은 `core-svc: 훅이 실행기 연결을 받지 않는다`(`afterMigrate: async () =>`)에서 멈춘다. ⑤는 적용 기록 `0000_a.sql`이 있는데도 드라이런 `pending`에 `0000_a.sql`이 함께 나온다. 셋 다 import·fixture 오류가 아니라 새 동작(공급자 계약·같은 client helper·기록 읽기)이 없어서 나는 실패다.
- **①④⑥은 보호 시험으로 기준 트리에서 통과한다.** `node --test tools/ci/migration-check.test.mjs`는 37개 중 36 통과·1 실패였고, 실패는 위 ③ 정적 하나뿐이었다. ①은 `git init` 저장소의 기준 커밋 뒤 SQL 하나만 가짜 Squawk가 받고, 기준이 HEAD면 한 번도 부르지 않는다. ④는 `ci.yml`을 YAML로 파싱해 `ci-summary.needs`와 잡 `if`, `changes.mjs`의 `services` 변경 `js=true`·`docs=false`·`ci=false`를 본다. ⑥은 템플릿 첫 줄 `{{- if .Values.migration.enabled }}`·마지막 `{{- end }}`·차트 기본 false·DB 서비스 여섯 true를 본다.
- **⑤는 대기 목록을 정확히 단언한다.** 첫 시험은 `pending: ['0001_b.sql']`, `applied: []`, `adopted: []`를 정확히 보고, `SELECT ... FROM peaket_migration`이 있고 `BEGIN`·`INSERT`·`CREATE TABLE IF NOT EXISTS`·`lock_timeout`·`pg_try_advisory_lock`·`GRANT`·`afterMigrate`가 없음을 본다. 기록 표 없음과 연결 없음 시험도 모든 파일 pending을 정확한 목록으로 본다.
- **②의 세 갈래가 있다.** 공급자 성공(값 우선)·공급자 실패(꺼짐)·공급자 없음(파일 targeting, `fetch` 0회)을 모두 본다. 셋째 인자는 `objectContaining({ account })`라 구현이 `targetingKey`를 더 채워도 통과한다. 기존 BAS-060 시험을 `resolveBooleanEvaluation`으로 바꾼 것은 계획 P2의 타입 좁히기와 맞는다.
- **안티패턴이 없다.** 바뀐 시험에 `skip`·`only`·`todo`·`retry`·고정 `setTimeout` 대기가 없고, 가짜는 `implements MigrationClient`, `fetch`는 `vi.fn<typeof globalThis.fetch>`로 짝지었다. 임시 폴더는 `test.after`에서 지우고, Vitest 단위 시험은 실제 포트·자식 프로세스를 열지 않는다. `node --test`의 child process는 도구 시험의 정상 수단이다.
- **무관한 시간 초과의 귀속이 맞다.** 바뀐 플랫폼 세 파일만 돌리면 35개 중 29 통과·6 실패(위 ②2·BAS-060 1·③2·⑤1)이고 시간 초과는 없었다. 시험 담당이 전체 915개에서 본 `grpc-server`·`metric-rules`의 `Test timed out in 5000ms`는 그 두 파일만 따로 돌리면 17/17 통과(13.21초)라, 전체 81개 파일을 한꺼번에 변환·실행하는 이 PC의 병렬 부하로 보는 설명과 맞다. 전체 915개는 이 리뷰에서 다시 돌리지 않았다.
- **RV092-12 연기는 정직하다.** ADR-0386은 v1에 릴리스 플래그 소비자가 없다고 정한다. 차트 ConfigMap 마운트·앱 읽기를 지금 넣으면 소비자 없는 죽은 배선이 되고, '앱(꺼짐)→켜기' 확인은 Docker 잠금 뒤다. 이 묶음이 문서 경계(§5.4)만 정리하고 F-09-2를 `일부 완료`로 두는 판단이 맞다.
- **D1의 내용은 충분하다.** §7.2에 `D-T44 ⑤ = §7.2 ④` 매핑, '⑤는 하네스가 강제하므로 판정은 ③만으로도 선다', 드라이런 한 줄, §5.4에 v1 로컬 범위와 첫 소비자 뒤의 몫을 구분하는 문장이 있으면 RV092-14·RV092-16·RV092-12 경계와 드라이런 문서 몫을 함께 덮는다. 다만 번호·기록 문제는 RV-M06이다.

**조건(구현 전에 시험 담당이 고칠 것, `Fix-By: test`)**

- **RV-M01 · 중간 · 통과 기준 · `tools/ci/migration-check.test.mjs:554-558`** — F092M ④의 `if` 단언이 `needs.changes.outputs.js`·`tools`·`ci`라는 이름만 보고 `== 'true'`인지 보지 않는다. `needs.changes.outputs.js == 'false'`로 뒤집어도 이 시험은 통과하므로, '바뀐 services 마이그레이션에서 돈다'는 보호가 되지 않는다. 각 scope의 `== 'true'`(그리고 `needs.changes.result != 'success'` 대체 경로)를 단언하게 고친다. `ci-summary.if: always()`까지 보면 필수 검사가 요약에서 빠지는 변형도 막는다.
- **RV-M02 · 중간 · 통과 기준 · `packages/platform/test/migration-hooks.test.ts:47-52,69-75`** — SQL 문장 정규식이 대소문자를 구분한다. `CREATE TABLE`·`ALTER TABLE`·`ANALYZE`에 `i`가 없어, 기존 `outbox.ts`·`partitions.ts`처럼 소문자 SQL을 쓰는 정당한 구현이 실패한다. 또 `sql[0]`이 반드시 `pg_class` 조회여야 한다고 고정해, 파티션 목록을 트랜잭션 안에서 읽거나 다른 카탈로그 질의를 쓰는 구현도 실패한다. 정규식에 `i`를 넣고 첫 질의 고정을 빼며(모든 질의가 가짜 client에 기록되는지와 순서로 충분), 필요하면 인용부호 허용을 넓힌다. `SET LOCAL`과 2초는 계획 §3.3·U-03이 고른 값이므로 유지해도 되지만, 그 선택이 시험 주석에 드러나야 한다.
- **RV-M03 · 중간 · 통과 기준 · `packages/platform/test/migrations.test.ts:421-477`** — F092M ⑤의 '기록 표 없음' 시험은 기준 트리에서 초록불이다. 드라이런이 기록을 읽지 않아 표 없음 경로를 지나지 않기 때문이며, ADR-0281의 '모든 행동 시험은 한 번은 실패를 본다'에 어긋난다. `to_regclass`나 `FROM peaket_migration` 읽기가 최소 한 번 일어났다는 단언을 더해 기준 트리에서 실패하게 한다. '연결 없음' 시험도 기존 동작의 보호 시험이므로 계획 §6의 '실패를 볼 수 없는 시험' 목록에 그 까닭을 적거나, 두 하위 시험을 같은 방식으로 분류한다. 첫 시험의 쓰기 금지 정규식이 `CREATE TABLE IF NOT EXISTS`만 봐서 plain `CREATE TABLE`을 놓치고, `FROM peaket_migration`이 인용부호 있는 `FROM "peaket_migration"`을 놓치는 것도 함께 넓힌다.

**후속(구현을 막지 않음)**

- **RV-M04 · 낮음 · `tools/ci/migration-check.test.mjs:353-370`** — ③ 정적 시험은 `afterMigrate:`부터 `rolesFile:`까지를 잘라 `async (client)`와 `createDatabase` 부재를 본다. 훅을 이름 있는 함수로 빼거나 `rolesFile`을 훅 앞에 두는 정당한 리팩터는 계획과 같은 동작이어도 실패하고, 반대로 훅 밖 helper가 `createDatabase`로 새 연결을 열면 잡지 못한다. ticket-svc의 두 월 파티션도 이름이 훅 안에 있는지만 보므로 주석·로그 문자열로도 통과한다. 계획 §6/U-04가 인라인 `afterMigrate: async (client)`와 현재 순서를 정했으므로 이번 묶음에서는 수용하되, 구현 담당은 그 모양을 지킨다. helper import가 빠져도 정적 시험은 통과하므로 구현 뒤 `pnpm lint`·스크립트 import 확인으로 보완하고, 다음 차례에 블록 경계·import·두 표 생성을 더 단단히 본다. 실제 '같은 세션'과 두 표 생성은 Docker 뒤 `migrate-hooks.int.test.ts` 31/31이 확인해야 한다.
- **RV-M05 · 낮음 · `tools/ci/migration-check.test.mjs:310-320`** — F092M ⑥은 DB 서비스 여섯 true와 `web`·`queue-svc`·`realtime-gw`·`trust-svc` 네 음성만 본다. 지금은 `deploy/workloads/*` 가운데 여섯만 `migration` 키를 가져 거짓 통과가 없지만, 다른 워크로드에 true를 더하면 시험이 놓친다. 여섯을 뺀 모든 `deploy/workloads/*/values.yaml`과 `v1-bundle`을 돌며 true가 아님을 확인하면 '여섯만'이 글자대로 성립한다.
- **RV-M06 · 낮음 · 계획·기록** — 계획 `감독에게 1`·RV 표·D1은 `D-T44 ⑤ = §7.2 ④` 매핑을 RV092-14로 부르지만, 그 매핑은 RV092-16이고 RV092-14는 '⑤는 하네스가 강제, 판정은 ③만으로 선다'는 문장이다. D1 내용은 둘을 모두 덮으므로 구현은 시작할 수 있지만, 기록 담당은 RV092-16을 닫는 목록에 넣고 `docs/lanes/lane1-cleanup.md`의 두 줄을 함께 정리해야 한다. D1은 시험이 없고 doc-check가 문장 내용을 보지 않으므로, 기록 전에 §7.2·§5.4 문장을 눈으로 확인한다.
- **RV-M07 · 낮음 · Docker 연기** — 실제 Squawk 실행, `helm template` false/true, `migrations.int.test.ts` 9/9, 서비스 여섯 `migrate-hooks.int.test.ts` 31/31은 이 묶음에서 미실행이다. 계획 §9가 그 위험을 밝혔고, 특히 P3의 '같은 연결'은 단위·정적으로는 직접 `createDatabase`만 막으므로 통합 시험이 풀린 뒤 먼저 돌려야 한다. 이 묶음이 끝나도 F-09-2는 `일부 완료`다.

**판정**

- **조건부 통과다.** RV-M01~03은 시험 담당이 고치고 이 리뷰 담당이 다시 확인해야 시험이 고정된다. 그전에는 구현을 시작하지 않는다. RV-M04~07은 기록·후속으로 남기며 구현을 막지 않는다.
- 조건을 고친 뒤에는 ②③⑤를 계획 §3.2·§3.3·§3.5대로 구현할 때 시험 파일을 고치지 않고 통과할 수 있다. ②는 `resolveBooleanEvaluation` 계약과 provider 우선, ③은 `ensure...OnClient` 두 함수와 여섯 훅 배선, ⑤는 드라이런의 읽기 전용 `SELECT`와 빈 DB 로그다. ①④⑥은 코드를 바꾸지 않는 보호 시험이라 그대로 통과해야 한다.
- **1차 판정 시점의 구현 시작 가능 여부: 보류.** RV-M01~03을 고친 시험을 이 리뷰 담당이 확인한 뒤 시작한다. 최종 판정은 아래 '조건 고침 재검토'에 있다. Docker 연기 항목은 계속 `미실행`으로 기록한다.

**다시 돌린 것**

- `node --test tools/ci/migration-check.test.mjs` → 37개 중 36 통과, 1 실패(F092M ③ 정적, 14.3초).
- `corepack pnpm --filter @peaket/platform exec vitest run test/flags.test.ts test/migrations.test.ts test/migration-hooks.test.ts` → 35개 중 29 통과, 6 실패(4.63초).
- `corepack pnpm --filter @peaket/platform exec vitest run test/grpc-server.test.ts test/metric-rules.test.ts` → 17/17 통과(13.21초). 무관한 시간 초과의 병렬 부하 귀속을 확인했다.
- `python -I -X utf8 tools/doc-check/check_all.py` → 오류 0·경고 23. `git diff --check` → 0. `node tools/ci/ledger.mjs --batch F-09-2 --require` → 0(자동 시험 10, 빈칸 0).

#### 조건 고침 재검토(같은 리뷰 역할의 후속, 2026-12-11)

`d2f47566`의 고침 diff와 다시 돌린 결과를 대조했다. 시험·제품 코드는 고치지 않았다.

**조건 닫힘**

- **RV-M01 닫힘.** F092M ④는 이제 `needs.changes.outputs.js`·`tools`·`ci` 각각에 `== 'true'`를 요구하고, `needs.changes.result != 'success'` 대체 경로와 `ci-summary.if`의 `always()`까지 본다. `ci.yml`의 `needs.changes.outputs.js == 'true'`를 임시로 `== 'false'`로 뒤집고 `--test-name-pattern ci-summary`로 돌리면 F092M ④가 `needs.changes.outputs.js == 'true'` 단언에서 실패했고(끝 코드 1), 원복 뒤 `git diff` 0을 확인했다. 이름만 보던 결함은 닫혔다.
- **RV-M02 닫힘.** `CREATE TABLE`·`ALTER TABLE`·`ANALYZE` 정규식에 `i`가 붙었고, `sql[0]`이 `pg_class`여야 한다는 고정이 빠졌다. 소문자 SQL과 다른 첫 카탈로그 질의를 흉내 낸 합성 문장으로 `BEGIN → SET LOCAL lock_timeout = '2s' → CREATE TABLE … (LIKE …) → ATTACH PARTITION → COMMIT` 순서 단언이 통과함을 확인했다. `SET LOCAL`·2초는 계획 §3.3·U-03이 고른 값이라 유지한다.
- **RV-M03 닫힘.** '기록 표 없음' 시험이 `to_regclass` 또는 `FROM "peaket_migration"` 읽기 시도를 단언해 기준 트리에서 실패한다(아래 ⑤2). 쓰기 금지 정규식은 `CREATE TABLE` 전체를 잡고, `FROM` 뒤 인용부호도 읽기로 인정한다.

**새 빨간불 집합(정확히 의도한 것)**

- `node --test tools/ci/migration-check.test.mjs` → 37개 중 36 통과·1 실패(13.7초). 실패는 F092M ③ 정적(`core-svc: 훅이 실행기 연결을 받지 않는다`) 하나뿐이다. F092M ④는 기준 트리에서 통과하는 보호 시험이고, 위 뒤집기 변형에서만 실패했다.
- 플랫폼 세 파일 → 35개 중 28 통과·7 실패(5.0초): BAS-060 공급자 1 + F092M ②2 + F092M ③2 + F092M ⑤2. 실패 이름을 JSON 보고서로 확인했고, 무관한 시간 초과나 새 실패는 없었다.
- `grpc-server`·`metric-rules` 개별 17/17은 1차 리뷰에서 확인했고 이번 고침은 그 파일을 건드리지 않는다. 전체 915개는 이번에도 돌리지 않았다.
- `python -I -X utf8 tools/doc-check/check_all.py` → 오류 0·경고 23. `git diff --check` → 0.

**남는 후속(구현을 막지 않음)**

- RV-M04(③ 정적 블록 경계·import·ticket 두 표, 실제 같은 세션은 Docker 통합), RV-M05(⑥ 여섯만 true 음성 확대), RV-M06(RV092-16 번호·기록, D1 문장 눈 확인), RV-M07(Docker 연기)은 그대로다.
- RV-M08(낮음, 새 후속): ③ 단위 시험이 파티션 목록 조회·재실행 idempotence를 직접 단언하지 않고, ⑤ 쓰기 금지도 INSERT·CREATE TABLE 중심이라 UPDATE·DELETE·TRUNCATE는 보지 않는다. 이번 조건은 아니며 Docker 통합·다음 시험 보강 몫이다.

**최종 판정**

- **통과.** RV-M01~03은 닫혔다. RV-M04~08은 기록·후속이며 구현을 막지 않는다.
- **구현 시작 가능.** 구현 담당은 고정된 시험을 고치지 않고 계획 §3.2·§3.3·§3.5대로 구현한다. Docker 연기 항목은 `미실행`으로 기록한다.
- 이 커밋 뒤 `roles-check`는 `[구성] … impl 커밋이 없다` 하나만 낸다. Docker 연기 항목과 F-09-2의 `일부 완료`는 그대로다.

## 구현

- **구현 세션**: `ses_d9b91e947ffe0w28Bhe7r163X9`(deepseek-v4.1-flash), 2026-12-11. 고정된 시험 파일은 고치지 않았다.
- **구현 커밋**: 이 커밋(부모는 시험 리뷰 `24fb3c9ab`). 해시는 `git log --oneline -1`로 확인한다.
- **릴리스 플래그(F092M ②)**: `packages/platform/src/flags.ts`에 `ReleaseFlagsProvider`·`ReleaseFlagsContext`를 더하고 `CreateReleaseFlagsOptions.provider`를 `unknown`에서 그 계약으로 좁혔다. `getBoolean`은 공급자가 있으면 `resolveBooleanEvaluation(name, defaultValue, context)`의 `value`를 쓰고, 던지면 꺼짐이며, 공급자가 없으면 파일 `targeting.account`로 평가한다. `fetch`·네트워크는 부르지 않는다.
- **같은 연결 파티션(F092M ③)**: `packages/platform/src/outbox.ts`·`partitions.ts`에 `ensureOutboxPartitionsOnClient`·`ensureMonthlyPartitionsOnClient`를 더했다. 둘은 `MigrationClient.query`만 쓰고 파티션마다 `BEGIN → SET LOCAL lock_timeout = '2s' → CREATE TABLE … (LIKE …) → ATTACH PARTITION → COMMIT`(실패 시 `ROLLBACK`)이며, 월 파티션은 하나라도 만들었으면 커밋 뒤 `ANALYZE`한다. 기존 `Database` 판 함수의 동작·반환 모양은 그대로다. 서비스 여섯 `scripts/migrate.mjs`의 `afterMigrate: async (client)`가 그 helper를 부르고 `createDatabase`·`PEAKET_MAINTENANCE_DATABASE_URL`을 쓰지 않는다(purchase-svc의 `ensureSeatHoldPartitions`·`ensurePurchaseOutboxPartitions`는 시험·정비 잡이 쓰므로 기존 `Database` 판으로 남긴다).
- **드라이런(F092M ⑤)**: `packages/platform/src/migrations.ts`의 드라이런이 `client`가 있으면 `peaket_migration`을 `SELECT`만 해 적용 기록을 읽고 `planMigrations`로 대기 목록을 만든다. 기록 표가 없으면(42P01) 빈 DB 가정 로그 뒤 모든 파일을 대기로 두고, 연결이 없으면 기존처럼 빈 DB 가정 로그만 남긴다. `BEGIN`·`INSERT`·잠금·역할 SQL·`afterMigrate`는 하지 않는다.
- **내보내기**: `packages/platform/src/index.ts`가 새 helper 둘과 타입 `ReleaseFlagsContext`·`ReleaseFlagsProvider`를 내보낸다.
- **문서(D1)**: `docs/devops.md` §5.4 구현 문장을 v1 로컬 범위(파일 평가기·`ReleaseFlagsProvider` 계약)와 첫 소비자 뒤의 몫(OpenFeature SDK·flagd·ConfigMap 마운트·앱 배선)으로 나눴다. §7.2에 `D-T44 ⑤` = 이 절 ④ 매핑과 '⑤는 호출하는 쪽이 강제하므로 기성 도구 판정은 ③만으로도 선다', 드라이런의 읽기 전용 동작 한 줄을 더했다.
- **RV-M06 기록 메모**: 문서의 매핑은 실제로 RV092-16이고, RV092-14는 '⑤는 하네스가 강제, 판정은 ③만으로도 선다' 문장이다. 코드·문서에 RV 번호를 새로 적지 않았고, 기록 담당이 `docs/lanes/lane1-cleanup.md`의 두 줄을 함께 닫는다.
- **미실행**: Docker·kind·실제 Squawk·helm. 계획 §9의 위험(같은 세션 실제 확인)은 그대로 남는다.

## 기록

- **R-1020**(2026-12-11, record, deepseek-v4.1-flash, `ses_d9b80de31ffel4HTnlcW2Fp2au`): 계획 `319680638`·시험 `af6c8c96`·1차 리뷰 `e193dd840`(조건부)·시험 고침 `d2f47566`·재검토 `24fb3c9ab`(통과)·구현 `2f0b8cee`를 묶었다. F092M ①~⑥을 닫고 `docs/devops.md` §5.4·§7.2(RV092-16 매핑·RV092-14 판정 문장·드라이런)를 정본에 맞췄다. `docs/PROGRESS.md` R-1020(R-1014·R-1015를 `docs/progress-archive.md` §6.19로 옮겨 40KB 아래), `docs/BUILD_ORDER.md` F-09-2 비고, `docs/lanes/lane1-cleanup.md` RV092-09·10·11·13·14·15·16 줄 닫힘(RV092-12는 남김, RV-M06대로 매핑은 RV092-16·판정 문장은 RV092-14), `docs/review/consistency-review.md`·`docs/00-summary.md` §4는 `node tools/ci/records.mjs`가 채웠다.
- **시험 수**: migration-check 37/37(release-flags까지 50/50), 플랫폼 세 파일 35/35, 플랫폼 전체 896/915(18 시간 초과는 병렬 부하, 16 파일 따로 209/209), typecheck 20/20.
- **게이트**: `python -I -X utf8 tools/doc-check/check_all.py` 오류 0(경고 23), `node tools/ci/records.mjs --check` 0, `node tools/ci/ledger.mjs --batch F-09-2 --require` 0(항목 10·자동 시험 10·빈칸 0), `node tools/ci/roles-check.mjs --base origin/develop --head HEAD` 통과, `git diff --check` 0.
- **미실행(Docker·helm)**: `packages/platform/test-int/migrations.int.test.ts` 9/9, 서비스 여섯 `test-int/migrate-hooks.int.test.ts` 31/31, 실제 Squawk 실행, `helm template` false/true. Docker 잠금이 풀리면 같은 client 훅을 먼저 확인한다. F-09-2는 `일부 완료`를 유지한다(RV092-12·소유자 결정 둘).
- **다음 열차**: push하지 않는다. 감독이 다음 통합 열차 위로 rebase해 넣고, 그 열차에서 `tools/ci/migration-check.test.mjs`·`packages/platform/*`·`docs/devops.md`·서비스 여섯 `scripts/migrate.mjs`의 충돌만 다시 확인한다.

## 확인 명령

```bash
# 도구 시험(의존성 없이)
node --test tools/ci/migration-check.test.mjs tools/ci/release-flags.test.mjs

# 플랫폼 단위(설치 뒤)
pnpm --filter @peaket/platform test

# 타입·린트·문서
pnpm exec turbo run typecheck --filter=@peaket/platform --filter=@peaket/core-svc --filter=@peaket/identity-svc --filter=@peaket/ops-svc --filter=@peaket/payment-svc --filter=@peaket/purchase-svc --filter=@peaket/ticket-svc
pnpm lint
python -I -X utf8 tools/doc-check/check_all.py

# 게이트
node tools/ci/migration-check.mjs all --base origin/develop
node tools/ci/release-flags.mjs --check --local-only
node tools/ci/ledger.mjs --batch F-09-2 --require
node tools/ci/records.mjs --check
node tools/ci/roles-check.mjs --base <묶음 시작 전 커밋> --head HEAD
```

- Docker 연기 명령(이 묶음에서는 실행하지 않는다): `pnpm --filter @peaket/platform test:integration`, 서비스 여섯 `pnpm --filter @peaket/<서비스> test:integration test-int/migrate-hooks.int.test.ts`, `helm template deploy/charts/peaket-service -f deploy/workloads/core-svc/values.yaml`.
