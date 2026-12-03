# PEAKET 개발 개념 교재 1차 집필 계획(0단계·1부)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 교재의 기반(첫머리·색인 틀·검사 도구)과 1부 7장을 완성해, 비전공 독자가 1권 앞부분을 읽고 확인 문제를 풀 수 있게 한다.

**Architecture:** `docs/study/` 아래 Markdown 장과 `docs/study/examples/`의 TypeScript 예제를 둔다. `tools/study/check.mjs`가 장 구조·ASCII 그림·확인 문제·색인을 검사하고, 기존 `tools/doc-check`가 문서 규칙과 정본 링크를 검사한다. 1부는 1장 샘플을 먼저 쓰고 사용자 검토 뒤 2~7장을 쓴다.

**Tech Stack:** Markdown, ASCII 그림, TypeScript, Node.js 24, Python 3.10 이상(doc-check)

**Spec:** docs/study/00-design.md

## Global Constraints

- 모든 글은 한국어로 쓴다. 전문 용어는 처음 나올 때 쉬운 말, 비유, 표준 용어 괄호 순서로 푼다.
- 교재는 비정본이다. 새 결정과 새 운영 숫자를 만들지 않는다. PEAKET 수치는 정본 절 링크로만 가리킨다.
- 한 장은 6,000~9,000자를 목표로 하고, 아래 9개 절을 모두 둔다.
- ASCII 그림은 폭 80자 이내, 탭 금지, 그림 바로 아래 `그림 N. 설명` 한 줄을 붙인다.
- TypeScript 예제는 Node.js 24에서 `node <파일>`로 실행하고, 결과를 본문에 적는다.
- 이 계획은 `./docs/study/`, `./tools/study/`, 그리고 설계 문서와 ADR만 건드린다. 다른 세션의 변경을 스테이징하지 않는다.
- `STUDY-000`은 교재 기반(도구·첫머리·색인 틀)을 뜻한다.
- `STUDY-008`은 Task 10(1부 정리와 색인)의 작업 ID로 쓴 것이고 8장의 장 ID가 아니다. 1부 최종 수정 커밋은 `STUDY-P1`을 쓴다.
- 커밋은 Conventional Commits를 따르고 끝에 `STUDY-<번호>`를 단다. `git add -A`를 쓰지 않는다.
- 각 작업 뒤 `python tools/doc-check/check_all.py`가 오류 0건이어야 한다.
- 기준 기획 버전은 v1.0이다.

## Review Focus

1. **배경지식 0인 독자가 막히는 곳**: 각 장의 `## 이 장을 읽으려면`과 처음 나오는 용어 풀이가 빠지면 독자가 이탈한다. 검사 도구가 선수 장 절을 확인하고, 1장 샘플은 사용자가 직접 읽어 본다.
2. **ASCII 그림이 깨지는 곳**: 80자 초과, 탭, 캡션 누락은 좁은 화면과 다른 편집기에서 그림을 망친다. 검사 도구가 세 가지를 모두 막는다.
3. **확인 문제에 정답이 없거나 문항 수가 모자란 곳**: 독자가 스스로를 점검할 수 없다. 검사 도구가 객관식 2개, 서술형 2개, `<details>` 정답을 요구한다.
4. **색인이 다른 장을 가리키는 곳**: 용어가 실제로 나오지 않는 장을 가리키면 색인이 쓸모없다. 검사 도구가 색인 용어와 장 본문을 대조한다.
5. **PEAKET 숫자를 교재에 복사한 곳**: 정본 숫자가 바뀌면 교재가 틀린다. 각 장의 `## PEAKET에서는` 절은 링크만 두고, 작업자가 눈으로 확인한다.

## File Structure

| 경로 | 책임 |
| --- | --- |
| `./docs/study/README.md` | 비정본 지위, 3권 학습 경로, 44장 목록, 읽는 방법 |
| `./docs/study/index.md` | 용어, 장 번호, 정본 위치의 3열 색인 |
| `./docs/study/part1/01-computer.md` | 1장 컴퓨터는 어떻게 일하나 |
| `./docs/study/part1/02-program.md` | 2장 프로그램과 코드 |
| `./docs/study/part1/03-data-structures.md` | 3장 변수·함수·자료구조 |
| `./docs/study/part1/04-network.md` | 4장 네트워크 첫걸음 |
| `./docs/study/part1/05-http.md` | 5장 웹의 원리 |
| `./docs/study/part1/06-tools.md` | 6장 개발 도구 |
| `./docs/study/part1/07-os-files.md` | 7장 운영체제와 파일 |
| `./docs/study/part1/summary.md` | 1부 개념 지도와 종합 문제 |
| `./docs/study/examples/01-computer.ts` | 1장 예제 |
| `./docs/study/examples/02-program.ts` | 2장 예제 |
| `./docs/study/examples/03-seats.ts` | 3장 예제 |
| `./docs/study/examples/04-dns.ts` | 4장 예제 |
| `./docs/study/examples/05-http.ts` | 5장 예제 |
| `./docs/study/examples/07-os-files.ts` | 7장 예제 |
| `./tools/study/check.mjs` | 교재 구조·ASCII·색인 검사 CLI |
| `./tools/study/check.test.mjs` | 검사 도구 시험 |

6장은 Git과 패키지 관리자 명령을 다루므로 TypeScript 예제 대신 명령 transcript를 장 안에 둔다. 명령 transcript는 `bash` 펜스에 두고, ASCII 그림은 `text` 펜스에 따로 둔다. ASCII 검사는 `text` 펜스만 본다.

ASCIIFlow 원본을 따로 저장할 필요가 생기면 `./docs/study/assets/`에 둔다.

## 장 공통 계약

모든 장 파일은 아래 절을 이 순서로 둔다. `## PEAKET에서는`만 선택이다.

1. `## 이 장을 읽으려면`
2. `## 이 장에서 답할 질문`
3. `## 한 줄 정의와 비유`
4. `## 그림과 표`
5. `## 최소 예시`
6. `## 흔한 오해와 함정`
7. `## PEAKET에서는`
8. `## 스스로 확인`
9. `## 다음 장`

`## 스스로 확인`은 아래 하위 절을 둔다.

- `### 객관식`: 번호 목록 2개 이상
- `### 서술형`: 번호 목록 2개 이상
- `### 정답`: `<details>`와 `</details>` 사이에 정답

장 파일 첫 20줄 안에 `STUDY-001` 같은 장 ID를 적는다. 파일 이름의 두 자리 번호와 ID의 세 자리 번호가 같아야 한다.

장 파일은 `./docs/study/part1/`에 있으므로 정본 링크는 `../../architecture.md`처럼 두 단계 위로 쓴다. `docs/architecture.md`를 그대로 쓰면 링크가 깨진다.

---

### Task 1: 교재 검사 도구

**Files:**
- Create: `./tools/study/check.mjs`
- Test: `./tools/study/check.test.mjs`

**Interfaces:**
- Produces: `parseChapters(rootDir: string): Chapter[]`, `checkChapter(chapter: Chapter): Result`, `checkAscii(text: string): Result`, `checkExercises(text: string): Result`, `checkIndex(rootDir: string): Result`, `parseGlossary(text: string): string[]`, `checkGlossaryCoverage(indexTerms: string[], glossaryTerms: string[]): Coverage`, `main(argv: string[]): number`
- `Chapter`는 `{ file: string, id: string, text: string }`이고, `Result`는 `{ errors: string[], warnings: string[] }`이다.
- `Coverage`는 `{ total: number, covered: number, percentage: number, missing: string[] }`이다.

- [ ] **Step 1: Write the failing test**

`./tools/study/check.test.mjs`에 아래 시험을 쓴다. `node:test`와 `node:assert/strict`만 쓴다.

```js
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkChapter, checkGlossaryCoverage, checkIndex, parseGlossary } from "./check.mjs";

const validChapter = `# 1. 컴퓨터는 어떻게 일하나

- **장 ID**: STUDY-001

## 이 장을 읽으려면
없다.

## 이 장에서 답할 질문
1. CPU와 메모리는 무엇인가?
2. 프로세스는 무엇인가?
3. 서버에는 왜 메모리가 필요한가?

## 한 줄 정의와 비유
컴퓨터는 요리하는 부엌과 같다.

## 그림과 표
\`\`\`text
┌──────────┐      ┌──────────┐
│   CPU    │ ───▶ │  메모리   │
└──────────┘      └──────────┘
\`\`\`
그림 1. CPU가 메모리를 읽는 흐름.

| 항목 | 역할 |
| --- | --- |
| CPU | 계산 |

## 최소 예시
\`\`\`ts
console.log("hello");
\`\`\`

## 흔한 오해와 함정
- 메모리와 저장소는 다르다.

## PEAKET에서는
[docs/architecture.md](../../architecture.md) §3.1을 본다.

## 스스로 확인

### 객관식
1. 메모리는 무엇인가?
2. 프로세스는 무엇인가?

### 서술형
1. 메모리와 저장소의 차이를 설명하라.
2. 프로세스와 프로그램의 차이를 설명하라.

### 정답
<details>
<summary>정답 보기</summary>

1. 메모리는 지금 쓰는 값이고 저장소는 오래 두는 값이다.
2. 프로그램은 파일이고 프로세스는 실행 중인 프로그램이다.

</details>

## 다음 장
2장에서 프로그램과 코드를 본다.
`;

test("올바른 장은 오류가 없다", () => {
  const result = checkChapter({ file: "./docs/study/part1/01-computer.md", id: "STUDY-001", text: validChapter });
  assert.equal(result.errors.length, 0);
});

test("절이 빠지면 오류다", () => {
  const text = validChapter.replace("## 스스로 확인", "## 다른 절");
  const result = checkChapter({ file: "./docs/study/part1/01-computer.md", id: "STUDY-001", text });
  assert.ok(result.errors.some((error) => error.includes("missing-section: 스스로 확인")));
});

test("ASCII 그림이 80자를 넘으면 오류다", () => {
  const text = validChapter.replace("│   CPU    │ ───▶ │  메모리   │", "─".repeat(81));
  const result = checkChapter({ file: "./docs/study/part1/01-computer.md", id: "STUDY-001", text });
  assert.ok(result.errors.some((error) => error.includes("ascii-width")));
});

test("ASCII 그림에 탭이 있으면 오류다", () => {
  const text = validChapter.replace("│   CPU    │", "│\tCPU    │");
  const result = checkChapter({ file: "./docs/study/part1/01-computer.md", id: "STUDY-001", text });
  assert.ok(result.errors.some((error) => error.includes("ascii-tab")));
});

test("ASCII 그림 캡션이 없으면 오류다", () => {
  const text = validChapter.replace("그림 1. CPU가 메모리를 읽는 흐름.", "설명 없음");
  const result = checkChapter({ file: "./docs/study/part1/01-computer.md", id: "STUDY-001", text });
  assert.ok(result.errors.some((error) => error.includes("ascii-caption")));
});

test("확인 문제가 2개보다 적으면 오류다", () => {
  const text = validChapter.replace("2. 프로세스는 무엇인가?\n\n### 서술형", "\n### 서술형");
  const result = checkChapter({ file: "./docs/study/part1/01-computer.md", id: "STUDY-001", text });
  assert.ok(result.errors.some((error) => error.includes("exercise-count")));
});

test("정답 details가 없으면 오류다", () => {
  const text = validChapter.replace("<details>", "").replace("</details>", "");
  const result = checkChapter({ file: "./docs/study/part1/01-computer.md", id: "STUDY-001", text });
  assert.ok(result.errors.some((error) => error.includes("exercise-answer")));
});

test("색인 용어가 장에 없으면 오류다", () => {
  const root = mkdtempSync(join(tmpdir(), "study-check-"));
  mkdirSync(join(root, "docs", "study", "part1"), { recursive: true });
  writeFileSync(join(root, "docs", "study", "part1", "01-computer.md"), validChapter);
  writeFileSync(
    join(root, "docs", "study", "index.md"),
    "| 용어 | 장 | 정본 위치 |\n| --- | --- | --- |\n| GPU | 1 | — |\n",
  );
  const result = checkIndex(root);
  assert.ok(result.errors.some((error) => error.includes("index-term-missing: GPU")));
  rmSync(root, { recursive: true, force: true });
});

test("용어 사전 표에서 용어를 뽑는다", () => {
  const text = "## 4. 용어 사전\n\n| 용어 | 뜻 |\n| --- | --- |\n| CPU | 계산 |\n| 메모리 | 저장 |\n\n## 5. 다음\n";
  assert.deepEqual(parseGlossary(text), ["CPU", "메모리"]);
});

test("용어 사전 커버리지를 센다", () => {
  const coverage = checkGlossaryCoverage(["CPU", "메모리"], ["CPU", "메모리", "GPU"]);
  assert.equal(coverage.total, 3);
  assert.equal(coverage.covered, 2);
});

test("짧은 장은 경고다", () => {
  const result = checkChapter({ file: "./docs/study/part1/01-computer.md", id: "STUDY-001", text: validChapter });
  assert.ok(result.warnings.some((warning) => warning.includes("chapter-short")));
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test ./tools/study/check.test.mjs`
Expected: FAIL because `./tools/study/check.mjs` does not exist.

- [ ] **Step 3: Implement the checker**

`./tools/study/check.mjs`에 아래 함수를 구현한다.

- `displayWidth(line)`: 한글·CJK·전각 문자는 폭 2, 나머지는 1로 센다.
- `checkAscii(text)`: 언어 표시가 `text`인 코드 펜스를 모두 찾아 줄마다 탭과 폭을 검사하고, 닫는 펜스 뒤 첫 비어 있지 않은 줄이 `그림 `으로 시작하는지 본다. `text` 펜스가 없으면 `ascii-missing` 오류를 낸다.
- `checkExercises(text)`: `## 스스로 확인`부터 다음 `## ` 전까지에서 `### 객관식`, `### 서술형`, `### 정답`을 찾고, 객관식·서술형 번호 목록이 각각 2개 이상인지, 정답 절에 `<details>`와 `</details>`가 있는지 본다.
- `checkChapter(chapter)`: 장 ID와 파일 번호가 같은지, 9개 절이 있는지(PEAKET 절은 선택), `checkAscii`와 `checkExercises` 결과를 합치고, 코드 펜스를 뺀 본문 글자 수가 4,000 미만이면 `chapter-short`, 12,000 초과면 `chapter-long` 경고를 낸다.
- `parseChapters(rootDir)`: `docs/study` 아래 `part`로 시작하는 폴더의 `NN-*.md`를 읽어 `Chapter[]`를 만든다. 장이 없으면 빈 배열을 돌려준다.
- `checkIndex(rootDir)`: `./docs/study/index.md`의 표에서 `용어`, `장`, `정본 위치` 열을 읽고, 용어가 해당 장 파일 본문에 있는지 본다. 색인이 없거나 행이 없으면 경고 `index-empty`만 낸다.
- `parseGlossary(text)`: `## 4. 용어 사전`부터 다음 `## ` 전까지의 표에서 첫 칸을 용어로 뽑는다. 머리 행과 구분 행은 뺀다.
- `checkGlossaryCoverage(indexTerms, glossaryTerms)`: 용어 사전 용어가 색인 용어에 있는지 대소문자 구분 없이 세고 `Coverage`를 돌려준다.
- `main(argv)`: `--root`, `--json`, `--min-coverage`를 읽고, 오류가 있으면 1, 없으면 0을 돌려준다. 장이 없으면 경고만 내고 0을 돌려준다.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test ./tools/study/check.test.mjs`
Expected: PASS 11 tests.

- [ ] **Step 5: Run the CLI on the current tree**

Run: `node ./tools/study/check.mjs`
Expected: exit 0, warning `chapter-none` because only the design document exists.

- [ ] **Step 6: Commit**

```bash
git add ./tools/study/check.mjs ./tools/study/check.test.mjs
git commit -m "feat(study): 교재 구조와 ASCII 그림을 검사하는 도구를 더한다 (STUDY-000)"
```

---

### Task 2: 교재 첫머리와 색인 틀

**Files:**
- Create: `./docs/study/README.md`
- Create: `./docs/study/index.md`

**Interfaces:**
- Produces: README의 3권 학습 경로와 44장 목록, 색인의 3열 표 머리.

- [ ] **Step 1: Write the README**

`./docs/study/README.md`에 아래 절을 둔다.

1. 제목과 한 줄 소개
2. 비정본 고지: 정본과 다르면 정본이 이긴다
3. 3권 학습 경로 표: 권, 장, 도달 목표
4. 44장 목록: 6부를 표로 요약하고, 전체 목차는 `docs/study/00-design.md`를 가리킨다. 아직 없는 장 파일은 링크하지 않는다
5. 읽는 방법: 선수 장, 확인 문제, 색인, TypeScript 예제
6. 집필 상태: 1부 집필 중, 2~6부 예정
7. 검사 명령: `python tools/doc-check/check_all.py`, `node ./tools/study/check.mjs`

- [ ] **Step 2: Write the index skeleton**

`./docs/study/index.md`에 제목, 사용법, `| 용어 | 장 | 정본 위치 |` 표 머리와 구분 행을 둔다. 용어 행은 1부 장을 쓰면서 Task 10에서 채운다.

- [ ] **Step 3: Run the document check**

Run: `python tools/doc-check/check_all.py`
Expected: 오류 0건. 새 문서의 경로와 표가 규칙을 지킨다.

- [ ] **Step 4: Commit**

```bash
git add ./docs/study/README.md ./docs/study/index.md
git commit -m "docs(study): 교재 첫머리와 색인 틀을 더한다 (STUDY-000)"
```

---

### Task 3: 1장 샘플 — 컴퓨터는 어떻게 일하나

**Files:**
- Create: `./docs/study/part1/01-computer.md`
- Create: `./docs/study/examples/01-computer.ts`

**Interfaces:**
- Produces: 1장의 9개 절, ASCII 그림 1개, 표 1개, TypeScript 예제 1개, 확인 문제 4개.
- Consumes: Task 1의 검사 도구, Task 2의 README와 색인 틀.

- [ ] **Step 1: Write the chapter**

`./docs/study/part1/01-computer.md`에 아래 내용을 6,000~9,000자로 쓴다.

- 장 ID: `STUDY-001`. 선수 장: 없음.
- 답할 질문: CPU·메모리·저장소는 어떻게 다른가, 프로세스는 무엇인가, 서버에는 왜 메모리와 CPU가 필요한가.
- 비유: 부엌. CPU는 요리사, 메모리는 조리대, 저장소는 냉장고, 프로세스는 요리 중인 요리 하나.
- ASCII 그림: CPU, 메모리, 저장소, 프로세스 상자와 화살표. 그림 아래 `그림 1. ...` 캡션.
- 표: CPU·메모리·저장소·프로세스의 역할, 속도, 값이 남는지 비교.
- 최소 예시: `./docs/study/examples/01-computer.ts`를 인용하고 실행 결과를 적는다.
- 흔한 오해: 메모리와 저장소를 같은 것으로 본다, 프로그램과 프로세스를 같은 것으로 본다, CPU가 많으면 항상 빠르다고 본다.
- PEAKET에서는: `docs/architecture.md` §3.1(서비스 맵)을 링크하고, 서비스 하나가 프로세스 하나로 도는 예를 숫자 없이 설명한다.
- 확인 문제: 객관식 2개, 서술형 2개, `<details>` 정답.
- 다음 장: 2장 프로그램과 코드.

- [ ] **Step 2: Write and run the example**

`./docs/study/examples/01-computer.ts`에 아래 예제를 쓴다.

```ts
import os from "node:os";

const pid: number = process.pid;
const memoryMb: number = Math.round(process.memoryUsage().rss / 1024 / 1024);
const cpuCount: number = os.cpus().length;

console.log({ pid, memoryMb, cpuCount });
```

Run: `node ./docs/study/examples/01-computer.ts`
Expected: `{ pid: <숫자>, memoryMb: <숫자>, cpuCount: <숫자> }`가 출력된다. 실제 출력값을 장 본문에 적는다.

- [ ] **Step 3: Run the study checker**

Run: `node ./tools/study/check.mjs`
Expected: 오류 0건. 1장이 9개 절, ASCII 캡션, 확인 문제를 갖춘다.

- [ ] **Step 4: Run the document check**

Run: `python tools/doc-check/check_all.py`
Expected: 오류 0건.

- [ ] **Step 5: Commit**

```bash
git add ./docs/study/part1/01-computer.md ./docs/study/examples/01-computer.ts
git commit -m "docs(study): 1장 컴퓨터는 어떻게 일하나를 쓴다 (STUDY-001)"
```

- [ ] **Step 6: User review gate**

사용자에게 1장을 읽어 달라고 요청하고, 말투·깊이·비유·그림 밀도에 대한 피드백을 받는다. 피드백이 있으면 같은 작업에서 고치고 Step 3~5를 다시 한다. 승인 전에는 2장으로 넘어가지 않는다.

---

### Task 4: 2장 — 프로그램과 코드

**Files:**
- Create: `./docs/study/part1/02-program.md`
- Create: `./docs/study/examples/02-program.ts`

**Interfaces:**
- Produces: 2장의 9개 절, ASCII 그림 1개, 표 1개, TypeScript 예제 1개, 확인 문제 4개.
- Consumes: 1장의 프로세스 개념.

- [ ] **Step 1: Write the chapter**

- 장 ID: `STUDY-002`. 선수 장: 1장.
- 답할 질문: 소스 코드와 기계어는 무엇이 다른가, 컴파일러와 인터프리터는 어떻게 다른가, 런타임은 무엇인가.
- 비유: 번역. 컴파일러는 책 전체를 미리 번역하고, 인터프리터는 문장을 읽으며 그때그때 통역한다.
- ASCII 그림: 소스 → 컴파일러 → 기계어 → CPU, 소스 → 인터프리터 → CPU 두 갈래.
- 표: 컴파일러, 인터프리터, 런타임 비교.
- 최소 예시: `./docs/study/examples/02-program.ts`를 인용하고, TypeScript의 타입이 실행 전에 지워진다는 점을 설명한다.
- 흔한 오해: TypeScript가 CPU에서 바로 돈다, 컴파일러와 인터프리터는 반대말이다, 런타임은 라이브러리 이름이다.
- PEAKET에서는: `docs/architecture.md` §6.1(기술 스택과 선정 근거)을 링크한다.
- 확인 문제: 객관식 2개, 서술형 2개, `<details>` 정답.
- 다음 장: 3장 변수·함수·자료구조.

- [ ] **Step 2: Write and run the example**

`./docs/study/examples/02-program.ts`에 타입 표기와 함수가 있는 짧은 프로그램을 쓰고, `node ./docs/study/examples/02-program.ts`로 실행해 결과를 본문에 적는다.

- [ ] **Step 3: Run the study checker**

Run: `node ./tools/study/check.mjs`
Expected: 오류 0건.

- [ ] **Step 4: Run the document check**

Run: `python tools/doc-check/check_all.py`
Expected: 오류 0건.

- [ ] **Step 5: Commit**

```bash
git add ./docs/study/part1/02-program.md ./docs/study/examples/02-program.ts
git commit -m "docs(study): 2장 프로그램과 코드를 쓴다 (STUDY-002)"
```

---

### Task 5: 3장 — 변수·함수·자료구조

**Files:**
- Create: `./docs/study/part1/03-data-structures.md`
- Create: `./docs/study/examples/03-seats.ts`

**Interfaces:**
- Produces: 3장의 9개 절, ASCII 그림 1개, 표 1개, TypeScript 예제 1개, 확인 문제 4개.
- Consumes: 2장의 프로그램과 타입 개념.

- [ ] **Step 1: Write the chapter**

- 장 ID: `STUDY-003`. 선수 장: 2장.
- 답할 질문: 변수와 값은 무엇인가, 배열·맵·객체는 언제 각각 쓰는가, JSON은 무엇인가.
- 비유: 배열은 번호가 붙은 사물함, 맵은 이름표가 붙은 서랍, 객체는 칸이 정해진 신청서.
- ASCII 그림: 배열의 인덱스 상자, 맵의 키→값 화살표, 객체의 필드 상자.
- 표: 배열, 맵, 객체, JSON의 쓰임과 차이.
- 최소 예시: `./docs/study/examples/03-seats.ts`에서 좌석 배열, 좌석 ID를 키로 하는 맵, JSON 문자열을 보인다.
- 흔한 오해: 배열이 항상 가장 빠르다, 객체와 JSON은 같다, 맵 키에는 무엇이든 넣을 수 있다(JSON에는 안 된다).
- PEAKET에서는: `docs/data.md` §3(Redis 키 설계)을 링크하고, 키로 값을 찾는 맵과 비슷하다고 설명한다.
- 확인 문제: 객관식 2개, 서술형 2개, `<details>` 정답.
- 다음 장: 4장 네트워크 첫걸음.

- [ ] **Step 2: Write and run the example**

`./docs/study/examples/03-seats.ts`에 아래 형태의 예제를 쓰고 `node`로 실행해 결과를 본문에 적는다.

```ts
type Seat = { id: string; grade: "VIP" | "R" | "S" };

const seats: Seat[] = [
  { id: "A-1", grade: "VIP" },
  { id: "B-2", grade: "R" },
];

const byId = new Map<string, Seat>(seats.map((seat) => [seat.id, seat]));
console.log(byId.get("A-1"));
console.log(JSON.stringify(seats));
```

- [ ] **Step 3: Run the study checker**

Run: `node ./tools/study/check.mjs`
Expected: 오류 0건.

- [ ] **Step 4: Run the document check**

Run: `python tools/doc-check/check_all.py`
Expected: 오류 0건.

- [ ] **Step 5: Commit**

```bash
git add ./docs/study/part1/03-data-structures.md ./docs/study/examples/03-seats.ts
git commit -m "docs(study): 3장 변수·함수·자료구조를 쓴다 (STUDY-003)"
```

---

### Task 6: 4장 — 네트워크 첫걸음

**Files:**
- Create: `./docs/study/part1/04-network.md`
- Create: `./docs/study/examples/04-dns.ts`

**Interfaces:**
- Produces: 4장의 9개 절, ASCII 그림 1개, 표 1개, TypeScript 예제 1개, 확인 문제 4개.
- Consumes: 1장의 컴퓨터와 프로세스 개념.

- [ ] **Step 1: Write the chapter**

- 장 ID: `STUDY-004`. 선수 장: 1장.
- 답할 질문: 도메인 이름은 어떻게 IP가 되는가, 포트는 무엇인가, TCP와 UDP는 어떻게 다른가.
- 비유: IP는 건물 주소, 포트는 방 번호, DNS는 전화번호부, TCP는 등기 우편, UDP는 엽서.
- ASCII 그림: 브라우저 → DNS → IP:포트 → 서버, TCP 세 번 악수.
- 표: TCP와 UDP 비교.
- 최소 예시: `./docs/study/examples/04-dns.ts`에서 `node:dns/promises`의 `lookup`으로 도메인을 IP로 바꾼다. 네트워크가 없으면 실행 결과 대신 오류 문장을 설명한다.
- 흔한 오해: 도메인과 IP는 같다, 포트는 물리적인 구멍이다, TCP가 항상 더 빠르다.
- PEAKET에서는: `docs/architecture.md` §3.2(서비스 간 통신 표)을 링크한다.
- 확인 문제: 객관식 2개, 서술형 2개, `<details>` 정답.
- 다음 장: 5장 웹의 원리.

- [ ] **Step 2: Write and run the example**

`./docs/study/examples/04-dns.ts`에 `lookup("example.com")` 예제를 쓰고, 가능하면 `node`로 실행해 결과를 본문에 적는다. 실행하지 못한 환경이면 그 사실과 오류 문장을 적는다.

- [ ] **Step 3: Run the study checker**

Run: `node ./tools/study/check.mjs`
Expected: 오류 0건.

- [ ] **Step 4: Run the document check**

Run: `python tools/doc-check/check_all.py`
Expected: 오류 0건.

- [ ] **Step 5: Commit**

```bash
git add ./docs/study/part1/04-network.md ./docs/study/examples/04-dns.ts
git commit -m "docs(study): 4장 네트워크 첫걸음을 쓴다 (STUDY-004)"
```

---

### Task 7: 5장 — 웹의 원리

**Files:**
- Create: `./docs/study/part1/05-http.md`
- Create: `./docs/study/examples/05-http.ts`

**Interfaces:**
- Produces: 5장의 9개 절, ASCII 그림 1개, 표 1개, TypeScript 예제 1개, 확인 문제 4개.
- Consumes: 4장의 IP·포트·TCP 개념.

- [ ] **Step 1: Write the chapter**

- 장 ID: `STUDY-005`. 선수 장: 4장.
- 답할 질문: HTTP 요청과 응답은 무엇으로 이루어지는가, 상태 코드는 무엇을 뜻하는가, JSON은 어디에 쓰는가.
- 비유: 봉투에 주소(헤더)를 쓰고 편지(본문)를 넣는다. 답장에는 처리 결과를 찍는 도장(상태 코드)이 있다.
- ASCII 그림: 클라이언트 → 요청 줄·헤더·본문 → 서버 → 상태 줄·헤더·본문 → 클라이언트.
- 표: 2xx, 3xx, 4xx, 5xx의 뜻과 예.
- 최소 예시: `./docs/study/examples/05-http.ts`에서 `node:http`로 작은 서버를 띄우고 `fetch`로 호출해 상태 코드와 JSON 본문을 출력한다. 네트워크 없이 실행된다.
- 흔한 오해: 200이면 업무적으로도 성공이다, GET에 본문을 꼭 넣어야 한다, JSON은 HTTP와 같은 것이다.
- PEAKET에서는: `docs/api/guidelines.md` §2(오류 응답, RFC 9457 Problem Details)을 링크한다.
- 확인 문제: 객관식 2개, 서술형 2개, `<details>` 정답.
- 다음 장: 6장 개발 도구.

- [ ] **Step 2: Write and run the example**

`./docs/study/examples/05-http.ts`에 로컬 HTTP 서버와 `fetch` 예제를 쓰고 `node`로 실행해 출력과 종료를 확인한다.

- [ ] **Step 3: Run the study checker**

Run: `node ./tools/study/check.mjs`
Expected: 오류 0건.

- [ ] **Step 4: Run the document check**

Run: `python tools/doc-check/check_all.py`
Expected: 오류 0건.

- [ ] **Step 5: Commit**

```bash
git add ./docs/study/part1/05-http.md ./docs/study/examples/05-http.ts
git commit -m "docs(study): 5장 웹의 원리를 쓴다 (STUDY-005)"
```

---

### Task 8: 6장 — 개발 도구

**Files:**
- Create: `./docs/study/part1/06-tools.md`

**Interfaces:**
- Produces: 6장의 9개 절, ASCII 그림 1개, 표 1개, 명령 transcript, 확인 문제 4개.
- Consumes: 2장의 프로그램과 실행 개념.

- [ ] **Step 1: Write the chapter**

- 장 ID: `STUDY-006`. 선수 장: 2장.
- 답할 질문: Git은 무엇을 저장하는가, 커밋과 브랜치는 무엇인가, 패키지 매니저와 모노레포는 무엇인가.
- 비유: Git은 게임의 저장 지점, 브랜치는 평행 세계의 저장 파일, 패키지 매니저는 도서관 대출 카드, 모노레포는 여러 부서가 한 건물에 있는 구조.
- ASCII 그림: 작업 폴더 → 스테이징 → 커밋 → 원격 저장소, 모노레포 루트 아래 packages·services·apps.
- 표: `git status`, `git add`, `git commit`, `git switch`, `git merge`의 역할과 `pnpm install`, `pnpm build`, `pnpm test`의 역할.
- 최소 예시: 장 안에 `text` 펜스로 명령 transcript를 넣고, 각 명령이 무엇을 하는지 한 줄씩 설명한다.
- 흔한 오해: Git과 GitHub는 같다, 커밋은 파일 저장이다, 모노레포는 패키지 하나다.
- PEAKET에서는: `docs/architecture.md` §8.5(가지·커밋 규칙)을 링크한다.
- 확인 문제: 객관식 2개, 서술형 2개, `<details>` 정답.
- 다음 장: 7장 운영체제와 파일.

- [ ] **Step 2: Run the study checker**

Run: `node ./tools/study/check.mjs`
Expected: 오류 0건.

- [ ] **Step 3: Run the document check**

Run: `python tools/doc-check/check_all.py`
Expected: 오류 0건.

- [ ] **Step 4: Commit**

```bash
git add ./docs/study/part1/06-tools.md
git commit -m "docs(study): 6장 개발 도구를 쓴다 (STUDY-006)"
```

---

### Task 9: 7장 — 운영체제와 파일

**Files:**
- Create: `./docs/study/part1/07-os-files.md`
- Create: `./docs/study/examples/07-os-files.ts`

**Interfaces:**
- Produces: 7장의 9개 절, ASCII 그림 1개, 표 1개, TypeScript 예제 1개, 확인 문제 4개.
- Consumes: 1장의 프로세스 개념.

- [ ] **Step 1: Write the chapter**

- 장 ID: `STUDY-007`. 선수 장: 1장.
- 답할 질문: 파일과 경로는 무엇인가, 권한은 무엇을 막는가, 환경 변수와 시그널은 무엇인가.
- 비유: 파일 시스템은 서류 캐비닛, 권한은 열쇠, 환경 변수는 책상 위 메모, 시그널은 어깨를 두드리는 신호.
- ASCII 그림: 프로세스 상자에서 표준 입력·표준 출력·표준 오류가 나가는 모습, 파일 트리.
- 표: 읽기·쓰기·실행 권한, 환경 변수와 설정 파일, SIGTERM과 SIGKILL.
- 최소 예시: `./docs/study/examples/07-os-files.ts`에서 임시 파일을 쓰고 읽고 지우며, 환경 변수 하나를 출력하고, SIGTERM 처리기를 등록한다.
- 흔한 오해: 파일과 폴더는 같다, 환경 변수는 원래 비밀 값이다, kill은 파일을 지운다.
- PEAKET에서는: `docs/architecture.md` §5(장애 격리, 시간 초과, 프로브)을 링크한다.
- 확인 문제: 객관식 2개, 서술형 2개, `<details>` 정답.
- 다음 장: 1부 정리.

- [ ] **Step 2: Write and run the example**

`./docs/study/examples/07-os-files.ts`를 쓰고 `node`로 실행해 임시 파일 읽기·쓰기·삭제와 환경 변수 출력을 확인한다. 실행 결과를 본문에 적는다.

- [ ] **Step 3: Run the study checker**

Run: `node ./tools/study/check.mjs`
Expected: 오류 0건.

- [ ] **Step 4: Run the document check**

Run: `python tools/doc-check/check_all.py`
Expected: 오류 0건.

- [ ] **Step 5: Commit**

```bash
git add ./docs/study/part1/07-os-files.md ./docs/study/examples/07-os-files.ts
git commit -m "docs(study): 7장 운영체제와 파일을 쓴다 (STUDY-007)"
```

---

### Task 10: 1부 정리와 색인 채우기

**Files:**
- Create: `./docs/study/part1/summary.md`
- Modify: `./docs/study/index.md`

**Interfaces:**
- Produces: 1부 개념 지도, 종합 문제 10개와 정답, 1부 용어 색인 행.
- Consumes: 1~7장과 예제 파일.

- [ ] **Step 1: Write the part summary**

`./docs/study/part1/summary.md`에 아래를 둔다.

- 1부 개념 지도 ASCII 그림: 1~7장이 어떻게 이어지는지.
- 10문항 종합 문제: 객관식 5개, 서술형 5개.
- `<details>` 정답.
- 2부로 가는 길: 8장 브라우저와 HTML/CSS/DOM 예고.

- [ ] **Step 2: Fill the index**

`./docs/study/index.md`의 표에 1부 핵심 용어를 채운다. 각 행은 `용어 | 장 번호 | 정본 위치`다. 정본에 없는 기초 용어는 정본 위치를 `—`로 둔다. 최소 용어:

- 1장: CPU, 메모리, 저장소, 프로세스, 프로그램
- 2장: 소스 코드, 컴파일러, 인터프리터, 런타임, TypeScript
- 3장: 변수, 함수, 배열, 맵, 객체, JSON
- 4장: IP, DNS, 포트, TCP, UDP, 패킷
- 5장: HTTP, 요청, 응답, 상태 코드, 헤더, 본문
- 6장: 터미널, Git, 커밋, 브랜치, 패키지 매니저, 모노레포
- 7장: 파일, 경로, 권한, 환경 변수, 시그널

- [ ] **Step 3: Run the study checker**

Run: `node ./tools/study/check.mjs`
Expected: 오류 0건. 색인 용어가 모두 해당 장에 있다.

- [ ] **Step 4: Run the glossary coverage report**

Run: `node ./tools/study/check.mjs --min-coverage 0`
Expected: 용어 사전 커버리지가 출력된다. 1부만 쓴 상태라 90%보다 낮아도 된다. 수치를 `summary.md`에 기록한다.

- [ ] **Step 5: Run the document check**

Run: `python tools/doc-check/check_all.py`
Expected: 오류 0건.

- [ ] **Step 6: Commit**

```bash
git add ./docs/study/part1/summary.md ./docs/study/index.md
git commit -m "docs(study): 1부 정리와 용어 색인을 채운다 (STUDY-008)"
```

---

### Task 11: 1부 최종 검증과 사용자 검토

**Files:**
- Verify only. 새 파일을 만들지 않는다.

**Interfaces:**
- Consumes: Task 1~10의 모든 산출물.

- [ ] **Step 1: Run all checks**

Run: `node --test ./tools/study/check.test.mjs`
Expected: 모든 시험 통과.

Run: `node ./tools/study/check.mjs`
Expected: 오류 0건.

Run: `python tools/doc-check/check_all.py`
Expected: 오류 0건.

- [ ] **Step 2: Review the diff**

Run: `git status --short`
Expected: 이 작업이 만든 파일만 보인다. 다른 세션의 변경은 건드리지 않았다.

- [ ] **Step 3: User review gate**

사용자에게 1부 7장과 정리 문서를 읽어 달라고 요청한다. 확인할 점:

- 말투와 깊이가 1장 샘플과 같은가.
- 비전공자가 막히는 용어가 없는가.
- ASCII 그림이 좁은 화면에서도 읽히는가.
- 확인 문제와 정답이 맞는가.

피드백이 있으면 해당 장을 고치고 Step 1~2를 다시 한다. 승인 뒤에 2부 계획을 만든다.

---

## 이후 계획

이 계획은 0단계와 1부까지만 다룬다. 1부 승인 뒤 아래 순서로 별도 계획을 만든다.

| 계획 | 범위 | 산출 |
| --- | --- | --- |
| 2차 | 2부 8~14장 | 브라우저와 프론트엔드 |
| 3차 | 3부 15~22장 | 백엔드와 데이터 |
| 4차 | 4부 23~30장 | 분산 시스템과 인프라 |
| 5차 | 5부 31~36장 | 클라우드와 AWS |
| 6차 | 6부 37~44장, 전체 색인, 90% 커버리지 | 품질·신뢰성·데이터와 마무리 |

각 계획은 같은 장 공통 계약과 검사 도구를 쓴다. 6차 계획에서 `node ./tools/study/check.mjs --min-coverage 90`을 통과해야 전체 교재가 끝난다.
