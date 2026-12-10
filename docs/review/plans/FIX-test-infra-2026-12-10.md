# 작업 계획: FIX-test-infra-2026-12-10 — 포트 경쟁·낮은 시험/도구 후속을 정리한다

- **묶음**: FIX-test-infra-2026-12-10(도구·시험, **등급 B**). 낮은 후속 넷(②③④⑤)을 닫고 제품 후속 ⑥의 시험 쪽을 함께 쓴다.
- **바탕**: `D:/ticketpass/.claude/worktrees/lane-fixtest-ports`, 가지 `fix/test-infra-2026-12-10`, 기반 `44256cd33`. **감독 결정(2026-12-10)**: ⑥(포트 0 제품 후속)을 먼저 하고 ①(도우미)을 흡수한다. f021의 `controlPortOutsideEphemeralRange` 도우미는 만들지 않으며, `b968ffb54`를 선행 조건으로 두지 않는다.
- **정본**: `docs/architecture.md` §8.6, f021 계획(FIX-f021-2026-12-10) §5.1, `F-02-8.md` RV-04(311·433행), `FIX-f027t3-s3-kms-2026-12-10.md` IR-01(167행), `FIX-train3-2026-12-10.md` §4.4·감독에게 4, ADR-0442 결정 5.
- **말 풀이**: **임시 대역**은 OS가 자동으로 나눠 주는 포트 범위(리눅스 32768~60999, 윈도우·macOS 49152~65535), **경쟁**은 같은 포트를 둘이 잡다 하나가 `EADDRINUSE`로 지는 일, **폴백**은 exec 킬 실패 때 강제 삭제로 넘어가는 길, **Sid**는 IAM 정책 문장의 이름표다.
- **종류**: `Batch-Kind: test-only`를 쓰지 않는다. ③⑤가 검사기 코드(`tools/ci/*.mjs`)를 바꾸고 `roles-check`는 그 경로를 시험 파일로 보지 않는다. 일반 코드 묶음(계획 → 시험 → 시험 리뷰 → 구현)이고 `Batch-Grade`는 없다(돈·좌석·순번 무관). ①·②·④만 떼면 test-only가 가능하다(감독에게 3).

## 1. 목표

1. admission `f022`·`f025`·`f027`이 병렬 CI의 제어 포트 경쟁으로 **파일 통째 건너뛰어지지 않게** `PEAKET_ADMISSION_CONTROL_GRPC_PORT=0`과 `start()`가 돌려준 실제 포트를 쓴다(①의 도우미는 ⑥이 흡수).
2. F-02-8 kind e2e가 exec 킬 실패를 `killPath='delete'` 폴백으로 **초록 통과시키지 않게** 단언한다.
3. `iac-check`의 `RBK-BUCKET`이 감사 키 정책을 **Sid별 동작**까지 본다(IR-01).
4. `FIXCIOW ①`이 런타임 정본인 `dependencies`를 보게 한다.
5. `migration-check`가 `CREATE UNIQUE INDEX CONCURRENTLY`를 잡는다.
6. `PEAKET_ADMISSION_CONTROL_GRPC_PORT=0` 제품 후속(⑥)의 **시험 쪽**을 이 묶음에 넣는다. 제품 `start.ts` 수정은 구현 담당 몫이다(§4.6).

## 2. 비목표

- 제품 코드·계약·마이그레이션·배포 값은 ⑥ 밖에서 바꾸지 않는다.
- f021의 시험과 `control-client.ts`(b968ffb54)를 고치지 않는다. 도우미를 가져다 쓴다.
- 시험 이름·기대값·단언을 줄이지 않는다. `skip`·`only`·`retry`·고정 `sleep` 금지.
- `ops-svc/package.json`의 중복 `devDependencies` 줄을 지우지 않는다(잠금 파일 변경, 감독에게 4).

## 3. 근거(이 폴더, 2026-12-10 22:20~22:45 +09:00)

| # | 지금 | 수 |
| --- | --- | --- |
| ① | `f022:34,45,46`·`f025:62,73,74`·`f027:238,275`가 `freePort()`로 제어 포트를 고른 뒤 앱·관리·Redis·Nest·Kafka를 지나 마지막에 gRPC를 연다(`src/start.ts:136-149`). f021 CI와 같은 뿌리 | 감독 결정으로 ⑥이 흡수: 도우미 대신 `'0'`+`start()` 실제 포트(`StartedService.controlPort`)를 쓴다 |
| ② | `tools/local/e2e/f028-leader-swap.e2e.mjs:320-344,354,412-431,487`은 exec 실패 시 `killPath='delete'`로 계속하고 `killPath`를 단언하지 않는다 | 단언 0 |
| ③ | `tools/ci/iac-check.mjs:623-637`은 `audit_key_policy`의 동작 **포함 여부**만 본다 | Job 문장에 `kms:ScheduleKeyDeletion`을 더한 사본 → **문제 0**(직접 실행) |
| ④ | `check-workspace-protocol.test.mjs:126-164`가 `devDependencies`를 요구한다. 제품은 train3에서 `dependencies`로 옮겨 지금은 둘 다 있다(`ops-svc/package.json:34,46`) | 14/14(중복 덕). 옛 단언은 `dependencies`만 있는 올바른 모양을 실패시킨다 |
| ⑤ | `migration-check.mjs:79`가 `CREATE INDEX CONCURRENTLY`만 찾는다 | 표시 없는 `CREATE UNIQUE INDEX CONCURRENTLY` → `check` **0**(놓침) |
| ⑥ | `admission-ctrl/src/start.ts:142-149,199`은 `controlPort > 0`만 열고 `{close}`만 돌려준다. 플랫폼은 0을 지원하고 실제 포트를 돌려준다(`packages/platform/src/grpc-server.ts:29-46,115`) | 시작 파일 두 줄+반환 값이 필요 |

## 4. 고침과 시험 ID

### 4.1 `FIXTI ⑥`(① 흡수) f022·f025·f027 — 포트 0과 실제 포트

- 감독 결정으로 도우미(`controlPortOutsideEphemeralRange`)를 만들지 않는다. 제어 포트를 `'0'`으로 맡기고 `start()`가 돌려준 **실제 포트**(`StartedService.controlPort`)로 붙는다.
- 앱·관리 포트도 OS에 맡긴다: `PORT: '0'`, `PEAKET_MANAGEMENT_PORT: '0'`(f022 45~46, f025 73~74, f027 238). 세 시험은 두 포트를 읽지 않는다.
- f027은 `admissionPort`를 CLI 주소(`cliEnv`)와 `direct()`가 읽는다(139·322행 등). `startAdmission()`이 시작 뒤 `admissionPort = started.controlPort`로 갱신하고, 759행 재시작은 다시 0으로 띄워 **새 실제 포트**를 받는다(같은 포트 재바인딩 회피).
- 시험 이름·순서·단언·`afterAll` 그대로. `control-client.ts`는 이 묶음에서 고치지 않는다.
- 제품 `start.ts`는 구현 담당이 `>= 0`과 `controlPort` 반환을 더한다(§4.6). 시험은 그 계약을 먼저 쓴다.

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

### 4.6 `FIXTI ⑥` 포트 0 제품 후속 — ① 흡수(감독 결정)

- `start.ts`에서 `PEAKET_ADMISSION_CONTROL_GRPC_PORT`가 없거나 빈 값이면 끄고, `0`이면 OS가 고르게 한다(`>= 0`). `StartedService`에 `controlPort?: number`(실제 포트, 끄면 undefined)를 더해 돌려준다.
- 시험: `f022`·`f025`는 `'0'`으로 띄워 돌려받은 포트로 `ApplyControl`·`PreviewControl` 성공. `f027`은 같은 방식으로 CLI·`direct()`·재시작까지 돈다. 명시 포트 유지는 기존 `f021`(명시 포트로 26개 통과)이, 값 없음은 `f025`의 `FIXTI ⑥` 테스트가 `controlPort === undefined`로 단언한다.
- ⑥이 ①보다 먼저 승인돼 ①을 흡수했으므로 도우미를 만들지 않는다(감독에게 1). 이 시험 묶음은 제품 `start.ts`를 고치지 않고, 구현 담당이 그 파일을 고친다. 게이트: admission 통합 9파일, typecheck, `f028-control-chart` 21/21, lint, doc-check.

## 5. 손댈 파일

| 역할 | 파일 | 바꿀 것 |
| --- | --- | --- |
| 계획 | `docs/review/plans/FIX-test-infra-2026-12-10.md` | 이 문서만 |
| 시험 | admission `test-int/f022…`·`f025…`·`f027…` | `FIXTI ⑥`(`'0'`+`svc.controlPort`·앱/관리 포트 0·주석) |
| 시험 | `tools/local/e2e/f028-leader-swap.e2e.mjs` | `FIXTI ②` 단언 |
| 시험 | `tools/ci/f027t3-iac.test.mjs` | `FIXTI ③` 두 변이 |
| 시험 | `tools/ci/check-workspace-protocol.test.mjs` | `FIXTI ④` ㉰·이름 |
| 시험 | `tools/ci/migration-check.test.mjs` | `FIXTI ⑤` 새 시험 |
| 구현 | `tools/ci/iac-check.mjs`, `tools/ci/migration-check.mjs` | `FIXTI ③`·⑤ 검사기 |
| 구현 | `services/admission-ctrl/src/start.ts` | `FIXTI ⑥` 제품(포트 0·`controlPort` 반환). 시험 묶음에서는 고치지 않는다 |

- 구현 커밋은 시험 파일을, 시험 커밋은 검사기 코드(비시험)를 건드리지 않는다(`roles-check` 규칙).

## 6. 기준선(같은 폴더, Windows·Node 24.18.0·Docker 29.8.1)

통합 전 `turbo run build --filter=@peaket/admission-ctrl^...`(4작업). `pnpm`은 `pnpm.cmd`.

| ID | 명령 | 기준선 |
| --- | --- | --- |
| ⑥ | f022 / f025 / f027 단일 | 현 제품에서 **17 skipped**(beforeAll이 `controlPort === undefined`로 실패) / **4 skipped**(같음) / **16 skipped**(같음). 앱 기동은 성공, 제어 포트를 0으로 열지 않는다 |
| ② | f028 e2e | **미실행**(`kind` 없음, kubeconfig·클러스터 없음), `killPath` 단언 0줄 → 새 단언 1줄 |
| ③ | `f027t3-iac.test.mjs` | **7/8**. 새 `FIXTI ③`이 첫 변이(Job `kms:ScheduleKeyDeletion`)에서 `RBK-BUCKET` 문제 0으로 **빨강**. S3 `kms:DescribeKey` 삭제도 문제 0(같은 결함) |
| ④ | `check-workspace-protocol.test.mjs` | **14/14**. 새 단언은 `dependencies` 정본이라 현재 저장소(둘 다 선언)에서 **빨강 재현 없음**. dev-only 옛 모양은 문제 1로 잡는다 |
| ⑤ | `migration-check.test.mjs` | **29/30**. 새 `FIXTI ⑤`가 표시 없는 UNIQUE fixture에서 `check` 0 → **빨강**(기준선 29/29) |

- ③⑤는 변이·fixture로 결함을 재현했고 ⑥은 현 제품에서 세 파일이 `controlPort`를 돌려받지 못해 beforeAll에서 빨강이다. ②는 F-02-8 RV-04가 같은 결함을 적었고 클러스터가 없어 미실행이다. f027 초회 2실패는 C-T13 흔들림이었다.

## 7. 게이트

Docker 잠금 `docker`(태그 `lane-fixtest-ports`), 현재 기반 `44256cd33` 트리에서(⑥ 시험은 제품 `start.ts` 구현 전이라 빨강, 임시 패치로 초록 확인 뒤 원복):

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

- ⑥은 세 파일을 각각 10회 돌려 17/17·4/4·16/16이 매번 실행되는지 본다(경쟁은 한 번에 증명되지 않는다). 시험 묶음에서는 제품 `start.ts`가 아직 고쳐지지 않아 빨강이 정상이고, 임시 패치로 초록을 확인한 뒤 되돌린다.
- ②는 kind가 있으면 `node tools/local/cluster.mjs f028` → `node --test --test-timeout=600000 tools/local/e2e/f028-leader-swap.e2e.mjs` → `f028-down`. 없으면 미실행으로 적는다.
- `node tools/ci/migration-check.mjs check`는 실제 저장소에서 0(0063·0064 모두 표시가 있다)을 확인했다.
- Docker·kind가 없으면 실패·미실행으로 기록한다. 끝나면 `bash D:/ticketpass-locks/lock.sh drop docker lane-fixtest-ports`.

## 8. 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | ses_d9fde8adaffemc6YVhsbRYRGuL | deepseek-v4.1-flash | 2026-12-10T22:12:00+09:00 | 2026-12-10T22:45:00+09:00 |
| test | ses_d9fcb0066ffeoM37O9RPS9RieC | deepseek-v4.1-flash | 2026-12-10T22:52:00+09:00 | 2026-12-10T23:20:00+09:00 |
| review | ses_d9faee223ffen78nKy09evl7ze | deepseek-v4.1-flash | 2026-12-10T23:20:00+09:00 | 2026-12-10T23:40:00+09:00 |
| impl | ses_d9fa079c0ffelsJLq5Pw8FM0O4 | deepseek-v4.1-flash | 2026-12-10T23:33:00+09:00 | 2026-12-10T23:44:00+09:00 |

- 시험·리뷰·구현·기록은 시작할 때 자기 줄을 더한다. **시험**: §5 시험 파일, **구현**: 검사기 둘, **기록**: R-1006.
- 시험 담당은 f021 커밋이 `develop`에 있는지 확인한 뒤 시작하고, 없으면 멈춰 보고한다(도우미 복제 금지).

## 9. 열차·기록

- **열차**: 다음 열차(4차)가 아니라 **그다음 열차**에 싣는다. f021(`b968ffb54`)이 다음 열차에 들어가 도우미가 생긴 뒤여야 ①이 성립한다. ⑥은 별도 제품 묶음으로 그 뒤에 다룬다.
- **R-1006**: 기록 담당이 `docs/PROGRESS.md` 맨 위에 R-1006 한 줄, `docs/BUILD_ORDER.md`의 F-01-11(IR-01)·F-02-8(RV-04)·F-02-1(admission 포트, ⑥이 ① 흡수) 비고, `docs/lanes/lane6-cleanup.md`의 FIXCIOW ①·RV-04·IR-01을 닫는다. 번호는 기록 시점 최신을 확인한다.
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

시험 담당(2026-12-10T22:52~23:05+09:00, `ses_d9fcb0066ffeoM37O9RPS9RieC`, Windows·Node 24.18.0·Docker 29.8.1)이 실제로 돌린 결과다. Docker 잠금 `docker`(태그 `lane-fixtest-ports`)를 잡고 돌렸다.

| ID | 실제(구현 전) | 명령·근거 |
| --- | --- | --- |
| ⑥ | **빨강**. f022 `17 skipped`, f025 `4 skipped`, f027 `16 skipped`. 셋 다 beforeAll이 `started.controlPort === undefined`로 던진다(현 `start.ts`는 `> 0`만 열고 `controlPort`를 돌려주지 않는다) | `pnpm --filter @peaket/admission-ctrl test:integration test-int/f022…`(14.1초), `test-int/f025…`(10.7초), `test-int/f027…`(17.3초) |
| ⑥ | **typecheck 빨강**: `TS2339 Property 'controlPort' does not exist on type 'StartedService'` 4건(f022 54행·f025 81·188행·f027 242행) | `turbo run typecheck --filter=@peaket/admission-ctrl` |
| ② | **미실행**. `kind` 명령이 없고 `.cache/peaket-tools/kubeconfig-lane-obs-f028`·kubectl context도 없다. `node --check`는 통과. 새 단언이 exec 실패 폴백을 빨강으로 만든다 | `node --check tools/local/e2e/f028-leader-swap.e2e.mjs` |
| ③ | **빨강**. 새 `FIXTI ③`이 첫 변이(Job 문장 `"kms:ScheduleKeyDeletion"` 추가)에서 `RBK-BUCKET 문제가 없다: []`. 둘째 변이(S3 문장 `"kms:DescribeKey"` 삭제)도 같은 이유로 문제 0(첫 변이에서 이미 실패) | `node --test tools/ci/f027t3-iac.test.mjs` → 7 pass/1 fail |
| ④ | **빨강 재현 없음**. 새 `FIXTI ④`는 `dependencies` 정본을 보고, 현재 `services/ops-svc/package.json`은 train3 뒤 `dependencies`·`devDependencies` 둘 다 있어 14/14 통과. 대신 dev-only 옛 모양은 문제 1, `dependencies`만 둔 올바른 모양은 문제 0으로 술어를 고정했다. 옛 ㉰(`devDependencies` 요구)는 `dependencies`만 있는 올바른 트리에서 빨강이었다 | `node --test tools/ci/check-workspace-protocol.test.mjs` → 14 pass |
| ⑤ | **빨강**. 새 `FIXTI ⑤`의 표시 없는 `CREATE UNIQUE INDEX CONCURRENTLY`가 `check` 0(기대 1). 표시 파일은 0, `DROP INDEX CONCURRENTLY`는 1 | `node --test tools/ci/migration-check.test.mjs` → 29 pass/1 fail |

- 초록 확인(제품 `start.ts`를 임시로 `>= 0`·`controlPort` 반환으로 고친 뒤, 커밋 전 원복): f022 **17/17**(13.6초), f025 **4/4**(7.9초, 값 없음 포함), f027 **16/16**(30.1초, 재시작 포함), f021 **26/26**(19.9초, 명시 포트 유지), typecheck 7/7. 원복 뒤 `git diff`에 `src/start.ts`가 없다.
- 초록 확인(⑤): `migration-check.mjs` 79행을 `(?:UNIQUE\s+)?`로 임시 확장한 뒤 `node --test tools/ci/migration-check.test.mjs` **30/30**, `node tools/ci/migration-check.mjs check` **0**. 원복했다.
- 실제 저장소 `node tools/ci/migration-check.mjs check`는 **0**(0063·0064 모두 첫 줄 표시가 있다).
- `node --check`는 네 파일 모두 0. ESLint는 `.mjs` 네 파일 0, `.int.test.ts` 셋은 루트 설정이 시험 파일을 검사하지 않아 "ignored" 경고만 났다(오류 0).

## 11. 리뷰

### 시험 리뷰

- **판정: 시험 고정**(지적 0, 고정 기준 `8e88627a0`). 구현 담당은 시험 파일을 고치지 않고 `tools/ci/iac-check.mjs`·`tools/ci/migration-check.mjs`·`services/admission-ctrl/src/start.ts`를 고친다.
- 본 것: 계획 §1~§11, 시험 커밋 `8e88627a0`의 바뀐 7파일, `docs/architecture.md` §8.6, F-02-8 RV-04, FIX-f027t3-s3-kms IR-01, FIX-train3 §4.4, ADR-0442 결정 5, `src/start.ts`·`src/control/control-server.ts`·`packages/platform/src/grpc-server.ts`, 시험 안티패턴 지침.
- 계획 문서의 §1·§3·§4·§5·§6·§7·§9 문구 변경은 감독 결정(⑥이 ① 흡수)과 실제 시험 결과를 계획에 맞춘 기록이다. 시험 목록·기대값·변이를 줄이지 않았고, 구현 대상도 검사기 둘과 `start.ts` 하나로 그대로다.

다시 돌린 결과(기준 트리 `8e88627a0`, Windows·Node 24.18.0·Docker 29.8.1, Docker 잠금 `docker` 태그 `lane-fixtest-ports`):

| 확인 | 결과 |
| --- | --- |
| ③ `node --test tools/ci/f027t3-iac.test.mjs` | 8개 중 7 통과·1 실패. 새 `FIXTI ③`이 첫 변이(Job `kms:ScheduleKeyDeletion` 추가)에서 `RBK-BUCKET 문제가 없다: []`로 빨강 |
| ④ `node --test tools/ci/check-workspace-protocol.test.mjs` | 14개 모두 통과 |
| ⑤ `node --test tools/ci/migration-check.test.mjs` | 30개 중 29 통과·1 실패. 새 `FIXTI ⑤`의 표시 없는 `CREATE UNIQUE INDEX CONCURRENTLY`가 `check` 0(기대 1) |
| ⑤ 실제 저장소 `node tools/ci/migration-check.mjs check` | 0 |
| ⑥ f022 / f025 / f027 | 17 skipped / 4 skipped / 16 skipped. 셋 다 beforeAll이 `started.controlPort === undefined`로 실패 |
| ⑥ typecheck `--filter=@peaket/admission-ctrl` | `TS2339` 4건(f022 54행·f025 81·188행·f027 242행) |
| f021 | 26개 모두 통과(명시 포트 유지, 시험 파일은 이 묶음에서 바뀌지 않음) |
| ② `node --check tools/local/e2e/f028-leader-swap.e2e.mjs` | 통과. `kind`·kubectl이 없어 e2e는 미실행 |
| 정적 검사 | `node --check` 네 `.mjs` 0, ESLint 네 `.mjs` 0 |

| 보는 점 | 판단 |
| --- | --- |
| ⑥이 `start()`의 실제 포트를 쓰고 도우미를 만들지 않는가 | 그렇다. f022·f025·f027은 제어 포트를 `'0'`, 앱·관리 포트를 `'0'`으로 맡기고 `started.controlPort`로 붙는다. f027은 `startAdmission()`이 시작 뒤 `admissionPort`를 갱신하고 재시작도 다시 0으로 띄워 새 포트를 받는다. `control-client.ts`와 도우미는 그대로다. |
| f025의 값 없음 경우가 포트 0과 구분되는가 | 그렇다. `PEAKET_ADMISSION_CONTROL_GRPC_PORT`를 넣지 않은 두 번째 `start()`가 `controlPort === undefined`인지 단언한다. `start()`는 인자 env만 읽으므로 프로세스 환경의 간섭이 없다. |
| ⑥의 현재 빨강이 제품 공백인가 | 그렇다. 현 `start.ts`는 `controlPort > 0`만 열고 `{close}`만 돌려주므로 세 파일의 beforeAll이 빨강이고 typecheck가 4건 깨진다. 시험 커밋은 제품 파일을 바꾸지 않았다. 초록은 계획대로 구현 몫이며, 임시 패치 증거(17/17·4/4·16/16·f021 26/26·typecheck 7/7)는 `startGrpcServer`가 실제 포트를 돌려주는 계약(`grpc-server.ts` 115~118행)과 맞는다. 이 리뷰는 제품을 고쳐 초록을 다시 만들지 않았다. |
| ②의 단언이 폴백을 빨강으로 만드는가 | 그렇다. `killPath === 'exec'`를 `killedAt` 사용 전에 단언하고 실패 메시지에 `killError`를 싣는다. exec 킬이 실패해 force-0 삭제로 내려가면 이제 초록으로 통과하지 못한다. 클러스터가 없어 실행 대신 `node --check`와 줄 위치·스코프를 정적으로 봤다. |
| ③의 두 변이가 Sid별 동작 이동을 잡는가 | 그렇다. `mutateSection`이 `RunbookJobUsesAuditKey`와 `S3UsesAuditKeyForRunbookAnchor` 뒤쪽만 잘라 각각 `kms:ScheduleKeyDeletion` 추가·`kms:DescribeKey` 삭제를 만들고 둘 다 `RBK-BUCKET`을 요구한다. 현 검사기는 동작 포함 여부만 보므로 첫 변이에서 빨강이고, Sid별 정확 집합을 구현하면 둘 다 잡힌다. |
| ④의 술어가 `dependencies` 정본과 dev-only를 가르는가 | 그렇다. `dependencies['@peaket/onsale-window']`가 `workspace:*`가 아니면 문제, `devDependencies`에 있으면 `workspace:*`만 허용한다. 실제 선언은 0, `dependencies`만 둔 올바른 모양은 0, dev-only 옛 모양은 1, `^1.0.0`은 1이다. 현재 `ops-svc/package.json`의 중복 `devDependencies` 줄은 계획 §2·감독에게 4대로 이 묶음에서 지우지 않았다. |
| ⑤의 표시 없는 UNIQUE 동시 색인을 잡는가 | 그렇다. 표시 없음 → `check` 1, 첫 줄 표시 → 0, `DROP INDEX CONCURRENTLY` → 1을 요구한다. 현 검사기는 UNIQUE 갈래를 놓쳐 29/30 빨강이고, 실제 저장소 `check`는 0이다. 표시 파일 경우는 현 검사기에서도 0이라 지금은 통과하지만, 표시 없음 경우가 빨강이라 회귀 가드로 선다. |
| 안티패턴·범위 | 바뀐 시험에 `skip`·`only`·`retry`·고정 대기·`as any`·`as unknown as`가 없다. f027의 `setTimeout` 폴링은 기존 `untilLeader`이고, e2e의 `sleep`은 기존 import다. 시험 파일과 계획만 바뀌었고 제품·검사기·`package.json`·잠금 파일 변경은 없다. 시험 이름에 `FIXTI` ID가 붙었고 계획 §10의 실패 수·까닭과 다시 돌린 결과가 같다. |

- 지적: 없음(RV 0건). 구현 담당은 고정된 시험을 고치지 않고 검사기 둘과 `start.ts`의 포트 0·`controlPort` 반환을 구현한다. 구현 뒤 ③⑤가 8/8·30/30이 되고 ⑥과 typecheck가 초록인지 확인한다.

## 시험 결과

구현 담당(`ses_d9fa079c0ffelsJLq5Pw8FM0O4`, 2026-12-10T23:33~23:44+09:00, Windows·Node 24.18.0·Docker 29.8.1)이 고정 시험 `8e88627a0` 위에서 계획 §4.3·§4.5·§4.6의 제품·검사기 세 파일만 고쳤다. 시험 파일은 고치지 않았다.

- 바꾼 곳: `services/admission-ctrl/src/start.ts`(제어 포트 `>= 0`·실제 `controlPort` 반환), `tools/ci/iac-check.mjs`(감사 키 정책 Sid별 정확 집합), `tools/ci/migration-check.mjs`(`CREATE UNIQUE INDEX CONCURRENTLY` 인식). `git diff --stat`은 3파일 **68줄 더하기·11줄 빼기**뿐이고 시험·계약·생성물·다른 문서는 바뀌지 않았다.
- `node --test tools/ci/f027t3-iac.test.mjs` → **8 통과**(8). 새 `FIXTI ③`의 두 변이(Job `kms:ScheduleKeyDeletion` 추가·S3 `kms:DescribeKey` 삭제)가 모두 `RBK-BUCKET`으로 잡힌다.
- `node --test tools/ci/check-workspace-protocol.test.mjs` → **14 통과**(14).
- `node --test tools/ci/migration-check.test.mjs` → **30 통과**(30, `FIXTI ⑤` 포함). `node tools/ci/migration-check.mjs check` → **0**.
- admission 통합(Docker 잠금 `docker-2`, 태그 `lane-fixtest-ports`): f022 **17/17**, f025 **4/4**, f027 **16/16**(CLI·`direct()`·재시작 포함), f021 **26/26**(명시 포트 유지). 전체 `test:integration`은 **9파일 176/176**(116.5초)이다. 계획의 175에 `FIXTI ⑥`의 값 없음 시험 하나가 늘어 176이다.
- `corepack pnpm exec turbo run typecheck --filter=@peaket/admission-ctrl` → **7 통과**(7), `--filter=@peaket/admission-ctrl --filter=@peaket/queue-svc` → **8 통과**(8).
- ② `node --check tools/local/e2e/f028-leader-swap.e2e.mjs` → 통과. `kind`·kubectl·클러스터가 없어 e2e는 **미실행**이다(계획 §4.2·§7). 새 `killPath === 'exec'` 단언은 그대로다.
- `node --check tools/ci/iac-check.mjs`·`tools/ci/migration-check.mjs` → 통과. `corepack pnpm lint` → **통과**(끝 코드 0). `python -X utf8 tools/doc-check/check_all.py` → **오류 0, 경고 26**(모두 이번 변경 밖의 기존 경고).
- `node tools/ci/roles-check.mjs --base 44256cd33 --head HEAD` → 구현 커밋 뒤 **남은 역할은 기록(R-1006) 하나**다.

## 감독에게

1. **포트 0(⑥) vs 도우미(①)** — 감독이 ⑥ 먼저·① 흡수로 결정했다. 플랫폼은 이미 포트 0과 실제 포트 반환을 지원하므로 `start.ts`의 `> 0`과 반환 값만 고치면 경쟁이 **완전히** 사라진다. 이 묶음은 ①의 도우미를 만들지 않고 ⑥의 시험 쪽만 쓴다.
2. **f022/f025/f027 범위**: 셋 다 같은 패턴이라 한 묶음에 넣기를 추천한다. f027은 CLI 주소·재시작에도 포트를 쓰므로 변수를 유지한다. 일부만 원하면 f027을 우선한다.
3. **등급·종류**: ③⑤가 검사기 코드를 바꿔 `Batch-Kind: test-only`를 쓸 수 없다(roles-check가 시험 파일로 보지 않는다). 등급 B 일반 코드 묶음으로 계획 → 시험 → 시험 리뷰 → 구현 → 기록. ①·②·④만 `test-only`, ③⑤를 `fix(tools)`로 나누는 안도 가능하다.
4. **FIXCIOW ④ 잔여 중복**: 시험만 `dependencies` 정본으로 바꾸면 `ops-svc/package.json`의 `devDependencies` 줄이 남는다. 지우면 잠금 파일 갱신이 필요해 여기서는 두고, 별도 정리를 원하면 알려 달라.
5. **migration-check 확대 파급**: UNIQUE까지 잡으면 표시 없는 옛 파일이 새로 걸릴 수 있다. 실제 저장소 `check` 0을 확인하고, 걸리면 그 파일은 별도 고침으로 넘긴다.

## 기록

- **R-1006**(2026-12-10, 기록 담당): `FIXTI ⑥`의 제품 `start.ts`(제어 포트 `>= 0`·실제 `controlPort` 반환)와 검사기 둘(`iac-check` Sid 정확 집합, `migration-check` UNIQUE 동시 색인), 고정 시험 셋(`f028` e2e `killPath`, `FIXCIOW ①` `dependencies`, `FIXTI ③`·⑤)을 PROGRESS 진행 로그 맨 위 R-1006으로 기록했다. 오래된 R-998·R-997 줄은 `docs/progress-archive.md` 끝으로 옮겼다(PROGRESS 38,664바이트, 40,960 이하). BUILD_ORDER는 F-02-1(포트 0·`controlPort` 반환), F-01-11(IR-01 iac-check Sid), F-02-8(RV-04 `killPath='exec'`) 비고만 더했고 상태(`완료`·`일부 완료`·`완료`)와 출시 범위는 그대로다. lane2 정리 목록에 f022/f025/f027 포트 0과 migration-check 정규식을, lane6 정리 목록에 RV-04·IR-01·FIXCIOW ① 닫힘과 FIXCIOW ④·kind e2e 후속을 적었다. `records.mjs`로 `docs/review/consistency-review.md` R 행과 `docs/00-summary.md` §4 줄을 만들었다.
- **확인**: `FIXTI ⑥` f022 **17/17**·f025 **4/4**(값 없음 포함)·f027 **16/16**(재시작 포함), f021 **26/26**, admission 통합 **176/176**; `FIXTI ③` 8/8, `FIXTI ④` 14/14, `FIXTI ⑤` 30/30·실제 저장소 `check` 0; `FIXTI ②`는 `node --check`만(미실행). typecheck·lint·doc-check·`ledger --check`·`release-scope --check`·`records --check`·`roles-check --base 44256cd33 --head HEAD` 통과.
- **후속**: `FIXTI ②`의 kind e2e는 클러스터가 없어 여전히 미실행이고, RV-04 단언은 kind에서 한 번 돌려 봐야 한다. `FIXCIOW ④`(ops-svc `devDependencies` 중복 줄 정리)는 잠금 파일 갱신이 필요해 별도 고침으로 남긴다. 전체 purchase·kind CI는 최종 게이트다.
