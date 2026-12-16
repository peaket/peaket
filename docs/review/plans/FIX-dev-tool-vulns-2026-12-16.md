# 작업 계획: FIX-dev-tool-vulns-2026-12-16 — 뿌리 밖 잠금 파일의 취약점을 고치고 CI가 그 잠금 파일도 모두 보게 하는 계획

- **무엇**: 뿌리(`pnpm-lock.yaml`)와 따로 둔 작업 공간의 치명·높음 취약점을 없애고, `security-scan / dependencies`가 이런 작업 공간을 빠뜨리지 않게 하는 작업 목록이다(docs/architecture.md §8.6의 4). 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다.
- **바탕**: 작업 폴더 `D:/ticketpass/.claude/worktrees/devdeps-1216`, 가지 `fix/dev-tool-vulns-2026-12-16`, 기준 `d69ebd6d1`.
- **묶음과 차례**: C 등급, 시험 먼저(계획 → 시험 → 시험 리뷰 → 구현 → 기록, ADR-0372). 소유자가 2026-12-16에 "이어서 고치기"로 승인했다(감독 전달).
- **정본**: docs/devops.md §4.4(pnpm 공급망 설정, 취약점 조치 기한, 조치 기한 판정, 이 계획이 더한 '따로 잠근 작업 공간'), ADR-0259 결정 10·12, docs/security/asvs/delivery.md 15.1.1·15.2.1·16.5.3.
- **말 풀이**: '잠금 파일'은 설치할 패키지의 정확한 판과 해시를 적어 둔 파일이다. '전이 의존성'은 우리가 쓰는 패키지가 다시 끌어오는 패키지다. `overrides`는 전이 의존성의 판을 우리가 정하는 pnpm 설정이다. 'GHSA'는 GitHub가 취약점 권고마다 붙이는 ID다.

## 1. 목표와 비목표

- **목표**: ① 따로 잠근 작업 공간 여섯에서 유효한 예외가 없는 치명·높음이 0이다. ② 저장소에 잠금 파일이 새로 생기면 저절로 검사 대상이 되거나, 볼 수 없는 종류면 CI가 실패한다. ③ 예외는 지금처럼 `tools/ci/vuln-exceptions.json` 한 곳이다.
- **비목표**
  - 중간 등급 고치기. 지금 정책대로 알림만 남긴다(Storybook의 glob·minimatch·semver, 측정 도구의 tar 한 건·semver).
  - 뿌리 작업 공간의 판 바꾸기와 Kafka 클라이언트 올리기. 최신 1.11.1도 tar `^7.5.16`을 요구한다.
  - 예외 파일 고치기. `feature/owner-decisions-2026-12-16`이 날짜를 바꾸는 중이고, 이 묶음은 줄을 더하지도 고치지도 않는다.
  - `data/uv.lock`(Python)의 CI 검사. 새 외부 도구가 필요해 소유자 허락 몫이다(7절).
  - 따로 잠근 작업 공간의 라이선스 목록. 설치가 폴더마다 필요해 넣지 않는다.

## 2. 지금 모습(2026-12-16에 이 PC에서 잼)

- `security-scan.yml`의 `dependencies` 잡은 뿌리에서만 `pnpm audit --json`을 돌린다. 따로 잠근 작업 공간은 그 결과에 들지 않는다.
- 이 PC에서 `corepack pnpm audit --json`을 폴더마다 돌리면 결과가 제대로 나온다. 감독이 본 '빈 출력'은 되풀이되지 않았고 까닭은 모른다. `package.json`에 `packageManager`가 없는 폴더에서는 corepack이 다른 pnpm 판을 골라 `packages field missing or empty` 오류가 났다. 어느 쪽이든 판정 도구는 빈 결과를 막는다.

| 작업 공간 | 끌어오는 길 | 지금 | 고침 |
| --- | --- | --- | --- |
| `tools/spec-check` | `@informalsystems/quint` 0.33.1 → `cross-spawn` 7.0.6, `tar` 7.5.22 | 치명 1, 높음 24, 중간 1 | `cross-spawn` 7.1.1, `tar` 8.1.7 → 0건 |
| `loadtest/poc/bench` | `@confluentinc/kafka-javascript` 1.11.0 → `tar` 7.5.22(직접, 그리고 `@mapbox/node-pre-gyp` 2.0.3을 거쳐), `semver` 7.8.5 | 높음 22, 중간 2 | `tar` 7.5.24 → 높음 21건이 모두 뿌리의 기존 예외와 같은 `패키지@판`·GHSA라 예외로 지나감. 중간 2 |
| `tools/doc-check/mermaid` | `mermaid` 12.2.0 → `dompurify` 3.4.17 | 높음 1, 중간 1(npm 잠금) | pnpm 잠금으로 바꾸고 `dompurify` 3.5.0 → 0건 |
| `tools/storybook` | `storybook` 10.6.5 → `ws` 8.22.1 | **높음 1**, 중간 7 | `ws` 8.23.1 → 높음 0, 중간 7 |
| `tools/web-checks` | `lighthouse` 13.5.0 → `ws` 7.5.13, `puppeteer-core` 25.12.0 → `ws` 8.22.1, `chromium-bidi` 17.0.2 → `zod` 3.25.76 | **높음 3** | `ws` 7.5.14·8.23.1, `zod` 4.6.7 → 0건 |
| `tools/poc/login-compare` | — | 0 | 바꾸지 않음 |

Storybook과 `tools/web-checks`의 높음 네 건은 처음 받은 목록에 없었다. 이번에 CI가 모두 보게 되면 그대로 막히므로 같은 묶음에서 고친다.

## 3. 설계

### 3.1 판 고치기

부모 판을 올리는 길은 쓰지 않는다. Quint 최신 0.35.0도 `tar ^7.5.13`·`cross-spawn ^7.0.6`을 요구해 잠금만 다시 풀어서는 tar 8이 되지 않고, Quint를 올리면 Apalache·평가기 고정 해시까지 바뀐다. Lighthouse 최신이 부르는 `puppeteer-core` 26은 출처 증명 없는 `chromium-bidi`를 고정해 `trustPolicy`에 막힐 것으로 본다(지금 25.12.0 고정의 까닭과 같다, [추정]).

각 작업 공간의 `pnpm-workspace.yaml`에 정확한 판으로 더하고, 줄마다 까닭과 GHSA를 주석으로 적는다. `minimumReleaseAge`·`trustPolicy`는 바꾸지 않고 예외도 더하지 않는다. 아래 판은 모두 이 설정으로 잠금이 풀렸다.

| 파일 | 더할 `overrides` | 게시일(UTC) |
| --- | --- | --- |
| `tools/spec-check/pnpm-workspace.yaml` | `cross-spawn: 7.1.1`, `tar: 8.1.7`(기존 `'@octokit/request': '-'`는 둔다) | 2026-11-28, 2026-12-10 |
| `loadtest/poc/bench/pnpm-workspace.yaml` | `tar: 7.5.24` | 뿌리와 같은 판 |
| `tools/storybook/pnpm-workspace.yaml` | `'ws@^8': 8.23.1` | 2026-11-27(뿌리와 같은 판) |
| `tools/web-checks/pnpm-workspace.yaml` | `'ws@^7': 7.5.14`, `'ws@^8': 8.23.1`, `'chromium-bidi>zod': 4.6.7`(기존 `puppeteer-core`는 둔다) | 2026-11-12, 2026-11-27, 뿌리와 같은 판 |
| `tools/doc-check/mermaid`의 `pnpm-workspace.yaml`(새 파일) | `dompurify: 3.5.0` | 2026-11-22 |

범위를 넘는 판 둘은 따로 확인했다.

- **Quint + tar 8**: Quint는 `tar`를 Apalache를 스스로 내려받아 풀 때만 쓴다(`dist/src/apalache.js`). 그 코드는 tar 8에서 실패한다(`extract needs input or file`). 우리는 `fetch-tools.mjs`가 고정 해시로 먼저 채워 두므로 그 길을 타지 않는다. 채우지 않았을 때 해시 확인 없는 내려받기 대신 실패하는 것도 우리 쪽에 맞다. 컨테이너에서 `entry` 명세의 `pr`과 `full`(TLC 전수 검사)이 모두 통과했다.
- **chromium-bidi + zod 4**: `chromium-bidi` 17.0.2는 `zod ^3.24.1`을 요구하지만 수정 판은 4.6.6부터다. zod를 쓰는 곳은 WebDriver BiDi 명령 해석기뿐이고, 우리 Lighthouse 검사는 Chrome 디버깅 포트(CDP)로 붙어 이 길을 쓰지 않는다. 새 잠금으로 그 모듈이 읽히고 Lighthouse가 빈 쪽 하나를 오류 없이 재는 것까지 봤다. BiDi 명령을 실제로 해석하는 것은 보지 않았다.

Kafka 설치 도구는 tar 8에서 깨지므로(`dest.on is not a function`, 이슈 #81) 7.5.24에 둔다. 새 잠금으로 측정 도구 이미지를 만들면 설치 스크립트가 바인딩을 받아 풀고, 모듈이 `librdkafka 2.16.0`을 알려 준다.

### 3.2 예외를 하위 폴더에도 적용하는 법

예외는 `패키지@판`과 GHSA로만 맞춘다(`evaluate`). 작업 공간 이름이 열쇠에 없으므로, 같은 예외 파일을 폴더마다의 판정에 넘기기만 하면 `tar@7.5.24` 예외가 측정 도구에도 적용된다. 예외 파일의 모양과 줄은 바뀌지 않고, 날짜가 2027-01-15로 바뀌면 두 곳에 함께 적용된다. `tar`가 7.5.22면 맞는 예외가 없어 막힌다. 그래서 측정 도구의 판을 뿌리와 같게 맞추는 것이 조건이다.

### 3.3 mermaid의 npm 잠금

**pnpm 잠금으로 바꾼다.** npm 결과를 읽는 코드를 판정 도구에 더하는 안은 버렸다. 까닭은 셋이다. 저장소의 잠금 파일은 pnpm 하나라는 규칙이 이미 있고(에이전트 훅이 `npm` 설치 명령과 `package-lock.json` 편집을 막는다, ADR-0330), npm 결과에는 설치된 판과 수정 판이 없어 따로 계산해야 하며, 이 폴더에만 3일 대기와 `trustPolicy`가 걸리지 않았다.

`corepack pnpm import`로 지금 잠금을 옮겼을 때 패키지 153개 가운데 달라진 것은 `dompurify` 3.4.17 → 3.5.0 하나였고, `parse.mjs`가 옳은 그림과 틀린 그림을 그대로 가려냈다.

### 3.4 CI가 모든 잠금 파일을 보게 하기

새 도구 `tools/ci/audit-locks.mjs`를 두고 `dependencies` 잡에 단계 하나를 더한다. 뿌리를 보는 지금 단계는 바꾸지 않는다.

1. **찾기** `findLocks(root)`: `git ls-files`에서 이름이 잠금 파일 꼴인 것을 모두 고른다. 꼴은 `*.lock`·`*.lockb`·`*.lockfile`, `*-lock.*`와 `*.lock.*` 가운데 확장자가 `json`·`yaml`·`yml`·`hcl`·`toml`인 것, `npm-shrinkwrap.json`, `go.sum`이다. `fraud-lock.ts` 같은 코드 파일은 걸리지 않는다. 돌려주는 값은 `{ workspaces, notAudited, errors }`다.
   - `workspaces`: `pnpm-lock.yaml`이 있는 폴더(뿌리는 `.`). 같은 폴더에 `package.json`과 `pnpm-workspace.yaml`이 git에 없으면 오류다(공급망 설정이 걸리지 않는다).
   - `notAudited`: 도구 안의 짧은 표에 까닭과 함께 적은 것. `data/uv.lock`(Python, 검사 도구 없음)과 `infra/` 아래 `.terraform.lock.hcl`(Terraform 제공자 해시)뿐이다.
   - `errors`: 위 둘이 아닌 잠금 파일, 그리고 표에 적힌 정확한 경로가 저장소에 없을 때. 하나라도 있으면 종료 1이다.
2. **검사**: 뿌리를 뺀 폴더마다 그 폴더에서 `pnpm audit --json`을 돌려 결과를 `--out` 폴더에 쓴다. pnpm의 종료 코드는 판정에 쓰지 않고 적기만 한다. Windows에서는 `corepack pnpm`을 부른다.
3. **판정**: `vuln-deadline.mjs`의 `main`을 폴더마다 부른다. 인자는 `--audit`, 공용 `--exceptions`, 그 폴더의 `--root`(무시 설정 찾기), `--registry`, `--report`, 새 `--workspace <폴더>`다. 하나가 막혀도 나머지를 끝까지 보고, 하나라도 막히면 1로 끝난다.

`vuln-deadline.mjs`는 `--workspace` 칸만 더한다. 주면 알림·요약·보고서에 폴더 이름을 붙이고 '쓰이지 않는 예외'와 '만료된 예외' 목록 알림을 내지 않는다(뿌리 판정이 이미 낸다. 폴더마다 되풀이하면 스무 줄 넘는 알림이 다섯 번 나온다). 주지 않으면 지금과 글자까지 같다. 막는 규칙은 바꾸지 않는다.

`audit-locks.mjs`의 `main(argv, { env, log, auditImpl, fetchImpl })`은 시험이 `pnpm audit`과 레지스트리 대신 정한 글을 넣을 수 있게 한다(`vuln-deadline.mjs`의 `fetchImpl`과 같은 방식). `auditImpl(폴더 절대 경로)`은 `{ stdout, code }`를 돌려준다. 명령줄 칸은 `--root`·`--exceptions`·`--registry`·`--out`·`--now`다.

## 4. 손댈 파일과 역할

| 역할 | 파일 | 할 일 |
| --- | --- | --- |
| 계획 | 이 파일, `docs/devops.md` §3.1(`security-scan.yml`·`docs-check.yml` 행)·§4.4, `docs/adr/0138-mermaid-elk-layout-diagram-rules-transition-tables.md` 결정 3 | 새 규칙과 바뀐 잠금 파일을 적음(이 커밋) |
| 시험 | `tools/ci/audit-locks.test.mjs`(새 파일), `tools/ci/vuln-deadline.test.mjs`(⑦만 더함) | 5절 |
| 구현 | `tools/ci/audit-locks.mjs`(새 파일), `tools/ci/vuln-deadline.mjs` | 3.4 |
| 구현 | `.github/workflows/security-scan.yml` | 판정 단계 뒤에 `audit-locks.mjs` 단계(`if: ${{ !cancelled() }}`), 산출물에 `--out` 폴더의 보고서를 더함. `vuln-report.json`의 이름과 자리는 그대로 |
| 구현 | `.github/workflows/docs-check.yml` | `npm ci` 줄을 `spec-check.yml`과 같은 pnpm 받기와 `pnpm install --frozen-lockfile --ignore-scripts --dir tools/doc-check/mermaid`로 |
| 구현 | `tools/doc-check/mermaid/`의 `package.json`(`packageManager` `pnpm@12.16.0`), `pnpm-workspace.yaml`(새 파일), `pnpm-lock.yaml`(새 파일), `package-lock.json`(지움) | 3.3 |
| 구현 | `tools/spec-check`·`loadtest/poc/bench`·`tools/storybook`·`tools/web-checks`의 `pnpm-workspace.yaml`과 `pnpm-lock.yaml` | 3.1. 잠금 파일은 pnpm으로만 만든다 |
| 구현 | `tools/doc-check/check_all.py`(건너뜀 안내 글), `tools/doc-check/README.md`, `tools/spec-check/README.md`, `tools/ci/README.md` | 명령과 새 도구 설명 |

`tools/ci/vuln-exceptions.json`은 아무도 고치지 않는다. `docs/devops.md`의 '조치 기한 판정' 줄은 `feature/owner-decisions-2026-12-16`이 고치는 중이라 건드리지 않고, 한 줄 건너 새 항목으로 적었다. 그 가지가 `tools/ci/vuln-deadline.test.mjs`도 고치므로 ⑦은 W4CI5 묶음보다 앞(R10 시험 뒤)에 둔다.

## 5. 시험 목록

시험 담당은 `peaket-test-antipatterns`를 먼저 읽는다. 이름은 `BAS-010 LOCK ①`부터 단다. 임시 저장소는 `tools/ci/git-fixture.mjs`로 만들고, 네트워크와 진짜 pnpm은 쓰지 않는다. 새 모듈은 시험 안에서 동적으로 불러와 시험마다 실패 까닭이 보이게 한다.

| 번호 | 시험 | 단언 | 정본 | 기준 트리 |
| --- | --- | --- | --- | --- |
| ① | 잠금 파일 찾기 | 임시 저장소에 뿌리와 `tools/a`·`b/c`의 pnpm 잠금이 있으면 `workspaces`가 정확히 `.`·`b/c`·`tools/a`다. `fraud-lock.ts`·`object-lock.int.test.mjs`와 git이 추적하지 않는 잠금은 들지 않는다 | §4.4 '따로 잠근 작업 공간' | 실패(도구 없음) |
| ② | 모르는 잠금 파일은 막음 | `package-lock.json`, `npm-shrinkwrap.json`, `yarn.lock`, `bun.lock`, `other/uv.lock`, `go.sum`을 하나씩 더하면 저마다 종료 1이고 출력에 그 경로가 있다. 까닭 표의 `data/uv.lock`은 막지 않고, 저장소에 없으면 표가 낡았다고 막는다 | 같음, 16.5.3 | 실패 |
| ③ | 설정 없는 작업 공간은 막음 | `pnpm-lock.yaml`만 있고 `pnpm-workspace.yaml`이나 `package.json`이 없으면 종료 1과 그 경로 | §4.4 pnpm 공급망 설정 | 실패 |
| ④ | 한 폴더의 높음이 전체를 막음 | 첫 폴더가 예외 없는 높음, 둘째가 깨끗하면 종료 1, 출력에 첫 폴더 이름과 GHSA, 두 폴더 모두 보고서가 있다. 뿌리는 `auditImpl`로 부르지 않는다. 치명도 같고, 중간만 있으면 종료 0과 알림이다 | §4.4 조치 기한 판정 | 실패 |
| ⑤ | 예외 파일 하나가 하위 폴더에도 적용됨 | 예외가 `tar@7.5.24`일 때 하위 폴더의 `tar` 7.5.24 높음은 종료 0, 같은 GHSA의 7.5.22는 종료 1, 만료일 다음 날에는 7.5.24도 종료 1 | 같음 | 실패 |
| ⑥ | 닫힘 실패와 무시 설정 | `auditImpl`이 빈 글, `{"error":…}`, 던짐일 때 저마다 종료 1. 하위 `pnpm-workspace.yaml`의 `auditConfig.ignoreGhsas`도 종료 1과 그 폴더 이름 | 16.5.3, ADR-0259 결정 12 | 실패 |
| ⑦ | `--workspace` 칸(`vuln-deadline.test.mjs`) | 주면 막음 글에 폴더 이름이 있고 '쓰이지 않는 예외'가 없다. 주지 않으면 '쓰이지 않는 예외'가 그대로 나온다. 종료 코드는 둘이 같다 | §4.4 '따로 잠근 작업 공간' | 실패(모르는 칸) |
| ⑧ | 진짜 저장소 | `findLocks(REPO)`의 `errors`가 비었고 `workspaces`에 2절의 여섯 폴더와 `.`이 있다. 작업 공간마다 `minimumReleaseAge` 4320, `trustPolicy` `no-downgrade`, `packageManager`가 뿌리와 같다. 추적하는 `package-lock.json`이 없다 | §4.4 | 실패(도구 없음, mermaid가 npm) |
| ⑨ | 고친 판 | 잠금 파일의 `packages`에서 spec-check `cross-spawn` ≥ 7.1.1·`tar` ≥ 8.0.2, 측정 도구 `tar`가 정확히 7.5.24, Storybook `ws` ≥ 8.23.0, web-checks의 `ws` 7.x ≥ 7.5.14·8.x ≥ 8.23.0·`zod` ≥ 4.6.6, mermaid `dompurify` ≥ 3.5.0. 이름마다 하나 이상 찾아야 한다. 이 이름들의 `overrides` 값은 범위가 아닌 정확한 판이다 | 각 GHSA의 수정 판(2절), §4.4 | 실패 |
| ⑩ | 워크플로 조립 | `dependencies` 잡에 `node tools/ci/audit-locks.mjs`를 부르는 단계가 하나이고 공용 예외 파일을 받으며 `if`가 `!cancelled()`, `continue-on-error`가 없다. 뿌리 판정 단계는 남아 있다. 산출물 경로에 `vuln-report.json`과 새 보고서가 있다 | §3.1 `security-scan.yml` 행 | 실패 |
| ⑪ | 문서 점검 잡 | `docs-check.yml`이 `pnpm install --frozen-lockfile --ignore-scripts --dir tools/doc-check/mermaid`를 `check_all.py`보다 먼저 돌리고 `npm ci`가 없다. `check_all.py`와 `tools/doc-check/README.md`에도 `npm ci`가 없다 | §3.1 `docs-check.yml` 행 | 실패 |

- ⑨의 잠금 파일은 YAML 문서가 여럿이다(앞쪽에 pnpm 자신의 잠금이 들 수 있다). `yaml`의 `parseAllDocuments`로 읽고 마지막 문서를 본다. 앞 문서를 읽으면 이름을 하나도 못 찾는다.
- 기존 시험은 바꾸지 않는다. `vuln-deadline.test.mjs`와 `security-scan-workflow.test.mjs`가 그대로 통과해야 한다.

## 6. 명령

모두 작업 폴더 뿌리에서 돌린다.

```bash
# 시험과 게이트
node --test tools/ci/audit-locks.test.mjs tools/ci/vuln-deadline.test.mjs tools/ci/security-scan-workflow.test.mjs tools/ci/check-trust-exceptions.test.mjs
node --test "tools/ci/*.test.mjs"
node tools/ci/check-trust-exceptions.mjs
python -I -X utf8 tools/doc-check/check_all.py

# 잠금 파일 다시 만들기(pnpm-workspace.yaml을 고친 뒤 폴더마다)
corepack pnpm --dir tools/spec-check install --lockfile-only
# mermaid만: 폴더 안에서. packageManager와 pnpm-workspace.yaml을 먼저 두고, npm이 만든 node_modules가 있으면 지운다
corepack pnpm import && corepack pnpm install --lockfile-only

# 실제 감사(네트워크 필요). 종료 코드 0이어야 한다
node tools/ci/audit-locks.mjs --registry https://registry.npmjs.org --out <작업 폴더 밖 임시 폴더>

# 새 판에서 도구가 실제로 도는지
node --test "tools/spec-check/*.test.mjs"
node tools/spec-check/run-local.mjs pr                  # 시뮬레이션(Docker)
node tools/spec-check/run-local.mjs full --spec entry   # TLC까지 타는 가장 작은 명세(Docker)
docker build -t peaket-bench:devdeps loadtest/poc/bench
docker run --rm peaket-bench:devdeps -e "console.log(require('@confluentinc/kafka-javascript').librdkafkaVersion)"
(cd tools/storybook && corepack pnpm install --frozen-lockfile && corepack pnpm build)
(cd tools/web-checks && corepack pnpm install --frozen-lockfile && corepack pnpm test)
```

`check_all.py`는 mermaid 의존성을 설치한 상태와 설치하지 않은 상태에서 모두 오류 0이어야 한다. 만든 이미지는 끝나고 지운다. Lighthouse 성능 예산은 화면 빌드가 필요해 CI `ci-web.yml`에서 본다.

## 7. 남은 위험

- **`data/uv.lock`은 CI가 보지 않는다.** 2026-12-16에 공개 취약점 자료(OSV)에 이름과 판을 물었을 때 66개 모두 알려진 취약점이 없었다. 그 뒤에 나오는 것은 저장소의 Dependabot 알림으로만 안다. CI에 넣으려면 새 외부 도구나 호출처를 소유자가 허락해야 한다.
- **측정 도구의 예외는 뿌리와 운명을 같이한다.** 뿌리가 먼저 tar 8로 가면 뿌리 판정이 '쓰이지 않는 예외'라고 알리고, 그 줄을 지우면 측정 도구가 막힌다. 조용히 새지는 않는다.
- **새 취약점이 개발 도구에서 나와도 모든 PR이 막힌다.** 의도한 결과다. 급하면 같은 예외 절차를 쓴다.
- **범위를 넘는 판 둘**(Quint의 tar 8, chromium-bidi의 zod 4)은 부모 판을 올릴 때 다시 본다. 부모가 수정 판을 요구하면 `overrides` 줄을 지운다.
- **감사 호출이 하나에서 일곱으로 는다.** 레지스트리가 잠깐 답하지 않으면 잡이 실패할 가능성이 그만큼 커진다. 통과로 넘기지 않고 다시 돌린다.
- 기준 커밋 뒤에 `develop`이 앞서갔다. 합치기 전에 `owner-decisions` 가지가 먼저 들어온 트리에서 게이트를 다시 돌린다.

## 리뷰

### 1차 (2026-12-16, 시험 `21ce2f297`)

- **판정**: 고침 필요 1건. 고친 뒤 그 자리만 다시 보고 고정한다. 나머지 시험은 그대로 둔다.
- **본 것**: 계획 5절과 시험 11개, docs/devops.md §4.4, 지금의 `vuln-deadline.mjs`·`check-trust-exceptions.mjs`·`security-scan.yml`. 저장소 밖 사본에 리뷰 담당이 3.4절만 보고 임시 구현을 따로 써서 돌렸다(커밋하지 않음).
- **확인한 것**
  - 이 작업 폴더에서 89개 가운데 54개 실패, 35개 통과로 '실패 확인'의 기록과 같다. 임시 구현에서는 ①~⑦이 모두 통과했고, 구현하지 않은 판·워크플로·mermaid 몫(⑧~⑪)만 실패했다.
  - Linux(`node:24` 컨테이너, Node 24.24.0, git 2.39.5)에서도 ①~⑥이 통과했다. Windows에서 돌릴 수 없던 ⑥ 명령줄 시험의 `pnpm` 대역 스크립트도 여기서 실제로 불렸다. 한글 경로도 통과했다.
  - 닫힘 실패: 빈 결과를 건너뛰게 바꾸면 ⑥ 둘이 실패한다. 한 폴더만 깨진 때, 새 잠금 파일, 모르는 종류도 ②·③·④·⑥이 저마다 종료 1로 본다.
  - 예외: 패키지만 맞추거나 GHSA만 맞추게 바꾸면 ⑤가 실패한다. 예외 한 줄이 다른 판이나 다른 취약점을 덮지 못한다.
- **고침 필요**
  1. ⑧ ㉯가 공급망 설정 다섯 가운데 둘(`minimumReleaseAge`·`trustPolicy`)만 본다. 사본의 `tools/spec-check/pnpm-workspace.yaml`에 `minimumReleaseAgeExclude: ['*']`나 `dangerouslyAllowAllBuilds: true`를 더하거나, `trustLockfile: true`, `strictDepBuilds: false`, `blockExoticSubdeps: false`로 바꿔도 ⑧ ㉯, `check-trust-exceptions.mjs`, `check-workspace-protocol.mjs`가 모두 통과했다. 첫째는 3일 대기를 통째로 끈다. 이 묶음이 mermaid의 설정 파일을 새로 만들고 새 판을 잠그므로, 이 시험이 막아야 한다. 작업 공간마다(뿌리 포함이면 더 좋다) `blockExoticSubdeps` true, `strictDepBuilds` true, `trustLockfile` false를 정확한 값으로 단언하고, `minimumReleaseAgeExclude`와 `dangerouslyAllowAllBuilds` 칸이 없음을 단언한다. 지금 다섯 폴더의 값은 이미 이와 같다. `trustPolicyExclude`·`trustPolicyIgnoreAfter`는 `check-trust-exceptions.mjs`가 막으므로 더하지 않는다.
- **시험이 정한 세 모양**: 모두 합당하다. `{ path, reason }`은 까닭을 빠뜨리지 못하게 하고, 보고서의 `workspace` 칸은 파일 이름을 구현에 맡기면서 덮어쓰기를 잡고, 읽지 못한 폴더의 이름을 남기고 끝까지 보는 것은 §4.4의 닫힘 실패와 맞다.
- **참고**(고치지 않아도 된다)
  - `dependencies` 잡은 보통 설치 없이 돈다. `audit-locks.mjs`가 `yaml` 같은 패키지를 가져오면 CI에서만 실패한다. 구현은 Node 내장 모듈만 쓴다.
  - 판정 도구에 `env`를 넘기지 않으면 GitHub 요약과 주석이 빠지지만 시험은 잡지 않는다. 종료 코드는 같아서 막지 않는다. 구현이 넘긴다.
  - `--out`에 앞선 실행의 결과가 남았는데 감사가 던지면 옛 결과를 읽을 수 있다. CI의 임시 폴더는 늘 새것이다. 구현은 감사를 부르기 전에 그 폴더의 결과 파일을 비운다.
  - ⑧~⑪의 '고친 뒤 통과'는 리뷰에서 다시 돌리지 않았다. 잠금을 다시 만드는 일이라 시험 담당의 기록과 구현 게이트로 본다.

### 다시 보기 (2026-12-16, 시험 `08c7fa618`)

- 1차의 고침 필요 1건이 닫혔다. 사본의 `tools/spec-check`와 뿌리에서 느슨한 설정 다섯을 하나씩 넣거나 `blockExoticSubdeps` 줄을 지우면 그 폴더의 ⑧ ㉯만 새로 실패하고, 되돌리면 통과한다. **시험을 고정한다.**

## 실패 확인

2026-12-16, 계획 커밋 `9d89c4119` 위에 시험만 더한 트리에서 잰 결과다.

- **명령**: `node --test tools/ci/audit-locks.test.mjs tools/ci/vuln-deadline.test.mjs tools/ci/security-scan-workflow.test.mjs tools/ci/check-trust-exceptions.test.mjs`
- **결과**: 89개(안쪽 시험 포함) 가운데 54개 실패, 35개 통과, 건너뜀 0. 기존 시험은 모두 통과했고, 열한 시험은 모두 하나 이상 실패했다.

| 시험 | 실패한 까닭 |
| --- | --- |
| ①~⑥, ⑧ ㉮ | `tools/ci/audit-locks.mjs`가 없다 |
| ⑦ | `Unknown option '--workspace'`. 그 앞의 '주지 않으면 지금 출력 그대로' 단언은 통과했다 |
| ⑧ ㉯ | `tools/doc-check/mermaid`의 npm 잠금이 추적되고 `pnpm-lock.yaml`이 없다 |
| ⑨ | `cross-spawn` 7.0.6, `tar` 7.5.22(두 곳), `ws` 7.5.13·8.22.1(두 곳), `zod` 3.25.76이 수정 판보다 낮다. mermaid는 pnpm 잠금이 없다 |
| ⑩ | `audit-locks.mjs`를 부르는 단계가 없다 |
| ⑪ | pnpm 설치 단계가 없고, 안내 글 두 곳에 `npm ci`가 남아 있다 |

- **이미 통과하는 보호 시험**: ⑧ ㉯의 나머지 다섯 폴더다. 저장소 밖 사본에서 `minimumReleaseAge`를 0으로 바꾸거나 지우고, `trustPolicy`를 지우고, `packageManager`를 다른 판으로 바꾸거나 지웠더니 다섯 모두 실패했다. 되돌리자 통과했다.
- **리뷰 1차의 1 반영**: ⑧ ㉯가 뿌리와 모든 작업 공간에서 `trustLockfile`·`strictDepBuilds`·`blockExoticSubdeps`의 값과 `minimumReleaseAgeExclude`·`dangerouslyAllowAllBuilds` 칸이 없음도 본다. `tools/spec-check`와 뿌리에서 다섯을 하나씩 느슨하게 바꾸자 그 폴더의 시험이 매번 실패했고, 되돌리자 통과했다. §4.4와 지금 설정에 허용한 예외는 없다. mermaid는 여전히 잠금 파일이 없어 실패한다.
- **시험이 풀 수 있는 것인지**: 저장소 밖 사본에 임시 구현과 3.1의 판·워크플로를 넣었더니 `audit-locks.test.mjs`와 `security-scan-workflow.test.mjs`가 모두 통과했다(83개). ⑦도 임시 구현에서 통과했다. 사본은 커밋하지 않았다.
- **틀린 구현을 막는지**: 같은 사본에서 하나씩 틀리게 바꿨고 모두 잡혔다. 마지막 폴더의 결과만 돌려줌, 첫 실패에서 멈춤, 모르는 잠금 무시, 던진 오류나 빈 결과를 넘김, pnpm 종료 코드 0이면 판정을 건너뜀, 한글 경로를 놓침, 결과 파일 이름이 겹침, 하위 폴더의 `--root`나 `--exceptions`를 넘기지 않음, `uv.lock`을 이름만으로 허용, 명령줄로 부르면 아무 일도 하지 않음.

계획에 없어 시험이 정한 모양은 셋이다.

1. `findLocks`의 `notAudited` 한 줄은 `{ path, reason }`이다. Terraform 잠금도 파일마다 한 줄이다.
2. 판정 보고서에 `workspace` 칸을 둔다. `--workspace`를 주지 않으면 칸도 없다. `--out` 폴더는 없으면 만들고, 그 아래 파일 이름은 정하지 않되 `a-b/c`와 `a/b-c`처럼 비슷한 폴더끼리 겹치지 않아야 한다.
3. 감사 결과를 읽지 못한 폴더도 이름을 출력에 남기고, 나머지 폴더를 끝까지 본다.

## 시험 결과

2026-12-16, 이 PC(Windows, Node 24.18.0, pnpm 12.16.0)에서 구현 담당이 잰 결과다. 시험 파일은 고치지 않았다.

| 확인 | 결과 |
| --- | --- |
| 고정 시험 네 파일(6절 첫 명령) | 109개 모두 통과 |
| `check-workflows`·`check-workspace-protocol` 시험, `tools/spec-check` 시험 | 72개 중 71 통과·1 건너뜀, 14개·66개 통과. `check-workflows.mjs`와 `check-trust-exceptions.mjs`도 통과 |
| 실제 감사 `audit-locks.mjs --registry https://registry.npmjs.org` | 여섯 곳 모두 통과, 종료 0. 측정 도구의 높음 21건은 뿌리와 같은 예외로 지나갔고, 중간은 측정 도구 2건·Storybook 7건이다. 고치기 전에는 네 곳이 막히고 npm 잠금이 오류였다 |
| 설치 | 작업 공간 여섯 모두 `pnpm install --frozen-lockfile` 통과. 공급망 설정은 그대로이고 예외를 더하지 않았다 |
| Quint | 컨테이너에서 `entry` 명세의 `pr`과 `full`(TLC) 통과 |
| 측정 도구 | 이미지 빌드 통과, Kafka 모듈이 `librdkafka` 2.16.0을 알려 줌 |
| mermaid | 옮긴 잠금 153개 가운데 `dompurify`만 달라짐. `parse.mjs`가 옳은 그림과 틀린 그림을 가려냄. `check_all.py`가 그림 145개를 모두 읽고 오류 0 |
| Storybook | `build` 통과 |
| web-checks | 단위 시험 251개 통과. Lighthouse가 시험용 쪽 하나를 오류 없이 잼 |
| 뿌리 `pnpm lint` | 통과 |

- **새로 안 것**: zod 4에서 `chromium-bidi`는 옳은 BiDi 명령을 그대로 해석하지만, 틀린 명령에는 `InvalidArgument` 대신 `TypeError`를 던진다(오류 목록 칸의 이름이 바뀌었다). 우리 검사는 이 길을 쓰지 않아 고정을 유지하고 까닭을 설정 파일의 주석에 적었다.
- **하지 못한 것**: GitHub에서 워크플로를 실제로 돌리는 것, Lighthouse 성능 예산(CI `ci-web.yml`), Storybook을 눈으로 보는 것, `entry` 밖의 명세, `tools/ci` 전체 시험(Windows에서 끝나지 않아 닿는 파일만 돌렸다).

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | devdeps-1216-plan | claude-opus-5-5 | 2026-12-16T12:33+09:00 | 2026-12-16T12:48+09:00 |
| test | devdeps-1216-test | claude-opus-5-5 | 2026-12-16T12:50+09:00 | 2026-12-16T13:00+09:00 |
| review | devdeps-1216-review | claude-opus-5-5 | 2026-12-16T13:02+09:00 | 2026-12-16T13:17+09:00 |
| test | devdeps-1216-test | claude-opus-5-5 | 2026-12-16T13:21+09:00 | 2026-12-16T13:22+09:00 |
| review | devdeps-1216-review | claude-opus-5-5 | 2026-12-16T13:24+09:00 | 2026-12-16T13:27+09:00 |
| impl | devdeps-1216-impl | claude-opus-5-5 | 2026-12-16T13:30+09:00 | 2026-12-16T13:53+09:00 |
