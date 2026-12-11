# 작업 계획: F-09-2-demo-roles — 로컬 데모 DB 소유자의 역할 생성 권한을 고친다

- **묶음**: `F-09-2-demo-roles`(기능 행 F-09-2, 단계 줄 BAS-060), 등급 B. 데모 재현 결함 고침이라 정본·제품 코드의 동작을 바꾸지 않고, 로컬 데모 무대만 고친다. 이 문서는 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다. 정본 값은 옮겨 적지 않고 자리(문서:줄, 이 커밋 기준)만 가리킨다.
- **바탕**: 작업 폴더 `D:/ticketpass/.claude/worktrees/lane-f09-2-demo-roles`, 가지 `fix/f092-demo-roles`, 출발점 `origin/develop` `6a2927ebd`(2026-12-11, R-1017 기록 커밋). 앞 기록: `docs/review/plans/F-09-2.md`, `docs/review/plans/F-09-2-t2.md`, `docs/review/plans/FIX-f092-roles-2026-12-08.md`, `docs/review/plans/FIX-train-a-ci.md`(다음 열차 절차).
- **정본**: `docs/BUILD_ORDER.md`:153(F-09-2 행의 남은 것)·:594(BAS-060, FND-090·FND-110이 넘긴 역할·`pgstattuple`), `docs/devops.md`:623(공용 실행기가 마이그레이션 끝에 `db/roles.sql`을 매번 적용, `pgstattuple`만 42501이면 건너뜀), `docs/data.md` §2(파티션 표 규칙)·§4의 7번(Outbox 릴레이 역할), `docs/security/asvs/delivery.md`:75(13.2.2 최소 권한), `docs/architecture.md` §8.6(묶음 절차·역할), `services/{identity,ticket,purchase,payment}-svc/db/roles.sql`, `tools/local/demo-objects.mjs`:815~850(DB 초기화·core/ops 역할 SQL), `tools/local/cluster.mjs`:1692~1713(데모 마이그레이션 잡 여섯), `tools/local/e2e/demo-stage.e2e.mjs`:295~312(DS-07), `docs/review/plans/F-09-2-t2.md` §감독에게 4(정비 역할 파티션 권한 결정 요청).
- **말 풀이**: 'DDL 역할'은 표·역할을 만드는 DB 사용자이고, '앱 역할'은 앱이 접속해 데이터를 읽고 쓰는 사용자다. 로컬 데모는 PostgreSQL 하나에 논리 DB 여섯을 두고, 로그인 사용자 하나가 그 DB의 소유자와 앱 로그인을 겸한다(운영처럼 DDL 역할과 앱 역할을 나누지 않는다). 'CREATEROLE'은 다른 역할을 `CREATE ROLE`로 만들 수 있는 역할 속성이다. `db/roles.sql`은 Outbox 릴레이(`<db>_outbox_relay`)·정비(`<db>_maintenance`) 역할을 만든다. '데모 재실행'은 빈 PostgreSQL에서 `node tools/local/demo.mjs all`을 다시 돌려 마이그레이션 잡 여섯과 S1~S9를 확인하는 일이다.

## 감독에게

1. **[고침 추천] 로컬 데모 DB 소유자 넷에만 `CREATEROLE`을 준다.** `tools/local/demo-objects.mjs`의 `demoDatabaseInitSql`이 만드는 로그인 가운데 마이그레이션 DDL 사용자로 쓰이는 `identity_app`·`ticket_app`·`purchase_app`·`payment_app`에만 `CREATEROLE`을 더한다. core·ops 마이그레이션은 슈퍼유저(`postgres`)로 돌고(cluster.mjs:1700·1702), 그 앱 로그인은 `demoCoreRolesSql`·`demoOpsRolesSql`이 마이그레이션 뒤에 만든다. 운영의 DDL·앱 역할 분리(`docs/devops.md`:623, `docs/data.md` §4의 7)는 바꾸지 않는다. 데모 앱 로그인이 `CREATEROLE`을 겸하는 것은 로컬 kind·빈 DB(emptyDir)·`PEAKET_ENV=local`에 한정한 예외이고, 데모가 이미 앱 로그인을 DB 소유자로 쓰는 단순화(cluster.mjs:1695~1696의 주석)의 연장이다. 이 예외를 받아들일지 확인 바란다(받아들이지 않으면 별도 DDL 로그인을 만드는 대안 1인데, DB 소유권·앱 권한·Secret·잡 주소가 함께 바뀌어 이 묶음보다 크다).
2. **[데모 재실행, 합친 뒤] 새 커밋에서 빈 무대로 `node tools/local/demo.mjs all`을 다시 돌린다.** 첫 실행이 `demo-migrate-identity`에서 멈춘 결함이므로, 같은 조건(새 DB)에서 `demo-migrate-*` 여섯 잡이 모두 `Complete`이고 `demo-status` 15/15, S1~S9가 통과해야 한다. Docker·kind가 필요해 이 묶음(계획·시험·구현)에서는 돌리지 않는다. 결과는 R-1018에 적고, 실패하면 그 잡 로그의 마지막 줄을 붙여 새 고침으로 넘긴다.
3. **[소유자 결정, 이 묶음 밖] 정비 역할의 파티션 붙이기·떼기 권한 방식은 그대로 남는다.** F-09-2-t2 계획 §감독에게 4의 (가)(나)(다) 가운데 아직 정하지 않았다. 이 묶음은 데모 DB 소유자가 역할을 만들 수 있게만 하고, 정비 역할 권한 모형(운영)은 건드리지 않는다. 그래서 F-09-2 상태는 `일부 완료` 그대로다. 이 결정은 새 묶음(시험 먼저)으로 정한다.
4. **[다음 열차] 이 가지는 푸시하지 않는다.** 게이트가 끝나면 감독이 다음 결합 열차에 얹거나 `develop`에 스쿼시로 쌓는다. 열차 CI를 한 번만 돌리려면 이미 준비된 열차의 머리 위로 이 묶음의 커밋을 다시 쌓고, 아니면 `develop`에 쌓은 뒤 그 커밋에서 데모를 다시 돌린다. 어느 쪽이든 데모 재실행은 합친 커밋(이미지도 같은 커밋)에서 해야 한다. 결합 열차 CI가 실패하면 데모보다 CI 고침이 먼저다.

## 계획

### 1. 범위

- **P1 고침(구현 담당)**: `tools/local/demo-objects.mjs`의 `demoDatabaseInitSql`에서 `identity_app`·`ticket_app`·`purchase_app`·`payment_app`의 `CREATE USER` 문에 `CREATEROLE`을 더한다. 같은 함수의 머리 주석에 왜 이 넷인지, core·ops는 왜 아닌지, 운영과 어떻게 다른지(로컬 데모 한정)를 적는다.
- **P2 시험(시험 담당)**: 새 `tools/local/demo-db-roles.test.mjs`에 `F092D ①`·`F092D ②`를 쓴다. Docker 없이 `node --test`로 도는 정적 계약 시험이다.
- **P3 게이트·기록**: 정적 게이트(§7)를 돌리고, 합친 뒤 데모를 다시 돌려 R-1018에 적는다.
- **하지 않는 것**:
  - 운영·스테이징·클라우드 데모(`deploy/envs/{demo,staging,prod}`)와 차트 값. 이 결함은 `tools/local` 데모 무대에만 있다.
  - `services/*/db/roles.sql`·`packages/platform/src/migrations.ts`·`tools/ci/migration-check.mjs`. F-09-2-t2와 FIX-f092-roles가 이미 정한 동작이다.
  - `tools/local/cluster.mjs`의 잡 주소·`demoCoreRolesSql`·`demoOpsRolesSql`. core·ops는 지금대로 슈퍼유저로 돌고, 로그인 역할 부여도 그대로다.
  - 정비 역할의 파티션 붙이기·떼기 권한 결정(감독에게 3). F-09-2 상태 변경.
  - `deploy/envs/demo`(클라우드 데모)의 DB 사용자·역할. 이 묶음은 로컬 데모만 본다.
  - Docker·kind 실행. 데모 재실행은 합친 뒤 감독 몫이다.

### 2. 바른 동작과 근거

- **2.1 결함**: 2026-12-11 로컬 데모 무대의 첫 실행이 `demo-migrate-identity`에서 `MigrationError: file roles.sql: 42501 … CREATE ROLE "identity_outbox_relay" … Only roles with the CREATEROLE attribute may create roles.`로 멈췄다. 데모 DB 소유자 `identity_app`은 DB·표의 주인이지만 `CREATEROLE`이 없어, F-09-2-t2가 실행기 끝에 넣기 시작한 `services/identity-svc/db/roles.sql`의 `CREATE ROLE`이 42501로 거절됐다. 데모 운영자가 `tools/local/demo-objects.mjs`를 손으로 고쳐 `CREATEROLE`을 주고 무대를 올린 뒤 되돌렸으므로, 출발점 `6a2927ebd`의 새 데모는 같은 자리에서 다시 실패한다. 이것이 재현 결함이다.
- **2.2 왜 넷인가**: `tools/local/cluster.mjs`:1692~1713의 잡 여섯 가운데 identity·ticket·purchase·payment는 `demoDatabaseUrls`의 앱 로그인 주소(그 DB의 소유자)로 `scripts/migrate.mjs`를 돌리고, core·ops는 `suDb(...)`(postgres)로 돌린다. 그래서 역할 SQL을 실행하는 DDL 사용자는 `identity_app`·`ticket_app`·`purchase_app`·`payment_app` 넷이다. `ops_app_login`도 ops DB의 소유자지만 마이그레이션은 슈퍼유저가 하므로 `CREATEROLE`이 필요 없고, 주지 않는다(최소 권한, `docs/security/asvs/delivery.md`:75).
- **2.3 왜 `CREATEROLE`인가**: `db/roles.sql`은 `<db>_outbox_relay`·`<db>_maintenance`를 `CREATE ROLE`로 만든다(identity `db/roles.sql`:4~6 등). 이 문장을 실행하는 사용자는 `CREATEROLE`(또는 슈퍼유저)이어야 한다. 표·DB의 주인인 것만으로는 역할을 만들 수 없다. `pgstattuple` 확장 설치·EXECUTE는 FIX-f092-roles가 `insufficient_privilege`(42501)만 잡아 알림을 남기고 건너뛰게 했으므로(docs/devops.md:623), `CREATEROLE`만 가진 소유자는 확장 두 문장을 건너뛰고 나머지 역할·권한을 넣는다. 이 묶음은 그 동작을 바꾸지 않는다.
- **2.4 다른 안과 왜 안 쓰나**:
  - **대안 1 — DDL 로그인을 따로 만든다**: `<svc>_ddl` 로그인에 `CREATEROLE`을 주고 그 로그인을 DB 소유자로, 앱 로그인은 DML만 받게 한다. 운영 모양에 가깝지만 DB 소유권·표 권한·Secret·잡 주소·시드가 함께 바뀌고, 데모가 지금 앱 로그인을 표 주인으로 쓰는 단순화(cluster.mjs:1695~1696)를 깬다. 이 묶음의 "가장 작은 데모 고침"보다 크므로 다음 데모 정합 묶음 후보로 남긴다.
  - **대안 2 — 넷의 마이그레이션도 postgres로 돌린다**: 표 주인이 postgres가 되어 앱 로그인(identity_app 등)이 표 권한을 잃어 앱이 42501로 죽는다. 권한 부여를 새로 넣어야 해서 더 크다.
  - **대안 3 — `db/roles.sql`의 역할 만들기를 빼거나 미룬다**: 정본(docs/devops.md:623)이 매 실행 끝에 역할 SQL을 넣는다고 정했고, F-09-2-t2가 그렇게 구현했다. 데모만 예외로 두면 운영과 다른 길이 생긴다. 쓰지 않는다.
- **2.5 운영과의 경계**: 운영은 DDL 역할(마이그레이션 Job)과 앱 DML 역할이 나뉘고, 앱 역할은 역할을 만들지 않는다(docs/devops.md:623, docs/data.md §4의 7). 이 묶음은 `tools/local`의 로컬 데모 생성 SQL만 바꾼다. `deploy/`·서비스 코드·계약은 바뀌지 않는다.
- **2.6 데모의 다른 실패는 그대로**: `pgstattuple`은 `CREATEROLE`만으로는 설치·EXECUTE를 할 수 없어 NOTICE만 남기고 건너뛴다(정본 동작). 데모 정비 잡이 부푼 인덱스 확인을 하지 않는 것은 이 결함과 별개이고, 데모 무대에는 그 잡이 없다. `db/roles.sql`의 `MAINTAIN`·`DELETE` 부여는 표 주인인 소유자가 하므로 `CREATEROLE`과 함께 통과한다.

### 3. 손댈 파일

| 담당 | 파일 | 내용 |
| --- | --- | --- |
| plan | `docs/review/plans/F-09-2-demo-roles.md` | 이 계획만(이 커밋) |
| test | 새 `tools/local/demo-db-roles.test.mjs` | `F092D ①`·`F092D ②`(§5) |
| review | 같은 계획 파일 `### 시험 리뷰` | B등급 가벼운 시험 리뷰(구현 리뷰 없음) |
| impl | `tools/local/demo-objects.mjs` | `demoDatabaseInitSql`의 네 `CREATE USER`에 `CREATEROLE`, 함수 주석(§2.1~2.5) |
| record | `docs/PROGRESS.md`, `docs/BUILD_ORDER.md`(F-09-2 행 비고), `docs/review/plans/F-09-2-demo-roles.md`(기록), `docs/review/consistency-review.md`·`docs/00-summary.md`(`records.mjs`가 채움), `docs/progress-archive.md`(40KB 넘으면) | R-1018(§8) |

- **시험 파일 규칙**: 구현 담당은 `tools/local/demo-db-roles.test.mjs`를 고치지 않는다. 시험이 정본과 어긋나 보이면 계획 파일 `## 시험 이의`에 적고 멈춘다.
- `tools/local/demo-objects.test.mjs`는 고치지 않는다(새 파일이 `node --test "tools/local/*.test.mjs"` glob에 자동으로 들어간다). `tools/local/e2e/demo-stage.e2e.mjs`의 DS-07은 이미 여섯 잡 `Complete`를 보므로 고치지 않는다.

### 4. 공개 인터페이스

- `demoDatabaseInitSql(password: string): string`의 모양(내보내기 이름·인자·반환)은 그대로다. 바뀌는 것은 돌려주는 SQL 문의 글자뿐이다. 새 내보내기·새 함수·새 설정은 만들지 않는다.
- `demoCoreRolesSql`·`demoOpsRolesSql`·`DEMO_DB_USERS`의 모양도 그대로다.
- 시험은 `tools/local/demo-objects.mjs`에서 `demoDatabaseInitSql`·`demoCoreRolesSql`만 가져온다. 제품 코드·서비스 코드는 가져오지 않는다.

### 5. 시험 목록(시험 담당. 이름에 `F092D`와 세부 번호)

파일: 새 `tools/local/demo-db-roles.test.mjs`. 실행: 저장소 뿌리에서 `node --test tools/local/demo-db-roles.test.mjs`. Docker·kind·PostgreSQL을 쓰지 않는 정적 시험이다.

| # | 시험 이름 | 단언(근거) |
| --- | --- | --- |
| ① | `F092D ① 데모 DB 초기화 SQL은 마이그레이션을 DB 소유자로 돌리는 identity·ticket·purchase·payment 로그인에만 CREATEROLE을 준다` | `demoDatabaseInitSql('...')`을 줄 단위로 나눠 `CREATE USER` 문을 찾는다. `identity_app`·`ticket_app`·`purchase_app`·`payment_app` 넷의 문에 `CREATEROLE`이 있고, `CREATE DATABASE <db> OWNER <user>`로 각 DB의 주인인지 함께 본다. `CREATEROLE`이 든 `CREATE USER` 문의 사용자 목록이 정확히 그 넷과 같다(`ops_app_login`·`ops_partner_login`은 없다). 기준 트리에서는 넷 모두 없어 실패한다 |
| ② | `F092D ② 데모 DB 초기화 SQL의 네 DB 소유자는 SUPERUSER·BYPASSRLS 없이 로그인·CREATEROLE만 갖고, ops 로그인과 core 그룹 로그인에는 역할 만들기·슈퍼유저·행 보안 우회 권한이 없다` | 넷의 `CREATE USER` 문에 `SUPERUSER`·`BYPASSRLS`가 없다(최소 권한). `ops_app_login`·`ops_partner_login` 문에는 `CREATEROLE`·`SUPERUSER`·`BYPASSRLS`가 없다(ops 마이그레이션은 슈퍼유저가 한다, cluster.mjs:1702). `demoCoreRolesSql`이 만드는 core 로그인 다섯은 `NOBYPASSRLS NOSUPERUSER`이고 `CREATEROLE`이 없다(운영과 같은 앱 로그인, demo-objects.mjs:845~850). 기준 트리에서 통과하는 보호 시험이므로 그 까닭을 `## 실패 확인`에 적는다 |

- `F092D ③`은 두지 않는다. 마이그레이션 잡 주소(누가 DDL 사용자인가)는 `tools/local/cluster.mjs`:1692~1713의 실행부라 순수 함수 시험으로 보기 어렵고, 실제 실행은 `tools/local/e2e/demo-stage.e2e.mjs`:295~312의 DS-07(여섯 잡 `Complete`)과 합친 뒤 `demo all`이 맡는다. 시험 파일에는 ①②만 둔다.

- 시험 수: 2개. `skip`·`only`·`retry`·고정 대기·`as any`·`as unknown as`를 쓰지 않는다. 단언 값(역할 이름 넷, 권한 속성)은 이 계획 §2와 `demo-objects.mjs`의 데모 설계에서 왔고, 코드 상수를 가져오지 않는다.
- 기준 트리 예상: ① 실패(넷 모두 `CREATEROLE` 없음), ② 통과(보호 시험). 시험 담당이 실제 결과를 `## 실패 확인`에 적는다. 예상과 다르면 그대로 적고 감독에게 알린다.

### 6. 차례(B)

1. **계획**(이 커밋): 이 파일만.
2. **시험**: 새 시험 파일을 쓰고 기준 트리에서 ①의 실패를 본다. 시험 파일만 커밋한다(`Role: test`).
3. **시험 리뷰**: 시험·구현을 맡지 않은 새 세션이 시험의 바뀐 부분·계획·정본만 읽고 가볍게 본다(§8.6 4의 5, B라 구현 리뷰는 없다). 지적은 `Fix-By: test`로 고치고, 리뷰 커밋은 계획 파일 `### 시험 리뷰`를 바꾼다.
4. **구현**: `tools/local/demo-objects.mjs`만 고친다. 시험 파일은 고치지 않는다(`Role: impl`).
5. **게이트**: §7의 정적 게이트를 돌린다. `node tools/ci/roles-check.mjs --base origin/develop --head HEAD`가 계획·시험·리뷰·구현·기록의 구성과 차례를 본다.
6. **기록**: R-1018과 F-09-2 행 비고를 쓴다. 이때는 아직 데모 재실행 전이므로 "남은 것: 합친 커밋의 데모 재실행"을 적는다.
7. **합친 뒤 데모 재실행**: 감독이 다음 열차/`develop`에 얹고 빈 무대로 `node tools/local/demo.mjs all`을 돌린다. 결과(여섯 잡·15/15·S1~S9·측정 파일)를 R-1018에 더하거나 다음 기록에 남긴다. 실패하면 새 고침 묶음으로 넘긴다.

### 7. 게이트

저장소 뿌리에서 실행한다(Windows PowerShell은 `corepack pnpm`).

```powershell
node --test tools/local/demo-db-roles.test.mjs          # 2/2(구현 뒤)
node --test "tools/local/*.test.mjs"                     # 넓은 회귀(CI tools-check와 같은 glob)
python -X utf8 tools/doc-check/check_all.py              # 오류 0
node tools/ci/records.mjs --check                        # 기록 맞춤 0
node tools/ci/roles-check.mjs --base origin/develop --head HEAD
node tools/ci/ledger.mjs --batch F-09-2 --require        # 10항목·빈칸 0 그대로
corepack pnpm lint
git diff --check
```

- 기대: 새 시험 2/2, `tools/local/*.test.mjs`는 기존 통과 수 + 2(이 PC에서 `openssl`·`identity-svc` dist 때문에 나는 기존 환경 실패는 그대로 적는다), 문서 점검 오류 0, 기록·장부·`roles-check` 0, lint 0.
- `ledger.mjs --batch F-09-2 --require`는 **10항목·자동 시험 10·빈칸 0** 그대로여야 한다. 새 장부 ID를 만들지 않고, 시험 이름에도 기존 장부 ID를 달지 않는다(`F092D`는 이 고침의 시험 ID다).
- **데모 재실행(합친 뒤, 이 묶음 밖)**: `node tools/local/demo.mjs all`(필요하면 먼저 `node tools/local/demo.mjs down`). 합격: `demo-migrate-identity`·`ticket`·`core`·`ops`·`purchase`·`payment` 여섯 잡 `Complete`, `demo-status` 15/15, S1~S9 통과, 측정 파일 기록. Docker·kind 잠금을 잡고 돌린다.

### 8. 기록(R-1018)

- `docs/PROGRESS.md` 맨 위 진행 로그에 R-1018. 지금 39,712바이트라 R-1018을 더하면 40,960을 넘을 수 있다. 넘으면 가장 오래된 진행 로그 줄을 `docs/progress-archive.md` 끝 절로 옮겨 40,960 이하로 맞춘다(R-1017이 R-1009를 §6.19로 옮겼다).
- `docs/BUILD_ORDER.md` F-09-2 행 비고 끝에 "2026-12-11 F-09-2-demo-roles: 로컬 데모 DB 소유자 넷에 `CREATEROLE`을 주어 `demo-migrate-*`의 `roles.sql` 42501을 닫음. 새 데모 재실행 결과 …; 남은 소유자 결정은 정비 역할 파티션 권한"을 더한다. **행 상태(`일부 완료`)는 바꾸지 않는다.**
- 이 계획 파일에 `## 기록`을 더해 R-1018·게이트 결과·데모 재실행 결과를 적는다.
- `docs/review/consistency-review.md` R 표와 `docs/00-summary.md` §4는 `node tools/ci/records.mjs`가 채운다.
- `docs/lanes/lane1-cleanup.md`에 이 결함이 적혀 있으면 "F-09-2-demo-roles(R-1018)로 닫힘"을 한 줄 더한다(현재 이 파일에 F-09-2 데모 줄은 확인되지 않았다. 없으면 더하지 않는다).
- F-09-2의 남은 소유자 결정은 `docs/review/plans/F-09-2-t2.md` §감독에게 4를 가리키고, 이 기록에서 결정하지 않는다.

### 9. 남는 위험

- **데모 앱 로그인의 `CREATEROLE`**: 로컬 데모에서 `identity_app`·`ticket_app`·`purchase_app`·`payment_app`은 앱 런타임 로그인이면서 DB 소유자다. 이 넷에 `CREATEROLE`을 주면 데모 앱 프로세스가 역할을 만들 수 있다. 로컬 kind·빈 DB·`PEAKET_ENV=local`·비밀은 `.cache`/Secret에만 있는 무대라 위험을 받아들이고, 운영 역할 분리는 바꾸지 않는다(감독에게 1). 데모를 운영 모양에 더 가깝게 하려면 대안 1을 별도 묶음으로 한다.
- **`pgstattuple` 건너뜀**: `CREATEROLE`만 가진 소유자는 확장 설치·EXECUTE를 못 해 NOTICE만 남긴다(정본 동작). 데모에서 부푼 인덱스 확인이 필요하면 슈퍼유저가 확장을 미리 설치해야 한다. 이 묶음은 데모 정비 잡을 만들지 않는다.
- **데모 재실행은 합친 뒤**: 이 묶음의 정적 시험은 "초기화 SQL이 `CREATEROLE`을 준다"만 본다. 실제 `demo-migrate-*` 통과는 Docker·kind가 필요해 합친 뒤 `demo all`이 맡는다. 그 전에는 결함이 닫혔다고 보고하지 않는다.
- **다른 세션의 데모 변경**: 다른 갈래가 `tools/local/demo-objects.mjs`를 동시에 고치면 충돌할 수 있다. 이 묶음은 `demoDatabaseInitSql`의 네 줄과 주석만 바꾸고, 스테이징은 이 파일과 계획 파일만 한다.
- **정비 역할 결정 미완**: F-09-2가 `일부 완료`인 까닭은 그대로다. 이 묶음은 데모 재현만 닫고, 운영 정비 역할의 파티션 권한은 새 묶음의 시험 먼저로 정한다.
- **데모 재실행 시간**: `demo all`은 이미지 빌드·S1~S9까지 수십 분이 걸린다. 합친 뒤 감독이 Docker·kind 잠금을 잡고 한 번에 돌린다. 이 묶음의 게이트는 정적 시험만이라 시간이 짧다.

## 실패 확인

- **기준선(감독 보고, 2026-12-11)**: 로컬 데모 무대 첫 실행이 `demo-migrate-identity`에서 `MigrationError: file roles.sql: 42501 … CREATE ROLE "identity_outbox_relay" … Only roles with the CREATEROLE attribute may create roles.`로 실패했다. `identity_app`은 DB 소유자지만 `CREATEROLE`이 없다. 데모 운영자가 `tools/local/demo-objects.mjs`를 손으로 고쳐 `CREATEROLE`을 준 뒤 무대를 올리고 되돌렸으므로, `6a2927ebd`의 새 데모는 같은 자리에서 다시 실패한다. 이 묶음은 그 손 고침을 커밋으로 만든다.
- **정적 시험 기준선(2026-12-11, 시험 담당)**: 제품 코드는 계획 커밋 `3bbc62978`에서도 `origin/develop` `6a2927ebd`와 같은 `tools/local/demo-objects.mjs`다. `node --test tools/local/demo-db-roles.test.mjs` → 시험 2·통과 1·실패 1·건너뜀 0. ①은 `DB 소유자 identity_app의 CREATE USER 문에 CREATEROLE이 없다(roles.sql의 CREATE ROLE이 42501로 거절된다)`로 실패했고, 실제 문장은 `CREATE USER identity_app PASSWORD '…';`였다. ②는 통과했다(넷 모두 `SUPERUSER`·`BYPASSRLS` 없음, ops 로그인 둘과 core 로그인 다섯 권한 그대로). ①이 넷을 모두 확인하기 전에 첫 로그인에서 멈추므로, 시험을 통과시키는 고침은 `identity_app`·`ticket_app`·`purchase_app`·`payment_app`의 `CREATE USER` 문에 `CREATEROLE`을 더하는 것이다(계획 §2.1). 넓은 회귀 `node --test "tools/local/*.test.mjs"` → 시험 372·통과 358·실패 7·건너뜀 7. 실패 7 가운데 하나가 위 ①(구현 전이라 기대한 실패)이고, 나머지 6은 이 PC의 기존 환경 실패다: `demo-auth.test.mjs` 넷(openssl 없음, `spawnSync openssl ENOENT`), `demo-seed.test.mjs` 둘(`services/identity-svc/dist` 없음, `ERR_MODULE_NOT_FOUND`). Docker는 쓰지 않았다.

- **구현 뒤(2026-12-11, 구현 담당)**: `node --test tools/local/demo-db-roles.test.mjs` → 시험 2·통과 2·실패 0·건너뜀 0. 넓은 회귀 372/358/7/7에서 `F092D ①`은 통과로 바뀌었고, 실패 7은 `grafana-access`의 병렬 libuv 중단 1(단독 3/3 통과)과 이 PC의 기존 환경 실패 6(openssl·identity-svc dist)이다. 자세한 수는 `## 시험 결과`.

## 시험 결과

- **구현 전(2026-12-11, 시험 담당)**: `node --test tools/local/demo-db-roles.test.mjs` → 시험 2·통과 1·실패 1·건너뜀 0. `F092D ①`이 `DB 소유자 identity_app의 CREATE USER 문에 CREATEROLE이 없다`로 실패했고(기대한 빨강), `②`는 통과했다. 넓은 회귀 `node --test "tools/local/*.test.mjs"` → 시험 372·통과 358·실패 7·건너뜀 7(실패 7 = `①` + 이 PC의 기존 환경 실패 6: demo-auth 4·demo-seed 2). 자세한 원문은 `## 실패 확인`.
- **구현 뒤(2026-12-11, 구현 담당)**: `node --test tools/local/demo-db-roles.test.mjs` → 시험 2·통과 2·실패 0·건너뜀 0(exit 0). `①`이 초록으로 바뀌었다.
- **넓은 회귀(구현 뒤)**: `node --test --test-reporter=tap "tools/local/*.test.mjs"` → 시험 372·통과 358·실패 7·건너뜀 7(exit 1). 구현 전과 총계는 같지만 구성이 다르다. `F092D ①`은 통과로 바뀌었고, 이번에는 `grafana-access.test.mjs`가 병렬 실행 중 libuv 단언(`Assertion failed: !(handle->flags & UV_HANDLE_CLOSING)`, 종료 3221226505)으로 실패했다. 남은 실패 6은 이 PC의 기존 환경 실패 그대로다(demo-auth 4: `spawnSync openssl ENOENT`, demo-seed 2: `services/identity-svc/dist` 없음 `ERR_MODULE_NOT_FOUND`). `grafana-access.test.mjs` 단독 실행은 3/3 통과했다. 이 묶음이 만든 실패가 아니다.
- **집계 방법**: 기본 reporter는 `grafana-access`의 네이티브 중단 때문에 마지막 집계 줄 없이 끝나서, TAP reporter(`--test-reporter=tap`)로 전체 수를 받았다. Docker·kind는 쓰지 않았다(데모 잠금).

## 리뷰

### 시험 리뷰

- **판정: 통과.** 새 `tools/local/demo-db-roles.test.mjs`의 `F092D ①`·`F092D ②`는 계획 §5의 단언을 그대로 지키고, 의도한 까닭으로 실패하며, 계획 §1 P1의 고침이면 통과한다. 시험을 고쳐야 할 지적은 없다(아래 '비차단 메모'는 시험 고침 조건이 아니다). **구현을 시작할 수 있다**(시험 고정).
- **검토 범위**: 시험 커밋 `33043eebd`의 새 시험 파일과 계획의 `## 실패 확인`·`## 시험 이의`·`## 담당 표`, 전제 대조용 `demo-objects.mjs`:820~850·`cluster.mjs`:1690~1713만 읽었다. 구현 리뷰는 없다(B, §8.6 4의 5).
- **①이 의도한 까닭으로 실패한다**: `node --test tools/local/demo-db-roles.test.mjs` → 시험 2·통과 1·실패 1·건너뜀 0(exit 1). 실패는 `DB 소유자 identity_app의 CREATE USER 문에 CREATEROLE이 없다`이고 실제 값은 `CREATE USER identity_app PASSWORD 'f092d-demo-role-test-password';`다. 2026-12-11 데모가 `demo-migrate-identity`에서 만난 42501(`Only roles with the CREATEROLE attribute may create roles`)의 원인과 맞고, 파일을 못 읽어 생긴 실패가 아니다(ADR-0281). 기준 트리에서는 첫 사용자에서 멈추지만, 넷을 도는 `for`와 정확한 집합 `deepEqual`이 있어 하나만 빠져도 통과하지 못한다. `## 실패 확인`이 그 점(첫 로그인에서 멈춤)을 이미 정직하게 적었다.
- **집합과 소유자**: ①은 넷 각각에 `CREATEROLE`이 있는지, `CREATE DATABASE <db> OWNER <user>;`로 각 DB의 주인인지(리터럴 표 `APP_OWNER_DATABASES`), `CREATEROLE`을 받은 `CREATE USER` 사용자 목록이 정확히 넷과 같은지(정렬 `deepEqual`)를 단언한다. `ops_app_login`·`ops_partner_login`이 끼면 실패한다. 전제 대조: `cluster.mjs`:1698~1709에서 identity·ticket은 `dbUrls`, purchase·payment는 `dbUrls[svc]`, core·ops는 `suDb`(1700·1702)다. 그래서 DDL 사용자는 정확히 그 넷이다. 시험은 코드 상수를 가져오지 않고 계획 §2의 리터럴을 쓴다(TA-C02).
- **계획 고침이면 통과한다**: 계획 §1 P1의 치환(`CREATE USER <user> PASSWORD '…';` → `… CREATEROLE;` 넷)을 SQL 글자에만 적용해 이 시험의 단언을 같은 순서로 재생한 결과 ①·② 모두 통과했다(저장소 파일은 고치지 않은 임시 스크립트, Docker 없음). `CREATE USER … PASSWORD '…' CREATEROLE;`는 PostgreSQL `CREATE ROLE`/`CREATE USER`의 옵션 문법에 맞는다. 실제 PostgreSQL이 받아들이는지는 아래 데모 재실행이 최종 증거다. 구현은 계획대로 `CREATE USER` 문에 더해야 하고(테스트가 그 모양을 요구한다), `ALTER ROLE … CREATEROLE`로 우회하면 ①이 빨강이 된다.
- **②가 실제 위험을 지킨다**: 넷에 `SUPERUSER`·`BYPASSRLS`가 없고, ops 로그인 둘에 `CREATEROLE`·`SUPERUSER`·`BYPASSRLS`가 없으며, `demoCoreRolesSql`의 core 로그인 다섯에 `NOSUPERUSER`·`NOBYPASSRLS`가 있고 `CREATEROLE`·`SUPERUSER`·`BYPASSRLS`가 없다. `attribute()`가 `NOSUPERUSER`·`NOBYPASSRLS`를 `SUPERUSER`·`BYPASSRLS`로 잘못 읽지 않는 것도 확인했다(앞 글자가 `O`라 경계에 걸리지 않는다). 기준 트리에서 통과하는 보호 시험이라는 까닭은 `## 실패 확인`과 계획 §5에 적혀 있다(§8.6 7).
- **안티패턴 없음**: `skip`·`only`·`todo`·`retry`·고정 대기·실제 포트·자식 프로세스·`as any`/`as unknown as`·시간 한도 인상이 없다. 단언 없는 시험도 없다(`assert.ok(stmt, …)`는 뒤 단언의 전제를 메시지와 함께 확인하는 가드다). 새 파일은 `.github/workflows/tools-check.yml`:48의 `node --test "tools/local/*.test.mjs"` glob에 자동으로 들어가 CI에서 돈다. 시험 2개, 동적 생성 없음(0개 실행으로 새는 길 없음).
- **정적 문자열 방식은 적절하다**: 이 함수의 산출물이 곧 SQL 글자이고 로컬 데모 전용 계약이라 SQL 파서를 들이지 않는 판단이 맞다. 파서를 써도 PostgreSQL이 그 SQL을 받아들이는지는 증명하지 못한다. 그 증명은 합친 뒤 `demo all`이 한다. 다만 단언이 `CREATE DATABASE … OWNER …;`의 정확한 띄어쓰기·세미콜론과 '`CREATE USER` 문 안의 속성'에 결합되어 있다. 계획이 구현 모양을 그렇게 고정했고 이 묶음의 구현은 그 네 줄만 바꾸므로 지금은 문제가 아니다. 나중에 초기화 SQL을 다듬는 사람은 이 시험도 함께 봐야 하고, `ALTER ROLE`처럼 다른 문장으로 속성을 주는 변경은 이 시험이 잡지 못한다(현재 그런 문장은 없다).
- **Docker 미루기는 정직하다**: 시험은 '초기화 SQL이 넷에 `CREATEROLE`을 준다'만 본다. `cluster.mjs`가 그 넷으로 마이그레이션을 돌린다는 연결부(③을 두지 않은 이유)와 `roles.sql`의 42501이 실제로 사라진다는 사실은 시험 밖이다. 계획 §9·`## 실패 확인`·§6 7이 그 한계와 '합친 뒤 빈 무대에서 `node tools/local/demo.mjs all` 재실행'을 명시하고, 그 전에는 결함이 닫혔다고 보고하지 않는다고 적었다. 이 한계를 메우는 추가 정적 시험은 이 묶음 범위에서 필요 없다.
- **게이트(이 리뷰에서 다시 돌림)**: `node --test tools/local/demo-db-roles.test.mjs` → 2/1/1/0(exit 1, 기대한 빨강·초록). `python -X utf8 tools/doc-check/check_all.py` → 오류 0, 경고 23, 통과. `git diff --check` → 출력 없음(작업 트리 깨끗). Docker·kind는 쓰지 않았다(데모 잠금).
- **비차단 메모**:
  1. ②의 이름은 "로그인·CREATEROLE만"이라고 하지만 실제 단언은 `SUPERUSER`·`BYPASSRLS`의 부재만 본다(`CREATEDB`·`REPLICATION` 같은 다른 속성의 배타성은 단언하지 않는다). 계획 고침은 `CREATEROLE`만 더하므로 지금 위험은 없다. 다음에 이 시험을 손대면 이름을 "…없이 로그인과 CREATEROLE을 갖고"로 낮추거나 속성 집합을 정확히 단언해 이름과 단언을 맞추는 편이 좋다. 시험을 고쳐야 하는 조건은 아니다.
  2. 넓은 회귀 재실행(2026-12-11, 이 PC): 시험 372·통과 357·실패 8·건너뜀 7. `grafana-access.test.mjs`가 병렬 실행 중 libuv로 중단돼(`Assertion failed: !(handle->flags & UV_HANDLE_CLOSING)`) 계획의 7보다 하나 더 실패했고, 단독 실행은 3/3 통과했다. 이 묶음이 만든 실패가 아니며 `demo-db-roles` ①은 기대한 실패다. 기록 담당이 R-1018에 이 환경 편차를 한 줄 남긴다.
  3. 기록 담당은 BUILD_ORDER F-09-2 비고에 42501을 "닫았다"고 단정하지 말고 "정적 시험으로 고침, 데모 재실행 남음"으로 적는다. 여섯 잡 `Complete`·15/15·S1~S9를 본 뒤에만 닫힘으로 적는다.
- **합친 뒤 조건(감독)**: 다음 열차/`develop` 커밋에서 빈 무대로 `node tools/local/demo.mjs all`(필요하면 `down` 먼저)을 돌려 여섯 잡 `Complete`·15/15·S1~S9를 확인한다. 실패하면 잡 로그 마지막 줄을 붙여 새 고침으로 넘긴다. 그 전에는 F-09-2 상태를 바꾸지 않는다.

## 구현

- **바뀐 파일**: `tools/local/demo-objects.mjs` 하나. `demoDatabaseInitSql`이 돌려주는 SQL에서 `CREATE USER` 문 넷(`identity_app`·`ticket_app`·`purchase_app`·`payment_app`)에만 `CREATEROLE`을 더했다(`CREATE USER <user> PASSWORD '…' CREATEROLE;`). 같은 함수 머리 주석에 왜 이 넷인지(그 DB의 소유자이자 마이그레이션 DDL 사용자), core·ops는 왜 아닌지(마이그레이션은 슈퍼유저가 하고 앱 로그인은 마이그레이션 뒤에 만든다), 운영의 DDL·앱 역할 분리와 어떻게 다른지(로컬 데모 한정 예외), `CREATEROLE`이 없으면 `db/roles.sql`의 `CREATE ROLE`이 42501로 거절된다는 것을 적었다.
- **바꾸지 않은 것**: `ops_app_login`·`ops_partner_login`과 core 그룹 로그인 다섯의 문, `demoCoreRolesSql`·`demoOpsRolesSql`·`DEMO_DB_USERS`, `services/*/db/roles.sql`, `tools/local/cluster.mjs`, `deploy/`·차트, 제품 코드, 시험 파일. 공개 인터페이스(내보내기 이름·인자·반환)도 그대로다.
- **확인**: `node --test tools/local/demo-db-roles.test.mjs` → 2/2. 넓은 회귀와 실패 구성은 `## 시험 결과`. Docker·kind는 쓰지 않았다.
- **게이트(2026-12-11, 저장소 뿌리)**: `python -I -X utf8 tools/doc-check/check_all.py` → 오류 0·경고 23·통과(exit 0). `node tools/ci/records.mjs --check` → `기록 번호 맞다`(exit 0, 기존 경고만). `corepack pnpm lint` → exit 0. `git diff --check` → 출력 없음. `node tools/ci/roles-check.mjs --base origin/develop --head HEAD` → `묶음 F-09-2-demo-roles: 코드 커밋 4개(plan 1·test 1·impl 1·review 1·review-fix 0·verify 0·record 0·doc 0)`, `통과: 묶음 1개, 커밋 4개`(exit 0). 기록 커밋이 아직 없어 `record 0`인 것이 이 단계의 정상 모양이다.
- **아직 닫히지 않음**: 이 고침이 실제 `demo-migrate-*`의 42501을 없애는지는 합친 커밋에서 빈 무대로 `node tools/local/demo.mjs all`을 다시 돌려 여섯 잡 `Complete`·`demo-status` 15/15·S1~S9를 봐야 한다(감독에게 2). 그 전에는 결함이 닫혔다고 보고하지 않는다. F-09-2 상태는 `일부 완료` 그대로다(정비 역할 파티션 권한 결정이 남음).

## 시험 이의

- 없다. `F092D ①`·`F092D ②`는 계획 §5의 단언 그대로이고, 단언 값(역할 이름 넷·DB 이름·권한 속성)은 계획 §2와 `demo-objects.mjs`의 데모 설계에서 왔으며 코드 상수를 가져오지 않았다. `③`(마이그레이션 잡 주소)은 계획대로 두지 않았다.
- ①의 고침은 `demoDatabaseInitSql`의 네 `CREATE USER` 문에 `CREATEROLE`을 더하는 것 하나다. 시험은 그 SQL 글자만 보고, core·ops 마이그레이션이 슈퍼유저로 도는 실행부(`tools/local/cluster.mjs`의 잡 여섯)는 시험하지 않는다(계획 §5의 `F092D ③` 제외 이유).

## 기록

- **R-1019(2026-12-11, 기록 담당)**: 계획 `3bbc62978`·시험 `33043eebd`·시험 리뷰 `733a13e9d`·구현 `ff3f7f989`. 계획 §8은 R-1018을 예상했으나 다른 가지의 기록 `29d45fead`(F-09-11-canary-tests)가 R-1018을 이미 썼으므로 `node tools/ci/records.mjs --next-r`가 R-1019를 골랐다.
- **고침**: `tools/local/demo-objects.mjs`의 `demoDatabaseInitSql`이 돌려주는 SQL에서 마이그레이션 DDL 사용자인 `identity_app`·`ticket_app`·`purchase_app`·`payment_app`의 `CREATE USER` 문 넷에만 `CREATEROLE`을 더했다. ops 로그인 둘과 core 그룹 로그인 다섯, `demoCoreRolesSql`·`demoOpsRolesSql`, `tools/local/cluster.mjs`의 잡 주소, `services/*/db/roles.sql`, `deploy/`는 바꾸지 않았다. 운영의 DDL·앱 역할 분리와 `pgstattuple` 건너뛰기(정본)도 그대로다.
- **시험**: `node --test tools/local/demo-db-roles.test.mjs` → `F092D ①`·`②` 2/2(구현 전 ① 실패·② 통과, 구현 뒤 2/2). 넓은 `node --test "tools/local/*.test.mjs"` → 시험 372·통과 358·실패 7·건너뜀 7. 실패 7은 이 PC의 기존 환경 결함이다: `demo-auth` 4(openssl 없음), `demo-seed` 2(`services/identity-svc/dist` 없음), `grafana-access` 병렬 libuv 중단 1(단독 3/3 통과). 이 묶음이 만든 실패는 없다. Docker·kind는 쓰지 않았다.
- **게이트(2026-12-11, 저장소 뿌리)**: `python -I -X utf8 tools/doc-check/check_all.py` → 오류 0·경고 23·통과. `node tools/ci/records.mjs --check` → `기록 표가 맞다`. `node tools/ci/ledger.mjs --batch F-09-2 --require` → 10항목·자동 시험 10·빈칸 0, 통과. `node tools/ci/roles-check.mjs --base origin/develop --head HEAD` → 묶음 F-09-2-demo-roles 커밋 다섯(plan 1·test 1·impl 1·review 1·record 1), 통과. `git diff --check` → 출력 없음.
- **바뀐 기록 파일**: `docs/PROGRESS.md`(R-1019를 진행 로그 맨 위에, 가장 오래된 R-1014는 `docs/progress-archive.md` §6.19로 옮겨 40,960바이트 이하 유지), `docs/BUILD_ORDER.md`의 F-09-2 행 비고(행 상태 `일부 완료`는 그대로), 이 계획 파일, `docs/review/consistency-review.md`·`docs/00-summary.md`(`records.mjs`가 채움). `docs/lanes/lane1-cleanup.md`에는 이 42501 결함 줄이 없어 더하지 않았다.
- **데모 재실행 대기**: 이 고침이 실제 42501을 없애는지는 합친 커밋의 빈 무대에서 `node tools/local/demo.mjs all`을 다시 돌려 `demo-migrate-identity`·`ticket`·`core`·`ops`·`purchase`·`payment` 여섯 잡 `Complete`, `demo-status` 15/15, S1~S9를 확인해야 닫힌다. 그 전에는 결함이 닫혔다고 보고하지 않는다(감독에게 2). Docker·kind가 필요해 이 묶음에서는 돌리지 않았다.
- **남은 것**: 정비 역할의 파티션 붙이기·떼기 권한 방식은 소유자 결정 그대로다(`docs/review/plans/F-09-2-t2.md` §감독에게 4). 이 기록은 그 결정을 바꾸지 않으며 F-09-2는 `일부 완료`다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | ses_d9bd12cb6ffdEPAtVtK0FX7C60 | deepseek-v4.1-flash | 2026-12-11T17:05:00+09:00 | 2026-12-11T17:35:00+09:00 |
| test | ses_d9bc2fc12ffeeZEsaLIDF1S2S1 | deepseek-v4.1-flash | 2026-12-11T17:35:00+09:00 | 2026-12-11T17:40:00+09:00 |
| review | ses_d9bbcababffeV0QrDyB5BqqtDi | deepseek-v4.1-flash | 2026-12-11T17:40:00+09:00 | 2026-12-11T17:55:00+09:00 |
| impl | ses_d9bb00663ffebz4GVjewh8werk | deepseek-v4.1-flash | 2026-12-11T17:55:00+09:00 | 2026-12-11T18:10:00+09:00 |

- 뒤 역할(test·review·impl)은 자기 커밋에서 이 표에 자기 줄을 더한다.
- 기록 담당(세션 `ses_d9b9f4d44ffeZ3CB7lESQejqTd`, deepseek-v4.1-flash, 2026-12-11T18:14+09:00~18:30+09:00)은 roles-check가 받는 역할이 아니라 이 표에 넣지 않고 여기와 `## 기록`에 적는다.
