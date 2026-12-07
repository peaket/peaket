# 작업 계획: FIX-gitleaks-ql-2026-12-08 — 이력에 든 가짜 웹훅 키 hex의 gitleaks 오탐을 허용 목록에 좁게 더하는 계획

- **무엇**: `develop`의 `security-scan`(실행 47862960015) gitleaks 잡이 막힌 까닭과 고칠 방향, 시험 목록을 적은 작업 목록이다(docs/architecture.md §8.6의 4). 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다.
- **바탕**: 작업 폴더 `D:/ticketpass-gl`, 가지 `fix/gitleaks-ql`, 기준 `develop` `ddfdc96dd`.
- **묶음 ID와 차례**: 파일 이름 `FIX-gitleaks-ql-2026-12-08`. **B 등급 묶음이고 시험 먼저다**(계획 → 시험 → 시험 리뷰 → 구현 → 기록, ADR-0372). `Batch-Grade`는 달지 않는다. B 등급이라 구현 리뷰와 검증 담당은 없다. 감독이 게이트·합치기·기록을 맡는다.
- **정본**: docs/devops.md §4.4 '시험·데모 값의 꼴과 도구 판' ①(이미 이력에 들어간 값은 오탐으로 보고 `gitleaks.toml` 허용 목록에 까닭·그 값 그대로의 꼴·그 값이 있는 경로를 `AND`로 둔다, 기록은 다시 쓰지 않는다)과 같은 절 '외부 보안 검사 게이트', ADR-0263 결정 2, ADR-0372(시험 먼저).
- **말 풀이**: 'gitleaks'는 저장소 이력 전체에서 비밀번호·키처럼 생긴 글을 찾는 검사 도구다. '오탐'은 비밀이 아닌데 비밀로 잘못 짚은 결과다. '허용 목록'은 오탐으로 판정한 값을 다음 검사에서 넘기라고 적어 두는 목록이다. 'hex'는 바이트를 0~9·a~f 글자로 적은 꼴이다. '`AND` 조건'은 값 꼴과 경로가 **함께** 맞을 때만 넘긴다는 뜻이다.
- **손대지 않는 곳**: git 이력(다시 쓰지 않는다), `tools/local/demo-objects.test.mjs`(지금 트리의 값은 그대로 두고, 바꿔도 이력의 값은 남는다), `tools/ci/scan-tools.mjs` 판정 규칙, 다른 허용 블록, 남의 미완 변경.

## 계획

### 1. 목표

`security-scan / gitleaks`를 다시 초록으로 만든다. 걸린 한 값만 시험 경로에서만 넘기고, 같은 꼴의 다른 값이나 시험이 아닌 파일의 같은 값은 여전히 잡히게 둔다.

### 2. 원인

- 커밋 `163e64045`(CIFIX-ql-2026-12-08 시험)의 `tools/local/demo-objects.test.mjs:334`가 `demoNotifyEnv`에 넣는 `sms.webhookSecret` 값(`f0e1…5678`, SHA1 꼴 소문자 hex 40자)을 gitleaks 기본 규칙 `generic-api-key`가 잡았다. 칸 이름에 `Secret`이 들어 있고 값이 무작위처럼 보여서다.
- 그 값은 시험이 지어낸 가짜 값이고 어느 비밀의 해시도 아니다. 이미 `develop` 이력에 들어가서 지울 수 없다(정본 ①이 말하는 '이미 이력에 들어간 값').
- 같은 꼴의 앞선 고침: `edc90c659`(F-05-2 양도 통합 시험의 가짜 서명 비밀), W12-ci-sec의 데모 서버 액션 키(`tools/ci/scan-tools.test.mjs` `W12S-07`).

### 3. 고칠 방향

- `tools/ci/gitleaks.toml`의 기존 '시험 코드의 가짜 값' 블록(시험 경로 `paths`·`condition = 'AND'`·`targetRules = ['generic-api-key', 'jwt', 'stripe-access-token']`)의 `regexes`에 그 값 그대로의 꼴(`^` … `$`로 묶은 40자 글자 그대로) 한 줄을 더한다.
- 같은 블록 `description`에 까닭('CIFIX-ql 데모 무대 시험의 가짜 Solapi 웹훅 키 hex, SHA1 꼴 40자, 어느 비밀의 해시도 아니다')을 덧붙인다.
- 새 블록을 만들지 않는다. 블록의 경로 꼴(`(?:^|/)(?:test|test-int)/[^/].*|\.test\.(?:ts|mjs)$`)이 이미 그 파일에는 맞고 시험이 아닌 `tools/local/demo-objects.mjs`에는 맞지 않는다.
- 감독이 준비한 패치(커밋하지 않은 사본)가 이 방향과 같다. 구현 담당이 그것을 쓰거나 같은 꼴로 고친다.

### 4. 시험 목록(시험 먼저, ADR-0372)

시험 담당은 `peaket-test-antipatterns`를 먼저 읽는다. 새 시험의 이름은 `CIFIXGL <번호>`로 시작한다.

| ID | 시험(파일) | 지킬 것 | 기준 트리(`ddfdc96dd`, 고침 전)에서 기대 |
| --- | --- | --- | --- |
| CIFIXGL ① | **새** `tools/ci/scan-tools.test.mjs`(W12S-07 뒤) — 이력에 든 가짜 웹훅 키 hex를 푸는 허용 블록이 시험 경로로만 좁혀져 있다 | ㉮ `gitleaksConfigProblems`가 빈 목록이다. ㉯ 그 값을 푸는 허용 블록이 하나 이상 있다(값을 푸는 블록이 0이면 실패, 빈 결과 금지). ㉰ 그 블록마다 `targetRules`에 `generic-api-key`가 **들어 있고**(기존 블록이 `jwt`·`stripe-access-token`도 가지므로 같음 비교가 아니다), `condition`이 `AND`, `paths`가 비어 있지 않다. ㉱ 경로 꼴이 `tools/local/demo-objects.test.mjs`에 맞고, 시험이 아닌 `tools/local/demo-objects.mjs`에는 맞지 않는다. ㉲ 한 글자 바꾼 값과 실행 때 만든 무작위 40자 hex 둘(`randomBytes(20).toString('hex')`)은 그 블록의 어느 `regexes`도 풀지 않는다 | ㉯가 실패(그 값을 푸는 블록이 없다) |

- **값을 시험 파일에 글자 그대로 다시 적지 않는다.** 조각(예: 8자씩 다섯)을 이어 그 자리에서 만든다(W12S-07의 `DEMO_KEY`와 같은 까닭, 정본 ①). 글자 그대로 적으면 `scan-tools.test.mjs`가 시험 파일 경로라 이번 허용 블록에 풀리긴 하지만, 같은 값이 퍼지는 길을 새로 만들고 블록이 바뀌면 그 파일이 또 걸린다.
- gitleaks 꼴을 JS 정규식으로 바꾸는 데는 W12S-07의 `goRegex`를 다시 쓴다.
- ㉲의 '한 글자 바꾼 값'은 가운데 한 글자를 다른 hex 글자로 바꾼다(같은 글자로 바뀌지 않게 고른다).

### 5. 범위 밖(감독에게 넘길 일)

| 일 | 근거 | 넘길 곳 |
| --- | --- | --- |
| 같은 실행 node 잡의 ticket-svc `services/ticket-svc/test-int/transfer-f052.int.test.ts:737` `F-05-2 T3 R-T25 ② ⑤` 흔들림('취소가 먼저인 표가 없다') | 경합 결과의 분포(취소·수락 가운데 어느 쪽이 먼저 이기는지)에 기대는 시험이다. gitleaks와 상관없고, 고치려면 경합을 어떻게 고르게 만들지 따로 정해야 한다 | 감독(이 묶음 밖 후속) |
| `js/shell-command-injection-from-environment`(CodeQL 알림, 막지 않음) | CIFIX-ql-2026-12-08 계획 5절 E와 같은 건이다. 알림만이고 게이트를 막지 않는다 | 감독(데모 도구 묶음) |

### 6. 게이트와 명령

모두 `D:/ticketpass-gl`에서 돌린다.

1. `node --test tools/ci/scan-tools.test.mjs`, 이어서 `node --test "tools/ci/*.test.mjs"`(CI `tools-check.yml`과 같은 범위)
2. `corepack pnpm lint`, `python -X utf8 tools/doc-check/check_all.py`
3. `node tools/ci/roles-check.mjs --base origin/develop --head fix/gitleaks-ql`
4. 푸시 뒤 CI: `security-scan / gitleaks` 초록. 다른 gitleaks 결과가 새로 나오면 이 묶음에서 고치지 않고 감독에게 올린다.

- gitleaks 바이너리는 이 PC에서 돌리지 않는다(CI가 확인한다). kind·k6·Docker는 쓰지 않는다.

### 7. 차례

1. **계획**(이 커밋).
2. **시험**: CIFIXGL ①을 쓰고 기준 트리에서 ㉯ 실패를 '실패 확인'에 적는다. 시험 커밋은 시험 파일만 바꾼다.
3. **시험 리뷰**(새 세션): 값을 조각으로 만드는지, ㉯가 빈 결과로 통과하지 않는지, ㉱·㉲가 실제로 경로·값 꼴을 좁히는지(블록을 넓힌 사본에서 실패하는지) 본다.
4. **구현**: 3절대로 `tools/ci/gitleaks.toml`만 고친다.
5. **게이트·기록**(감독): 6절을 돌리고 푸시 뒤 CI를 본 뒤 기록한다.

## 실패 확인

- 시험 담당(claude-gitleaks-ql-test)이 `D:/ticketpass-gl`(기준 `31bfd07c4`, `tools/ci/gitleaks.toml`은 `ddfdc96dd`와 같음)에서 2026-12-08에 돌렸다. 시험은 `tools/ci/scan-tools.test.mjs` W12S-07 ② 뒤의 셋이다: `CIFIXGL ① ㉮㉯㉰`(설정 전체 규칙·값을 푸는 블록 하나 이상·`targetRules`에 `generic-api-key` 포함·`AND`·경로), `CIFIXGL ① ㉱`(경로 꼴), `CIFIXGL ① ㉲`(값 꼴). 셋 모두 먼저 '값을 푸는 블록이 하나 이상'을 단언하므로 블록이 0개일 때 빈 반복으로 통과하지 않는다. 값은 8자 조각 다섯을 이어 만들고 40자 글자 그대로는 시험 파일에 없다(`grep -c`로 0건 확인).
- **고침 전 트리**: `node --test tools/ci/scan-tools.test.mjs` → 시험 32, 통과 24, 실패 3, 건너뜀 5. 실패 셋은 모두 새 시험이고 메시지는 같다: `가짜 웹훅 키 hex(40자)를 푸는 허용 블록이 없다(값 꼴 그대로를 시험 경로 블록에 둔다)`(㉯). 나머지 기존 시험 24개는 통과한다. 건너뜀 5는 이 작업 폴더에 `yaml` 패키지가 설치되지 않아 생기는 기존 Trivy 쪽 건너뜀이고 이번 시험과 상관없다.
- **구현 패치를 임시로 얹은 트리**: 감독 사본 `gl-impl.patch`(기존 '시험 코드의 가짜 값' 블록의 `regexes`에 그 값 그대로의 꼴 한 줄·`description`에 까닭)를 `git apply`한 뒤 같은 명령 → 시험 32, 통과 27, 실패 0. 확인 뒤 `git checkout -- tools/ci/gitleaks.toml`로 되돌렸다.
- **넓힌 사본에서도 실패하는지**(시험 리뷰가 볼 것의 미리보기): 패치 위에서 그 줄을 `^[0-9a-f]{40}$`로 넓히면 `CIFIXGL ① ㉲`만 실패하고, 블록 경로를 `^tools/local/`로 넓히면 `CIFIXGL ① ㉱`만 실패했다. 두 사본 모두 확인 뒤 되돌렸다.

### TR-1 고침

- 시험 담당(claude-gitleaks-ql-test)이 리뷰 `00d532698`의 TR-1을 받아 `CIFIXGL ① ㉱`의 '맞으면 안 되는 경로'를 한 개에서 일곱 개로 늘렸다(W12S-07 ①의 `NOT_DEMO_KEY_FILES`와 같은 방식): 시험이 아닌 여러 영역 `apps/web/src/a.ts`·`services/x/src/y.ts`·`packages/x/src/z.mjs`·`deploy/envs/prod/x.yaml`·`infra/x.tf`·`tools/local/demo-objects.mjs`와, 끝에 글자가 붙은 `tools/local/demo-objects.test.mjs.bak`. 넣기 전에 기존 블록의 경로 꼴(`(?:^|/)(?:test|test-int)/[^/].*|\.test\.(?:ts|mjs)$`)을 JS 정규식으로 바꿔 일곱 모두 맞지 않고 `tools/local/demo-objects.test.mjs`만 맞음을 확인했다.
- **고침 전 트리**: 시험 32, 통과 24, 실패 3, 건너뜀 5(앞과 같음, 실패 셋은 `CIFIXGL ①`이고 ㉯ 메시지).
- **구현 패치만 얹은 트리**: 시험 32, 통과 27, 실패 0.
- **패치 + V8 변이**(블록 `paths`에 `^apps/` 꼴 한 줄을 더함): 시험 32, 통과 26, 실패 1. 실패는 `CIFIXGL ① ㉱` 하나이고 메시지는 `…의 경로가 시험이 아닌 apps/web/src/a.ts에도 맞는다(시험 폴더·시험 파일만)`이다.
- 확인 뒤 `git -C D:/ticketpass-gl checkout -- tools/ci/gitleaks.toml`로 되돌려 `git status`에 시험 파일만 남았음을 봤다.

## 리뷰

- 시험 리뷰 담당(claude-gitleaks-ql-test-review)이 `D:/ticketpass-gl`(가지 `fix/gitleaks-ql`, 머리 `aa714babb`)에서 2026-12-08에 봤다. 본 것: 계획 `31bfd07c4`, 시험 `aa714babb`의 `tools/ci/scan-tools.test.mjs` `CIFIXGL ①` 셋, 감독 사본 `gl-impl.patch`.

### 돌린 것

- **고침 전 트리**(`tools/ci/gitleaks.toml`은 `ddfdc96dd`와 같음): `node --test tools/ci/scan-tools.test.mjs` → 시험 32, 통과 24, 실패 3, 건너뜀 5. 실패 셋은 모두 `CIFIXGL ①`(㉮㉯㉰·㉱·㉲)이고 셋 다 메시지가 `가짜 웹훅 키 hex(40자)를 푸는 허용 블록이 없다…`(㉯)다. 건너뜀 5는 `yaml` 패키지가 없어 생기는 기존 Trivy 쪽 건너뜀이다.
- **구현 패치를 임시로 얹은 트리**: `git apply`로 `tools/ci/gitleaks.toml`만 바꾼 뒤 같은 명령 → 시험 32, 통과 27, 실패 0.
- **값 글자가 드러나는지**: 40자 값을 글자 그대로 `git grep`하면 `tools/local/demo-objects.test.mjs:334`(이력에 걸린 그 줄) 한 곳만 나온다. `scan-tools.test.mjs`와 이 계획 문서에는 0건이다. 시험은 8자 조각 다섯을 이어 만들고, 조각은 10자 미만이며 비밀 낱말(key·secret·token 등)이 든 변수 이름에 담기지 않는다.

### 변이 확인(되돌림)

패치를 얹은 설정을 바탕으로 한 번에 하나씩 바꿔 `node --test tools/ci/scan-tools.test.mjs`를 돌렸다. 변이 스크립트는 작업 폴더 밖(scratchpad)에 두었고, 끝에 `git checkout -- tools/ci/gitleaks.toml`로 되돌려 `git status`가 깨끗함을 확인했다.

| 변이 | 결과 | 잡은 CIFIXGL 시험 |
| --- | --- | --- |
| V1 '시험 코드의 가짜 값' 블록 `condition`을 `OR`로 | 실패 5 | ㉮㉯㉰(그 밖에 기존 설정 규칙 시험들) |
| V2 더한 값 줄을 `^[0-9a-f]{40}$`로 넓힘 | 실패 9 | ㉲(㉮㉯㉰·㉱와 기존 시험들도) |
| V3 값 줄을 빼고, 경로 없는 새 블록(`targetRules = ['generic-api-key']`, 값 꼴만)에 둠 | 실패 2 | ㉮㉯㉰(경로 없음)·㉱ |
| V4 블록 경로에 `^tools/local/`를 더함 | 실패 1 | ㉱ |
| V5 블록 `targetRules`에서 `generic-api-key`를 뺌 | 실패 2 | ㉮㉯㉰(그 밖에 W4CI1 ①) |
| V6 더한 값 줄을 지움(고침 전과 같음) | 실패 3 | ㉮㉯㉰·㉱·㉲ |
| V7 끝 한 글자를 `.`으로 바꾼 값 꼴 | 실패 9 | ㉮(값 꼴 규칙)·㉱·㉲ 등 |
| **V8 블록 경로에 `^apps/`(시험이 아닌 폴더 전체)를 더함** | **실패 0(27/27 통과)** | **없음** |

### 판단

- 빈 통과: 셋 모두 먼저 `blocks.length >= 1`을 단언해 블록이 0개면 실패한다(V6에서 셋 다 실패). 걸러 내는 조건도 '그 값을 푸는 regexes가 있는 블록'이라, 값을 다른 블록으로 옮겨도(V3) 따라가 본다.
- generic-api-key·AND·값 꼴 좁힘: V1·V2·V3·V5·V7을 모두 잡는다. `targetRules`를 '들어 있는지'로 보는 것은 기존 블록이 `jwt`·`stripe-access-token`도 겨누기 때문이고, 40자 hex가 그 두 규칙에 걸릴 수는 없어 목표('generic-api-key에만')와 어긋나지 않는다.
- 값이 드러나지 않음: 확인했다(위 '돌린 것').
- **발견 TR-1(경로 좁힘의 표본이 하나뿐)**: ㉱의 음성 경로가 `tools/local/demo-objects.mjs` 하나라, 블록 경로를 시험이 아닌 다른 폴더로 넓히는 변이 V8(`^apps/`)을 이 시험도, `scan-tools.test.mjs` 전체도 잡지 못했다. 목표의 '시험 경로에서만'을 실제로 지키지 못하는 빈틈이다(V4는 그 한 파일이 같은 폴더에 있어서 잡혔을 뿐이다). 고칠 것: W12S-07 ①의 `NOT_DEMO_KEY_FILES`처럼 ㉱의 음성 경로를 시험이 아닌 여러 영역의 파일로 늘린다. 예: `apps/web/src/a.ts`, `services/x/src/y.ts`, `packages/x/src/z.mjs`, `deploy/envs/prod/x.yaml`, `infra/x.tf`, `tools/local/demo-objects.mjs`, `tools/local/demo-objects.test.mjs.bak`. 늘린 뒤 V8을 다시 넣어 ㉱가 실패하는지 '실패 확인'에 적는다.
- 막지 않는 메모: 값 꼴이 끝 한 글자만 열린 꼴(V7)은 ㉲의 '가운데 한 글자 바꾼 값'으로는 못 잡지만 ㉮의 값 꼴 규칙이 잡는다. 따로 고칠 것은 없다.

### 결론

- **시험 쪽 고침 필요**(TR-1). 시험 담당이 `CIFIXGL ① ㉱`의 음성 경로를 늘리고 V8 변이에서 실패함을 확인한 뒤 다시 리뷰를 받는다. 나머지(㉮㉯㉰·㉲, 값 조각, 빈 통과 막기)는 그대로 둔다.

### 다시 리뷰(793c89316)

- 본 것: 시험 담당의 TR-1 고침 `793c89316`(Role: review-fix, Fix-By: test). `CIFIXGL ① ㉱`의 '맞으면 안 되는 경로'를 하나에서 일곱으로 늘렸다(`apps/web/src/a.ts`·`services/x/src/y.ts`·`packages/x/src/z.mjs`·`deploy/envs/prod/x.yaml`·`infra/x.tf`·`tools/local/demo-objects.mjs`·`tools/local/demo-objects.test.mjs.bak`). 시험 이름의 ID(`CIFIXGL ① ㉱`)는 그대로이고, 다른 시험·값 조각·빈 통과 막기는 바뀌지 않았다.
- **고침 전 트리**: `node --test tools/ci/scan-tools.test.mjs` → 시험 32, 통과 24, 실패 3, 건너뜀 5. 실패 셋은 `CIFIXGL ①` 셋뿐이다(㉯ 메시지).
- **구현 패치를 임시로 얹은 트리**: 시험 32, 통과 27, 실패 0.
- **패치 위 변이**(블록 `paths`에 꼴 한 줄씩 더함, 하나씩):
  - V8 `^apps/`는 실패 1(`CIFIXGL ① ㉱`)이다. 앞 리뷰에서 놓친 변이를 이제 잡는다.
  - V9 `^services/`와 V10 `(?:^|/)src/`는 실패 2(㉱와 기존 W4CI1 ①)다.
  - V11 `^deploy/`와 V12 `\.test\.mjs`(끝 `$` 없음)는 실패 1(㉱)이다.
  - 확인 뒤 `git checkout -- tools/ci/gitleaks.toml`로 되돌렸고 `git status`가 깨끗하다.
- 40자 값은 여전히 `tools/local/demo-objects.test.mjs` 한 곳에만 글자 그대로 있다. 시험 파일과 이 문서에는 없다. 늘린 경로 목록에도 비밀 꼴 글자가 없다.
- 판단: TR-1이 풀렸다. ㉱가 시험이 아닌 영역 여섯과 끝에 글자가 붙은 경로를 함께 보므로 '시험 경로에서만'을 지킨다. 새 발견은 없다.

### 결론(다시 리뷰)

- **시험 고정**. `CIFIXGL ①` 셋(`793c89316` 기준)을 고정하고 구현으로 넘긴다.

## 구현 결과

- 구현 담당(claude-gitleaks-ql-impl)이 `D:/ticketpass-gl`(가지 `fix/gitleaks-ql`, 머리 `01781e76d` = 시험 고정)에서 2026-12-08에 3절대로 `tools/ci/gitleaks.toml`만 고쳤다. 고정된 시험 `tools/ci/scan-tools.test.mjs`는 건드리지 않았다.
- **바꾼 것**: 기존 '시험 코드의 가짜 값' 블록(시험 경로·`AND`·`targetRules`는 그대로)에서
  - `regexes` 끝(`^test\-api\-secret\-0123456789abcdef$` 다음)에 그 값 그대로의 꼴 한 줄(`^` … `$`로 묶은 40자 글자 그대로)을 더했다.
  - `description` 끝에 'CIFIX-ql 데모 무대 시험의 가짜 Solapi 웹훅 키 hex(SHA1 꼴 40자, 어느 비밀의 해시도 아니다)'를 덧붙였다.
  - 새 블록은 만들지 않았고 줄바꿈 형식(LF)은 그대로다. 감독 사본 `gl-impl.patch`를 `git apply --include=tools/ci/gitleaks.toml`로 얹었다.
- **돌린 것**: `node --test tools/ci/scan-tools.test.mjs` → 시험 32, 통과 27, 실패 0, 건너뜀 5. `CIFIXGL ①` 셋(㉮㉯㉰·㉱·㉲)이 통과하고, 건너뜀 5는 `yaml` 패키지가 없어 생기는 기존 Trivy 쪽 건너뜀이다. `node tools/ci/roles-check.mjs --base origin/develop --head HEAD`도 돌렸다.
- gitleaks 실제 이력 검사는 이 PC에서 돌리지 않는다. 푸시 뒤 CI `security-scan / secrets`에서 본다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | claude-gitleaks-ql-plan | claude-opus-5-5 | 2026-12-08T02:04+09:00 | 2026-12-08T02:12+09:00 |
| test | claude-gitleaks-ql-test | claude-opus-5-5 | 2026-12-08T02:09+09:00 | 2026-12-08T02:13+09:00 |
| review | claude-gitleaks-ql-test-review | claude-opus-5-5 | 2026-12-08T02:13+09:00 | 2026-12-08T02:14+09:00 |
| test | claude-gitleaks-ql-test | claude-opus-5-5 | 2026-12-08T02:15+09:00 | 2026-12-08T02:17+09:00 |
| review | claude-gitleaks-ql-test-review | claude-opus-5-5 | 2026-12-08T02:17+09:00 | 2026-12-08T02:18+09:00 |
| impl | claude-gitleaks-ql-impl | claude-opus-5-5 | 2026-12-08T02:19+09:00 | 2026-12-08T02:22+09:00 |

- B 등급이라 구현 리뷰와 검증 담당은 없다(`Batch-Grade`를 달지 않는다). 뒤 역할(test·review·impl)은 시작할 때 자기 줄을 더한다. 기록(`record`)은 표에 넣지 않는다.
