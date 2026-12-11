# 작업 계획: FIX-train-a-ci — Kyverno·kind 복구·시간 한도 기대를 맞춘다

- **묶음**: FIX-train-a-ci(B등급 CI 고침). 다음다음 열차 train A CI `48685162643`(`6c01af19b`)이 `tools-check / tools`의 시험 셋에서 멈췄다. 코드·정책·워크플로는 F-02-8이 의도한 값으로 두고, 낡은 시험 기대와 빠진 복구 절차를 맞춘다.
- **바탕**: `D:/ticketpass/.claude/worktrees/lane-fix-train-a`, 가지 `fix/train-a-ci`, 기준 `origin/develop` `6c01af19b`(2026-12-11T09:47+09:00).
- **정본**: `docs/architecture.md` §8.6, `docs/devops.md` §3.1(`ci-kind.yml` 행), `docs/review/plans/F-02-8-kyverno.md` §4.1·§4.3·§5, `docs/runbooks/F-09-8-kind-nightly-recovery.md`, `.github/workflows/ci-kind.yml`, `deploy/policies/kyverno/policy-values.yaml`.
- **말 풀이**: 'train'은 여러 기능 묶음을 한 번에 올려 CI를 한 번만 돌리는 열차다. 'tools-check'는 `tools/ci`·`tools/local` 시험을 도는 CI 잡이다. 'matchCondition'은 Kyverno 정책이 요청을 볼지 정하는 조건이고, 'f028'은 admission-ctrl 리더 교체를 실제 kind 클러스터에서 재는 무대다.

## 1. 목표

1. train A CI에서 빨간 시험 셋(`F027T3 ⑤`, `INF-010 ①`, `V-T56 ⑤ S4`)을 초록으로 만든다.
2. F-02-8의 의도된 변경(리더 표시 정책은 `queue` 전용, kind 잡 115분, f028 단계)은 그대로 두고, 그것을 따르지 못한 시험 기대와 복구 절차만 고친다.
3. 고친 뒤 A-list 열차 `train/local-2026-12-11`(`acf096dfc`)을 이 고침 머리 위로 다시 쌓아 **한 번의 푸시·CI**로 함께 확인하고, 기록 **R-1017**을 남긴다.

## 2. 비목표

- `deploy/policies/kyverno/*`·`tools/ci/kyverno-policies.mjs`·`.github/workflows/ci-kind.yml`을 고치지 않는다. 셋 다 F-02-8의 정본 값과 맞다(§3).
- `node / node`의 analytics-ingest 시간 초과(F-04-3)는 이 고침에 넣지 않는다. 같은 CI에서 rerun은 통과했고 흔들림이다(§3, 감독에게 4).
- A-list 묶음(F-07-16 R-1015, F-06-1 R-1016, F-01-11 R-1014)의 코드·시험을 고치지 않는다. 다시 쌓기만 한다.
- 날짜가 박힌 옛 기록의 90분 서술(`docs/review/plans/FIX-k5-pagehide-2026-12-09.md`, `docs/lanes/owner-decisions-2026-12-10.md:112`, `docs/lanes/lane6-cleanup.md:156` 등)은 그대로 둔다. 그때의 사실이다.
- 이 역할은 계획 파일 하나만 커밋한다. 합치기·푸시는 하지 않는다.

## 3. 근거와 기준선

CI `48685162643`(`6c01af19b`, 2026-12-11)의 `tools-check` 실패는 셋이다. 같은 실행의 `node / node`는 analytics-ingest 시간 초과로 한 번 빨강이었으나 rerun에서 통과했고, `ci-summary`는 tools-check 때문에 실패했다. 측정 확인 예외 둘은 CI 판정에 영향을 주지 않았다. 아래 셋은 이 작업 폴더에서 같은 명령으로 다시 재현했다(Windows·Node 24.18.0).

| # | 명령 | 기준선 | 실패 지점 |
| --- | --- | --- | --- |
| 1 | `node --test tools/ci/f027t3-runbook-job.test.mjs` | 7 중 **6 통과·1 실패** | `:346` `demo/peaket-leader-pod-mark: 네임스페이스 목록에 ops-breakglass가 없다` |
| 2 | `node --test tools/local/kind-recovery.test.mjs` | 5 중 **4 통과·1 실패** | `:43` `복구 절차에 tools/local/e2e/f028-leader-swap.e2e.mjs가 없다` |
| 3 | `node --test tools/local/observability.test.mjs` | 13 중 **12 통과·1 실패** | `:327` `115 !== 90`(`kind 잡 시간 한도는 90분이다`) |

### 3.1 ①은 정책이 아니라 시험의 가정이 낡았다

- `deploy/policies/kyverno/policy-values.yaml:17`의 `namespaces`에 `ops-breakglass`가 **있다**. 생성 정책 다섯 중 네 개(`peaket-image-admission`·`peaket-registry-allowlist`·`peaket-pod-baseline`·`peaket-hotpath-placement`)는 첫 조건 이름이 `peaket-service-namespace`이고 식에 `'ops-breakglass'`가 있다.
- 다섯째 `peaket-leader-pod-mark`(F-02-8)는 계획 §4.1대로 `queue`의 `admission-ctrl` 서비스 계정만 보는 정책이라 **네임스페이스 목록이 없다**. 첫 조건은 `peaket-leader-pod-mark-service-account`, 둘째가 `peaket-leader-pod-mark-namespace`(`object.metadata.namespace == 'queue'`)다.
- `F027T3 ⑤`는 `doc.spec.matchConditions[0].expression`이 `'ops-breakglass'`를 담는다고 가정한다. 다섯째 정책이 생기기 전에 쓴 가정이라 지금 틀렸다. **정책에 `ops-breakglass`를 더하면 안 된다**(리더 표시 정책의 범위가 `queue` 밖으로 넓어진다). 시험을 조건 이름으로 찾게 고친다.

### 3.2 ②는 복구 절차가 ci-kind의 마지막 f028 단계를 빠뜨렸다

- `ci-kind.yml:171-180`은 Kyverno e2e 뒤 메인 클러스터를 내리고 `lane-obs-f028`에서 `cluster.mjs f028` → `f028-leader-swap.e2e.mjs`를 돈다(단계 `timeout-minutes: 30`, 잡 `:24` 115분).
- `tools/local/kind-recovery.test.mjs` `INF-010 ①`은 `ci-kind.yml`의 모든 e2e 파일과 `cluster.mjs <하위 명령>`이 복구 절차에 있는지 본다. 절차 문서에는 f028 단계가 없다.
- 같은 시험 `INF-010 ②`는 모든 펜스 코드의 `cluster.mjs` 명령에 `PEAKET_CLUSTER=freeze-f098`이 붙었는지 본다. f028은 전용 클러스터 `lane-obs-f028`을 쓰므로 이 규칙도 함께 넓혀야 한다. 기본 이름 `peaket`을 만지지 않는다는 취지는 유지한다.

### 3.3 ③은 F-02-8이 의도적으로 올린 115분을 시험이 따라오지 않았다

- `ci-kind.yml:24`는 `timeout-minutes: 115`, f028 단계는 `:175` 30분이다. F-02-8 계획 §4.3과 `docs/devops.md:189`가 115분을 정본으로 적는다.
- `tools/local/observability.test.mjs:323-327`은 "K5(브라우저)와 잡 시간 한도는 그대로다(D-3)"며 90을 단언한다. F-01-12 때의 기대가 F-02-8 뒤에 낡았다.
- `docs/runbooks/F-09-8-kind-nightly-recovery.md:175`의 "주 1회 kind(약 90분 상한)"도 현재 값과 다르다. 같은 문서를 고치는 김에 115로 맞춘다.

## 4. 고침

### 4.1 `FIXA ①` — `F027T3 ⑤`를 조건 이름으로 찾는다

- 파일: `tools/ci/f027t3-runbook-job.test.mjs`(시험 담당만 고친다).
- `:341-348`의 정책 loop를 바꾼다. 정책마다 `matchConditions`에서 이름이 `peaket-service-namespace`인 조건을 찾고, `peaket-leader-pod-mark`만 예외로 둔다.

```js
const conditions = doc.spec?.matchConditions ?? [];
const name = doc.metadata?.name;
if (name === 'peaket-leader-pod-mark') {
  // F-02-8: queue의 admission-ctrl SA만 보는 정책이라 네임스페이스 목록이 없다.
  assert.ok(conditions.some((c) => (c.expression ?? '').includes("object.metadata.namespace == 'queue'")), `${envName}/${name}: queue 네임스페이스 조건이 없다`);
  continue;
}
const namespace = conditions.find((c) => c.name === 'peaket-service-namespace');
assert.ok(namespace, `${envName}/${name}: peaket-service-namespace 조건이 없다`);
assert.ok(namespace.expression.includes("'ops-breakglass'"), `${envName}/${name}: 네임스페이스 목록에 ops-breakglass가 없다`);
```

- 시험 제목도 "Kyverno의 서비스 네임스페이스 정책에 ops-breakglass가 있고, 리더 표시 정책은 queue 전용이다"로 고친다.
- `policy-values.yaml`의 `namespaces.includes('ops-breakglass')`(`:340`)는 그대로 둔다.

### 4.2 `FIXA ②` — 복구 절차에 f028 단계를 넣고, 시험이 두 클러스터 이름을 받게 한다

**구현(문서)**: `docs/runbooks/F-09-8-kind-nightly-recovery.md`.

- §6 '정리'의 기존 `freeze-f098` `down` 블록 **뒤**에 f028 블록을 더한다. 메인 클러스터를 내린 뒤라야 f028 무대를 세울 자리가 난다(ci-kind와 같은 차례). `f028`은 `freeze-f098`이 아니라 전용 클러스터를 쓴다.

```bash
# F-02-8(ci-kind 마지막 단계): 메인 클러스터를 내린 뒤 f028 전용 클러스터에서 리더 교체를 잰다
PEAKET_CLUSTER=lane-obs-f028 node tools/local/cluster.mjs f028
node --test --test-timeout=600000 tools/local/e2e/f028-leader-swap.e2e.mjs
PEAKET_CLUSTER=lane-obs-f028 node tools/local/cluster.mjs down
```

- 바로 아래 설명에 "f028은 게이트웨이 포트 `18741`부터 쓰는 전용 클러스터이고, `down`은 `lane-obs-f028`만 지운다. `freeze-f098`·기본 `peaket`·다른 갈래 클러스터는 건드리지 않는다"를 덧붙인다.
- §7 '한계' `:175`의 "주 1회 kind(약 90분 상한)"을 "약 115분 상한"으로 고친다(F-02-8 f028 단계 30분 포함).

**시험**: `tools/local/kind-recovery.test.mjs`(시험 담당만 고친다).

- `INF-010 ①`은 `ci-kind.yml`에서 명령을 뽑는 그대로 둔다. 절차 문서에 f028 명령이 들어오면 통과한다.
- `INF-010 ②` `:64-67`의 클러스터 이름 규칙을 둘로 넓힌다. 기본 이름 금지는 유지하고, f028 줄은 반드시 `lane-obs-f028`을 쓴다.

```js
assert.match(line, /PEAKET_CLUSTER=(freeze-f098|lane-obs-f028)/, `클러스터 이름이 없는 명령: ${line.trim()}`);
if (/cluster\.mjs\s+f028\b/.test(line)) {
  assert.ok(line.includes('PEAKET_CLUSTER=lane-obs-f028'), `f028 단계는 전용 클러스터를 써야 한다: ${line.trim()}`);
}
```

- 주석도 "F-02-8의 f028은 전용 클러스터를 쓰고, 그 밖의 클러스터 명령은 freeze-f098을 쓴다"로 고친다.

### 4.3 `FIXA ③` — kind 잡 한도를 115로 맞춘다

- 파일: `tools/local/observability.test.mjs`(시험 담당만 고친다).
- `:323` 주석을 "K5(브라우저)는 그대로이고, 잡 시간 한도는 F-02-8 f028 단계로 115분이다"로 고친다.
- `:327`을 `assert.equal(job['timeout-minutes'], 115, 'kind 잡 시간 한도는 115분이다(F-02-8 f028 단계)');`로 고친다. `telemetry-browser.e2e.mjs`가 없다는 단언은 그대로다.
- `docs/devops.md:189`는 이미 115라 고치지 않는다. 옛 기록의 90분 서술도 고치지 않는다(§2).

### 4.4 바꿀 파일과 담당

| 담당 | 파일 | 내용 |
| --- | --- | --- |
| plan | `docs/review/plans/FIX-train-a-ci.md` | 이 계획만 |
| test | `tools/ci/f027t3-runbook-job.test.mjs` | 4.1 |
| test | `tools/local/kind-recovery.test.mjs` | 4.2의 시험 |
| test | `tools/local/observability.test.mjs` | 4.3 |
| review | 같은 계획 파일 `### 시험 리뷰` | B등급 시험 리뷰(구현 리뷰 없음) |
| impl | `docs/runbooks/F-09-8-kind-nightly-recovery.md` | 4.2의 문서·4.3의 115 |
| record | `docs/PROGRESS.md` 등 | R-1017(§8.2) |

- **[시험 파일] 규칙**: 구현 담당은 위 시험 파일 셋을 고치지 않는다. 시험이 정본과 어긋나 보이면 `## 시험 이의`에 적고 그 항목을 멈춘다.
- 정책·생성기·워크플로·서비스 코드는 아무도 고치지 않는다.

## 5. 시험 계획(FIXA ①~③)

| ID | 시험·명령 | 무엇을 보나 |
| --- | --- | --- |
| `FIXA ①` | `node --test tools/ci/f027t3-runbook-job.test.mjs` | 다섯 정책 중 네 개의 `peaket-service-namespace`에 `ops-breakglass`가 있고, `peaket-leader-pod-mark`는 `queue` 전용 조건을 가진다. 렌더·보안 문맥 단언은 그대로 |
| `FIXA ②` | `node --test tools/local/kind-recovery.test.mjs` | 복구 절차가 ci-kind의 모든 e2e·클러스터 명령을 담고, 모든 클러스터 명령에 이름이 붙으며, f028은 `lane-obs-f028`을 쓴다 |
| `FIXA ③` | `node --test tools/local/observability.test.mjs` | CI kind 잡 한도가 115분이고 K5 브라우저 단계는 없다 |

- `skip`·`only`·`retry`·고정 대기·`as any`·`as unknown as`를 더하지 않는다.
- `FIXA ②`는 시험만 고친 뒤에도 **빨강이어야 한다**(런북에 f028 단계가 아직 없다). 구현이 문서를 넣은 뒤 초록이 된다. 이 red→green이 시험/구현 분담의 증거다.
- `FIXA ①`·`FIXA ③`은 시험 커밋에서 초록이 된다. 기준선의 빨강은 §6에 적는다.

## 6. 실패 확인

기준선은 2026-12-11 이 작업 폴더에서 잰 값이다. 시험·구현 담당이 자기 커밋 뒤의 결과를 이 표에 더한다.

| ID | 기준선(`6c01af19b`) | 시험 커밋 뒤 | 구현 커밋 뒤 |
| --- | --- | --- | --- |
| `FIXA ①` | 7 중 6/1(`:346`) | **7/7**(조건 이름으로 찾게 고침) | 7/7 |
| `FIXA ②` | 5 중 4/1(`:43`) | **4/5**(INF-010 ① `:43` `복구 절차에 tools/local/e2e/f028-leader-swap.e2e.mjs가 없다`, 새 이름 규칙은 통과) | 5/5(런북 f028·115) |
| `FIXA ③` | 13 중 12/1(`:327`, 115≠90) | **13/13**(115) | 13/13 |

- 위 '시험 커밋 뒤'는 2026-12-11T11:56+09:00 이 작업 폴더(Windows·Node 24)에서 `node --test --test-reporter=tap`로 잰 값이다. ②의 빨강 하나는 시험이 느슨해진 것이 아니라 런북에 f028 단계가 아직 없기 때문이며, 구현 담당이 문서를 넣으면 초록이 된다. `skip`·`only`·`retry`·고정 대기는 쓰지 않았다.
- 시험 리뷰가 2026-12-11T12:00+09:00 같은 명령으로 다시 잰 값도 **① 7/7·② 4/5(`:43`)·③ 13/13**으로 같다. 표의 수치는 고칠 것이 없다.

- 이 PC의 넓은 `node --test "tools/local/*.test.mjs"`는 370 중 355 통과·8 실패였고, 8개 중 6개는 `openssl`이 PATH에 없음(4)과 identity-svc dist 미빌드(2)라는 환경 실패다. tools-check의 빨강은 위 셋뿐이다.
- `FIXA ②`의 기준선은 `ci-kind.yml`이 f028을 부르는데 복구 절차가 못 따라간 상태다. 시험을 느슨하게 푼 것이 아니라, 두 클러스터 이름을 정확히 구분하는 쪽으로 넓혔다.

## 시험 결과

구현 담당(2026-12-11, `ses_d9cf23b93ffe0WpcQIzmkgpJic`, deepseek-v4.1-flash)이 시험 고정 `00839439c` 위에서 런북만 고쳤다. 시험 파일 셋과 정책·워크플로·서비스 코드는 고치지 않았다.

| 게이트 | 결과 | 비고 |
| --- | --- | --- |
| `node --test --test-reporter=tap tools/ci/f027t3-runbook-job.test.mjs` | **7/7**(통과 7·실패 0·건너뜀 0) | `F027T3 ⑤`가 조건 이름 `peaket-service-namespace`와 queue 전용 `peaket-leader-pod-mark`를 본다 |
| `node --test --test-reporter=tap tools/local/kind-recovery.test.mjs` | **5/5**(통과 5·실패 0·건너뜀 0) | `INF-010 ①`이 런북의 f028 단계를, `②`가 `lane-obs-f028`을 확인 |
| `node --test --test-reporter=tap tools/local/observability.test.mjs` | **13/13**(통과 13·실패 0·건너뜀 0) | `V-T56 ⑤`가 kind 잡 115분을 확인 |
| `python -I -X utf8 tools/doc-check/check_all.py` | 오류 0 | 경고는 기존 것 |
| `node tools/ci/roles-check.mjs --base origin/develop --head HEAD` | 통과(B: plan·test·review·impl, 구현 리뷰 없음) | |

- **넣은 것**: `docs/runbooks/F-09-8-kind-nightly-recovery.md` §6 정리에 f028 블록(`PEAKET_CLUSTER=lane-obs-f028 node tools/local/cluster.mjs f028` → `f028-leader-swap.e2e.mjs` → 같은 이름의 `down`)과 전용 클러스터(`18741`~, `freeze-f098`·기본 `peaket` 불변) 설명, §7의 kind 상한 90→115분(F-02-8 f028 단계 30분 포함).
- **red→green**: 구현 전 트리(`00839439c`)에서 ① 7/7·② 4/5(`:43` `복구 절차에 tools/local/e2e/f028-leader-swap.e2e.mjs가 없다`)·③ 13/13이었고, 런북을 고친 뒤 ②가 **5/5**가 됐다. 시험은 느슨해지지 않았다.
- **손대지 않은 것**: 시험 파일 셋, `deploy/policies/kyverno/*`, `.github/workflows/ci-kind.yml`, 서비스 코드. A-list 다시 쌓기와 R-1017은 감독 몫이다.

## 7. 게이트

저장소 뿌리에서 실행한다. Windows PowerShell에서는 `pnpm` 대신 `corepack pnpm`을 쓴다.

```powershell
# 1. CI가 멈춘 셋
node --test tools/ci/f027t3-runbook-job.test.mjs
node --test tools/local/kind-recovery.test.mjs
node --test tools/local/observability.test.mjs

# 2. 넓은 회귀(CI tools-check와 같은 명령). CI가 정본이고, 로컬은 무거우면 1번과 아래 정적 회귀만 돈다
node --test "tools/ci/*.test.mjs"
node --test "tools/local/*.test.mjs"   # CI는 앞서 identity-svc를 build한다(tools-check.yml:45)

# 3. F-02-8 회귀(정책·워크플로는 바꾸지 않는다)
node --test "deploy/policies/test/*.test.mjs"
node tools/ci/kyverno-policies.mjs --check
node --test tools/ci/check-workflows.test.mjs tools/ci/f09-8-t3.test.mjs

# 4. 문서·기록·역할
python -X utf8 tools/doc-check/check_all.py
node tools/ci/records.mjs --check
node tools/ci/release-scope.mjs --check
node tools/ci/roles-check.mjs --base 6c01af19b --head HEAD
corepack pnpm lint
```

- 기대: 1번 **7/7·5/5·13/13**, 정책 20/20, `kyverno-policies --check` 0, workflows **68 통과·1 skip**, f09 **11/11**, doc-check 오류 0(경고 23, 기존), `records --check`·`release-scope --check` 0, roles-check 통과(계획만일 때는 test·review·impl이 없다고 실패하는 것이 정상).
- `roles-check`는 `--base 6c01af19b`로 이 묶음의 커밋만 본다. A-list를 다시 쌓은 뒤에는 `--base 6c01af19b --head <결합 머리>`로 네 묶음을 함께 본다.
- kind f028 e2e는 이 고침이 바꾸지 않는다. 결합 열차 CI에서 kind 잡이 돌면 f028 단계 4/4와 잡 시간을 기록한다(아직 첫 115분 실행 전이다).

## 8. 열차·기록

### 8.1 결합 A-list 열차

- A-list 열차 `train/local-2026-12-11` `acf096dfc`(2026-12-11T11:11+09:00)는 `6c01af19b` 위에 세 묶음을 얹은 것이다: **F-07-16-apply-check(R-1015)**, **F-06-1-D4(R-1016)**, **F-01-11-kindfix(R-1014)**.
- 이 고침의 역할 커밋(계획 → 시험 → 시험 리뷰 → 구현)을 마친 뒤 A-list를 고침 머리 위로 다시 쌓는다. `git rebase --onto <고침 머리> 6c01af19b train/local-2026-12-11` 또는 같은 범위의 체리픽. A-list가 다른 작업 폴더에 체크아웃되어 있으면 그 폴더에서 다시 쌓거나, 이 폴더에서 체리픽한다. A-list는 아직 원격에 올리지 않은 로컬 열차라 다시 쌓아도 남의 커밋을 바꾸지 않는다.
- 파일이 겹치지 않아 충돌은 예상하지 않는다. 이 고침은 계획 파일·시험 셋·런북만 바꾸고, A-list는 서비스 코드·e2e·기록을 바꾼다. 겹치면 A-list 기록 줄을 살리고 이 고침 줄을 뒤에 둔다.
- **R-1017은 다시 쌓은 뒤 결합 머리에서 쓴다.** `node tools/ci/records.mjs --next-r`로 1017을 확인하고(A-list의 R-1014~R-1016이 이미 있으므로), 기록 커밋을 결합 머리에 얹은 다음 **한 번 푸시해 CI 한 번**으로 고침과 A-list를 함께 확인한다. 기록을 먼저 쓰고 다시 쌓으면 `docs/PROGRESS.md`·`docs/progress-archive.md`에서 충돌한다.

### 8.2 기록 R-1017

- `docs/PROGRESS.md` 맨 위 진행 로그에 R-1017. 현재 39,883바이트(A-list 머리)라 R-1017을 더하면 40,960을 넘을 수 있다. 넘으면 가장 오래된 진행 로그 줄을 `docs/progress-archive.md` 끝 절로 옮겨 40,960 이하로 맞춘다.
- `docs/BUILD_ORDER.md` F-02-8 행 비고에 "train A CI의 tools-check 셋을 시험 기대·복구 절차로 닫음, 정책·워크플로 불변"을, F-09-8 행 비고에 "복구 절차에 f028 단계·115분 반영"을 더한다. 행 상태(`완료`·`일부 완료`)는 바꾸지 않는다.
- `docs/lanes/lane6-cleanup.md`(F-02-8)·`docs/lanes/lane1-cleanup.md`(F-09-8)에 닫힘과 남은 것(첫 115분 CI 실행)을 적는다.
- `node tools/ci/records.mjs`로 `docs/review/consistency-review.md` R 표와 `docs/00-summary.md` §4 줄을 만든다. `--check` 셋(`records`·`release-scope`·`ledger`)을 돌린다.
- R-1017은 결합 열차 CI 첫 실행 전에 쓸 수 있다. R-1009처럼 "남은 것: 결합 열차 CI 첫 실행"을 적고, CI가 초록이면 그 사실은 다음 기록(또는 감독 보고)에 남긴다.

### 8.3 계획 커밋

```
docs(plan): FIX-train-a-ci — Kyverno·kind 복구·시간 한도 기대를 맞춘다 (F-02-8, INF-010)

Role: plan
Agent-Session: ses_d9d080392ffeZ64sEbYnJvonGJ
Agent-Model: deepseek-v4.1-flash
Batch: FIX-train-a-ci
```

- 이 커밋은 이 파일 하나만 담는다. `Batch-Grade`는 B라 달지 않는다.

## 리뷰

### 시험 리뷰

- **판정: 통과(시험 동결).** 계획 §4.1~4.3, 시험 커밋 `7e04d977d`의 diff, 생성 정책·`ci-kind.yml`·복구 절차를 다시 읽고 셋을 다시 돌렸다. 시험은 약해지지 않았고, 구현은 런북(`docs/runbooks/F-09-8-kind-nightly-recovery.md`)만 고치면 된다.
- **① 조건 이름 선택:** `F027T3 ⑤`는 각 정책의 `matchConditions`에서 이름이 `peaket-service-namespace`인 조건을 찾고, `peaket-leader-pod-mark`만 `object.metadata.namespace == 'queue'`를 확인한다. 생성 정책 `envs/{demo,staging,prod}/policies.yaml`을 직접 대조해 네 정책의 조건 이름과 `'ops-breakglass'`, 다섯째 정책의 `queue` 조건을 확인했다. `deploy/`·`.github/` diff는 0이라 정책을 넓히지 않았다. 이전의 `matchConditions[0]` 가정보다 정확하다.
- **② 클러스터 이름:** `INF-010 ②`는 모든 `cluster.mjs` 줄에 `PEAKET_CLUSTER=(freeze-f098|lane-obs-f028)`을 요구하고, f028 줄은 `lane-obs-f028`을 강제한다. 이름 없는 기본 `peaket`은 여전히 막힌다. 계획 §4.2의 스니펫대로 `lane-obs-f028`이 f028 밖 줄에도 형식상 허용되는 여지는 있으나, 실제 런북에는 그런 줄이 없고 계획이 요구한 두 규칙(기본 이름 금지·f028 전용 이름)은 그대로다. 비차단 관찰로 남긴다.
- **③ 115:** `ci-kind.yml:24`의 `timeout-minutes: 115`와 f028 단계 30분(`:175`), F-02-8 계획 §4.3, `docs/devops.md:189`를 대조했다. 시험 기대 115는 정본에서 온 값이다.
- **금지 패턴:** 세 시험의 diff에 `skip`·`only`·`retry`·고정 대기·`as any`·`as unknown as`를 더하지 않았다(기존 `INF-010 ①`의 `skip: !YAML`은 설치 전 안내일 뿐, 이번 diff 밖이다).
- **재실행(2026-12-11T12:00+09:00, Windows·Node 24.18.0, `node --test --test-reporter=tap`):**
  - `F027T3 ⑤`: **7/7**(통과 7·실패 0·건너뜀 0)
  - `INF-010 ①~③`·`INF-040 ①~②`: **4/5**. 빨강 하나는 `kind-recovery.test.mjs:43` `복구 절차에 tools/local/e2e/f028-leader-swap.e2e.mjs가 없다`이며, 시험이 느슨해서가 아니라 런북에 f028 단계가 아직 없기 때문이다. `INF-010 ②`는 통과한다.
  - `V-T56 ⑤`: **13/13**(통과 13·실패 0·건너뜀 0)
- **범위 밖(기록됨):** `observability.test.mjs:332`의 재귀 `node --test`는 Node 24가 건너뛰어 실제 교차 확인이 돌지 않는 기존 구멍이다. 이번 묶음은 90→115만 바꾸고, `INF-010 ①`을 게이트에서 직접 돌려 f028 누락을 잡으므로 커버리지는 비지 않는다. 재귀 호출 제거는 별도 고침으로 미룬다(`## 시험 이의`).
- **구현 담당에게:** 시험 셋은 동결한다. 런북 §6에 f028 블록(계획 §4.2)을, §7의 "약 90분 상한"을 "약 115분 상한"으로 고치면 `INF-010 ①`이 초록이 된다. 정책·워크플로·시험 파일은 고치지 않는다.

## 시험 이의

- **없음(계획 §4.1~4.3 그대로).** ①은 정책을 넓히지 않고 조건 이름 `peaket-service-namespace`로 찾으며, `peaket-leader-pod-mark`만 `queue` 전용 조건(`object.metadata.namespace == 'queue'`)을 확인한다. ②는 `freeze-f098`·`lane-obs-f028` 둘만 받고 f028 줄은 `lane-obs-f028`을 강제하며, 기본 `peaket`은 이름이 없어 막힌다. ③은 115를 `ci-kind.yml:24`와 F-02-8 §4.3에서 가져왔다.
- **확인(고치지 않음, 다음 기회):** `tools/local/observability.test.mjs:332`의 `kind-recovery.test.mjs` 재귀 호출은 Node 24가 `node --test` 안의 `node --test`를 건너뛰어(경고 `node:test run() is being called recursively`) 종료 코드 0만 받는다. 그래서 S4의 교차 확인은 실제로 돌지 않는다. 이번 계획은 90→115만 바꾸라고 정했고(§4.3), `INF-010 ①`은 게이트에서 직접 돌아 f028 누락을 잡으므로 이 묶음의 커버리지는 비지 않는다. 재귀 호출을 없애는 일은 별도 고침으로 미룬다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | ses_d9d080392ffeZ64sEbYnJvonGJ | deepseek-v4.1-flash | 2026-12-11T11:35:00+09:00 | 2026-12-11T12:05:00+09:00 |
| test | ses_d9cfa08e3ffedNBLIUbj2juN1u | deepseek-v4.1-flash | 2026-12-11T11:47:00+09:00 | 2026-12-11T12:00:00+09:00 |
| review | ses_d9cf56b2bffekTsR4U6wZXQXzJ | deepseek-v4.1-flash | 2026-12-11T11:59:00+09:00 | 2026-12-11T12:03:00+09:00 |
| impl | ses_d9cf23b93ffe0WpcQIzmkgpJic | deepseek-v4.1-flash | 2026-12-11T12:03:00+09:00 | 2026-12-11T12:16:00+09:00 |

- 뒤 역할(test·review·impl·record)은 자기 커밋에서 이 표에 자기 줄을 더한다.

## 감독에게

1. **①의 원인 정정(추천: 정책 불변, 시험 수정).** 실패 메시지는 "네임스페이스 목록에 ops-breakglass가 없다"지만, 원천 `namespaces`와 네 정책에는 ops-breakglass가 있다. 다섯째 `peaket-leader-pod-mark`가 `queue` 전용이라 목록이 없는 것이고, 시험이 `matchConditions[0]`만 본 탓이다. 정책에 ops-breakglass를 더하면 리더 표시 범위가 넓어지므로 권하지 않는다. 이 해석으로 진행해도 되는지 확인 바란다.
2. **②의 시험 변경(추천: 두 클러스터 이름 허용 + f028 고정).** 복구 절차에 f028 단계를 펜스 코드로 넣으면 `INF-010 ②`의 `freeze-f098` 단일 규칙과 충돌한다. 산문으로만 적는 대안도 있지만 복사해 실행할 수 없고 시험이 검사하지 못한다. 그래서 시험이 `freeze-f098`과 `lane-obs-f028` 둘을 받되, f028 줄은 반드시 `lane-obs-f028`을 쓰게 좁혔다. 기본 `peaket` 금지는 그대로다.
3. **③의 115(추천: 시험·런북만).** `ci-kind.yml`·`docs/devops.md`는 이미 115다. `observability.test.mjs`와 런북 §7만 115로 맞춘다. 날짜가 박힌 옛 90분 기록은 사실 그대로 두었다.
4. **analytics 흔들림은 넣지 않는다.** 같은 CI의 `node / node`에서 F-04-3 analytics-ingest 시간 초과가 났고 rerun은 통과했다. 이 고침은 코드·시험·시간 한도를 건드리지 않는다. 기록에 흔들림으로 남기고, 다시 나오면 그때 로그·시험 이름을 붙여 별도 고침으로 뺀다.
5. **결합 열차 순서(추천: 고침 → A-list 다시 쌓기 → R-1017 → 한 번 푸시).** A-list의 R-1014~R-1016을 살리고 R-1017을 그 뒤에 둔다. 기록을 먼저 쓰면 PROGRESS 충돌이 난다. 결합 머리에서 roles-check가 네 묶음을 모두 통과하는지 확인한 뒤 푸시한다.
6. **데모 단계는 그 뒤.** 이 고침은 정적 tools-check만 닫는다. 결합 열차 CI가 초록이 된 뒤 데모 단계로 넘어간다. kind 잡이 켜져 있으면 첫 115분 실행에서 f028 4/4와 실제 시간을 확인해야 한다(R-1009의 남은 것).

## 기록

- **R-1017**(2026-12-11, record, deepseek-v4.1-flash, `ses_d9cec9ebcffed74CFa1UxU4aBc`): train A CI `48685162643` tools-check 셋을 `FIXA ①~③`(7/7·5/5·13/13)으로 닫고, A-list 세 묶음 위로 다시 쌓아 결합 열차 `train/combined-2026-12-11`(19커밋)을 세웠다. `docs/PROGRESS.md` R-1017(39,712바이트, R-1009를 `docs/progress-archive.md` §6.19로 옮김), `docs/BUILD_ORDER.md` F-02-8·F-09-8 비고(상태 불변), `docs/lanes/lane6-cleanup.md`·`lane1-cleanup.md` 닫힘, `docs/review/consistency-review.md`·`docs/00-summary.md` §4는 `node tools/ci/records.mjs`가 채웠다. 게이트: `records --check` 0·doc-check 오류 0·`roles-check --base origin/develop --head HEAD` 통과(FIX-train-a-ci 역할 다섯과 A-list 세 묶음·열차 기록)·`release-scope --check` 0·`git diff --check` 0. 남은 것: 결합 열차 CI 첫 실행, 그 가운데 첫 115분 kind 실행에서 f028 4/4와 실제 시간을 확인해 다음 기록에 남긴다.
