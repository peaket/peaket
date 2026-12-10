import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkChapter, checkGlossaryCoverage, checkIndex, formatHumanReport, parseGlossary } from "./check.mjs";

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

test("용어 사전이 비면 커버리지는 0%다", () => {
  const coverage = checkGlossaryCoverage(["CPU"], []);
  assert.equal(coverage.total, 0);
  assert.equal(coverage.covered, 0);
  assert.equal(coverage.percentage, 0);
});

test("사람용 보고서에 용어 사전 문제를 보여 준다", () => {
  const report = {
    root: ".",
    chapters: [{ file: "docs/study/part1/01-computer.md", id: "STUDY-001", errors: [], warnings: [] }],
    index: { errors: [], warnings: [] },
    glossary: { total: 0, covered: 0, percentage: 0, missing: [] },
    errors: ["glossary-coverage: 0% (최소 90%)"],
    warnings: ["glossary-empty: '## 4. 용어 사전'에서 용어를 찾지 못했습니다"],
  };
  const output = formatHumanReport(report, { minCoverage: 90 });
  assert.ok(output.includes("용어 사전 커버리지: 0/0 (0%)"));
  assert.ok(output.includes("glossary-coverage"));
  assert.ok(output.includes("glossary-empty"));
});

test("색인이 없는 장을 가리키면 오류다", () => {
  const root = mkdtempSync(join(tmpdir(), "study-check-"));
  mkdirSync(join(root, "docs", "study", "part1"), { recursive: true });
  writeFileSync(join(root, "docs", "study", "part1", "01-computer.md"), validChapter);
  writeFileSync(
    join(root, "docs", "study", "index.md"),
    "| 용어 | 장 | 정본 위치 |\n| --- | --- | --- |\n| CPU | 10 | — |\n",
  );
  const result = checkIndex(root);
  assert.ok(result.errors.some((error) => error.includes("index-term-missing: CPU")));
  assert.equal(result.warnings.length, 0);
  rmSync(root, { recursive: true, force: true });
});

test("절 순서가 바뀌면 오류다", () => {
  const text = validChapter
    .replace("## 한 줄 정의와 비유", "## TEMP")
    .replace("## 그림과 표", "## 한 줄 정의와 비유")
    .replace("## TEMP", "## 그림과 표");
  const result = checkChapter({ file: "./docs/study/part1/01-computer.md", id: "STUDY-001", text });
  assert.ok(result.errors.some((error) => error.includes("section-order")));
});

test("PEAKET 절이 없어도 순서가 맞으면 오류가 없다", () => {
  const text = validChapter.replace(
    "## PEAKET에서는\n[docs/architecture.md](../../architecture.md) §3.1을 본다.\n\n",
    "",
  );
  const result = checkChapter({ file: "./docs/study/part1/01-computer.md", id: "STUDY-001", text });
  assert.equal(result.errors.length, 0);
});

test("장 ID가 첫 20줄 밖에 있으면 오류다", () => {
  const idLine = "- **장 ID**: STUDY-001";
  const withoutId = validChapter.split("\n").filter((line) => line !== idLine);
  const text = [...withoutId.slice(0, 20), idLine, ...withoutId.slice(20)].join("\n");
  const result = checkChapter({ file: "./docs/study/part1/01-computer.md", id: "STUDY-001", text });
  assert.equal(result.errors.filter((error) => error.includes("chapter-id")).length, 1);
});
