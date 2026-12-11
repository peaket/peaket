# 작업 계획: F-09-11-canary-tests — 카나리 정적 시험의 빈틈을 닫는다

- **묶음**: `F-09-11-canary-tests`(기능 행 F-09-11, 등급 B, `Batch-Grade` 없음). 기능 표의 F-09-11 행 상태는 `일부 완료` 그대로 두고, `docs/lanes/lane1-cleanup.md`의 F-09-11 정리 항목 가운데 RV0911-16(`--check` 음성 사례)과 RV0911-20(그림자 입력 갈래)만 닫는다. RV0911-19(`rollout_aborted_total` 경보)는 아래 `## 감독에게` 1대로 이 묶음에서 빼고 다음 열차 코드 묶음으로 넘긴다.
- **기준**: `origin/develop` = `6a2927ebd`, 가지 `test/f0911-canary-tests`, 작업 폴더 `D:/ticketpass/.claude/worktrees/lane-f09-11-canary`. 2026-12-11에 `corepack pnpm install --frozen-lockfile`로 의존을 설치했다.
- **정본**: `docs/BUILD_ORDER.md:161`(F-09-11 행)·`:701`(OPS-440 wbs 4.6.2), `docs/devops.md` §6.2(카나리 분석)·§6.3(리더 롤링·그림자), `docs/observability.md` §5(경보 규칙 검사)·§8(지표 라벨), `docs/architecture.md` §8.6(기능 절차·시험만 기능), `docs/lanes/lane1-cleanup.md` F-09-11 줄, `docs/review/plans/F-09-11.md` §5(공개 인터페이스)·§12(정본 빈칸).
- **ADR**: 새로 쓰지 않는다. 정본에 없는 시험 세부는 이 계획에서 추천안으로 정한다.
- **이번에 하지 않는 것**: 제품 코드·배포 값·경보 규칙·워크플로 변경, 실제 클러스터·Argo Rollouts `AnalysisRun`·리더 교체·그림자 트래픽(T4), 측정·Docker·kind.

## 감독에게

1. **[결정 요청] RV0911-19는 시험만 묶음으로 닫을 수 없다. 이 묶음에서 빼고 다음 열차 코드 묶음(`F-09-11-canary-abort`)으로 넘기자.**
   - 지금 저장소에는 `rollout_aborted_total`을 내는 코드도, 그 지표를 보는 경보도 없다. `rg`로 확인한 결과 이 이름은 정본 `docs/observability.md:476`과 정리 목록·옛 계획에만 있다.
   - 정본이 적은 `rollout_aborted_total{service}`는 Argo Rollouts 컨트롤러가 내지 않는 지표다. 컨트롤러가 내는 것은 `rollout_events_total{namespace,name,type,reason}`(카운터)와 `rollout_info{…,phase}`(게이지)이고, 중단 사건의 `reason`은 `RolloutAborted`다(Argo Rollouts 컨트롤러 지표 문서, 2026-12-11 확인: `https://argo-rollouts.readthedocs.io/en/stable/features/controller-metrics/`).
   - 그래서 고칠 것은 시험 한 줄이 아니라 **정본 지표 이름과 경보 규칙**이다. `docs/observability.md:476`을 실제 지표로 고치고 `deploy/platform/observability/alerts/argo-rollouts.yaml`에 새 경보(`peaket_canary_rollout_aborted`, `increase(rollout_events_total{reason="RolloutAborted"}[5m]) > 0`, SEV2, RB-23)를 더하는 일은 시험만 묶음의 허용 경로(`deploy/`) 밖이다.
   - 이 묶음은 RV0911-16·20만 닫고, RV0911-19는 정리 목록에 "코드 묶음으로 넘김"으로 남긴다. 꼭 이 묶음에서 닫아야 하면 `Batch-Kind: test-only`를 뺀 코드 묶음으로 계획을 다시 짜야 한다(계획 커밋을 다시 만들어야 한다).
2. **[알림] 이 계획 커밋에 지시대로 `Batch-Kind: test-only`를 달았다.** 그러므로 이 가지에는 구현 커밋을 더할 수 없다. 새 시험이 기준 트리에서 하나라도 실패하면 그것은 제품 결함이므로, 구현 커밋을 쌓지 말고 멈춰서 보고한다(그때는 이 가지를 `Batch-Kind` 없이 다시 만들어야 한다. 선례는 `docs/review/plans/F-11-2-t2.md` — 시험이 초록인 것을 확인한 뒤 두 번째 계획 커밋에 꼬리말을 달았다).
3. **[알림] 이미 있는 동작을 시험으로 고정하는 묶음이라, 기준 트리에서 새 시험이 통과하는 것이 정상이다.** "한 번은 실패를 본다"는 ADR-0281의 요구는 시험 담당이 일부러 고친 구현 M1~M5로 대신하고 `## 실패 확인`에 적는다(§6 표). 하나라도 해당 시험이 실패하지 않으면 그 단언이 약한 것이므로 시험을 고친다.
4. **[알림] `deploy/platform/test/*.test.mjs`는 CI에 없다.** `.github/workflows/tools-check.yml`은 `deploy/gateways`·`mesh`·`workloads`·`observability` 시험만 돌리고 `deploy/platform/test`는 돌리지 않는다. 그래서 F0911C ①·②는 손으로만 돈다. 이 묶음은 워크플로를 바꾸지 않고, CI에 잇는 일은 다음 열차의 작은 코드 묶음 후보로 남긴다(§11).
5. **[알림] 행은 `일부 완료` 그대로다.** 남은 것은 T4(실제 `AnalysisRun` 실행·자동 중단·되돌리기 시간, 리더 교체·serving 멈춤 D-T31, 그림자 트래픽·읽기 전용 Redis ACL)다. 이 묶음은 정적 시험만 보강하며 측정·Docker·kind·AWS를 쓰지 않는다.
6. **[알림] 옛 계획 파일 `docs/review/plans/F-09-11.md`(약 79KB)는 건드리지 않는다.** RV0911-21(계획 크기)은 정리 목록에 그대로 두고, 이 묶음의 계획은 이 파일 하나로 짧게 쓴다.

## 계획

### 0. 기준 트리 확인(2026-12-11, 계획 담당)

| 검사 | 명령 | 결과 |
| --- | --- | --- |
| 카나리 정적 시험 | `node --test deploy/platform/test/f0911-canary.test.mjs`(helm은 `PEAKET_TOOLS_DIR` 캐시 사용) | 10/10 통과 |
| 그림자 단위 시험 | `corepack pnpm --filter @peaket/admission-ctrl test test/shadow.test.ts` | 1/1 통과 |
| 플랫폼 애드온 시험 | `node --test deploy/platform/test/platform-addons.test.mjs` | 5/5 통과 |
| 차트 시험 | `node --test tools/local/chart.test.mjs` | 71/71 통과 |
| 장부 | `node tools/ci/ledger.mjs --batch F-09-11 --require` | 2항목·자동 시험 2·빈칸 0 |
| 기록 | `node tools/ci/records.mjs --check` | 0(경고만) |
| 문서 점검 | `python -X utf8 tools/doc-check/check_all.py` | 오류 0·경고 23 |
| `--check` 음성 가능성 | 도구·생성 파일을 임시 폴더에 같은 상대 경로로 복사해 `--check` 실행 | 같으면 0, 고치면 1, 없으면 1, 모르는 인자면 2(§3 R2) |

- 기준 수치는 이 표만 본다. 구현이 바뀌지 않으므로 시험 뒤에도 같은 수에 새 시험을 더한 값이어야 한다.

### 1. 범위

- **하는 것**
  - **RV0911-16**: `canary-analysis.mjs --check`의 음성 사례를 더한다. 생성 파일을 손으로 고친 경우, 생성 파일이 없거나 빈 경우, 모르는 인자를 준 경우, 복사한 도구의 정책 자체를 바꾼 경우를 본다. 저장소 파일은 건드리지 않고 임시 폴더의 사본으로만 한다(§3 R2).
  - **RV0911-20**: `AdmissionLeader.shadowTick`이 같은 입력으로 목표를 계산한다는 계약의 나머지 갈래를 본다 — 회차 일시정지·전체 일시정지, 명령 11(자동화 정지), 결제사 승인 상한(`pgTps`), 입력 없음·낡음, 입력 리더 없음. 각 갈래에는 "같은 조건을 빼면 목표가 실제로 움직인다"는 대조를 함께 둬서, 늘 움직이지 않는 그림자도 통과하지 않게 한다.
  - 두 파일에 시험만 더한다: `deploy/platform/test/f0911-canary.test.mjs`(둘), `services/admission-ctrl/test/shadow.test.ts`(넷).
- **하지 않는 것**
  - RV0911-19(경보·정본 지표 이름) — `## 감독에게` 1대.
  - RV0911-21(옛 계획 크기), `deploy/platform/test`의 CI 연결(워크플로 변경), `canary-analysis.mjs`에 `--root` 같은 새 인자 추가(도구 변경), 그림자의 결제사 비율 입력(첫 구현 한계, 후속), 실제 클러스터·T4.
  - 기존 시험 이름·번호(D-T6 ①·②, D-T7 ①·②, OPS-440 ①~⑦)는 바꾸지 않는다. 장부가 그 이름으로 찾는다.

### 2. 장부 범위

- F-09-11의 장부 범위는 `D-T6, D-T7`이고 지금 `--require`가 통과한다(기준 표). 새 시험 ID `F0911C ①~⑥`은 장부 항목이 아니므로 장부 칸은 그대로다. 시험을 더해도 `--require`가 계속 통과하는지만 기록 차례에 다시 본다.
- `F0911C ⑦`은 다음 열차의 경보 시험 몫으로 비워 둔다(§11).

### 3. 바른 동작과 근거(정본 자리)

| # | 바른 동작 | 정본·코드 자리 |
| --- | --- | --- |
| R1 | `canary-analysis.mjs --check`는 생성 파일이 있고 `renderAnalysisTemplates()` 결과와 바이트까지 같을 때만 0이다. 생성 파일이 없거나 다르면 1, 인자가 `--write`·`--check`가 아니면 2다 | `tools/ci/canary-analysis.mjs:4-5`·`:112-135`, `docs/review/plans/F-09-11.md` §5 |
| R2 | 도구의 `ROOT`는 도구 파일 위치에서 두 단계 위다. 그래서 도구와 생성 파일을 같은 상대 경로로 임시 폴더에 복사하면, 저장소를 건드리지 않고도 "정책과 다른 생성 파일"을 만들 수 있다 | `tools/ci/canary-analysis.mjs:10-11` |
| R3 | 그림자는 `activeEvents`·`schedule`·`control`·`platformControl`·제어 입력을 읽어 `decideAimd`로 목표를 계산만 한다. `bump`·`tick`·`close`·`rb05` 같은 쓰기를 부르지 않는다 | `services/admission-ctrl/src/modules/leader/application/admission-leader.ts:162-211`, `docs/devops.md` §6.3 |
| R4 | 회차 일시정지(`ctl.paused`)와 전체 일시정지(`platform.allPaused`)는 증액을 막는다(감축은 허용). 그림자도 같은 판정을 쓴다 | `admission-leader.ts:193`, `services/admission-ctrl/src/modules/leader/domain/aimd.ts`의 증액 가지(`if (!ctx.paused …)`) |
| R5 | 명령 11(`platform.autoStopped`)은 자동 판단(증액·에러 버짓 감축·좌석 저장소 감축)을 멈춘다 | `admission-leader.ts:194`, `aimd.ts`의 `automatic = !stale && !ctx.autoStopped` |
| R6 | 결제사 승인 상한(`pgKey`·`pgTps`)은 목표 상한을 낮추고, 회차 ctl > 전체 ctl > 일정 사본 차례로 고른다. 그림자는 결제사 비율 입력을 읽지 않고 100%로 계산한다(첫 구현 한계) | `services/admission-ctrl/src/modules/leader/domain/pg-ratio.ts:24-28`, `admission-leader.ts:179-182`, `aimd.ts`의 `boundsOf`·`pgTargetCapOf` |
| R7 | 입력이 없거나 낡으면 증액을 멈추고 목표를 지킨다. 입력 리더 자체가 없으면 `shadowTick`은 아무것도 하지 않는다 | `admission-leader.ts:163`, `aimd.ts`의 `staleKindsOf`·`stale` |
| R8 | 이 묶음의 시험은 저장소 파일을 바꾸지 않는다. 음성 사례는 임시 폴더에서만 만들고, 시험 뒤 저장소 파일 바이트가 그대로인지 확인한다 | `docs/architecture.md` §8.6 '시험만 기능'(시험 커밋은 시험 파일과 문서만 바꾼다) |

### 4. 손댈 파일

| 파일 | 역할 | 내용 |
| --- | --- | --- |
| `docs/review/plans/F-09-11-canary-tests.md`(새) | 계획·기록 | 이 파일. `## 실패 확인`·`## 시험 결과`·`## 리뷰`·`## 담당 표`는 뒤 역할이 채운다 |
| `deploy/platform/test/f0911-canary.test.mjs` | 시험 | F0911C ①·②와 임시 폴더 도우미(`node:fs`·`node:os`·`node:path`의 복사·삭제) |
| `services/admission-ctrl/test/shadow.test.ts` | 시험 | F0911C ③~⑥과 그림자 무대 도우미(가짜 저장소·지표·입력) |
| (기록 차례) `docs/lanes/lane1-cleanup.md` | 기록 | RV0911-16·20 닫힘, RV0911-19를 코드 묶음으로 넘김 |
| (기록 차례) `docs/BUILD_ORDER.md:161` | 기록 | F-09-11 행 비고에 이 묶음 한 줄. 행 상태는 `일부 완료` 그대로 |
| (기록 차례) `docs/PROGRESS.md`·`docs/review/measurements/F-09-11.md` | 기록 | 진행 로그 한 줄, 정적 시험 보강·미실행 한 줄(측정 수치 없음) |

- 바꾸지 않는 것: `tools/ci/canary-analysis.mjs`, `deploy/platform/argo-rollouts/**`, `deploy/platform/observability/**`, `deploy/charts/**`, `deploy/workloads/**`, `services/admission-ctrl/src/**`, `.github/workflows/**`, `docs/observability.md`(다음 열차), 옛 계획 `docs/review/plans/F-09-11.md`.

### 5. 공개 인터페이스(바꾸지 않는다)

- **생성 도구**: `node tools/ci/canary-analysis.mjs --write|--check`. 끝 코드 0·1·2의 뜻은 R1 그대로다. `--root` 같은 새 인자를 더하지 않는다(그러면 시험이 아니라 도구를 바꾸는 일이 된다).
- **그림자**: `AdmissionLeader.shadowTick()`(공개)과 `LeaderMetrics.shadow(eventId, diff, target)`. 저장소 포트 모양은 `services/admission-ctrl/src/modules/leader/domain/ports.ts`의 `Control`(`paused`·`memory`·`pgKey`·`pgTps`·`operator`), `platformControl()`(`autoStopped`·`allPaused`·`pgKey`·`pgTps`), `LeaderStore`, `ControlInputsReader` 그대로다.
- **시험 도우미**: 새 도우미는 시험 파일 안에만 둔다. 제품 코드에 시험용 export를 더하지 않는다.
- **값**: 정본 값을 이 계획에 옮겨 적지 않는다. 시험의 단언 값은 시험 담당이 정본·코드 상수에서 읽어 그 자리에서 정한다.

### 6. 시험 목록

| 시험 ID·이름 | 파일 | 무엇을 보나 | 기준 트리 | M |
| --- | --- | --- | --- | --- |
| `F0911C ① canary-analysis --check는 생성 파일을 손으로 고치거나 도구의 정책을 바꾸면 exit 1을 낸다` | `deploy/platform/test/f0911-canary.test.mjs` | 임시 사본에서 (가) `count`를 바꾸면 1, (나) 0.5%p 임계값(`>=`)을 `>`로 바꾸면 1, (다) 복사한 도구의 `CANARY_POLICY` 값을 바꾸면 1. 셋 다 stderr에 "정책과 다르다"가 있다. 저장소의 생성 파일 바이트는 앞뒤가 같다 | 통과 예상 | M1 |
| `F0911C ② canary-analysis --check는 생성 파일이 없거나 인자가 틀리면 1·2로 끝나고 --write가 같은 파일을 다시 만든다` | 같은 파일 | 생성 파일 삭제 → 1("없다"), 빈 파일 → 1, 모르는 인자 → 2(사용법), 임시 사본에서 `--write` → 0이고 이어서 `--check` → 0. 저장소 파일은 그대로 | 통과 예상 | M1 |
| `F0911C ③ 그림자 계산은 회차·전체 일시정지 동안 목표를 늘리지 않는다` | `services/admission-ctrl/test/shadow.test.ts` | 이전 목표를 심고 증액 창이 지난 상태에서 (가) `ctl.paused=true`, (나) `platformControl.allPaused=true`이면 목표가 이전 값 그대로이고 차이 0, (다) 둘 다 거짓인 대조에서는 목표가 커진다. 어느 갈래에서도 쓰기(`bump`·`tick`·`close`·`rb05`) 0 | 통과 예상 | M2 |
| `F0911C ④ 그림자 계산은 명령 11(자동화 정지) 동안 목표를 늘리지 않는다` | 같은 파일 | `platformControl.autoStopped=true`이면 증액 창이 지나도 목표가 이전 값 그대로(차이 0), `false`인 대조에서는 커진다. 쓰기 0 | 통과 예상 | M3 |
| `F0911C ⑤ 그림자 계산은 결제사 승인 상한을 목표 상한으로 쓰고 회차 ctl을 전체 ctl보다 먼저 쓴다` | 같은 파일 | (가) 상한이 없으면 목표가 이전 값(대조), (나) 전체 ctl `pgTps`만 있으면 목표가 그 상한으로 내려가고 차이가 절댓값으로 나온다, (다) 회차 ctl의 더 낮은 `pgTps`가 있으면 그쪽 상한이 이긴다. `admission_shadow_target`도 함께 본다 | 통과 예상 | M4 |
| `F0911C ⑥ 그림자 계산은 입력이 없거나 낡으면 목표를 지키고, 입력 리더가 없으면 아무것도 하지 않는다` | 같은 파일 | (가) `latency`를 `{ok:false, why:"missing"}`로 바꾸면 증액 창이 지나도 목표가 이전 값, (나) 건강한 입력 대조는 커진다, (다) 입력 리더를 넘기지 않으면 `shadowTick`이 지표를 내지 않고 저장소(`activeEvents`·`platformControl`·`control`·`schedule`)도 부르지 않는다 | 통과 예상 | M5 |

- **틀린 구현(시험 담당이 임시로 고치고 돌린 뒤 되돌린다)**
  - M1: `canary-analysis.mjs`의 `main`에서 `--check` 비교 전에 `return 0`을 넣는다 → ①·②가 실패해야 한다.
  - M2: `admission-leader.ts`의 `shadowTick`에서 `paused:`를 `false`로 바꾼다 → ③이 실패해야 한다.
  - M3: 같은 자리의 `autoStopped:`를 `false`로 바꾼다 → ④가 실패해야 한다.
  - M4: 같은 자리의 `pgLimited`를 `false`로, `boundsOf(pg?.tps)`를 `boundsOf(undefined)`로 바꾼다 → ⑤가 실패해야 한다.
  - M5: `aimd.ts`의 `stale` 판정을 `false`로 바꾼다 → ⑥이 실패해야 한다.
- 되돌린 뒤 `git diff --stat -- tools services`가 비었는지 확인한다. 되돌림은 파일을 다시 고쳐서 하고 git 되돌리기 명령을 쓰지 않는다(다른 세션의 변경을 건드리지 않기 위해서다).
- 시험 이름에 ID와 세부 번호를 단다(§8.6 3). 기존 시험의 이름·단언은 바꾸지 않는다.

### 7. 차례

1. (이번) 계획 커밋 — 이 파일만. 꼬리말 `Batch-Kind: test-only`.
2. 시험 커밋(`Role: test`) — 두 파일에 F0911C ①~⑥. 기준 트리에서 12/12·5/5 확인, M1~M5 실패 확인, 결과를 `## 실패 확인`·`## 시험 결과`에 적는다.
3. 시험 리뷰(`Role: review`, 새 세션) — 단언과 정본 대조, 대조 없는 음성 단언(늘 통과하는 시험) 찾기, 저장소를 바꾸는 시험인지, 시험 안티패턴(`peaket-test-antipatterns`), 장부·경계. `## 리뷰`에 지적(`RV0911C-NN`)과 판정을 적는다.
4. 지적 반영(`Fix-By: test`, 있으면) → 고친 곳만 다시 보기 → 시험 고정.
5. 기록(`Role: record`) — `docs/lanes/lane1-cleanup.md`(16·20 닫힘, 19 넘김), `docs/BUILD_ORDER.md:161` 비고 한 줄, `docs/PROGRESS.md` 한 줄, `docs/review/measurements/F-09-11.md` 한 줄, 커밋 본문에 `정합 점검: | R-NNN | … |`(다섯 칸)·`변경 요약:` 줄, 장부 다시 쓰기.
6. 게이트(§8)와 `roles-check`(기록 뒤). 통과하면 보고한다. 푸시하지 않는다.

### 8. 게이트

```powershell
$env:PEAKET_TOOLS_DIR = "D:/ticketpass/.cache/peaket-tools"
node --test --test-timeout=180000 deploy/platform/test/f0911-canary.test.mjs   # 12/12
corepack pnpm --filter @peaket/admission-ctrl test test/shadow.test.ts        # 5/5
corepack pnpm --filter @peaket/admission-ctrl test                            # 패키지 전체 초록
node --test --test-timeout=180000 deploy/platform/test/platform-addons.test.mjs # 5/5
node --test --test-timeout=180000 tools/local/chart.test.mjs                  # 71/71
python -X utf8 tools/doc-check/check_all.py                                   # 오류 0
corepack pnpm lint                                                            # 0
node tools/ci/records.mjs --check                                             # 0
node tools/ci/ledger.mjs --batch F-09-11 --require                            # 2항목·빈칸 0
node tools/ci/roles-check.mjs --base origin/develop --head test/f0911-canary-tests # 0(시험만: 계획<시험<리뷰, verify 없음)
```

- `trace-check`는 선택이다. 하려면 `node --test`의 JUnit 보고서를 만들어 `node tools/ci/trace-check.mjs --ids "F0911C ①,F0911C ②,F0911C ③,F0911C ④,F0911C ⑤,F0911C ⑥" --report <파일>`로 본다. 이 ID들은 장부 항목이 아니라 `--require`와는 무관하다.
- `roles-check`는 머리 계획 파일의 `## 실패 확인`·`## 리뷰`·`## 담당 표`를 보고, 리뷰 커밋은 `## 리뷰` 절을 첫 부모보다 바꿔야 센다. `verify`는 없어도 된다(ADR-0372). 기록 커밋은 담당 표에 넣지 않는다(도구가 모르는 역할이다).

### 9. 완료의 정의

- F0911C ①~⑥이 기준 트리에서 통과하고, 시험 뒤 `f0911` 12/12·`shadow` 5/5·`platform-addons` 5/5·`chart` 71/71·admission-ctrl 패키지 전체가 초록이다.
- M1~M5가 각각 의도한 시험만 실패시켰고, 되돌린 뒤 제품 코드 diff가 비었다는 사실이 `## 실패 확인`에 있다.
- 바뀐 파일이 두 시험 파일과 이 계획(그리고 기록 차례의 문서)뿐이다. `deploy/**`·`tools/**`·서비스 소스·워크플로는 바뀌지 않았다.
- 문서 점검 오류 0, 린트 0, 기록 0, 장부 `--require` 0, `roles-check` 0.
- `docs/lanes/lane1-cleanup.md`에 RV0911-16·20 닫힘과 RV0911-19를 코드 묶음으로 넘긴 까닭이 있고, `docs/BUILD_ORDER.md` F-09-11 행은 `일부 완료` 그대로다.
- 실제 클러스터·Docker·kind·AWS를 쓰지 않았고, 새 처리량·시간 수치를 주장하지 않았다.

### 10. 정본 빈칸·열린 질문

- **`rollout_aborted_total`의 실제 이름**: 정본 `docs/observability.md:476`은 `rollout_aborted_total{service}`를 적지만 Argo Rollouts에는 그 지표가 없다(2026-12-11 확인). 대안은 `rollout_events_total{reason="RolloutAborted"}`(카운터, 라벨 `name`=Rollout 이름)이다. 차트 2.43.0의 컨트롤러가 내는 정확한 `reason` 값(예: 분석 실패 중단이 `RolloutAborted`인지 변형이 있는지)은 T4에서 `kubectl get --raw /metrics`로 확인해야 한다. 그때까지는 `reason=~"RolloutAborted.*"` 꼴이 안전하다. 이 결정과 정본 고침은 다음 열차 코드 묶음 몫이다.
- **경보 두 개의 역할**: `peaket_canary_analysis_failed`(원인: 분석 실패)는 그대로 두고, 새 `peaket_canary_rollout_aborted`(결과: 모든 중단, 수동 중단 포함)를 더한다. 새 경보는 카운터의 증가분을 보므로 게이지 고착이 없다.
- **CI 미연결**: `deploy/platform/test/*.test.mjs`는 CI에 없다. 이 묶음은 손으로 돌려 기록하고, 워크플로 연결은 다음 열차 후보로 남긴다.
- **`--check`에 `--root`가 없음**: 시험은 임시 사본으로 계약을 지킨다. 나중에 도구에 `--root`가 생기면 시험을 그 인자로 단순화할 수 있지만, 지금은 도구를 바꾸지 않는다.
- **그림자의 결제사 비율**: 그림자는 `payment_pg_limit_ratio`를 읽지 않고 100%로 계산한다(첫 구현 한계). F0911C ⑤는 `pgTps` 상한만 보고 비율은 단언하지 않는다. 비율 비교는 후속이다.
- **옛 계획 크기**: RV0911-21은 그대로다. 이 묶음은 옛 계획을 키우지 않는다.

### 11. 다음 열차

1. **`F-09-11-canary-abort`(코드, 시험 먼저, B)** — F0911C ⑦(경보 시험) → `docs/observability.md:476` 지표 이름 고침 → `deploy/platform/observability/alerts/argo-rollouts.yaml`에 `peaket_canary_rollout_aborted` 추가 → `docs/devops.md` §6.2 '첫 구현' 문단에 경보 한 줄. 이 묶음이 RV0911-19를 닫는다.
2. **(선택) `F-09-11-canary-ci`(코드, 작음)** — `.github/workflows/tools-check.yml`에 `node --test "deploy/platform/test/*.test.mjs"`를 더해 이 시험들이 CI에서 돌게 한다. helm이 필요한 시험은 `tools/local/chart.test.mjs`와 같은 방식으로 이미 CI에서 돈다.
3. **T4** — 실제 `AnalysisRun`·자동 중단·되돌리기 시간, 리더 교체·serving 멈춤(D-T31), 그림자 트래픽·읽기 전용 Redis ACL. 행은 그때까지 `일부 완료`다.

## 실패 확인

- 기준 제품 트리(제품 코드 diff 0)에서 F0911C ①~⑥이 모두 통과하는 것을 먼저 확인했다(아래 `## 시험 결과`). 이어서 시험 담당이 제품 코드를 일부러 고쳐 M1~M5를 하나씩 넣고 돌린 뒤, 파일을 다시 고쳐 되돌렸다(git 되돌리기 명령을 쓰지 않았다). `autoStopped`(M3)·`boundsOf`·`pgLimited`(M4)·`stale`(M5)는 계획의 지시대로 고쳤다.

| M | 고친 곳 | 돌린 명령 | 실패한 시험(수) | 까닭 한 줄 |
| --- | --- | --- | --- | --- |
| M1 | `tools/ci/canary-analysis.mjs` `main`의 인자 검사 뒤에 `if (mode === '--check') return 0;` | `node --test deploy/platform/test/f0911-canary.test.mjs` | F0911C ①② (pass 10 / fail 2) | `--check`가 정책 대조 전에 0을 돌려줘 ①의 손수 고친 생성 파일·바꾼 정책과 ②의 없는 파일·빈 파일이 모두 통과로 보였다 |
| M2 | `admission-leader.ts` `shadowTick`의 `paused:`를 `false`로 | `pnpm --filter @peaket/admission-ctrl test test/shadow.test.ts` | F0911C ③ (pass 4 / fail 1) | 회차·전체 일시정지를 무시해 목표가 2,100으로 늘었다(기대 2,000) |
| M3 | 같은 자리의 `autoStopped:`를 `false`로 | 같음 | F0911C ④ (pass 4 / fail 1) | 명령 11을 무시해 목표가 2,100으로 늘었다(기대 2,000) |
| M4 | 같은 자리의 `boundsOf(pg?.tps)`를 `boundsOf(undefined)`, `pgLimited`를 `false`로 | 같음 | F0911C ⑤ (pass 4 / fail 1) | 결제사 상한을 쓰지 않아 900·1,800·450으로 내려가야 할 목표가 5,000 그대로였다 |
| M5 | `aimd.ts`의 `const stale = m.staleSince !== null;`을 `const stale = false;`로 | 같음 | F0911C ⑥ (pass 4 / fail 1) | 낡은 표본(30초 초과)을 신선하다고 봐 목표가 2,100으로 늘었다(기대 2,000) |

- M1~M5는 각각 의도한 시험만 실패시켰고, 다른 새 시험은 그대로 초록이었다.
- 되돌린 뒤 `git diff --stat -- tools/ci services/admission-ctrl/src`가 비었고, 남은 변경은 시험 파일 둘뿐이다(`git diff --name-only` = `deploy/platform/test/f0911-canary.test.mjs`, `services/admission-ctrl/test/shadow.test.ts`).

## 시험 이의

- 없다. 두 시험 모두 공개 인터페이스(`node tools/ci/canary-analysis.mjs --write|--check`, `AdmissionLeader.shadowTick()`, `LeaderMetrics.shadow`)를 그대로 썼고, 제품 코드에 시험용 export를 더하지 않았다. F0911C ⑤는 그림자가 결제사 비율 입력을 읽지 않는 첫 구현 한계를 그대로 두고 `pgTps` 상한만 본다(§10).

## 시험 결과

- 기준 제품 트리에서 `node --test --test-timeout=180000 deploy/platform/test/f0911-canary.test.mjs` → tests 12, pass 12, fail 0(기존 10 + F0911C ①②). `pnpm --filter @peaket/admission-ctrl test test/shadow.test.ts` → tests 5, pass 5, fail 0(기존 1 + F0911C ③~⑥).
- admission-ctrl 패키지 전체: Test Files 29 passed, Tests 453 passed, fail 0.
- `platform-addons` 5/5, `chart` 71/71, 장부 `--batch F-09-11 --require` 2항목·빈칸 0, `records --check` 0(경고만), 문서 점검 오류 0·경고 23, `pnpm lint` 0, `git diff --check` 0.
- 실제 클러스터·Argo Rollouts `AnalysisRun`·Docker·kind·AWS는 쓰지 않았다. 새 처리량·시간 수치도 주장하지 않는다.

## 리뷰

### 시험 리뷰

- **판정**: 통과. 조건 없음. 시험 결함은 찾지 못했고, 이 묶음은 `Batch-Kind: test-only` 그대로 기록 차례를 시작할 수 있다. 기록 담당은 `docs/lanes/lane1-cleanup.md`에서 RV0911-16·20을 닫고 RV0911-19를 다음 열차로 넘긴다고 적으면 된다.
- **다시 돌린 결과(2026-12-11, 리뷰 담당)**: `node --test deploy/platform/test/f0911-canary.test.mjs` → tests 12, pass 12, fail 0(4.4초). `pnpm --filter @peaket/admission-ctrl test test/shadow.test.ts` → Test Files 1, Tests 5, pass 5, fail 0. `python -X utf8 tools/doc-check/check_all.py` → 오류 0·경고 23. `git diff --check` → 0, 작업 트리 깨끗함. helm은 계획 §8 게이트와 같이 `PEAKET_TOOLS_DIR` 캐시를 썼다.
- **①·②(`--check` 음성 사례)**: 임시 폴더에 도구와 생성 파일을 같은 상대 경로로 복사하고 저장소 파일은 읽기만 한다(R2·R8). ①은 "사본 그대로" 대조(exit 0, "정책과 같다") 뒤에 생성 파일의 `count`·`>= bool 0.005`, 사본 도구의 `CANARY_POLICY.count`를 하나씩 바꿔 셋 다 exit 1과 "정책과 다르다"를 확인한다. 바꿀 글자가 사라지면 `.replace`가 아무것도 하지 않아 기대 exit 1이 0으로 나오므로 시험이 실패한다(조용히 통과하는 길이 없다). ②는 생성 파일 삭제 → 1("없다"), 빈 파일 → 1, 모르는 인자 → 2("쓰는 법"), 사본에서 `--write` → 0·저장소 생성 파일과 바이트 같음·이어서 `--check` → 0을 본다. 두 시험 모두 끝에 저장소 생성 파일·도구 바이트가 앞뒤 같은지 확인한다. 도구를 import하지 않고 CLI만 부르며 `renderAnalysisTemplates`·`CANARY_POLICY` 같은 내부 이름에 직접 기대지 않는다. 다만 "정책과 같다/다르다/없다/쓰는 법" 문구와 `ROOT`가 파일 위치에서 두 단계 위라는 점(R2)에 기댄다. 둘 다 CLI 사용자에게 보이는 계약과 문서화된 위치 규칙이라 지금은 받아들이고, 문구나 위치 규칙을 바꾸는 사람이 시험도 함께 고친다.
- **③~⑥(그림자 갈래)**: 가짜는 저장소 포트·시계·지표뿐이고, 목표 계산은 진짜 `AdmissionLeader.shadowTick`과 `decideAimd`가 한다. ③은 `ctl.paused`와 `platformControl.allPaused`를 따로 보고, ④는 `autoStopped`, ⑤는 결제사 상한 없음(5,000 그대로)과 전체 ctl 10 TPS(900)·회차 ctl 20 TPS(1,800)·회차 ctl 5 TPS(450)를 본다. ⑥은 입력 없음·30초 초과 낡음·입력 리더 없음(지표·저장소 읽기 0)을 본다. 음성 갈래마다 목표가 실제로 움직이는 대조가 있다 — ③(다)·④(나)는 2,000→2,100, ⑤는 상한 없음 5,000과 상한 900/1,800/450의 차이, ⑥(나)는 2,000→2,100. 그래서 "늘 멈춘 그림자"나 "늘 같은 목표" 구현은 통과하지 못한다. 상한 값 900·1,800·450은 정본 공식(`pgTps × 180초 ÷ 1.0 × 0.5`, `docs/features/queue-admission.md:442`·`:457`)과 맞는다. 쓰기 함수(`bump`·`tick`·`close`·`rb05` 등)는 모든 갈래에서 0이다. ③이 증액만 막고 감축은 허용한다는 R4의 나머지 절반은 `services/admission-ctrl/test/aimd.test.ts:105-106`(일시정지 중 p99 감축)이 이미 본다.
- **M1~M5 재현성**: 표의 고친 자리와 실패 시험이 코드와 1:1로 맞고 수(①·② pass 10/fail 2, ③~⑥ 각 pass 4/fail 1)도 산술적으로 맞는다. M1은 `--check`가 정책 대조 전에 0을 돌려주므로 ①·②가 실패하고, M2~M4는 `shadowTick`의 `paused`·`autoStopped`·`boundsOf(pg?.tps)`를 끄므로 ③·④·⑤가 각각 실패한다. M5는 `stale=false`로 낡은 표본을 신선하다고 봐 ⑥의 (가-2)가 2,100으로 늘어 실패한다(입력 없음 (가)는 `latency.ok=false`라 늘지 않지만 같은 시험의 (가-2)가 잡는다). 리뷰는 제품 코드를 고치지 않으므로 M1~M5를 다시 돌리지 않았다. 기록된 단계·수치가 코드와 맞아 신뢰한다.
- **RV0911-19 제외**: 저장소에 `rollout_aborted_total`을 내는 코드도, 그 이름을 보는 경보도 없다(`rg` 결과: `docs/observability.md:476`·`docs/lanes/lane1-cleanup.md`·옛 계획·이 계획뿐). Argo Rollouts가 내는 것은 `rollout_events_total{namespace,name,type,reason}`(카운터)와 `rollout_info{…,phase}`이고, 중단 사유는 `RolloutAborted`다(컨트롤러 지표 코드·문서, 2026-12-11 확인). 고칠 일은 `deploy/platform/observability/alerts/argo-rollouts.yaml`에 새 경보를 더하고 `docs/observability.md:476`을 고치는 것이며, 그 경보 파일은 시험 파일·문서 경로가 아니라 `roles-check`의 시험만 묶음 경로 규칙(`isTestPath`·`isDocPath`)에 걸린다. 그래서 다음 열차 `F-09-11-canary-abort`로 넘긴 판단이 맞다. 다만 `## 감독에게` 1의 "시험만 묶음의 허용 경로(`deploy/`) 밖"이라는 표현은 "시험 파일·문서 경로 밖"으로 적는 편이 정확하다(기록 담당이 `lane1-cleanup`에 쓸 때 반영).
- **꼬리말·경계**: 시험 커밋 `55445253`은 `Role: test`·`Agent-Session`·`Agent-Model`·`Batch`만 달고 `Batch-Kind`를 달지 않았다. `roles-check`는 `Batch-Kind`를 plan 커밋에만 허용하므로(`tools/ci/roles-check.mjs:245-250`) 맞다. 계획 커밋 `e8d57a4d4`에는 `Batch-Kind: test-only`가 있다. 시험 커밋이 바꾼 파일은 두 시험 파일과 이 계획뿐이고, 기존 시험 이름·번호(D-T6 ①·②, D-T7 ①·②, OPS-440 ①~⑦, OPS-440 ⑥)는 그대로다. 제품 코드에 시험용 export를 더하지 않았고, 이번 리뷰도 시험·제품을 고치지 않았다.
- **후속(조건 아님)**:
  - ⑤는 `pgGroupOf`의 셋째 갈래(일정 사본 `plan`의 `pgKey`·`pgTps`)를 아직 단언하지 않는다. R6의 "회차 ctl > 전체 ctl > 일정 사본" 가운데 앞의 둘만 본 것이다. 다음 카나리 묶음에서 한 갈래를 더하면 좋다.
  - `deploy/platform/test/*.test.mjs`는 아직 CI에 없다(`.github/workflows/tools-check.yml`은 `deploy/platform/observability/test`·`mesh/test`·`workloads/test`를 돌린다). 다음 열차의 작은 코드 묶음 후보 그대로다.
  - `rollout_events_total`의 정확한 `reason` 값(중단 변형)은 T4에서 `kubectl get --raw /metrics`로 확인한다(계획 §10).
  - `--check`의 문구·`ROOT` 위치에 기대는 부분은 도구를 바꿀 때 시험도 함께 고쳐야 한다. `--root` 인자가 생기면 임시 사본 대신 그 인자로 단순화할 수 있다(계획 §10).

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | ses_d9bd12cbdffegEy3VVGIziQQfa | deepseek-v4.1-flash | 2026-12-11T17:10+09:00 | 2026-12-11T17:45+09:00 |
| test | ses_d9bbe9158ffezXSX3TY6pML3UD | deepseek-v4.1-flash | 2026-12-11T17:39+09:00 | 2026-12-11T17:53+09:00 |
| review | ses_d9baf7eebffeVQTRE228F1SXyf | deepseek-v4.1-flash | 2026-12-11T17:55+09:00 | 2026-12-11T18:10+09:00 |

- 시험·리뷰·기록 담당은 자기 줄을 더한다. 기록(`record`)은 도구가 모르는 역할이라 표에 넣지 않는다.

## 남은 몫

- RV0911-19: 다음 열차 `F-09-11-canary-abort`(경보·정본 지표 이름). 이 묶음에서는 닫지 않는다.
- RV0911-21: 옛 계획 `docs/review/plans/F-09-11.md` 크기. 이 묶음과 무관하다.
- `deploy/platform/test/*.test.mjs`의 CI 연결(선택, 다음 열차).
- T4: 실제 클러스터·Argo Rollouts 분석·자동 중단·리더 교체(D-T31)·그림자 트래픽. 행은 `일부 완료` 그대로다.
- 그림자의 결제사 비율 입력 비교(후속), 그림자 `slotsUsed`·`gated` 비교(후속).

## 기록

- **R-1018**(2026-12-11, record, deepseek-v4.1-flash, `ses_d9ba68c69ffeHvdxrOFnvoA2rx`): 계획 `e8d57a4d4`·시험 `55445253`·리뷰 `b485341b0`. `docs/lanes/lane1-cleanup.md`에서 RV0911-16(`F0911C ①`·`②`, `f0911` 12/12)과 RV0911-20(`F0911C ③`~`⑥`, `shadow` 5/5·admission-ctrl 453/453)을 닫고, RV0911-19를 다음 열차 `F-09-11-canary-abort`로 넘겼다(정본 `docs/observability.md:476`의 `rollout_aborted_total{service}`를 Argo Rollouts가 내는 `rollout_events_total{reason=~"RolloutAborted.*"}`로 고치고 새 경보 SEV2·RB-23을 `deploy/platform/observability/alerts/argo-rollouts.yaml`에 더하는 일, 정확한 `reason` 값은 T4 확인). `docs/BUILD_ORDER.md` F-09-11 비고 한 줄(상태 `일부 완료` 그대로), `docs/PROGRESS.md` R-1018 한 줄, `docs/review/measurements/F-09-11.md` 정적 시험 보강 한 줄. `f0911` 12/12·`shadow` 5/5·`platform-addons` 5/5·`chart` 71/71·admission-ctrl 453/453, M1~M5. 게이트: doc-check 오류 0·`records --check` 0·`ledger --batch F-09-11 --require` 2항목·빈칸 0·`roles-check --base origin/develop --head HEAD` 통과·`git diff --check` 0. 남은 것: RV0911-19는 다음 열차, RV0911-21(옛 계획 크기), `deploy/platform/test/*.test.mjs` CI 연결(선택), T4.
