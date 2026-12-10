# 기능 계획: F-02-8-kyverno (Kyverno 파드 patch 제한·이미지 정책 UPDATE 범위·CI kind f028 배선)

- **무엇·왜**: F-02-8(R-997)이 연 admission-ctrl 리더 표시는 서비스 계정의 `queue` 파드 `patch` 전체에 기댄다. ① Kyverno `peaket-leader-pod-mark`로 그 UPDATE를 `role`·`pod-deletion-cost`로 좁히고(ASVS 13.2.2 완료), ② `peaket-image-admission`이 리더 PATCH에서 이미지 검증을 다시 부르지 않게 UPDATE 범위를 '이미지가 바뀔 때'로 좁히며, ③ `ci-kind.yml`에 f028 리더 교체 ⑥~⑧을 배선한다.
- **바탕**: 작업 폴더 `D:/ticketpass/.claude/worktrees/lane-f028-kyverno`, 가지 `feature/lane-obs-F-02-8-kyverno`, 기준 `44256cd33`(3차 열차 기록). 이 계획 커밋은 이 파일만 바꾼다.
- **등급·차례**: **B**(인프라). 계획 → 시험 → 시험 리뷰 → 시험 고정 → 구현 → 기록 **R-1009**. 구현 리뷰는 없다. `Batch-Grade` 꼬리말은 달지 않는다.
- **정본**: `docs/BUILD_ORDER.md:67`(F-02-8)·`:161`(F-09-11), `docs/devops.md:952`(D-T31)·§4.3·§6.3(546~547), `docs/infra.md:526`·§8(537~538), `docs/security/asvs/queue-admission.md:120`(13.2.2), ADR-0318(Kyverno CEL)·ADR-0182(Lease)·ADR-0131(pod-deletion-cost), `docs/review/plans/F-02-8.md` 감독 결정 1·5.

## 1. 지금 있는 것과 빈자리

| # | 필요한 것 | 지금 | 자리 |
| --- | --- | --- | --- |
| 1 | admission-ctrl SA의 파드 patch를 `role`·`pod-deletion-cost`로 좁히는 Kyverno 정책 | 없다. RBAC은 `queue` 파드 `patch` 전체, ASVS 13.2.2는 '부분 적용' | `policy-values.yaml`, `tools/ci/kyverno-policies.mjs`, ASVS `:120` |
| 2 | 리더 PATCH가 이미지 검증을 다시 부르지 않게 하는 범위 | `peaket-image-admission`이 파드 UPDATE마다 서명·출처를 다시 본다(리더 PATCH도 UPDATE) | 같은 생성기, `docs/devops.md` §4.3 |
| 3 | CI kind f028 단계 | `ci-kind.yml`은 메인 클러스터만 쓰고 f028 e2e를 부르지 않는다(잡 90분) | `.github/workflows/ci-kind.yml:20` |
| 4 | RV-04: exec 킬 없이 green | e2e가 exec 실패 시 force-0 삭제로 폴백하고 `killPath='delete'`여도 통과한다 | `tools/local/e2e/f028-leader-swap.e2e.mjs:320-344` |

- **원인**: 파드 이름이 런타임에 정해져 RBAC으로 좁힐 수 없어 F-02-8이 F-09-11(D-T31)로 넘겼다(감독 결정 1).

## 2. 범위

### 2.1 하는 것

1. **정책 다섯째**: `leaderPodMark` 값을 더하고 생성기가 `peaket-leader-pod-mark`를 세 환경에 만든다. `queue`의 admission-ctrl SA가 보내는 파드 UPDATE만 보고, `admission-ctrl-` 이름·앱 라벨 파드의 `role`(`leader`/없음)·`pod-deletion-cost`(`1000`/없음)만 허용하며 나머지 변경은 §4.1대로 거부한다. 데모 Audit, 스테이징·운영 Deny.
2. **이미지 정책 UPDATE 범위**: `peaket-image-admission`에 "UPDATE인데 본·초기·임시 컨테이너의 이미지가 그대로면 평가하지 않는다" 조건을 더한다. CREATE와 이미지가 바뀌는 UPDATE는 그대로 검증한다.
3. **CI kind 배선**: 앞 단계가 모두 통과했을 때만 메인 클러스터를 내리고 `lane-obs-f028`에서 `f028-leader-swap.e2e.mjs`를 돈다(단계 30분, 잡 90→115, artifact, f028 수집·정리).
4. **RV-04**: e2e에 `F028K ⑤`를 더해 exec 경로가 아니면 실패시킨다.
5. **문서·기록**: `deploy/policies/kyverno/README.md`, `docs/devops.md` §3.1·§4.3·§6.3, `docs/infra.md` §7·§8, ASVS 13.2.2, `tools/local/README.md`. 기록은 BUILD_ORDER 두 행·PROGRESS R-1009·`lane6-cleanup.md`.

### 2.2 하지 않는 것

| 하지 않는 것 | 까닭·갈 곳 |
| --- | --- |
| D-T31의 20회 롤링·`pod-deletion-cost` 유무 비교 측정 | F-09-11 몫. 이 묶음은 정책·CI 배선만 닫는다 |
| 실제 GHCR/ECR 서명 이미지·운영 배포·`/api/v1/rules` | INF-020·F-09-8, T4 |
| 다른 서비스 계정의 파드 patch 제한, Kyverno 설치 값·차트 | 다른 정책·F-09-11 |

## 3. 바뀔 것

| 파일 | 역할 | 내용 |
| --- | --- | --- |
| `deploy/policies/kyverno/policy-values.yaml` | 구현 | `leaderPodMark`(§4.1), 머리말 '정책 다섯' |
| `tools/ci/kyverno-policies.mjs` | 구현 | `POLICY_NAMES.leaderMark`, 값 검사, `leaderMarkPolicy`, 이미지 정책 조건 |
| `deploy/policies/kyverno/envs/{demo,staging,prod}/policies.yaml` | 생성 | 생성기로만 다시 만든다 |
| `deploy/policies/kyverno/README.md` | 문서 | 정책 다섯 표·새 정책·모드 |
| `.github/workflows/ci-kind.yml` | 구현 | f028 단계·상한·artifact·실패 수집·정리 |
| `deploy/policies/test/f028k-leader-pod-mark.test.mjs`(새), `deploy/policies/test/kyverno-policies.test.mjs`, `tools/ci/kyverno-policies.test.mjs` | 시험 | ① |
| `tools/local/e2e/kyverno.e2e.mjs` | 시험 | ②③ |
| `tools/ci/check-workflows.test.mjs`, `tools/ci/f09-8-t3.test.mjs` | 시험 | ④ |
| `tools/local/e2e/f028-leader-swap.e2e.mjs` | 시험 | ⑤ |
| `docs/devops.md`·`docs/infra.md`·`docs/security/asvs/queue-admission.md`·`tools/local/README.md` | 문서 | 적용·실행법·D-T31 경계 |
| `docs/BUILD_ORDER.md`·`docs/PROGRESS.md`·`docs/lanes/lane6-cleanup.md` | 기록 | R-1009 |

## 4. 계약

### 4.1 `peaket-leader-pod-mark`

```yaml
leaderPodMark:
  namespace: queue
  serviceAccount: admission-ctrl
  podNamePrefix: admission-ctrl-
  podLabel: { key: app.kubernetes.io/name, value: admission-ctrl }
  label: role
  labelValues: [leader]
  annotation: controller.kubernetes.io/pod-deletion-cost
  annotationValues: ["1000"]
```

- **객체**: `policies.kyverno.io/v1` `ValidatingPolicy`, 이름 `peaket-leader-pod-mark`. 데모 Audit/Ignore, 스테이징·운영 Deny/Fail, timeout 15. `resourceRules`는 pods `UPDATE`만.
- **matchConditions**: `request.userInfo.username == 'system:serviceaccount:queue:admission-ctrl'`, `object.metadata.namespace == 'queue'`.
- **validations**(모두 참):
  1. 대상: `object.metadata.name.startsWith('admission-ctrl-')`이고 `object.metadata.labels['app.kubernetes.io/name'] == 'admission-ctrl'`.
  2. 라벨: 바뀐 키는 `role`뿐이고 값은 `leader` 또는 없음. `oldObject`·`object` 지도를 양쪽에서 비교해 추가·변경·삭제를 본다.
  3. 주석: 바뀐 키는 `controller.kubernetes.io/pod-deletion-cost`뿐이고 값은 `"1000"` 또는 없음.
  4. 그 밖: `object.spec == oldObject.spec`, ownerReferences·finalizers·deletionTimestamp 그대로.
- **판정**(SA로 보낸다): 허용은 자기 파드의 `role=leader`·`pod-deletion-cost=1000`·둘 함께·둘을 `null`로 지움·같은 값 다시·빈 패치. 거부는 다른 앱 파드, 이름이 `admission-ctrl-` 밖, 다른 라벨·주석, `spec`(이미지)·finalizer·ownerReferences·deletionTimestamp 변경, `role≠leader`, 주석`≠1000`.
- **남는 위험**: 같은 워크로드의 다른 admission-ctrl 파드로 `role=leader`를 옮길 수 있다. 명령을 받은 파드가 실행 직전 Lease·세대를 다시 확인해 잘못 실행을 막는다(ADR-0056). '자기 파드만'은 파드 이름이 고정되지 않아 표현할 수 없다.
- **생성기**: `POLICY_NAMES.leaderMark`, `checkValues`가 모르는 칸·빈 값·네임스페이스 밖·DNS 이름 아님·빈 목록을 거부. `--check`가 바이트를 본다.

### 4.2 이미지 정책 UPDATE 범위

- `peaket-image-admission` `matchConditions`에 둘째 조건: `request.operation == 'CREATE' || (has(oldObject) && (본·초기·임시 이미지 목록이 oldObject와 다름))`. 목록은 `map(c, c.image)`, 없는 목록은 빈 배열로 본다.
- **까닭**: 리더 PATCH도 파드 UPDATE라 지금은 매번 Rekor·서명 검증을 부른다. 스테이징·운영은 `failurePolicy: Fail`이라 Rekor 장애가 리더 라벨을 막아 제어 끝점이 빈다.
- **지키는 것**: CREATE와 이미지가 바뀌는 UPDATE(본·초기·임시)는 모두 검증한다(D-T11 불변). v1.20.0이 `oldObject`를 못 보면 CREATE만 검증하는 대안 없이 멈춘다.

### 4.3 CI kind f028

- **순서**: 기존 Kyverno e2e 뒤(앞 단계가 모두 통과했을 때만) `node tools/local/cluster.mjs down` → `node tools/local/cluster.mjs f028` → `node --test --test-timeout=600000 tools/local/e2e/f028-leader-swap.e2e.mjs`.
- **상한·증거**: 단계 `timeout-minutes: 30`, 잡 `90 → 115`. `docs/review/measurements/F-02-8.json`을 `kind-f028-measurements` artifact로 올린다(`if: !cancelled()`).
- **실패 수집·정리**: `-n f028` 파드·Lease·Service·EndpointSlice·이벤트·`deploy/admission-ctrl` 로그. `always`에서 `PEAKET_CLUSTER=lane-obs-f028 node tools/local/cluster.mjs down || true`(메인 정리 뒤).
- **예상**: 이미지 빌드 5~8분 [가정]+클러스터 2~3+helm 1~2+e2e 1~2+정리 1 = **10~16분**.
- **비용**: 공개 저장소는 러너 분이 무료, 실제 비용은 회당 10~16분 벽시계. 주 1회 예약·kind 범위 develop 푸시에만 든다.

### 4.4 RV-04

`f028-leader-swap.e2e.mjs` ⑧ 뒤에 `F028K ⑤`를 더한다. `swap.killPath === 'exec'`와 `measure.killPath === 'exec'`를 단언하고, 폴백이면 `swap.killError`와 함께 실패한다. ⑦의 폴백 삭제는 정리용으로 남겨도 되지만 ⑤가 green을 막는다.

## 5. 시험 계획

| ID | 파일 | 본다 |
| --- | --- | --- |
| `F028K ①` | `deploy/policies/test/f028k-leader-pod-mark.test.mjs`(새), `deploy/policies/test/kyverno-policies.test.mjs`, `tools/ci/kyverno-policies.test.mjs` | 세 환경 다섯 정책, 새 정책의 이름·모드·UPDATE·SA/네임스페이스·판정식·값, 이미지 정책 조건(세 목록·CREATE 불변), 생성기 검사·`--check` 0, 기존 네 정책 유지. `[ASVS v5.0.0-13.2.2]` |
| `F028K ②` | `tools/local/e2e/kyverno.e2e.mjs` | `queue` SA·Role/RoleBinding과 Deny 사본으로 §4.1 판정을 `--as=...`로 본다(허용·거부 표 전부). `[ASVS v5.0.0-13.2.2]` |
| `F028K ③` | 같은 파일 | 서명 없는 파드를 데모에서 만든 뒤 이미지 정책 Deny 사본을 건다. 라벨만 바꾸는 PATCH는 허용, 이미지 변경은 거부, CREATE는 거부(D-T11 유지) |
| `F028K ④` | `tools/ci/check-workflows.test.mjs`, `tools/ci/f09-8-t3.test.mjs` | ci-kind 순서(메인 down→f028→e2e)·명령·단계 30분·잡 115분·artifact·실패 수집·always 정리, kind 범위 선택 |
| `F028K ⑤` | `tools/local/e2e/f028-leader-swap.e2e.mjs` | ⑧ 뒤에 `killPath=exec`·측정 JSON `killPath=exec` 단언(RV-04). ⑥~⑧은 그대로 3/3(로컬·CI) |

- **금지**: skip·only·retry·고정 대기·`as any`·`as unknown as`·외부 연결. kind 대기는 조건(정책 Ready·패치 결과·끝점·serving)으로만. `D-T11 ②`·`D-T54 ②`·`D-T33 ①·②`는 약화하지 않는다.

## 6. 게이트

| 게이트 | 명령(저장소 뿌리) |
| --- | --- |
| Kyverno 정적 | `node --test "deploy/policies/test/*.test.mjs"`, `node --test tools/ci/kyverno-policies.test.mjs`, `node tools/ci/kyverno-policies.mjs --check` |
| CI 고정 | `node --test tools/ci/check-workflows.test.mjs tools/ci/f09-8-t3.test.mjs` |
| kind | `cluster.mjs up`→`kyverno --env demo`→`node --test --test-timeout=900000 tools/local/e2e/kyverno.e2e.mjs`; `cluster.mjs f028`→`node --test --test-timeout=600000 tools/local/e2e/f028-leader-swap.e2e.mjs`→`f028-down`(Docker 잠금) |
| 메시·경보 | `node tools/ci/mesh-policies.mjs --check`, `node --test "deploy/platform/mesh/test/*.test.mjs"`, `node tools/ci/alert-check.mjs` |
| 문서 | `python -X utf8 tools/doc-check/check_all.py` |
| ASVS | `node tools/ci/asvs-report.mjs --scan deploy/policies --scan tools/local/e2e --json .cache/asvs-f028k.json`에서 13.2.2에 `F028K ①·②` |
| 역할·장부 | `pnpm lint`, `node tools/ci/roles-check.mjs --base origin/develop --head HEAD`, `node tools/ci/ledger.mjs --batch F-02-8 --require`(기록) |

- 장부는 F-02-8의 `Q-T12` 그대로다. 새 요구사항 ID 없이 ASVS·D-T31 정책 부분만 닫는다. `release-scope`는 `frozen-local` 그대로다.

## 실패 확인

기준선(2026-12-10, `44256cd33`):

- 정적: `kyverno-policies.test.mjs`(deploy) **16/16**, `tools/ci/kyverno-policies.test.mjs` **11/11**, `kyverno-policies.mjs --check` **exit 0**(정책 4개), `check-workflows.test.mjs` **67 통과·1 skip**(openssl 없음), `f09-8-t3.test.mjs` **10/10**, 새 e2e 둘 `node --check` 0. 지금 ci-kind 90분·f028 없음, e2e는 `killPath='delete'` 폴백.
- **시험 퍼스트**: ①은 다섯째 정책·`leaderPodMark` 없음, ②③은 정책 없음(무대 필요), ④는 f028·115분 없음으로 실패. ⑤는 제품 변경 없이 통과해야 하는 회귀다. `skip` 없음.

### 시험 역할(2026-12-10, `ses_d9fbfde70ffetr6o76Ydu9RNS1`, deepseek-v4.1-flash)

- **시험 퍼스트(red, 구현 전)**: `node --test "deploy/policies/test/*.test.mjs"` **15/20**(실패 5: 새 `f028k-leader-pod-mark` 4 + KV-01 정책 다섯), `node --test tools/ci/kyverno-policies.test.mjs` **11/15**(실패 4: leaderPodMark 원천·값 검증·다섯째 문서·KV-04 다섯), `node --test tools/ci/f09-8-t3.test.mjs` **9/11**(KIND ② 115분·F028K ④ f028 단계 없음), `node --test tools/ci/check-workflows.test.mjs` **67/69·1 skip**(F028K ④ 잡 상한 90). `node tools/ci/kyverno-policies.mjs --check` **exit 0**(아직 정책 넷, 구현이 `--write`를 빠뜨리면 1). 일곱 파일 `node --check` 0·eslint 0.
- **kind(실행)**: `cluster.mjs up`→`cluster.mjs kyverno --env demo`(Kyverno 3.10.0/appVersion v1.20.0)에서 `node --test --test-timeout=900000 tools/local/e2e/kyverno.e2e.mjs` **6/8**. 실패 2는 구현 전이라 정책·조건이 없어서다(`F028K ②` "staging/peaket-leader-pod-mark 정책이 없다", `F028K ③` "이미지 정책 matchConditions가 둘이 아니다(1)"). **v1.20 `oldObject` 지원 확인**: matchConditions에 `oldObject != null && object.spec.containers.map(c, c.image) != oldObject.spec.containers.map(c, c.image)`를 둔 ValidatingPolicy가 Ready가 되고, 라벨만 바꾸는 UPDATE는 통과, 이미지 변경 UPDATE는 `Policy … failed: 프로브: oldObject 조건이 참이다`로 거부됐다(계획 §4.2 조건 꼴 그대로). 지원하므로 D-T11을 약화하지 않는다.
- **kind(실행, F028K ⑤)**: `cluster.mjs f028`→`node --test --test-timeout=600000 tools/local/e2e/f028-leader-swap.e2e.mjs` **4/4**(⑥⑦⑧ + F028K ⑤). 측정 `docs/review/measurements/F-02-8.json`(실행 산출, 커밋하지 않음)은 `killPath: "exec"`, `killError: null`, `killToLeaderMs: 18286`, `cluster: lane-obs-f028`이다.
- **정리**: `cluster.mjs f028-down`·`PEAKET_CLUSTER=lane-obs-f028 cluster.mjs down`·메인 `cluster.mjs down`, Docker 잠금 `lane-f028-kyverno`(docker-2) 반납.
- **약화 없음**: skip·only·retry·고정 대기·`as any`·`as unknown as` 없음. `D-T11 ②`·`D-T54 ②`·`D-T33 ①·②`·`F028 ⑥~⑧` 단언은 그대로 두고 F028K ⑤만 더했다. kind 대기는 `waitPolicy`(Ready)·조건 대기 그대로다.

## 시험 결과

구현 담당(2026-12-11, `ses_d9f878807ffeBrJERsaeZaQaVd`, deepseek-v4.1-flash)이 시험 고정 `50478c376`(시험 `f8a581c1a`) 위에서 넣었다. 시험 파일과 `F028K ⑤` 단언은 고치지 않았다.

| 게이트 | 결과 | 비고 |
| --- | --- | --- |
| `node --test "deploy/policies/test/*.test.mjs"` | **20/20** | F028K ① 넷과 기존 KV-01·05·06·07·08·09 회귀 |
| `node --test tools/ci/kyverno-policies.test.mjs` | **15/15** | leaderPodMark 값 검사·다섯째 문서·`--check` 0 |
| `node tools/ci/kyverno-policies.mjs --check` | exit 0 | `생성 파일 3개가 원천과 같다`(정책 5개 × 환경 3개) |
| `node --test tools/ci/f09-8-t3.test.mjs` | **11/11** | KIND ② 115분과 F028K ④ |
| `node --test tools/ci/check-workflows.test.mjs` | **68 통과·0 실패·1 skip**(69개) | 새 F028K ④ 포함. skip은 `yaml`이 없을 때만 건너뛰는 기존 조건부 시험 하나(로컬 CI 밖) |
| `node --check tools/ci/kyverno-policies.mjs`·e2e 둘, `ci-kind.yml` YAML 파싱 | exit 0 | 문법 |
| `corepack pnpm lint` | exit 0 | 뿌리 ESLint |
| `python -X utf8 tools/doc-check/check_all.py` | 오류 0·경고 26 | 경고는 기존 문서·API 항목 |
| `node tools/ci/asvs-report.mjs --scan deploy/policies --scan tools/local/e2e --json .cache/asvs-f028k.json` | exit 0 | 13.2.2가 적용으로 보인다. 시험 고정 파일에는 `[ASVS v5.0.0-13.2.2]` 태그가 없어(시험 파일을 고치지 않는다) 태그 집계는 0이다. 기록 때 태그를 더할지는 시험 담당 몫으로 남긴다 |

### kind `F028K ②`·`③`(Kyverno, 클러스터 `peaket`)

`node tools/local/cluster.mjs up` → `node tools/local/cluster.mjs kyverno --env demo` → `node --test --test-timeout=900000 tools/local/e2e/kyverno.e2e.mjs` **8/8**(149.7초). 데모 정책 다섯(새 `peaket-leader-pod-mark` 포함)이 모두 Audit로 설치·준비됐고, `peaket-image-admission`의 `oldObject` 조건도 v1.20에서 Ready가 됐다. `F028K ②`는 queue의 admission-ctrl 서비스 계정(`--as`)으로 허용 5·거부 7을, 다른 서비스 계정·`default` 네임스페이스 음성 대조를 봤다. `F028K ③`은 라벨만 바꾸는 UPDATE가 서명 없는 파드에서도 통과하고 CREATE·이미지 변경 UPDATE는 거부되는 것을 봤다. 뒤에 `cluster.mjs down`으로 메인 클러스터를 내렸다.

### kind `F028K ⑤`(f028, 클러스터 `lane-obs-f028`)

`node tools/local/cluster.mjs f028` → `node --test --test-timeout=600000 tools/local/e2e/f028-leader-swap.e2e.mjs` **4/4**(31.6초, ⑥⑦⑧+F028K ⑤). 측정 JSON(실행 산출, 커밋하지 않음)은 `killPath: "exec"`, `killError: null`, `killToLeaderMs: 18057`(한도 26000), `expiryToLeaderMs: 5350`(한도 11000), `killToServingResumeMs: 19776`(한도 27000), `servingNeverDecreased: true`, `duplicateIncrements: 0`, `oldRenewAfterKill: 0`, `leaseTransitions: 2`다. 옛 리더 `admission-ctrl-6c68f9c86d-xhdmx`가 사라지고 새 리더 `admission-ctrl-6c68f9c86d-l9vlr`가 Lease·라벨·주석·끝점을 이어받았다. 뒤에 `f028-down`·`PEAKET_CLUSTER=lane-obs-f028 cluster.mjs down`·메인 `cluster.mjs down`으로 정리하고 Docker 잠금 `lane-f028-kyverno`(docker)를 놓았다. 측정 파일은 실행 전 상태로 되돌려 커밋하지 않는다.

### 넣은 것·남긴 것

- **넣은 것**: 원천 `leaderPodMark`와 생성기 `POLICY_NAMES.leaderMark`·값 검사·다섯째 정책, 이미지 정책 `matchConditions`의 UPDATE 범위, `ci-kind.yml`의 f028 단계(30분)·잡 115분·측정 산출물·f028 실패 수집·2단계 `always()` 정리, `deploy/policies/kyverno/README.md`·`docs/devops.md` §3.1·§4.3·§6.3·`docs/infra.md` §7·§8·`tools/local/README.md`·ASVS 13.2.2.
- **ASVS**: `queue-admission.md` 13.2.2를 `적용`으로 올리고 `F028K ①`(20/20·15/15)·`②`(kind 8/8 Deny)와 "자기 파드만은 표현할 수 없다"는 잔여 위험을 적었다. `F-09-11`은 20회 롤링·`pod-deletion-cost` 유무·serving 측정이 남아 `일부 완료` 그대로다.
- **roles-check**: `node tools/ci/roles-check.mjs --base origin/develop --head HEAD`가 `통과: 묶음 1개, 커밋 4개`다. 기록 R-1009는 이 몫이 아니어서 `docs/BUILD_ORDER.md`·`docs/PROGRESS.md`·`docs/lanes/lane6-cleanup.md`를 바꾸지 않았다.
- **손대지 않은 것**: 시험 파일(`deploy/policies/test/*.test.mjs`, `tools/ci/*.test.mjs`, `tools/local/e2e/kyverno.e2e.mjs`, `tools/local/e2e/f028-leader-swap.e2e.mjs`)과 `F028K ⑤` 단언, 서비스 코드, `docs/BUILD_ORDER.md`·`docs/PROGRESS.md`·`docs/lanes/lane6-cleanup.md`(기록 R-1009 몫).

## 7. 기차·기록

- **기차**: 3차 열차 `44256cd33` 뒤의 **다음다음 기차**다. 4차가 `develop`에 들어간 뒤 rebase·재시험.
- **계획 커밋**: 이 파일 하나만. `docs(plan): F-02-8-kyverno — Kyverno 이미지 입증 제한과 CI kind 배선 계획 (F-02-8, OPS-300)`. 꼬리말 `Role: plan`·`Agent-Session`·`Agent-Model: deepseek-v4.1-flash`·`Batch: F-02-8-kyverno`. 합치기·푸시는 하지 않는다.
- **기록(R-1009)**: BUILD_ORDER F-02-8(후속 완료)·F-09-11(D-T31 정책 부분 닫힘, 20회 롤링은 남음), PROGRESS R-1009, `lane6-cleanup.md`(배선·RV-04 닫힘), ASVS 적용, 이 계획 `## 시험 결과`에 CI 실행 ID·시간·측정.

## 기록

- **R-1009(2026-12-11, record)**: `docs/PROGRESS.md` R-1009(진행 로그의 옛 줄 R-997·R-998은 `docs/progress-archive.md` §6.18로 옮김), `docs/BUILD_ORDER.md` F-02-8·F-09-11 비고, `docs/lanes/lane6-cleanup.md`(RV-04·Kyverno·CI kind 닫힘, F-09-11 남은 몫), 장부 `docs/review/ledger/devops.md` D-T11을 기록했다. F-02-8 행은 `완료`, F-09-11 행은 `일부 완료` 그대로다.
- **ASVS 13.2.2 태그 0**: `F028K ①`(20/20·15/15)·`②`(kind 8/8, 스테이징 Deny 사본의 거부)를 근거로 `docs/security/asvs/queue-admission.md` 13.2.2를 `적용`으로 올렸다. 다만 시험 고정 파일(`50478c376`)에는 `[ASVS v5.0.0-13.2.2]` 태그가 없어 `asvs-report`의 태그 집계는 0이다. 시험을 고치지 않는 규칙에 따라 태그를 더하지 않았고, 이 0을 기록으로 남긴다. F-09-11은 20회 롤링·`pod-deletion-cost` 유무·serving 측정이 남아 `일부 완료`다.
- **게이트**: doc-check 오류 0, `records --check`·`ledger --check`·`release-scope --check`·`roles-check --base 44256cd33 --head HEAD` 통과. 커밋은 기록 문서와 이 계획만 담는다.

## 리뷰

### 시험 리뷰

**판정: 시험 고정(시험 결함 0).** 2026-12-10T23:45+09:00~2026-12-11T00:10+09:00, `ses_d9f9b08c5fferC3cBgCh4eyiuy`, deepseek-v4.1-flash. 시험 커밋 `f8a581c1a`(바탕 `44256cd33`, 계획 `ec9c13367`)의 시험 7파일과 계획만 봤다. 제품·`deploy/policies/kyverno/*`·`.github/workflows/ci-kind.yml`은 바뀌지 않았고, 시험과 계획 밖의 파일도 없다.

**다시 돌린 것(기준선 그대로).**

- `node --test "deploy/policies/test/*.test.mjs"` → 20개 중 15 통과·5 실패(새 `f028k` 4 + KV-01 다섯), `node --test tools/ci/kyverno-policies.test.mjs` → 15개 중 11 통과·4 실패(leaderPodMark 원천·값 검증·다섯째 문서·KV-04 다섯). 생성기 거부 사례는 20건(모르는 칸·빈 값·네임스페이스 밖·DNS 이름 아님·목록 중복)이다.
- `node --test tools/ci/f09-8-t3.test.mjs` → 11개 중 9 통과·2 실패(KIND ② 115분·f028 단계 없음), `node --test tools/ci/check-workflows.test.mjs` → 69개 중 67 통과·1 실패(F028K ④ 잡 상한 90)·1 skip(기존 조건).
- `node tools/ci/kyverno-policies.mjs --check` → exit 0, `생성 파일 3개가 원천과 같다`(아직 정책 넷). 시험은 생성 문서 다섯을 요구하므로 구현이 `--write`까지 해야 한다.
- 일곱 파일 `node --check` 0, `eslint` 0, `python -X utf8 tools/doc-check/check_all.py` → 오류 0(경고 26, 기존).
- **kind는 다시 돌리지 않았다.** 이 PC의 Docker는 다른 레인의 `lane4-demo-control-plane`이 쓰고 있고 `lane-obs-f028`·Kyverno·f028 클러스터가 없다. 정책·클러스터를 새로 만들지 않았다. 시험 담당 기록(`kyverno.e2e` 6/8, 실패 2는 정책·조건이 아직 없어서, f028 4/4 `killPath=exec`·`killError=null`, 측정 파일 되돌림, Docker 반납)을 근거로 받아들인다.

**본 것.**

- **①** 세 환경 다섯 정책, `peaket-leader-pod-mark`의 이름·모드(데모 Audit/Ignore, 스테이징·운영 Deny/Fail)·timeout 15·pods UPDATE·SA/네임스페이스 matchConditions·판정식(이름 접두사/앱 라벨/role/주석/spec/ownerReferences/finalizers/deletionTimestamp/없음), 이미지 정책 matchConditions 둘(네임스페이스+oldObject)·CREATE/이미지 변경 UPDATE 검증·required/verifyDigest 유지, `POLICY_NAMES.leaderMark`, 생성 파일 다섯과 머리말 `# 정책 다섯:`. `--check` 0은 구현 뒤 다섯 정책을 쓴 파일에서도 0이어야 한다.
- **②** `--as=system:serviceaccount:queue:admission-ctrl`로 허용 5(role·주석·둘 함께·같은 값·null)와 거부 7(다른 이름·앱 라벨·추가 라벨·role≠leader·주석≠1000·이미지 spec·finalizer)을 보고, 다른 SA(그림자)·default 네임스페이스는 평가되지 않는 음성 대조를 둔다. Role/RoleBinding은 queue와 default에 만들고 after에서 지운다.
- **③** 생성 파일의 이미지 정책 조건을 그대로 복사하고, v1.20이 `oldObject`를 못 보면 `waitPolicy` 실패로 멈춘다. CREATE는 서명 없는 이미지를 거부, 라벨만 바꾸는 UPDATE는 통과, 이미지 변경 UPDATE는 `E2E 이미지 서명`으로 거부한다. D-T11 ②의 기존 시험은 그대로다.
- **④** Kyverno e2e 뒤에 메인 down → `f028` → `--test-timeout=600000` 순서, 단계 30분·잡 115분, `kind-f028-measurements`(`!cancelled()`), `-n f028` 실패 수집(파드·Lease·Service·EndpointSlice·이벤트·admission-ctrl 로그), always 정리 둘(메인 뒤 f028)을 본다. f09의 KIND ②와 F028K ④가 같은 115·2단계 정리를 본다.
- **⑤** ⑧ 뒤에 `swap.killPath==='exec'`·`swap.killError===null`과 측정 JSON의 같은 값을 단언한다. force-0 삭제 폴백이면 ⑥~⑧이 초록불이어도 실패한다. f028 4/4 기록과 맞는다.

**안티패턴·약화 없음.** 새 시험에 `only`·`retry`·고정 대기·`as any`/`as unknown as`가 없고, `check-workflows`의 새 F028K ④도 이 파일의 기존 `!YAML` 조건부 skip을 따를 뿐 yaml이 있는 이번 실행에서는 실제로 돌았다. D-T11 ②·D-T54 ②·D-T33 ①·②·F028 ⑥~⑧의 단언은 바뀌지 않았고 F028K ⑤만 더했다.

**참고(막지 않음).** ②의 kind 표는 `ownerReferences`·`deletionTimestamp`를 따로 넣지 않고 ③의 정적 식 글 검사로 덮는다(`deletionTimestamp`는 클라이언트가 직접 설정할 수 없고, `ownerReferences`는 GC 어드미션 플러그인 권한과 얽힌다). finalizer kind 사례로 '그 밖' 식이 실제로 평가되는 것은 확인한다.

**roles-check.** 이 커밋을 `HEAD`로 `node tools/ci/roles-check.mjs --base origin/develop --head HEAD`를 돌렸다. 코드 커밋 3개(plan 1·test 1·review 1)로 시험 리뷰는 셌고, 남은 실패는 `[구성] F-02-8-kyverno - 코드 묶음에 impl 커밋이 없다` 하나다(구현·기록 R-1009는 다음 역할).

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | ses_d9fde8ad5ffe5ABYlAe6Q641KF | deepseek-v4.1-flash | 2026-12-10T15:20:00+09:00 | 2026-12-10T15:20:00+09:00 |
| test | ses_d9fbfde70ffetr6o76Ydu9RNS1 | deepseek-v4.1-flash | 2026-12-10T22:45:00+09:00 | 2026-12-10T23:40:00+09:00 |
| review | ses_d9f9b08c5fferC3cBgCh4eyiuy | deepseek-v4.1-flash | 2026-12-10T23:45:00+09:00 | 2026-12-11T00:10:00+09:00 |
| impl | ses_d9f878807ffeBrJERsaeZaQaVd | deepseek-v4.1-flash | 2026-12-11T00:10:00+09:00 | 2026-12-11T00:30:00+09:00 |

## 감독에게

1. **Kyverno 범위·이미지(추천: 다섯째 정책 + 이미지 UPDATE 범위).** 새 정책은 세 환경 공용 생성기, 데모 Audit, `queue` SA UPDATE만 본다. 같은 워크로드 안 라벨 이동은 남고 실행 직전 Lease 확인이 막는다. 이미지 정책은 이미지가 안 바뀐 UPDATE를 건너뛰어 리더 PATCH를 Rekor 장애에서 떼어 낸다. v1.20.0이 `oldObject`를 matchConditions에서 못 보면 D-T11을 약화하지 않고 멈춘다.
2. **CI kind 시간·비용(추천: 같은 잡 마지막).** 메인 클러스터를 내리고 f028을 세워 10~16분(빌드 5~8 [가정]), 잡 90→115·단계 30. 공개 저장소는 분이 무료라 비용은 벽시계뿐이고 주 1회·kind 범위 푸시에만 든다. 115분을 넘으면 별도 잡 후속.
3. **F-09-11(추천: 정책만 이 묶음).** D-T31의 "다른 앱 파드 주석"은 ②가 닫고, 20회 롤링·주석 유무·serving 측정은 F-09-11에 남겨 그 행을 '일부 완료'로 둔다.
4. **ASVS 13.2.2(추천: 적용).** `F028K ①·②` 태그와 kind Deny를 근거로 올리고, 같은 워크로드 안 라벨 이동 위험은 구현 위치에 적는다. '자기 파드만'은 표현할 수 없어 부분 적용을 유지하면 닫히지 않는다.
