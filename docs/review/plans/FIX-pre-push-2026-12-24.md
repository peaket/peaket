# FIX-pre-push-2026-12-24: 푸시를 막는 나머지 검사

계약 깨짐은 [CONTRACT-breaks-2026-12-24](CONTRACT-breaks-2026-12-24.md)에 있고, 소유자 승인으로 풀렸다. 여기는 그 밖에 푸시하면 막힐 것을 고친 결과와 소유자가 정할 것이다. 검사를 끄거나 예외를 등록하지 않았다.

## 고친 것

| 검사 | 까닭 | 고침 |
| --- | --- | --- |
| `lint-guard` | 공연 등록 시험이 보안 규칙을 주석으로 끄고 요소 흉내를 고쳤다 | 흉내 메서드 둘을 공용 시험 실행부(`render.test.harness.mjs`)의 요소에 넣고 주석을 지웠다 |
| `tools-check`의 `F0410P ③` | 규칙 시험 파일이 18개라고 적혀 있는데 `cf5dba1e1`이 `ci-signal.test.yaml`을 더해 19개다. 늘어난 것은 맞는 파일이다 | 수를 적지 않는다. 시험이 관측 폴더의 원문을 따로 세어 도구가 센 수와 견준다 |
| `tools-check`의 `BAS-010 LOCK ⑧ ㉯` | 저장소 파일 목록이 1.11MB가 돼 시험 도우미의 출력 상한(1MB)에서 잘렸다 | 상한을 64MB로 올리고, 실패하면 진짜 까닭을 보인다 |

- 새 `F0410P ③`은 규칙 파일을 규칙 폴더 밖에 두면 실패하고, 장애 훈련 갈래의 `control-plane.yaml`을 넣어도 통과하는 것을 확인했다. 그 갈래(`night3/gameday`)도 같은 줄을 고쳤으니 합칠 때 이쪽 것을 남긴다.

## 소유자가 정한 것(2026-12-25, D25-1~4)

아래 넷을 모두 추천대로 승인했고 FIX-pre-push-2026-12-25에서 구현했다.

- **마이그레이션 넷:** 선택지 가. 제약을 `NOT VALID`로 더한 뒤 같은 파일에서 검증한다. 옛 파일과 새 파일로 빈 DB에 끝까지 적용한 스키마가 core·identity·ticket 모두 글자 그대로 같다.
- **개발용 DB:** `peaket-dev-postgres`의 적용 기록에서 네 줄의 해시만 바꿨다. 앞뒤 전체 덤프를 견줘 그 네 줄만 다른 것을 보았고, 실행기의 확인만 실행도 어긋남이 없다. 백업은 `D:/docker-backup-2026-12-24/peaket-dev-postgres-before-hash-2026-12-25.sql`이고 다른 컨테이너에 복원해 행 수를 맞춰 봤다. 시드 스냅샷에는 이 네 파일의 기록이 없고 복원 때 적용 기록을 쓰지 않아 고칠 것이 없다.
- **예외:** 아래에 적은 Squawk 한 파일과 비밀 탐지 한 묶음을 그대로 넣었다.
- **역할 예외:** `docs/lanes/coord.md`에 적었다.

네 파일을 옛 해시로 적용한 다른 로컬 DB는 `CHECKSUM_DRIFT`로 멈춘다. 새로 만들거나 같은 방법으로 해시를 맞춘다.

## 정하기 전에 적은 선택지

### 1. 마이그레이션 넷이 `NOT VALID` 없이 제약을 더한다(`migration-check`의 `n1`)

- 대상은 core `0086`, identity `0046`·`0047`, ticket `0028`이고 모두 원격에 없다.
- **고치지 않았다.** 실행기(`packages/platform/src/migrations.ts`)는 적용한 파일의 해시를 남긴다. 파일이 바뀌면 `CHECKSUM_DRIFT`로 멈춘다. 이미 적용한 로컬 DB가 모두 멈춘다.
- `n1`은 파일마다 보므로 뒤에 새 마이그레이션을 더해도 풀리지 않는다. `n1`에는 예외 표도 없다.

| 선택지 | 얻는 것 | 치르는 것 |
| --- | --- | --- |
| 가. 네 파일을 고치고 로컬 DB의 그 네 줄 해시를 새 값으로 바꾼다 **(추천)** | 검사가 규칙대로 통과한다. 끝 모양(제약)은 지금과 같다 | 로컬 DB와 시드 스냅샷마다 해시를 한 번 고쳐야 한다. 빠뜨린 DB는 멈춘다 |
| 나. 네 파일을 고치고 로컬 DB를 새로 만든다 | 가와 같고 해시를 손대지 않는다 | 로컬 시드를 다시 만든다 |
| 다. `n1`에 파일별 예외 표를 만든다 | 로컬 DB는 그대로다 | 검사에 빠져나갈 길이 생긴다 |

원격에 올리면 네 파일은 더 고치기 어렵다. 그래서 푸시 전에 정하는 편이 낫다.

### 2. Squawk가 막는 ops `0070` 두 건

이미 원격에 있어 고치지 않는다. 지금 예외로 두어도 안전하다고 보는 까닭은 이렇다.

- **3행 `ban-drop-constraint`:** 승인 종류 검사를 지운 바로 뒤 같은 트랜잭션에서 더 넓은 목록으로 다시 더한다. `NOT VALID`로 더하고 `VALIDATE`하는, `docs/devops.md` §7.2가 시키는 꼴이다. 옛 값은 모두 새 목록에 있다.
- **41행 `require-concurrent-index-creation`:** 같은 파일이 방금 만든 빈 표 `payment_ops_action`의 색인이라 기다릴 쓰기가 없다.
- 운영 DB가 아직 없다(ADR-0525). 같은 꼴의 ops `0060`·`0061`·`0062`도 같은 까닭으로 이미 예외에 있다.

승인하면 `tools/ci/squawk-exceptions.json`에 넣을 줄이다.

```json
  "services/ops-svc/migrations/0070_payment_ops_tools.sql": {
    "rules": [
      "ban-drop-constraint",
      "require-concurrent-index-creation"
    ],
    "reason": "FEAT-payment-ops-tools ops 0070(ADR-0477). approval_request 종류 검사 바꾸기는 0060·0062와 같은 꼴(DROP 뒤 NOT VALID로 더하고 VALIDATE)이고 옛 값을 모두 담는다. 색인은 같은 파일에서 만든 빈 새 표 payment_ops_action의 것이라 트랜잭션 안에서 만든다. 운영 DB는 아직 없다",
    "expiresAt": "2027-06-30"
  },
```

원격에 없는 새 마이그레이션 30개도 Squawk에 더 걸릴 수 있다. Squawk가 이 PC에 없어 확인하지 못했다.

### 3. 비밀 탐지 두 건은 진짜 비밀이 아니다

gitleaks 실행 파일이 이 PC에 없다. 그래서 CI 규칙(`generic-api-key`)을 옮겨 적은 스크립트로 두 커밋이 더한 줄을 모두 보았다. 커밋마다 정확히 한 줄이 걸렸고 CI의 결과 수와 같다.

| 커밋 | 자리 |
| --- | --- |
| `baa60f2d8` | `services/payment-svc/test-int/reconciled-ledger-day.int.test.ts` 281행 |
| `eb73233a1` | `docs/review/plans/FIX-reconciled-ledger-double-2026-12-18.md` 128행 |

- 둘은 같은 글자다. 시험이 지어낸 취소 멱등 키이고, 영어 낱말을 붙임표로 이은 것이다. 외부 서비스의 키가 아니고 무작위 값도 아니다. 진짜일 가능성은 찾지 못했다.
- 이력에 남은 것이라 지금 파일을 고쳐도 없어지지 않는다. 승인하면 `tools/ci/gitleaks.toml` 끝에 넣을 줄이다. 두 파일의 이 꼴만 푼다.

```toml
[[allowlists]]
description = '''대사 완료 원장 시험(R-T16 ⑭)이 지어낸 취소 멱등 키와 그 계획 문서의 같은 글자(커밋 baa60f2d8·eb73233a1). 어느 결제의 키도 아니다'''
condition = 'AND'
targetRules = ['generic-api-key']
paths = ['''^services/payment-svc/test-int/reconciled\-ledger\-day\.int\.test\.ts$''', '''^docs/review/plans/FIX\-reconciled\-ledger\-double\-2026\-12\-18\.md$''']
regexes = ['''^cancel\-[a-z]{6}\-[a-z]{5}\-a1$''']
```

**아직 올리지 않은 커밋에도 후보가 14줄 있다.** 같은 스크립트로 보았다. gitleaks에는 흔한 낱말을 빼는 목록이 더 있어 실제로는 적게 걸릴 수 있다. 줄을 모두 읽었고 진짜 비밀은 없었다. 아래에 자리만 적는다. 푸시 전에 고쳐도 이력에 남으므로, CI에 걸린 것만 같은 방법으로 넣는다.

| 무엇 | 자리 |
| --- | --- |
| 시험용 내부 토큰 이름 | `abuse-handover.int.test.ts` 19, `gate-flag-review-grpc.test.ts` 7, `partner-todo-sources-env.int.test.ts` 33, `partner-todo-staff.test.ts` 15, `partner-todo-settlement.test.ts` 15, `partner-todo-gate.test.ts` 14 |
| 브라우저 저장 자리 이름 | `wizard.test.screen.mjs` 18, `cart.ts` 427, `subscription/model.ts` 56 |
| 차례대로 센 글자로 만든 시험 값 | `unlock.test.mjs` 9, `demo-images.test.mjs` 282 |
| 변수 이름·표본 이름·문서의 낱말 | `device-key.int.test.ts` 311, `render.test.policy.mjs` 13, `FEAT-partner-urgent-notice-2026-12-22.md` 113 |

### 4. 역할 확인(`roles-check`)은 푸시 때 한 번 묻는다

- 정식 방법이 있다(ADR-0516). 훅은 `76813027d`까지 쌓인 실패를 따지지 않고, 그 뒤의 실패는 소유자에게 묻는다. 소유자가 받아들이면 푸시된다. 받아들인 예외는 `docs/lanes/coord.md`에 적는다. CI에는 이 검사가 없다.
- 그래서 실제로 묻는 것은 228건이 아니라 **3건**이다.
  - `FIX-hold-false-end-2026-12-22` 둘: 소유자가 이미 예외로 받아들였다(coord.md).
  - `DOCS-return-shipping-fee-2026-12-24`의 `acc274f9c`: 한 세션이 계획과 기록을 함께 맡았다. 문서 묶음이다. **아직 받아들인 기록이 없다.** 추천은 이번만 예외다.
- 무인 모드에서는 훅이 묻지 않고 막는다. 푸시는 소유자가 있을 때 한다.

## `tools/ci` 시험

- 파일 126개를 하나씩 돌렸다. 125개가 통과했다. 나머지 하나인 `roles-check.test.mjs`는 끝까지 보지 못했다. 시험이 git을 수천 번 띄워 이 PC에서 한 시간이 넘어도 끝나지 않아 멈췄다. 대표 6개(RC-01~04·106·126)는 통과했다. 새 절차를 보는 `roles-check-build.test.mjs`도 통과했다.
- **`changes.test.mjs`는 멈춘 것이 아니다.** 이 PC에서 556초가 걸려 45개가 모두 통과했다. 시험마다 임시 저장소를 만들며 git과 Node를 여러 번 띄우는데, 이 PC는 git 한 번에 0.1~0.15초가 든다.
- **CI 시간 제한에는 걸리지 않는다.** 2026-12-18 CI에서 이 시험은 하나에 0.1초쯤이었다. `roles-check.test.mjs`도 126개에 88초였다. `tools/ci` 시험 전체는 4분 2초, 잡의 제한은 15분이다.
- 파트너 앱 시험 1,813개와 `lint-guard`도 통과했다.
