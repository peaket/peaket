# 기능 계획: CHORE-roles-gate-2026-12-22(커밋 규칙 맞추기와 역할 확인 자동화)

- **무엇**: 소유자 결정 "맞추고 자동화"(2026-12-22)의 구현이다. 검토 기록이고 규범이 아니다. 정본은 [docs/architecture.md](../../architecture.md) §8.5·§8.6과 [ADR-0516](../../adr/0516-run-roles-check-in-agent-hook.md)이다.
- **등급**: C [가정]. 개발 도구다. 제품 코드는 바뀌지 않는다.
- **차례**: 계획 → 시험 → 시험 리뷰 → 구현(ADR-0372).

## 1. 문제

ADR-0516 '맥락'과 같다. 규칙 문구는 이 계획 커밋에서 맞춘다(CLAUDE.md, architecture §8.5·§8.6, devops §2.2.5·§2.2.6).

## 2. 수용 기준

'묻기'는 `permissionDecision: ask`, '통과'는 출력 없음이다. '실패하는 가지'는 역할 확인에 실패하는 커밋이 든 가지, '맞는 가지'는 통과하는 가지다.

| ID | 기준 |
| --- | --- |
| CH-14 | 합치기: 지금 가지가 `develop`일 때 `git merge <실패하는 가지>`(옵션 `--ff-only`·`--no-ff`·`-m` 등이 붙어도)는 묻는다. 맞는 가지는 `--ff-only`이거나 옵션이 없으면 통과다. `git push . <가지>:develop`(`refs/heads/develop`, `HEAD` 포함)과 `git fetch . <가지>:develop`도 같다. `git -C <폴더>`와 같은 명령줄의 `cd`, 같은 명령줄에서 앞서 한 `git checkout develop`·`git switch develop`을 따라간다. PowerShell 도구도 같다 |
| CH-14 | `git merge --squash`와 `--no-ff`로 새 커밋이 있는 가지를 `develop`에 합치면, 맞는 가지여도 묻는다(역할 커밋이 사라지거나 합치기 커밋이 생긴다). 까닭에 `--ff-only`를 권한다. 옵션이 없어도 `develop`이 갈라져 합치기 커밋이 생기면 같다. 가지를 여럿 적으면 하나씩 모두 보고, 하나라도 걸리면 묻는다(TO-03) |
| CH-14 | 통과: 지금 가지가 `develop`이 아닐 때의 `git merge`(작업 가지로 `develop`을 가져오기), `git merge --abort`·`--continue`·`--quit`, 새 커밋이 없는 가지, 원격 `develop`(`origin/develop`)을 합치기, 다른 가지로 가는 로컬 푸시. 역할 확인을 돌리지 않는다. 풀 수 없는 가지 이름(변수 등)도 통과다(올릴 때 걸린다) |
| CH-15 | 올리기: 원격 `develop`으로 가는 푸시(`origin develop`, `origin HEAD:develop`, `origin <가지>:develop`, `develop`에서 인자 없는 `git push`와 `git push origin`)에 실패하는 커밋이 있으면 묻고, 없으면 통과다. 올릴 새 커밋이 없으면 통과다. `feature/*` 푸시는 보지 않는다. `--dry-run`은 보지 않는다 |
| CH-15 | 시작 커밋: 시작 커밋이 올릴 커밋의 조상이고 원격 `develop`에 없으면 그 뒤만 본다(앞의 실패로는 묻지 않는다). 원격 `develop`에 이미 있거나 저장소에 없는 커밋이면 원격 `develop`부터 본다. 원격이 등록돼 있는데 그 `develop` 참조만 없으면 묻고, 등록되지 않은 원격이면 통과다(올릴 곳이 없다, TO-01). 같은 명령줄에서 앞서 `develop`으로 바꾼 뒤의 인자 없는 `git push`도 본다(TO-03) |
| CH-16 | 까닭 글: 어느 명령 자리인지(합치기·올리기), 실패가 모두 몇 건인지, 앞의 다섯 줄까지, 다시 돌릴 `roles-check` 명령, 역할별로 나누라는 규칙 위치(architecture §8.6)와 예외는 소유자가 정한다는 말이 든다. 확인하지 못했을 때(시간 초과, 끝 코드 2)는 '확인하지 못했다'고 적고 묻는다. 통과했다고 적지 않는다 |
| CH-17 | 무인 모드가 켜져 있으면 CH-14~16의 묻기는 허용이 아니라 막기다. 한 명령줄에 다른 막기가 있으면 그 막기가 이긴다. 지금 있는 CH-01~13의 판정은 그대로다(강제 푸시 막기, `main` 푸시 묻기, 가지 푸시 등) |

## 3. 공개 인터페이스

- 새 파일 `tools/claude-hooks/roles-gate.mjs`:
  - `ROLES_SINCE`: 시작 커밋(문자열, `76813027d`의 온전한 해시).
  - `rolesGate({ dir, kind, base, head, since?, run? })`: `kind`는 `'merge'`·`'push'`. 물을 까닭 글(문자열)이나 통과(`null`)를 돌려준다. `run`은 역할 확인을 돌리는 함수로 시험에서 바꾼다: `(dir, base, head) => { status: number | null, stdout: string, timedOut: boolean }`. 기본은 `tools/ci/roles-check.mjs`를 `--root <dir>`로 45초 한도로 돌린다.
- `shell-rules.mjs`의 `pre(input, deps?)`: `deps.since`·`deps.run`을 `rolesGate`에 넘긴다(시험용, 없으면 기본값).
- `.claude/settings.json`: `guard-shell.mjs`(실행 전)의 `timeout` 15 → 60.

## 4. 할 일

- I-1 `roles-gate.mjs`, I-2 `shell-rules.mjs`에서 부르기(머리 주석 맞춤), I-3 설정의 시간 한도, I-4 `tools/claude-hooks/README.md` 표.

## 5. 시험 자리

`tools/ci/claude-hooks.test.mjs`(이름 `CH-14 ① …` 꼴, 이미 있는 `git-fixture.mjs` 저장소). 적어도 합치기 하나와 올리기 하나는 진짜 `roles-check.mjs`로 끝에서 끝까지 본다. 나머지는 `run`을 바꿔 어떤 범위로 불렀는지와 결과 처리를 본다. 시험하는 git 명령은 셸 명령줄이 아니라 시험 파일 안에 둔다(README).

## 6. 보안·운영 확인

- 외부 입력이 셸로 가지 않는다: 가지 이름은 `spawnSync` 인자 배열로만 넘기고, `-`로 시작하는 이름은 커밋 해시로 푼 뒤 넘긴다.
- 운영 서비스에 닿는 것이 없다.

## 실패 확인

(시험 담당이 채운다)

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | aea39568-c8e8-4a57-8ff2-953f2ec936c8 | claude-opus-5-6 | 2026-12-22T18:17+09:00 | 2026-12-22T18:17+09:00 |

## 리뷰

(리뷰 담당이 채운다)

## 시험 이의

없음
