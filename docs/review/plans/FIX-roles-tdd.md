# FIX-roles-tdd 계획 — 역할 확인을 시험 먼저·시험 고정 차례로 바꾼다(ADR-0372)

- 기능 ID: FIX-roles-tdd(기능 표 밖의 고침, 갈래 감독)
- 가지: `coord/FIX-roles-tdd-agrade`, 작업 폴더 `D:/ticketpass-coord-roles`(2026-11-23 이어받음, 0절)
- 근거: [ADR-0372](../../adr/0372-tdd-frozen-tests-no-post-impl-review.md) 결정 5, [docs/architecture.md](../../architecture.md) §8.6 '역할 나누기'의 구성·차례·계획 파일 줄
- 등급: B(진행 도구). 이 고침 자체도 ADR-0372 차례(계획 → 시험 → 시험 리뷰 → 구현)로 한다.

## 0. 이어받음(2026-11-23)

- 소유자 결정("이어받아 함께 끝내기")으로 새 가지 `coord/FIX-roles-tdd-agrade`, 작업 폴더 `D:/ticketpass-coord-roles`, 기준 커밋 `0d653bfa5`(그때의 `origin/develop`)에서 잇는다. 옛 가지 `feature/coord-FIX-roles-tdd`·폴더 `D:/ticketpass-coord-tdd`는 그대로 두고 고치지 않는다.
- 앞 시험 세션(세션 ID 모름)이 커밋하지 않고 멈춘 변경(`tools/ci/roles-check.test.mjs` 553줄, 이 파일 5줄)을 감독이 커밋하지 않은 채 새 폴더로 옮겼다. 시험 파일은 새 시험 담당이 이어받아 마무리한다. 이 파일 5줄은 2절 T9 줄과 3절 시험 14~17로, 규칙·시험 목록이라 계획 몫이다. 이번 plan 커밋에 넣어 계획으로 받는다(T1~T8과 시험 1~13은 그대로).
- 이 가지 범위에도 plan 커밋이 있어야 한다. 첫 계획 커밋 `549d7f0c7`은 이미 develop에 있어 범위(`origin/develop..HEAD`) 밖이므로, 범위에 plan 커밋이 없으면 roles-check가 `[구성]`으로 실패한다.
- 이 묶음을 마친 뒤 같은 가지에서 FIX-roles-agrade(ADR-0381)를 따로 한다.

## 1. 바꿀 파일

- `tools/ci/roles-check.mjs`(구현 담당)
- `tools/ci/roles-check.test.mjs`(시험 담당)
- 공개 인터페이스는 그대로다: `node tools/ci/roles-check.mjs [--base] [--head] [--root]`, 끝 코드 0·1·2, 출력 줄 꼴(`실패: [<검사>] …`, `묶음 <ID>: <종류> 커밋 …`, `통과: …`). 묶음 종류 이름(`코드`·`코드(정방향)`·`시험만`·`문서`·`기록만`)도 그대로다.

## 2. 규칙(ADR-0372 결정 5)

| 번호 | 대상 | 규칙 | 실패 꼴 |
| --- | --- | --- | --- |
| T1 | 시험 먼저 코드 묶음(`Batch-Order` 없음, 구현 있음) | 구성: plan·test·review·impl이 하나 이상씩. verify는 없어도 된다 | `[구성] 코드 묶음에 <빠진 역할> 커밋이 없다` |
| T2 | 시험 먼저 코드 묶음 | 차례: 처음 나온 커밋끼리 plan < test < review < impl. verify가 있으면 plan·test·impl 뒤(지금과 같음) | `[차례] 첫 <r> 커밋이 첫 <q> 커밋보다 먼저 왔다` |
| T3 | 시험 먼저 코드 묶음, 시험만 묶음 | 시험 고정: 시험 파일(`isTestPath`)을 바꾼 마지막 시험 쪽 커밋(`acting === 'test'`)보다 뒤에 review 커밋(계획 파일 '리뷰' 절을 바꿔 센 것)이 있다 | `[차례] 시험 파일을 고친 마지막 시험 쪽 커밋 뒤에 review 커밋이 없다(시험 고정 전 시험 리뷰, ADR-0372)` — 그 시험 쪽 커밋의 해시를 단다 |
| T4 | 정방향 묶음(`Batch-Order: impl-first`) | 구성: plan·test·impl. review·verify는 없어도 된다. 있으면 지금의 FORWARD 차례(review·verify는 첫 test·impl 뒤)를 지킨다. T3은 쓰지 않는다 | 지금과 같은 꼴 |
| T5 | 시험만 묶음(`Batch-Kind: test-only`) | 구성: plan·test·review. verify는 없어도 된다. 차례 plan < test < review(지금과 같음) | 지금과 같은 꼴 |
| T6 | 모든 비문서 묶음 | 마지막 verify가 마지막 고침보다 뒤라는 규칙은 verify 커밋이 있을 때만 본다(지금과 같음) | 지금과 같음 |
| T7 | 계획 파일 | 비문서 묶음: '실패 확인'·'담당 표'는 늘 요구. '리뷰'는 그 묶음에 review 커밋이 있거나 T1·T5 묶음이면 요구. '검증'은 verify 커밋이 있을 때만 요구. 문서 묶음은 지금과 같다('리뷰'·'담당 표') | `[계획 파일] <경로>에 '<절>' 절(## 또는 ###)이 없다` / `… 절이 비었다` |
| T9 | 정방향에서 시험 먼저로 바꾸기 | plan 커밋 꼬리말 `Batch-Order`의 값은 `impl-first`·`test-first` 둘이다. 그 묶음의 plan 커밋 가운데 `Batch-Order`를 단 **마지막** 커밋의 값이 그 묶음의 차례다. `test-first`면 T1~T3을 쓰는 시험 먼저 코드 묶음(종류 이름 `코드`)이다. 바꾸는 `test-first` plan 커밋은 첫 test·첫 impl 커밋보다 앞서야 한다(일이 시작된 뒤에는 바꾸지 못한다, 지금 impl-first의 '늦다' 규칙과 같은 꼴). 다른 값은 지금처럼 `[꼬리말]` 실패 | `[차례] Batch-Order를 단 plan 커밋이 첫 <test·impl> 커밋보다 늦다(…)` / `[꼬리말] …` |
| T8 | 그대로 둠 | 꼬리말, 범위(합치기 커밋), 구현 커밋의 시험 파일 금지, 코드 경로, 세션 한 역할, review·verify 커밋이 자기 절을 바꿔야 셈, review-fix는 첫 review·verify 뒤, Fix-By: impl 앞의 Fix-By: test, 담당 표 | 지금과 같음 |

- 2026-11-23 앞에 시작해 `Batch-Order` 없이 옛 시험 먼저 차례(plan < test < impl < review)로 간 묶음은 T2에서 실패한다. 받아들인다(갈래에는 그런 실패를 합치기 막음으로 보지 말라고 알렸다).

## 3. 시험 목록(시험 담당)

`tools/ci/roles-check.test.mjs`에 이미 있는 가짜 저장소 만들기 도우미를 써서 아래를 더한다. 시험 이름에 `ADR-0372 T<번호>`를 단다. 기존 시험 가운데 위 규칙과 어긋나는 기대(예: 코드 묶음에 verify가 없으면 실패, 시험 먼저 코드 묶음에서 review가 impl 뒤)는 새 규칙에 맞게 고치고, 무엇을 왜 고쳤는지 '실패 확인' 절에 적는다.

1. T1 통과: plan → test → review → impl(계획 파일에 '실패 확인'·'리뷰'·'담당 표', '검증' 절 없음) — 통과(끝 코드 0)
2. T1 실패: plan → test → impl(review 없음) — `[구성]`에 review
3. T2 실패: plan → test → impl → review — `[차례] 첫 impl 커밋이 첫 review 커밋보다 먼저 왔다`
4. T3 통과: plan → test → review → review-fix(Fix-By: test, 시험 파일) → review → impl — 통과
5. T3 실패: plan → test → review → review-fix(Fix-By: test, 시험 파일) → impl — 고정 실패, 해시는 그 review-fix 커밋
6. T3 실패(시험 이의): plan → test → review → impl → test(시험 파일) — 고정 실패. 같은 차례 뒤에 review가 하나 더 오면 통과
7. T3 경계: 시험 쪽 커밋이 시험 파일을 바꾸지 않고 `.md`만 바꿨으면 고정 실패가 아니다
8. T4 통과: `Batch-Order: impl-first`로 plan → impl → test(review·verify 없음) — 통과
9. T4 차례 유지: 정방향 묶음에서 review가 첫 test보다 먼저면 지금처럼 `[차례]` 실패
10. T5 통과: test-only로 plan → test → review(verify 없음) — 통과. review 없으면 `[구성]`
11. T6: 시험 먼저 코드 묶음에 verify가 있고 그 뒤에 impl 고침이 오면 지금처럼 `[차례] 마지막 코드 고침 커밋 뒤에 verify 커밋이 없다`
12. T7: verify 없는 묶음에 '검증' 절이 없어도 통과. verify가 있는데 '검증' 절이 없으면 실패. T1 묶음에 '리뷰' 절이 없으면 실패. 정방향 묶음에 review가 없고 '리뷰' 절이 없어도 통과
13. 문서 묶음은 그대로(계획·작성·리뷰, 기존 시험 유지)
14. T9 통과: plan(`Batch-Order: impl-first`) → plan(`Batch-Order: test-first`) → test → review → impl — `코드` 묶음으로 통과
15. T9 실패: plan(impl-first) → test → plan(test-first) → review → impl — `[차례]` 늦다 실패
16. T9: `Batch-Order: test-first`만 단 plan → test → review → impl도 통과(꼬리말 없는 것과 같다). 잘못된 값(예 `tdd`)은 `[꼬리말]` 실패
17. T9: plan(test-first) → plan(impl-first) → impl → test면 마지막 값 impl-first로 `코드(정방향)` 통과

## 4. 실패 확인

시험 담당 `coord-rolestdd-test-942875dc`가 앞 시험 세션의 미완 변경(0절)을 이어받아 마무리했다(2026-11-23).

- 명령: `node --test tools/ci/roles-check.test.mjs`. 구현 전 트리(`tools/ci/roles-check.mjs`는 이 가지 범위에서 바뀌지 않음, plan 커밋 `f95f74452` 위)에서 돌렸다.
- 결과: 시험 105개 가운데 통과 47, 실패 58. 실패는 모두 옛 규칙(review는 impl 뒤, verify·'검증' 절 필수, `Batch-Order: test-first`는 틀린 값, 시험 고정 없음)에서 나온 줄 때문이다.
- 새 시험 21개(RC-85~RC-105, 이름에 `ADR-0372 T<번호>`와 3절 번호): 실패 19. 처음부터 통과 2개.
  - RC-94(T4, 3절의 9): 정방향 묶음의 review가 첫 test보다 먼저면 `[차례]`인 것은 지금 동작 그대로라서다.
  - RC-101(T7, 3절의 13): 문서 묶음 규칙은 바꾸지 않아서다.
- RC-92(T3 시험만 묶음 고정)는 3절 목록 밖이지만 2절 T3의 대상 칸('시험만 묶음')에 근거가 있어 두었다.
- 이어받은 뒤 더한 것: RC-87(T2)에 '첫 review가 첫 test보다 먼저' 사례, RC-89(T3)에 'review 뒤 시험 파일을 바꾼 시험 쪽 커밋이 둘이면 해시는 마지막 것' 사례. 새 시험 이름을 RC-NN 꼴로 고쳤다(옛 이름은 `ADR-0372 T1 ①` 꼴이었다).
- 고친 기존 시험 51개(실패 39, 처음부터 통과 12):
  - 까닭 1(T2·T3): 좋은 코드 묶음(`codeBatch`)과 사례 차례를 plan → test → review → review-fix(test) → review → impl → review-fix(impl) → verify → record로 바꿨다. 시험 파일을 바꾼 시험 쪽 커밋 뒤에는 review를 하나 더 둔다. 그래서 커밋 수·묶음 줄 숫자가 바뀌었다. 해당: RC-01·03·07·08·10·13·15·17·21·23·26·29·31~35·37·39~47·49~52·57·59~65·67·68·71·72·83.
  - 까닭 2(T1·T5): verify는 없어도 된다. RC-19·RC-55의 'verify 없음'을 실패에서 통과로 바꿨고, RC-69에서는 'verify 없음' `[구성]` 기대를 뺐다. RC-19·RC-70은 review 둘(review·review2)을 함께 빼거나 비운다.
  - 까닭 3(T2): RC-16의 'review가 첫 impl 앞'은 이제 맞는 차례라 그 사례를 뺐다. 반대 꼴은 RC-87이 본다.
  - 까닭 4: RC-27의 'Fix-By: test 커밋이 impl 세션' 사례는 차례가 바뀌어 세션의 첫 역할이 test가 되었다. 그래서 줄이 impl 커밋에 선다.
  - 까닭 5(T9): RC-78의 틀린 값 목록에서 `test-first`를 뺐다.
  - 처음부터 통과 12개(RC-07·10·27·35·42·44·46·52·57·65·70·78)의 까닭: 실패를 기대하는 사례라 옛 동작에서도 같은 줄이 나오거나, 더한 review가 옛 규칙에서도 허용되거나(시험만 묶음), 뺀 사례만 있어서다.
- 시험 리뷰 RV-01~04 반영(2026-11-23, review-fix): RC-70 셋째 사건에 까닭 낱말 `review-fix`(RV-01), RC-89에 '리뷰' 절을 바꾸지 않은 review2 뒤 고정 실패(해시 rfT, RV-02), RC-91에 빈 뼈대만 바꾼 test 커밋 통과와 파이썬 시험·`test-sim/` 경로 고정 실패(RV-03), RC-104에 `Test-First`·`test_first` `[꼬리말]`(RV-04)를 더했다.
  - 구현 전 트리에서 `node --test --test-name-pattern "RC-(70|89|91|104) " tools/ci/roles-check.test.mjs` → 4개 가운데 실패 3(RC-89·91·104), 통과 1(RC-70). RC-70은 리뷰 반영 차례 줄(`첫 review-fix 커밋이 …보다 먼저 왔다`)이 옛 검사 그대로 나와서 처음부터 통과한다. RC-89·91·104는 앞의 기존 단언에서 이미 실패해, 더한 사례 하나하나는 따로 돌려 보지 않았다.
  - 더한 사례의 예상 결과: RV-02·RV-03은 시험 고정 검사가 아직 없어 실패한다(빈 뼈대 통과 사례도 옛 규칙의 verify 필수로 실패). RV-04의 두 값은 옛 구현도 impl-first 밖의 값을 모두 `[꼬리말]`로 막으므로 그 단언만 따로 보면 처음부터 통과한다.

## 5. 시험 이의

(구현 담당이 시험이 이 계획·ADR과 어긋난다고 볼 때 적는다)

## 6. 리뷰

(시험 리뷰 담당이 적는다: 지적 번호·등급·내용, 반영 확인)

### 시험 리뷰

리뷰 담당 `coord-rolestdd-review-fc9d1433`(2026-11-23). 본 것: `git diff 0d653bfa5..HEAD -- tools/ci/roles-check.test.mjs`(시험 커밋 `eb1af535b`), 이 계획 2~4절, ADR-0372 결정 5. 시험 담당의 설명은 받지 않았다.

- 3절 1~17은 모두 시험으로 있다(RC-85~RC-105, 이름의 §3 번호와 맞다). T1~T9마다 막을 예·통과할 예가 있다. 새 시험의 실패 까닭은 `expectOne`으로 2절 '실패 꼴'과 글자 그대로 맞춘다(RC-86은 `review·verify`가 함께 적히면 실패하므로 T1의 'verify는 없어도 된다'를 실제로 단언한다).
- 계획보다 더 요구하는 단언(RC-103의 묶음 종류 `코드`와 `[차례]` 한 줄, RC-69의 `[구성]` 한 줄, RC-19의 까닭 낱말)은 T9의 '마지막 값'과 T1에서 바로 나와 근거가 있다.
- 고친 기존 시험: 좋은 코드 묶음을 plan → test → review → review-fix(test) → review → impl …로 바꾼 것과 RC-15·49·57·61·62·65·67에 review를 더한 것은 T2·T3 때문에 꼭 필요하다. RC-16의 'review가 첫 impl 앞' 삭제, RC-19·55의 'verify 없음' 뒤집기, RC-78의 `test-first` 삭제, RC-27 줄 자리 바뀜도 규칙에서 나온다. `failures`·`expectFail`의 정규식은 그대로다.
- 안티패턴: 고정 대기는 없다. 가짜 저장소 캐시(`build`)는 기존 그대로이고 새 시험도 그것만 쓴다.
- 4절 확인: 구현 전 트리에서 `node --test --test-reporter=tap --test-name-pattern "RC-(86|94|70) " tools/ci/roles-check.test.mjs` → RC-86 실패(`[구성] … review·verify 커밋이 없다`), RC-94·RC-70 통과. 4절의 '처음부터 통과' 목록과 맞다.

| 번호 | 등급 | 자리 | 문제 | 고치는 방향 |
| --- | --- | --- | --- | --- |
| RV-01 | 중간 | tools/ci/roles-check.test.mjs:1473(RC-70 셋째) | review 둘을 모두 빈 커밋으로 만든 사건이라 rfTest(시험 파일) 뒤에 센 review가 없어, T3 고정 줄(`[차례]`, 해시 rfTest)도 나온다. 까닭 없이 `expectFail`하므로 구현이 옛 검사('첫 review-fix가 첫 review·verify 앞')를 잃어도 고정 줄로 초록이 된다(옛 검사가 약해짐) | 까닭 낱말에 `review-fix`를 넣어(`['review-fix']`) 리뷰 반영 차례 줄을 집어 본다 |
| RV-02 | 중간 | tools/ci/roles-check.test.mjs:1874-1886(RC-88·RC-89) | T3은 계획 파일 '리뷰' 절을 바꿔 센 review만 고정으로 본다. 새 시험에서 고정 뒤 review(review2)는 모두 자기 절을 바꾸므로, 절을 안 바꾼 review도 세는 구현이 통과한다 | RC-89에 plan → test → review → rfT → review2(`touch: false`) → impl 사례를 더해 고정 실패(해시 rfT, 까닭 FROZEN)를 단언한다 |
| RV-03 | 낮음 | tools/ci/roles-check.test.mjs:1896(RC-91) | T3의 시험 파일은 `isTestPath`인데 경계 시험은 `.md`만 견준다. 'review 뒤 `.md` 아닌 파일이면 고정'이나 '`test/` 경로만 시험 파일' 같은 구현도 통과한다 | review 뒤 test 커밋이 빈 뼈대(`services/t/src/x.ts`)만 바꾸면 통과, RC-36의 파이썬 시험이나 `test-sim/` 경로를 바꾸면 고정 실패인 사례를 하나씩 더한다 |
| RV-04 | 낮음 | tools/ci/roles-check.test.mjs:2004(RC-104) | RC-78에서 `test-first`를 빼면서 그 값의 대소문자·꼴 변형을 막는 시험이 없어졌다(잘못된 값은 `tdd`만). `Test-First`를 받는 구현도 통과한다 | RC-104의 잘못된 값에 `Test-First`·`test_first`를 더해 `[꼬리말]`을 단언한다 |

판정: **고칠 것 있음**(중간 2: RV-01·RV-02). 반영은 `Role: review-fix`, `Fix-By: test`, `Finding: RV-NN`으로 하고, 시험 파일을 바꾼 그 커밋 뒤에 다시 시험 리뷰를 받는다(T3).

#### 다시 보기(fd55ba00f)

`git diff 5825d5d5b..fd55ba00f -- tools/ci/roles-check.test.mjs`(더함 18, 지움 3)만 봤다.

- RV-01 반영됨: RC-70 셋째에 까닭 `['review-fix']`가 들어가, 시험 고정 줄(까닭에 `review-fix` 없음)로는 더 맞지 않는다.
- RV-02 반영됨: RC-89에 `{ ...review2of970, touch: false }` 사례를 더해 `expectOne`으로 고정 실패(해시 rfT, 까닭 FROZEN)를 단언한다.
- RV-03 반영됨: RC-91에 빈 뼈대(`services/t/src/x.ts`)만 바꾼 test 커밋은 통과, `services/t/py/test_a.py`·`services/t/test-sim/a.ts`(RC-36의 시험 파일 꼴)는 고정 실패 사례를 더했다.
- RV-04 반영됨: RC-104의 잘못된 값이 `tdd`·`Test-First`·`test_first`가 되었다. `tdd` 사례는 그대로 남아 있다.
- 지운 단언 없음: 지운 3줄은 RC-70 한 줄을 까닭을 더해 바꾼 것과 RC-104의 `tdd` 두 줄을 반복문으로 옮긴 것뿐이다. 넓힌 정규식도 없다.
- 실행: 구현 전 트리에서 `--test-name-pattern "RC-(70|89|91|104) "` → 통과 1(RC-70: 옛 리뷰 반영 차례 줄에 `review-fix`가 들어 있어서), 실패 3(RC-89·91·104, 모두 단언 실패이고 `시험 사건이 틀렸다`는 없음).

판정: **통과 — 시험 고정.**

## 7. 시험 결과

구현 담당 `coord-rolestdd-impl-0a3c51ec`(2026-11-23). 시험 파일은 고치지 않았다. 시험 이의는 없다.

- `node --test --test-name-pattern "RC-(8[5-9]|9[0-9]|10[0-5]) " tools/ci/roles-check.test.mjs`(새 시험 RC-85~RC-105): 21개 가운데 통과 21, 실패 0.
- `node --test tools/ci/roles-check.test.mjs`: 105개 가운데 통과 105, 실패 0(69분).
- `node --test "tools/ci/*.test.mjs"`의 roles-check 밖 51개 파일(`node --test <파일 51개>`): 683개 가운데 통과 631, 실패 22. 실패 22개는 모두 이 작업 폴더에 `node_modules`가 없어 `yaml`·`eslint` 패키지를 찾지 못한 것이다(`ERR_MODULE_NOT_FOUND`: 파일 단위 10개 alert-rules·bat450a·bat450b·gateway-routes·gitops-check·kyverno-policies·mesh-policies·observability-config·promote-plan·sbom-find, 시험 12개 check-lint-disables 2·check-trust-exceptions 10). roles-check와 닿지 않는다.
- `node --check tools/ci/roles-check.mjs`: 통과.
- `python tools/doc-check/check_all.py`: 오류 0, 경고 9 → 통과.
- `node tools/ci/roles-check.mjs --base origin/develop --head HEAD`: impl 커밋 전에는 `실패: [구성] FIX-roles-tdd - 코드 묶음에 impl 커밋이 없다`(끝 코드 1, 묶음 줄 `코드 커밋 5개(plan 1·test 1·impl 0·review 2·review-fix 1·…)`). impl 커밋을 넣은 트리에서는 `묶음 FIX-roles-tdd: 코드 커밋 6개(plan 1·test 1·impl 1·review 2·review-fix 1·verify 0·record 0·doc 0)`, `통과: 묶음 1개, 커밋 6개`(끝 코드 0).

- 기록(2026-12-05, 감독 `claude-coord-roles-supervisor`, R-878): 여섯 커밋을 develop `2f68c0374` 위로 옮겼다(충돌 없음, develop은 11-23 뒤 `roles-check.mjs`·`roles-check.test.mjs`·`records.mjs`·`entry.mjs`를 바꾸지 않았다). 옮긴 트리에서 `node --test tools/ci/roles-check.test.mjs` 105/105 통과(34분), 자기 범위 `통과: 묶음 1개, 커밋 6개`. 최근 합친 범위 18개(R-860~R-877, 정합 점검 표 커밋 사이)를 새 판으로 돌려 모두 끝 코드 0, 옛 develop 판은 R-862를 빼고 모두 `[차례]`·`[구성]`만 실패했다.

## 8. 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | coord-fw1-8751836b | claude-opus-5-5 | 2026-11-23T10:00+09:00 | 2026-11-23T10:30+09:00 |
| plan | coord-rolestdd-plan-54708fcc | claude-opus-5-5 | 2026-11-23T17:00+09:00 | 2026-11-23T17:10+09:00 |
| test | coord-rolestdd-test-942875dc | claude-opus-5-5 | 2026-11-23T17:08+09:00 | 2026-11-23T19:15+09:00 |
| review | coord-rolestdd-review-fc9d1433 | claude-opus-5-5 | 2026-11-23T18:59+09:00 | 2026-11-23T19:13+09:00 |
| impl | coord-rolestdd-impl-0a3c51ec | claude-opus-5-5 | 2026-11-23T19:15+09:00 | 2026-11-23T20:40+09:00 |
