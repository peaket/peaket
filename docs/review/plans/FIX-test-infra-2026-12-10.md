# 작업 계획: FIX-test-infra-2026-12-10 — 포트 경쟁·낮은 시험/도구 후속을 정리한다

- **묶음**: FIX-test-infra-2026-12-10(도구·시험, **등급 B**). 낮은 후속 다섯을 닫고 제품 후속 하나(⑥)를 분리한다.
- **바탕**: `D:/ticketpass/.claude/worktrees/lane-fixtest-ports`, 가지 `fix/test-infra-2026-12-10`, 기반 `44256cd33`. **선행**: f021 시험 커밋 `b968ffb54`(`controlPortOutsideEphemeralRange`)가 `develop`에 들어온 뒤 시험 단계를 시작한다(이 폴더에는 아직 없다).
- **정본**: `docs/architecture.md` §8.6, f021 계획(FIX-f021-2026-12-10) §5.1, `F-02-8.md` RV-04(311·433행), `FIX-f027t3-s3-kms-2026-12-10.md` IR-01(167행), `FIX-train3-2026-12-10.md` §4.4·감독에게 4, ADR-0442 결정 5.
- **말 풀이**: **임시 대역**은 OS가 자동으로 나눠 주는 포트 범위(리눅스 32768~60999, 윈도우·macOS 49152~65535), **경쟁**은 같은 포트를 둘이 잡다 하나가 `EADDRINUSE`로 지는 일, **폴백**은 exec 킬 실패 때 강제 삭제로 넘어가는 길, **Sid**는 IAM 정책 문장의 이름표다.
- **종류**: `Batch-Kind: test-only`를 쓰지 않는다. ③⑤가 검사기 코드(`tools/ci/*.mjs`)를 바꾸고 `roles-check`는 그 경로를 시험 파일로 보지 않는다. 일반 코드 묶음(계획 → 시험 → 시험 리뷰 → 구현)이고 `Batch-Grade`는 없다(돈·좌석·순번 무관). ①·②·④만 떼면 test-only가 가능하다(감독에게 3).

## 1. 목표

1. admission `f022`·`f025`·`f027`이 병렬 CI의 제어 포트 경쟁으로 **파일 통째 건너뛰어지지 않게** f021과 같은 패턴을 쓴다.
2. F-02-8 kind e2e가 exec 킬 실패를 `killPath='delete'` 폴백으로 **초록 통과시키지 않게** 단언한다.
3. `iac-check`의 `RBK-BUCKET`이 감사 키 정책을 **Sid별 동작**까지 본다(IR-01).
4. `FIXCIOW ①`이 런타임 정본인 `dependencies`를 보게 한다.
5. `migration-check`가 `CREATE UNIQUE INDEX CONCURRENTLY`를 잡는다.
6. `PEAKET_ADMISSION_CONTROL_GRPC_PORT=0` 제품 후속을 **별도 묶음**으로 정의한다(§4.6).

## 2. 비목표

- 제품 코드·계약·마이그레이션·배포 값은 ⑥ 밖에서 바꾸지 않는다.
- f021의 시험과 `control-client.ts`(b968ffb54)를 고치지 않는다. 도우미를 가져다 쓴다.
- 시험 이름·기대값·단언을 줄이지 않는다. `skip`·`only`·`retry`·고정 `sleep` 금지.
- `ops-svc/package.json`의 중복 `devDependencies` 줄을 지우지 않는다(잠금 파일 변경, 감독에게 4).

## 3. 근거(이 폴더, 2026-12-10 22:20~22:45 +09:00)

| # | 지금 | 수 |
| --- | --- | --- |
| ① | `f022:34,45,46`·`f025:62,73,74`·`f027:238,275`가 `freePort()`로 제어 포트를 고른 뒤 앱·관리·Redis·Nest·Kafka를 지나 마지막에 gRPC를 연다(`src/start.ts:136-149`). f021 CI와 같은 뿌리 | 도우미는 `b968ffb54`에만 있고 이 기반에는 없다 |
| ② | `tools/local/e2e/f028-leader-swap.e2e.mjs:320-344,354,412-431,487`은 exec 실패 시 `killPath='delete'`로 계속하고 `killPath`를 단언하지 않는다 | 단언 0 |
| ③ | `tools/ci/iac-check.mjs:623-637`은 `audit_key_policy`의 동작 **포함 여부**만 본다 | Job 문장에 `kms:ScheduleKeyDeletion`을 더한 사본 → **문제 0**(직접 실행) |
| ④ | `check-workspace-protocol.test.mjs:126-164`가 `devDependencies`를 요구한다. 제품은 train3에서 `dependencies`로 옮겨 지금은 둘 다 있다(`ops-svc/package.json:34,46`) | 14/14(중복 덕). 옛 단언은 `dependencies`만 있는 올바른 모양을 실패시킨다 |
| ⑤ | `migration-check.mjs:79`가 `CREATE INDEX CONCURRENTLY`만 찾는다 | 표시 없는 `CREATE UNIQUE INDEX CONCURRENTLY` → `check` **0**(놓침) |
| ⑥ | `admission-ctrl/src/start.ts:142-149,199`은 `controlPort > 0`만 열고 `{close}`만 돌려준다. 플랫폼은 0을 지원하고 실제 포트를 돌려준다(`packages/platform/src/grpc-server.ts:29-46,115`) | 시작 파일 두 줄+반환 값이 필요 |

## 4. 고침과 시험 ID

### 4.1 `FIXTI ①` f022·f025·f027 — 시험만

- 셋 다 import에 `controlPortOutsideEphemeralRange`를 더하고 제어 포트를 그 도우미로 고른다(f021 §5.1과 같은 20000~29999, 예약 아님).
- 앱·관리 포트는 OS에 맡긴다: `PORT: '0'`, `PEAKET_MANAGEMENT_PORT: '0'`(f022 45~46, f025 73~74, f027 238). 세 시험은 두 포트를 읽지 않는다.
- f027은 `admissionPort`를 CLI 주소(`cliEnv`)와 `direct()`가 읽는다(139·322행 등). 759행 재시작은 **새 도우미 포트를 다시 골라** 변수를 갱신한 뒤 띄운다(같은 포트 재바인딩 회피).
- 시험 이름·순서·단언·`afterAll` 그대로. `control-client.ts`는 f021 몫이라 고치지 않는다.

### 4.2 `FIXTI ②` F-02-8 RV-04 — exec 킬 단언

⑦의 킬 블록(320~344행) 뒤, `killedAt` 사용 전에 더한다:

```js
assert.equal(killPath, 'exec', `exec 킬이 실패해 force-0 삭제로 폴백했다(측정이 SIGKILL 교체가 아니다): ${killError ?? '이유 없음'}`);
```

- 폴백 분기·로그·측정 JSON은 남긴다. 이제 폴백은 빨강이다.
- kind `lane-obs-f028`·kubectl이 없으면 이 e2e는 못 돌린다. `node --check`+정적 확인만 하고 `## 10`에 **미실행**으로 적는다.

### 4.3 `FIXTI ③` F-01-11 IR-01 — Sid별 정확 대조

**시험 먼저**(`tools/ci/f027t3-iac.test.mjs`에 새 `test('FIXTI ③ …')`): 실제 저장소가 깨끗한지 본 뒤 `tempTree()` 사본에서 (가) `RunbookJobUsesAuditKey` Action에 `"kms:ScheduleKeyDeletion"` 추가, (나) `S3UsesAuditKeyForRunbookAnchor`에서 `"kms:DescribeKey,"` 제거 → 둘 다 `RBK-BUCKET` 문제.

**구현**(`iac-check.mjs`): `local.audit_key_policy`를 `statementsIn()`으로 나눠 Sid별로 묶고 문장 셋을 **정확한 집합**으로 본다 — 루트 `AccountRootAdministersAuditKey`=`kms:*`, S3=`kms:Encrypt`·`kms:Decrypt`·`kms:GenerateDataKey`·`kms:DescribeKey`+ViaService+Service 주체, Job=`kms:Decrypt`·`kms:DescribeKey`·`kms:GenerateDataKey`+Job 역할. Sid 없음·중복·모르는 Sid·동작 차이·`kms:Sign`·루트 밖 `kms:*`는 문제. F027K ①(580~615행)은 그대로.

### 4.4 `FIXTI ④` FIXCIOW ① — `dependencies`가 정본

`check-workspace-protocol.test.mjs` 126~164행: ㉮·㉯(상대 경로 사슬)는 그대로. ㉰을 순수 함수 `opsOnsaleWindowProblems(manifest)`로 바꾼다. **`dependencies['@peaket/onsale-window'] !== 'workspace:*'`면 문제**, `devDependencies`에 있으면 `workspace:*`만 허용. 실제 선언은 `[]`, dev-only 옛 모양은 문제 1개. 시험 이름을 `FIXTI ④ … dependencies에 workspace:로 선언한다`로 바꾸고 ADR-0442 결정 5·train3 §4.4를 댄다. `package.json`은 고치지 않는다(감독에게 4).

### 4.5 `FIXTI ⑤` migration-check — UNIQUE 동시 색인

**시험 먼저**(`tools/ci/migration-check.test.mjs`에 새 `test('FIXTI ⑤ …')`): 표시 없는 `CREATE UNIQUE INDEX CONCURRENTLY` → `check` 1, 첫 줄 `-- peaket:no-transaction`을 붙이면 0. 기존 `DROP INDEX CONCURRENTLY`도 계속 1.

**구현**(79행): `const concurrent = /CREATE\s+(?:UNIQUE\s+)?INDEX\s+CONCURRENTLY/i.test(sql) || /DROP\s+INDEX\s+CONCURRENTLY/i.test(sql);` 넓힌 뒤 `node tools/ci/migration-check.mjs check`가 실제 저장소에서 0인지 확인한다(0063·0064는 표시가 있다).

### 4.6 `FIXTI ⑥` 포트 0 제품 후속 — 별도 묶음

- `start.ts`에서 `PEAKET_ADMISSION_CONTROL_GRPC_PORT`가 없거나 빈 값이면 끄고, `0`이면 OS가 고르게 한다(`>= 0`). `StartedService`에 `controlPort?: number`(실제 포트, 끄면 undefined)를 더해 돌려준다.
- 시험: `'0'`으로 띄워 돌려받은 포트로 `ApplyControl` 성공, 명시 포트 유지, 값 없음은 `undefined`. 그 뒤 f021·f022·f025·f027은 도우미 대신 `'0'`+`svc.controlPort`를 쓴다.
- 별도인 까닭: 제품 코드이고 이 묶음의 시험을 다시 쓴다. ⑥이 ①보다 먼저 승인되면 ①을 흡수해 도우미를 만들지 않는다(감독에게 1). 게이트: admission 통합 9파일, typecheck, `f028-control-chart` 21/21, lint, doc-check.

## 5. 손댈 파일

| 역할 | 파일 | 바꿀 것 |
| --- | --- | --- |
| 계획 | `docs/review/plans/FIX-test-infra-2026-12-10.md` | 이 문서만 |
| 시험 | admission `test-int/f022…`·`f025…`·`f027…` | `FIXTI ①`(도우미·`'0'`·주석) |
| 시험 | `tools/local/e2e/f028-leader-swap.e2e.mjs` | `FIXTI ②` 단언 |
| 시험 | `tools/ci/f027t3-iac.test.mjs` | `FIXTI ③` 두 변이 |
| 시험 | `tools/ci/check-workspace-protocol.test.mjs` | `FIXTI ④` ㉰·이름 |
| 시험 | `tools/ci/migration-check.test.mjs` | `FIXTI ⑤` 새 시험 |
| 구현 | `tools/ci/iac-check.mjs`, `tools/ci/migration-check.mjs` | `FIXTI ③`·⑤ 검사기 |

- 구현 커밋은 시험 파일을, 시험 커밋은 검사기 코드(비시험)를 건드리지 않는다(`roles-check` 규칙).

## 6. 기준선(같은 폴더, Windows·Node 24.18.0·Docker 29.8.1)

통합 전 `turbo run build --filter=@peaket/admission-ctrl^...`(4작업). `pnpm`은 `pnpm.cmd`.

| ID | 명령 | 기준선 |
| --- | --- | --- |
| ① | f022 / f025 / f027 단일 | **17/17**(12.0초) / **3/3**(11.6초) / 초회 **14/16**(C-T13 ①② `cli run` exit 4, 58.1초) → 재실행 **16/16**(30.3초, 흔들림) |
| ② | f028 e2e | **미실행**(클러스터 없음), `killPath` 단언 0줄 |
| ③ | `f027t3-iac.test.mjs` | **7/7**. 변이 사본(Job `kms:ScheduleKeyDeletion`) → 문제 0 |
| ④ | `check-workspace-protocol.test.mjs` | **14/14**(중복 선언 덕). 옛 ㉰는 `dependencies`만 두면 실패 |
| ⑤ | `migration-check.test.mjs` | **29/29**. UNIQUE 동시 색인 표시 없음 fixture → `check` 0 |

- ③⑤는 변이·fixture로 결함을 재현했고 ②는 F-02-8 RV-04가 같은 결함을 적었다. f027 초회 2실패는 C-T13 흔들림이다.

## 7. 게이트

Docker 잠금 `docker-2`(태그 `lane-fixtest-ports`), `b968ffb54` 뒤로 다시 쌓은 트리에서:

```powershell
pnpm.cmd --filter @peaket/admission-ctrl test:integration test-int/f022-pg-switch-control.int.test.ts
pnpm.cmd --filter @peaket/admission-ctrl test:integration test-int/f025-preview-leader.int.test.ts
pnpm.cmd --filter @peaket/admission-ctrl test:integration test-int/f027-runbook-kms-anchor.int.test.ts
pnpm.cmd --filter @peaket/admission-ctrl test:integration
node --test tools/ci/f027t3-iac.test.mjs
node --test tools/ci/check-workspace-protocol.test.mjs
node --test tools/ci/migration-check.test.mjs
node tools/ci/migration-check.mjs check
node --check tools/local/e2e/f028-leader-swap.e2e.mjs
pnpm.cmd exec turbo run typecheck --filter=@peaket/admission-ctrl --filter=@peaket/queue-svc
pnpm.cmd lint
python -X utf8 tools/doc-check/check_all.py
```

- ①은 세 파일을 각각 10회 돌려 26/26·3/3·16/16이 매번 실행되는지 본다(경쟁은 한 번에 증명되지 않는다).
- ②는 kind가 있으면 `node tools/local/cluster.mjs f028` → `node --test --test-timeout=600000 tools/local/e2e/f028-leader-swap.e2e.mjs` → `f028-down`. 없으면 미실행으로 적는다.
- Docker·kind가 없으면 실패·미실행으로 기록한다. 끝나면 `bash D:/ticketpass-locks/lock.sh drop docker lane-fixtest-ports`.

## 8. 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | ses_d9fde8adaffemc6YVhsbRYRGuL | deepseek-v4.1-flash | 2026-12-10T22:12:00+09:00 | 2026-12-10T22:45:00+09:00 |

- 시험·리뷰·구현·기록은 시작할 때 자기 줄을 더한다. **시험**: §5 시험 파일, **구현**: 검사기 둘, **기록**: R-1006.
- 시험 담당은 f021 커밋이 `develop`에 있는지 확인한 뒤 시작하고, 없으면 멈춰 보고한다(도우미 복제 금지).

## 9. 열차·기록

- **열차**: 다음 열차(4차)가 아니라 **그다음 열차**에 싣는다. f021(`b968ffb54`)이 다음 열차에 들어가 도우미가 생긴 뒤여야 ①이 성립한다. ⑥은 별도 제품 묶음으로 그 뒤에 다룬다.
- **R-1006**: 기록 담당이 `docs/PROGRESS.md` 맨 위에 R-1006 한 줄, `docs/BUILD_ORDER.md`의 F-01-11(IR-01)·F-02-8(RV-04)·F-02-1(admission 포트) 비고, `docs/lanes/lane6-cleanup.md`의 FIXCIOW ①·RV-04·IR-01을 닫는다. 번호는 기록 시점 최신을 확인한다.
- 계획 커밋은 이 파일 하나만:

  ```
  docs(plan): FIX-test-infra-2026-12-10 — 포트 경쟁·낮은 시험/도구 후속을 정리한다

  Role: plan
  Agent-Session: ses_d9fde8adaffemc6YVhsbRYRGuL
  Agent-Model: deepseek-v4.1-flash
  Batch: FIX-test-infra-2026-12-10
  ```

- 커밋 전 `git diff --cached --name-only`가 이 파일 하나인지 본다. 푸시·병합은 하지 않는다.

## 10. 실패 확인

시험 담당이 채운다. 계획이 정한 기대 빨강:

| ID | 기대 빨강(구현 전) |
| --- | --- |
| ① | 없음(시험만). f021 §10 #1의 포트 도둑 재현이 같은 경로를 증명했고, 세 파일의 `freePort()` 정적으로 대신한다 |
| ② | 없음(클러스터 없이는 재현 불가). `killPath` 단언 0줄이 근거, exec 실패 시 새 단언이 빨강 |
| ③ | 새 `FIXTI ③`이 변이 사본에서 문제 0 → **빨강**(기준선 `problems []`) |
| ④ | 새 술어의 dev-only 사본이 문제 1, 실제 선언은 `[]`. 옛 ㉰는 `dependencies`만 있는 트리에서 빨강 |
| ⑤ | 새 `FIXTI ⑤`가 표시 없는 UNIQUE fixture에서 `check` 0 → **빨강**(기준선 0) |

## 11. 리뷰

아직 없다. 시험 커밋 뒤 시험 리뷰 담당이 채운다(등급 B, 구현 리뷰 없음).

## 감독에게

1. **포트 0(⑥) vs 도우미(①)**: 플랫폼은 이미 포트 0과 실제 포트 반환을 지원한다. `start.ts`의 `> 0`과 반환 값만 고치면 경쟁이 **완전히** 사라진다. ⑥을 먼저 승인하면 ①을 흡수해 도우미를 만들지 않게 해 주기 바란다.
2. **f022/f025/f027 범위**: 셋 다 같은 패턴이라 한 묶음에 넣기를 추천한다. f027은 CLI 주소·재시작에도 포트를 쓰므로 변수를 유지한다. 일부만 원하면 f027을 우선한다.
3. **등급·종류**: ③⑤가 검사기 코드를 바꿔 `Batch-Kind: test-only`를 쓸 수 없다(roles-check가 시험 파일로 보지 않는다). 등급 B 일반 코드 묶음으로 계획 → 시험 → 시험 리뷰 → 구현 → 기록. ①·②·④만 `test-only`, ③⑤를 `fix(tools)`로 나누는 안도 가능하다.
4. **FIXCIOW ④ 잔여 중복**: 시험만 `dependencies` 정본으로 바꾸면 `ops-svc/package.json`의 `devDependencies` 줄이 남는다. 지우면 잠금 파일 갱신이 필요해 여기서는 두고, 별도 정리를 원하면 알려 달라.
5. **migration-check 확대 파급**: UNIQUE까지 잡으면 표시 없는 옛 파일이 새로 걸릴 수 있다. 실제 저장소 `check` 0을 확인하고, 걸리면 그 파일은 별도 고침으로 넘긴다.
