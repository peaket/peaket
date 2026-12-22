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

`tools/ci/claude-hooks-merge.test.mjs`(CH-14)와 `claude-hooks-push.test.mjs`(CH-15~17), 함께 쓰는 `claude-hooks-fixture.mjs`. 돌리는 명령은 `node --test "tools/ci/claude-hooks*.test.mjs"`다(TO-05). (이름 `CH-14 ① …` 꼴, 이미 있는 `git-fixture.mjs` 저장소). 적어도 합치기 하나와 올리기 하나는 진짜 `roles-check.mjs`로 끝에서 끝까지 본다. 나머지는 `run`을 바꿔 어떤 범위로 불렀는지와 결과 처리를 본다. 시험하는 git 명령은 셸 명령줄이 아니라 시험 파일 안에 둔다(README).

## 6. 보안·운영 확인

- 외부 입력이 셸로 가지 않는다: 가지 이름은 `spawnSync` 인자 배열로만 넘기고, `-`로 시작하는 이름은 커밋 해시로 푼 뒤 넘긴다.
- 운영 서비스에 닿는 것이 없다.

## 실패 확인

새 시험은 28개다: `tools/ci/claude-hooks-merge.test.mjs`(CH-14 ①~⑬)와 `tools/ci/claude-hooks-push.test.mjs`(CH-15 ①~⑨, CH-16 ①~③, CH-17 ①~③). 함께 쓰는 저장소와 도움 함수는 `tools/ci/claude-hooks-fixture.mjs`에 있다. 이미 있던 `claude-hooks.test.mjs`(23개)는 한 글자도 바꾸지 않았다. 실행은 `node --test "tools/ci/claude-hooks*.test.mjs"`이고, CI의 `tools/ci/*.test.mjs`에도 저절로 든다.

- **구현 전**: 51개 가운데 28개 통과, 23개 실패. 실패 까닭은 묻지 않고 통과함(판정 `pass`), `roles-gate.mjs` 없음, 시간 한도 15초다. 새 시험 가운데 CH-14 ⑦·⑧·⑨·⑬과 CH-15 ③은 '통과'를 보는 것이라 구현 전에도 통과한다. 지나치게 묻는 구현을 막는 시험이고, 아래 틀린 구현에서 실패를 봤다.
- **참고 구현**(저장소 밖 사본): 51개 모두 통과.
- **틀린 구현 35개**: 모두 잡았다.
  - 역할 확인 결과: 실패·시간 초과·끝 코드 2를 통과로 봄, 빈 범위를 '확인하지 못함'으로 봄, 실패 줄을 모두 적음, 실패 수를 적은 줄 수로 셈, 자리 이름이 뒤바뀜, 가지 이름을 풀지 않고 넘김.
  - 시작 커밋: 무시함, 원격에 있어도 씀, 조상인지 안 봄, 합치기에도 씀. 원격 `develop` 참조가 없으면 통과.
  - 명령 읽기: `cd`·`-C`·앞선 가지 바꾸기를 안 따라감, 바꾼 가지를 폴더마다 나누지 않음, 파일 `checkout`을 가지 바꾸기로 봄, `-m` 값을 가지로 읽음, `fetch`를 안 봄, `--dry-run`도 봄, 올릴 커밋 대신 `HEAD`를 봄, 첫 참조만 봄, 합치는 가지 가운데 첫째만 봄, 풀 수 없는 가지 이름도 물음, 갈라진 `develop`을 안 봄, 인자 없는 푸시가 앞선 가지 바꾸기를 안 따라감, 그 푸시가 지금 `HEAD`를 올린다고 봄.
  - 판정: 무인 모드에서 허용함, 앞의 다른 묻기에 가려짐, 막기보다 묻기가 이김, `develop`을 작업 가지에 합치는 것까지 물음, 원격 `develop` 합치기도 물음, `--squash`·`--no-ff`를 보통 합치기로 봄, 훅 한도 15초.
- **걸린 시간**: 구현 전 28초, 참고 구현 65~102초(나누기 전 96~134초). 훅이 git을 동기로 불러 한 파일 안에서는 나란히 돌 수 없으므로 파일을 나눴고, 저장소는 파일마다 한 번 만들어 시험마다 베껴 쓰므로 서로의 상태를 바꾸지 않는다. 1분을 조금 넘는 까닭은 이 PC에서 git 실행 하나가 0.2~0.3초 걸리고(다른 세션이 함께 돎) 가장 긴 파일이 훅을 통해 약 250번 부르기 때문이다. 구현이 git을 덜 부르면 준다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | aea39568-c8e8-4a57-8ff2-953f2ec936c8 | claude-opus-5-6 | 2026-12-22T18:17+09:00 | 2026-12-22T18:17+09:00 |
| test | a5cb6ee1f292807cc | claude-opus-5-6 | 2026-12-22T18:20+09:00 | 2026-12-22T18:43+09:00 |
| test | a5cb6ee1f292807cc | claude-opus-5-6 | 2026-12-22T18:46+09:00 | 2026-12-22T19:02+09:00 |

## 리뷰

(리뷰 담당이 채운다)

## 시험 이의

| ID | 이의 | 처리 |
| --- | --- | --- |
| TO-01 | CH-15의 '원격 `develop` 참조가 없으면 묻는다'가, 원격이 없는 저장소의 푸시 통과를 기대하는 CH-04 ②·CH-12 ②와 부딪친다. 글자대로 구현하면 두 시험이 실패하는 것을 봤다 | 추천대로 정함: 등록되지 않은 원격이면 통과, 등록돼 있는데 참조만 없으면 묻기. CH-15 ⑥이 본다 |
| TO-02 | `pre`는 한 명령줄의 첫 묻기만 써서, 앞에 다른 묻기가 있으면 역할 확인이 가려지고 무인 모드에서는 허용된다 | 추천대로 정함: 까닭에 역할 확인의 실패가 들고 무인 모드에서는 막는다. CH-14 ⑤, CH-17 ①이 본다 |
| TO-03 | 기준에 없던 네 경우: 갈라진 `develop`, 가지 여럿 합치기, 가지를 바꾼 뒤 인자 없는 푸시, 풀 수 없는 가지 이름 | 기준에 넣음. 차례로 CH-14 ⑪, CH-14 ⑫, CH-15 ⑨, CH-14 ⑬이 본다 |
| TO-04 | 기본 `run`의 45초 한도는 실제로 기다려야 해서 시험하지 못한다. 시간 초과의 결과 처리만 CH-16 ②가 본다 | 열림(리뷰 담당이 구현 코드에서 값을 확인) |
| TO-05 | §5의 시험 자리와 `tools/claude-hooks/README.md`의 실행 명령은 `claude-hooks.test.mjs` 하나만 가리킨다. 그대로 돌리면 새 시험이 빠진다 | 열림(§5는 계획 담당, README는 구현 I-4에서 `"tools/ci/claude-hooks*.test.mjs"`로) |
