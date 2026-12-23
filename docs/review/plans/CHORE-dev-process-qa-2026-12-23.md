# 작업 계획: CHORE-dev-process-qa-2026-12-23(구현 뒤 플랫폼 QA로 절차 바꾸기)

- **무엇**: [ADR-0523](../../adr/0523-build-first-then-platform-qa.md)의 구현이다. 검토 기록이고 규범이 아니다. 정본은 [docs/architecture.md](../../architecture.md) §8.6과 그 ADR이다.
- **등급**: C [가정]. 개발 도구와 문서다. 제품 코드는 바뀌지 않는다.
- **차례**: 계획 → 시험 → 시험 리뷰 → 구현(ADR-0372). 이 작업은 새 절차가 `develop`에 들어가기 전에 시작했으므로 지난 절차로 끝낸다.

## 1. 바꾸는 것

| 파일 | 담당 | 내용 |
| --- | --- | --- |
| ADR-0523, architecture §8.5·§8.6, BUILD_ORDER, PROGRESS, onboarding, devops §2.2, `CLAUDE.md` | 계획 | 새 절차와 적용 경계 |
| `tools/ci/roles-check-build.test.mjs`(새 파일) | 시험 | RB-01~RB-11 |
| `tools/ci/claude-hooks-merge.test.mjs` | 시험 | RB-12 |
| `tools/ci/roles-check.mjs`, `tools/claude-hooks/roles-gate.mjs`, `tools/ci/README.md`, `tools/claude-hooks/README.md` | 구현 | 아래 2 |

지난 절차의 검사는 한 글자도 바뀌지 않아야 한다. `tools/ci/roles-check.test.mjs`는 고치지 않고 모두 통과해야 한다.

## 2. 공개 인터페이스

명령줄 인자와 끝 코드는 그대로다. 역할 값에 `build`·`qa`를 더한다. `build`나 `qa` 커밋이 하나라도 든 묶음을 '새 절차 묶음'이라 부른다.

출력 줄(글자 그대로):

- 묶음 줄: `묶음 <ID>: 구현 커밋 <k>개(build a·qa b·record c)`. `qa` 커밋이 있으면 `구현` 대신 `QA`다. 지난 절차 묶음의 줄은 지금 그대로다(`build`·`qa`를 세지 않는다).
- 실패 줄은 지금처럼 `실패: [<검사 이름>] <묶음 ID> <짧은 해시 또는 -> <까닭>`이다.

## 3. 수용 기준

| ID | 기준 |
| --- | --- |
| RB-01 | `build` 커밋 하나가 제품 코드·시험 파일·문서를 함께 바꿔도 통과한다. 계획 파일, 담당 표, 다른 역할 커밋이 없어도 된다. 묶음 줄은 `구현 커밋 1개(build 1·qa 0·record 0)`이다 |
| RB-02 | 새 절차 묶음에 `build`·`qa`·`record` 밖의 역할(`plan`·`test`·`impl`·`review`·`review-fix`·`verify`·`doc`) 커밋이 섞이면 `[구성]` 실패 하나다. 까닭에 섞인 역할 이름과 `ADR-0523`이 든다. 지난 절차의 차례·구성·계획 파일 실패를 덧붙이지 않는다 |
| RB-03 | `--base` 커밋에 `docs/review/plans/<ID>.md`가 있는 묶음에 `build`나 `qa` 커밋이 있으면 `[구성]` 실패다. 까닭에 그 경로와 '지난 절차'가 든다. 계획 파일이 바탕에 없고 범위 안에서 `build` 커밋이 더한 것은 막지 않는다 |
| RB-04 | 같은 세션이 범위 안에서 `build`와 `qa` 커밋을 함께 맡으면, 묶음이 달라도 `[세션]` 실패다. 까닭에 세션 ID·`build`·`qa`가 든다 |
| RB-05 | 같은 세션이 새 절차 묶음에서 `build`와 `record`를, 또는 `qa`와 `record`를 함께 맡아도 통과한다. 한 세션이 지난 절차 묶음의 역할 하나와 다른 새 절차 묶음의 `build`를 함께 맡아도 통과한다 |
| RB-06 | `qa` 커밋은 시험 파일(지금의 시험 파일 규칙), 문서(지금의 문서 허용 경로), `loadtest/`, `tools/web-checks/`만 바꾼다. 그 밖의 경로마다 `[코드 경로]` 실패이고 까닭에 경로가 든다 |
| RB-07 | `qa` 커밋이 있는 묶음은 머리 커밋에 `docs/review/qa/<ID>.md`가 있고 공백 아닌 글이 있다. 없거나 비면 `[QA 문서]` 실패이고 까닭에 경로가 든다. `build`만 있는 묶음에는 요구하지 않는다 |
| RB-08 | `qa` 커밋이 있는 묶음은 `.md` 아닌 파일을 바꾼 마지막 `build` 커밋 뒤에 `qa` 커밋이 있다. 없으면 `[차례]` 실패다. `.md`만 바꾼 `build` 커밋이 뒤에 오는 것은 된다 |
| RB-09 | 새 절차 묶음에도 `Batch`·`Agent-Session` 꼬리말과 합치기 커밋 금지, `record` 커밋은 문서만 바꾸는 규칙은 그대로다. `build`·`qa` 커밋에 `Batch-Grade`·`Review-Of`·`Batch-Kind`·`Batch-Order`·`Fix-By`·`Finding`을 달면 `[꼬리말]` 실패다 |
| RB-10 | 진행 중인 작업: 범위에 지난 절차 묶음과 새 절차 묶음이 함께 있으면 저마다 자기 규칙으로 본다. 지난 절차 묶음의 줄과 실패는 새 절차 묶음이 없을 때와 같다. `record` 커밋만 있는 묶음은 지금처럼 '기록만'이다 |
| RB-11 | `Role` 값이 목록 밖일 때의 까닭 글에 `build`와 `qa`가 든다 |
| RB-12 | 훅이 역할 확인 실패로 물을 때의 까닭 글에 새 작업은 `Role: build`로 커밋한다는 말과 `ADR-0523`이 든다. 지금 든 말(§8.6 위치, 예외는 소유자가 정함)은 남는다. 새 절차로 맞게 커밋한 가지를 로컬 `develop`에 `--ff-only`로 합치면 묻지 않는다 |

## 4. 정한 세부(추천 적용 2026-12-23)

1. 적용 시각 줄은 두지 않는다. 진행 중인 작업을 가르는 것은 표시와 바탕의 계획 파일이다(ADR-0523 결정 6).
2. 핵심 규칙을 시험했는지는 도구가 보지 않는다. 어떤 코드가 핵심 규칙인지 커밋만으로 알 수 없다. QA가 장부로 확인한다.
3. 장부와 지시서 도구(`ledger.mjs`·`brief.mjs`)는 고치지 않는다. QA 담당이 기능마다 `--batch <기능> --require`를 돌린다.

## 실패 확인

구현 전 트리(`abee1397d` + 시험)에서 돌렸다(2026-12-23).

| 명령 | 시험 | 실패 | 까닭 |
| --- | --- | --- | --- |
| `node --test tools/ci/roles-check-build.test.mjs` | 23 | 23 | `build`·`qa`가 역할 목록 밖이라 `[꼬리말]` 실패가 나고, 묶음을 지난 절차의 코드(또는 기록만) 묶음으로 본다. 약 47초 |
| `node --test tools/ci/claude-hooks-merge.test.mjs` | 17 | 2 | 새로 더한 RB-12 ①(까닭에 `Role: build`가 없음)·②(맞는 새 가지인데 물음). 기존 15개는 통과 |

처음부터 통과한 새 시험은 없다. 다만 RB-09의 꼬리말·합치기·`record` 규칙, RB-10의 지난 절차 묶음 견주기, RB-12의 지난 안내는 지금도 맞는 동작이다. 같은 시험 안의 새 묶음 단언 때문에 실패한다.

바탕(고치지 않은 시험): `roles-check.test.mjs` 126개 통과(네 파일을 함께 돌려 약 72분), `claude-hooks.test.mjs` 23개 통과, `claude-hooks-push.test.mjs` 21개 통과.

## 시험 이의

## 리뷰

## 시험 결과

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | dbb5be24-plan | claude-opus-5-6 | 2026-12-23T14:12+09:00 | 2026-12-23T14:42+09:00 |
| test | dev-process-test-1 | claude-opus-5-6 | 2026-12-23T14:43+09:00 | 2026-12-23T16:01+09:00 |
