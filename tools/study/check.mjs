#!/usr/bin/env node
/**
 * PEAKET 개발 개념 교재 검사 도구.
 *
 * `docs/study/part<N>/NN-*.md` 장 파일의 구조, ASCII 그림, 확인 문제를 검사하고
 * `docs/study/index.md` 색인과 `docs/planning/03-policies-glossary.md` 용어 사전의
 * 커버리지를 센다.
 *
 * 사용법:
 *   node ./tools/study/check.mjs [--root <경로>] [--json] [--min-coverage <0~100>]
 *
 * 종료 코드: 0 = 오류 없음, 1 = 오류 있음(또는 잘못된 인자).
 */

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const CHAPTER_SECTIONS = [
  "이 장을 읽으려면",
  "이 장에서 답할 질문",
  "한 줄 정의와 비유",
  "그림과 표",
  "최소 예시",
  "흔한 오해와 함정",
  "PEAKET에서는",
  "스스로 확인",
  "다음 장",
];

const OPTIONAL_SECTIONS = new Set(["PEAKET에서는"]);
const MAX_ASCII_WIDTH = 80;
const MIN_PROSE_CHARS = 4000;
const MAX_PROSE_CHARS = 12000;
const GLOSSARY_PATH = ["docs", "planning", "03-policies-glossary.md"];
const USAGE = "사용법: node ./tools/study/check.mjs [--root <경로>] [--json] [--min-coverage <0~100>]";

function emptyResult() {
  return { errors: [], warnings: [] };
}

function appendResult(target, source) {
  target.errors.push(...source.errors);
  target.warnings.push(...source.warnings);
}

/**
 * 한글·CJK·전각 문자는 폭 2, 나머지는 폭 1로 센다.
 */
export function displayWidth(line) {
  let width = 0;
  for (const char of line) {
    width += isFullWidth(char.codePointAt(0)) ? 2 : 1;
  }
  return width;
}

function isFullWidth(code) {
  return (
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2e80 && code <= 0x303e) ||
    (code >= 0x3041 && code <= 0x33ff) ||
    (code >= 0x3400 && code <= 0x4dbf) ||
    (code >= 0x4e00 && code <= 0x9fff) ||
    (code >= 0xa000 && code <= 0xa4cf) ||
    (code >= 0xa960 && code <= 0xa97f) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe10 && code <= 0xfe19) ||
    (code >= 0xfe30 && code <= 0xfe6f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6) ||
    (code >= 0x1b000 && code <= 0x1b2ff) ||
    (code >= 0x20000 && code <= 0x3fffd)
  );
}

function isClosingFence(line, marker, markerLength) {
  const trimmed = line.trim();
  if (trimmed.length < markerLength) return false;
  for (const char of trimmed) {
    if (char !== marker) return false;
  }
  return true;
}

/**
 * 코드 펜스를 순서대로 찾는다. 닫히지 않은 펜스는 end가 -1이다.
 */
function parseFences(text) {
  const lines = text.split(/\r?\n/);
  const fences = [];
  let current = null;
  for (let index = 0; index < lines.length; index += 1) {
    if (current !== null) {
      if (isClosingFence(lines[index], current.marker, current.markerLength)) {
        current.end = index;
        fences.push(current);
        current = null;
      } else {
        current.body.push(lines[index]);
      }
      continue;
    }
    const open = /^\s*(`{3,}|~{3,})\s*([^\s`]*)/.exec(lines[index]);
    if (!open) continue;
    current = {
      language: (open[2] ?? "").toLowerCase(),
      marker: open[1][0],
      markerLength: open[1].length,
      start: index,
      end: -1,
      body: [],
    };
  }
  if (current !== null) fences.push(current);
  return fences;
}

function findHeading(lines, pattern) {
  for (let index = 0; index < lines.length; index += 1) {
    if (pattern.test(lines[index].trim())) return index;
  }
  return -1;
}

/**
 * 언어 표시가 `text`인 코드 펜스를 ASCII 그림으로 보고 탭·폭·캡션을 검사한다.
 */
export function checkAscii(text) {
  const result = emptyResult();
  const lines = text.split(/\r?\n/);
  const fences = parseFences(text).filter((fence) => fence.language === "text");
  if (fences.length === 0) {
    result.errors.push("ascii-missing: 언어 표시가 text인 ASCII 그림 펜스가 없습니다");
    return result;
  }

  for (const fence of fences) {
    if (fence.end === -1) {
      result.errors.push(
        `ascii-unclosed: ${fence.start + 1}번째 줄에서 시작한 text 펜스가 닫히지 않았습니다`,
      );
    }
    fence.body.forEach((line, offset) => {
      const lineNumber = fence.start + 2 + offset;
      if (line.includes("\t")) {
        result.errors.push(`ascii-tab: ${lineNumber}번째 줄에 탭이 있습니다`);
      }
      const width = displayWidth(line);
      if (width > MAX_ASCII_WIDTH) {
        result.errors.push(
          `ascii-width: ${lineNumber}번째 줄의 폭이 ${width}자입니다(최대 ${MAX_ASCII_WIDTH}자)`,
        );
      }
    });

    const afterIndex = fence.end === -1 ? lines.length : fence.end + 1;
    let caption = null;
    for (let index = afterIndex; index < lines.length; index += 1) {
      if (lines[index].trim() === "") continue;
      caption = lines[index].trim();
      break;
    }
    if (caption === null || !caption.startsWith("그림 ")) {
      result.errors.push(
        `ascii-caption: ${fence.start + 1}번째 줄 그림 뒤에 '그림 N. 설명' 줄이 없습니다`,
      );
    }
  }

  return result;
}

/**
 * `## 스스로 확인` 아래 객관식·서술형 문항 수와 정답 details를 검사한다.
 */
export function checkExercises(text) {
  const result = emptyResult();
  const lines = text.split(/\r?\n/);
  const start = findHeading(lines, /^##\s+스스로 확인$/);
  if (start === -1) {
    result.errors.push("exercise-section: '## 스스로 확인' 절이 없습니다");
    return result;
  }

  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^##\s+/.test(lines[index])) {
      end = index;
      break;
    }
  }

  const subsections = new Map();
  let current = null;
  for (let index = start + 1; index < end; index += 1) {
    const heading = /^###\s+(.+?)$/.exec(lines[index].trim());
    if (heading) {
      current = heading[1];
      if (!subsections.has(current)) subsections.set(current, []);
      continue;
    }
    if (current !== null) subsections.get(current).push(lines[index]);
  }

  const checkCount = (name) => {
    if (!subsections.has(name)) {
      result.errors.push(`exercise-count: '### ${name}' 절이 없습니다`);
      return;
    }
    const count = subsections
      .get(name)
      .filter((line) => /^\s*\d+[.)]\s+\S/.test(line)).length;
    if (count < 2) {
      result.errors.push(
        `exercise-count: '### ${name}' 문항이 ${count}개입니다(2개 이상 필요)`,
      );
    }
  };

  checkCount("객관식");
  checkCount("서술형");

  if (!subsections.has("정답")) {
    result.errors.push("exercise-answer: '### 정답' 절이 없습니다");
  } else {
    const answer = subsections.get("정답").join("\n");
    if (!answer.includes("<details>") || !answer.includes("</details>")) {
      result.errors.push("exercise-answer: 정답 절에 <details>와 </details>가 모두 있어야 합니다");
    }
  }

  return result;
}

function proseCharacters(text) {
  const lines = text.split(/\r?\n/);
  const excluded = new Set();
  for (const fence of parseFences(text)) {
    const end = fence.end === -1 ? lines.length - 1 : fence.end;
    for (let index = fence.start; index <= end; index += 1) excluded.add(index);
  }
  const prose = lines.filter((_, index) => !excluded.has(index)).join("\n");
  return [...prose.replace(/\s/g, "")].length;
}

/**
 * 장 하나의 ID·절·ASCII 그림·확인 문제·분량을 검사한다.
 */
export function checkChapter(chapter) {
  const result = emptyResult();
  const file = String(chapter.file ?? "");
  const id = String(chapter.id ?? "");
  const text = String(chapter.text ?? "");
  const fileName = basename(file);
  const lines = text.split(/\r?\n/);

  const fileNumber = /^(\d{2})-[^/\\]+\.md$/.exec(fileName);
  if (fileNumber === null) {
    result.errors.push(`chapter-file: 파일 이름이 NN-주제.md 꼴이 아닙니다(${fileName})`);
  }

  const idNumber = /^STUDY-(\d{3})$/.exec(id);
  if (idNumber === null) {
    result.errors.push(`chapter-id: 장 ID가 STUDY-NNN 꼴이 아닙니다(${id || "없음"})`);
  } else if (fileNumber !== null && Number(idNumber[1]) !== Number(fileNumber[1])) {
    result.errors.push(`chapter-id: 장 ID ${id}가 파일 번호 ${fileNumber[1]}와 다릅니다`);
  }

  const firstTwentyLines = lines.slice(0, 20).join("\n");
  const textId = /\bSTUDY-(\d{3})\b/.exec(firstTwentyLines);
  if (textId === null) {
    result.errors.push("chapter-id: 첫 20줄 안에 장 ID(STUDY-NNN)가 없습니다");
  } else if (fileNumber !== null && Number(textId[1]) !== Number(fileNumber[1])) {
    result.errors.push(
      `chapter-id: 첫 20줄의 장 ID ${textId[0]}가 파일 번호 ${fileNumber[1]}와 다릅니다`,
    );
  }

  const headingsInOrder = lines
    .map((line) => line.trim())
    .filter((line) => /^##\s+/.test(line))
    .map((line) => line.replace(/^##\s+/, "").trim());

  const presentHeadings = new Set(headingsInOrder);
  const missingSections = CHAPTER_SECTIONS.filter(
    (section) => !OPTIONAL_SECTIONS.has(section) && !presentHeadings.has(section),
  );
  for (const section of missingSections) {
    result.errors.push(`missing-section: ${section}`);
  }

  if (missingSections.length === 0) {
    const contractHeadings = headingsInOrder.filter((heading) => CHAPTER_SECTIONS.includes(heading));
    const expectedHeadings = CHAPTER_SECTIONS.filter((section) => presentHeadings.has(section));
    const inOrder =
      contractHeadings.length === expectedHeadings.length &&
      contractHeadings.every((heading, index) => heading === expectedHeadings[index]);
    if (!inOrder) {
      result.errors.push(
        `section-order: 절 순서가 계약과 다릅니다(기대: ${expectedHeadings.join(" → ")}, 실제: ${contractHeadings.join(" → ")})`,
      );
    }
  }

  appendResult(result, checkAscii(text));
  appendResult(result, checkExercises(text));

  const prose = proseCharacters(text);
  if (prose < MIN_PROSE_CHARS) {
    result.warnings.push(`chapter-short: 본문 ${prose}자(권장 ${MIN_PROSE_CHARS}자 이상)`);
  }
  if (prose > MAX_PROSE_CHARS) {
    result.warnings.push(`chapter-long: 본문 ${prose}자(권장 ${MAX_PROSE_CHARS}자 이하)`);
  }

  return result;
}

/**
 * `docs/study/part<N>/NN-*.md` 장 파일을 읽는다. 장이 없으면 빈 배열을 돌려준다.
 */
export function parseChapters(rootDir) {
  const studyDir = join(rootDir, "docs", "study");
  const chapters = [];
  if (!existsSync(studyDir)) return chapters;

  for (const entry of readdirSync(studyDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith("part")) continue;
    const partDir = join(studyDir, entry.name);
    for (const file of readdirSync(partDir, { withFileTypes: true })) {
      if (!file.isFile()) continue;
      const match = /^(\d{2})-.+\.md$/.exec(file.name);
      if (match === null) continue;
      const fullPath = join(partDir, file.name);
      chapters.push({
        file: fullPath,
        id: `STUDY-${match[1].padStart(3, "0")}`,
        text: readFileSync(fullPath, "utf8"),
      });
    }
  }

  chapters.sort((left, right) => left.file.localeCompare(right.file, "en", { numeric: true }));
  return chapters;
}

function splitTableRow(line) {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|")) trimmed = trimmed.slice(0, -1);
  return trimmed.split("|").map((cell) => cell.trim());
}

function isSeparatorRow(cells) {
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

function stripEmphasis(value) {
  return value
    .trim()
    .replace(/^`([^`]*)`$/, "$1")
    .replace(/^\*\*([^*]+)\*\*$/, "$1")
    .replace(/^__([^_]+)__$/, "$1")
    .replace(/^\*([^*]+)\*$/, "$1")
    .replace(/^_([^_]+)_$/, "$1")
    .trim();
}

/**
 * `docs/study/index.md`의 `| 용어 | 장 | 정본 위치 |` 표 행을 읽는다.
 */
function parseIndexRows(text) {
  const lines = text.split(/\r?\n/);
  const rows = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (!lines[index].trim().startsWith("|")) continue;
    const header = splitTableRow(lines[index]);
    if (stripEmphasis(header[0]) !== "용어") continue;

    let cursor = index + 1;
    while (cursor < lines.length && lines[cursor].trim() === "") cursor += 1;
    if (cursor < lines.length && isSeparatorRow(splitTableRow(lines[cursor]))) cursor += 1;

    for (; cursor < lines.length; cursor += 1) {
      if (!lines[cursor].trim().startsWith("|")) break;
      const cells = splitTableRow(lines[cursor]);
      if (isSeparatorRow(cells)) continue;
      if (cells.length < 2) continue;
      const term = stripEmphasis(cells[0]);
      if (term === "" || term === "용어") continue;
      rows.push({ term, chapter: cells[1], source: cells[2] ?? "" });
    }
    index = cursor - 1;
  }
  return rows;
}

function readTextIfExists(path) {
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}

/**
 * 색인 용어가 해당 장 본문에 실제로 나오는지 검사한다.
 * 색인이 없거나 용어 행이 없으면 경고 `index-empty`만 낸다.
 */
export function checkIndex(rootDir) {
  const result = emptyResult();
  const indexText = readTextIfExists(join(rootDir, "docs", "study", "index.md"));
  if (indexText === null) {
    result.warnings.push("index-empty: docs/study/index.md가 없습니다");
    return result;
  }

  const rows = parseIndexRows(indexText);
  if (rows.length === 0) {
    result.warnings.push("index-empty: 색인 표에 용어 행이 없습니다");
    return result;
  }

  const byNumber = new Map();
  for (const chapter of parseChapters(rootDir)) {
    const match = /^STUDY-(\d{3})$/.exec(chapter.id);
    if (match !== null) byNumber.set(Number(match[1]), chapter);
  }

  for (const row of rows) {
    const number = Number.parseInt(row.chapter, 10);
    if (!Number.isFinite(number)) {
      result.errors.push(`index-chapter-invalid: ${row.term} (${row.chapter || "빈 칸"})`);
      continue;
    }
    const chapter = byNumber.get(number);
    if (chapter === undefined) {
      result.errors.push(`index-term-missing: ${row.term} (${number}장 파일이 없습니다)`);
      continue;
    }
    if (!chapter.text.toLowerCase().includes(row.term.toLowerCase())) {
      result.errors.push(`index-term-missing: ${row.term}`);
    }
  }

  return result;
}

/**
 * `## 4. 용어 사전` 표의 첫 칸을 용어로 뽑는다. 머리 행과 구분 행은 뺀다.
 */
export function parseGlossary(text) {
  const lines = text.split(/\r?\n/);
  const start = findHeading(lines, /^##\s+4\.\s*용어 사전$/);
  if (start === -1) return [];

  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^##\s+/.test(lines[index])) {
      end = index;
      break;
    }
  }

  const terms = [];
  for (let index = start + 1; index < end; index += 1) {
    if (!lines[index].trim().startsWith("|")) continue;
    const cells = splitTableRow(lines[index]);
    if (cells.length < 2 || isSeparatorRow(cells)) continue;
    const term = stripEmphasis(cells[0]);
    if (term === "" || term === "용어") continue;
    terms.push(term);
  }
  return terms;
}

/**
 * 용어 사전 용어(분모)가 색인 용어에 있는지 대소문자 구분 없이 센다.
 */
export function checkGlossaryCoverage(indexTerms, glossaryTerms) {
  const indexSet = new Set(indexTerms.map((term) => stripEmphasis(String(term)).toLowerCase()));
  const missing = [];
  let covered = 0;
  for (const term of glossaryTerms) {
    if (indexSet.has(stripEmphasis(String(term)).toLowerCase())) covered += 1;
    else missing.push(term);
  }
  return {
    total: glossaryTerms.length,
    covered,
    percentage:
      glossaryTerms.length === 0
        ? 0
        : Math.round((covered / glossaryTerms.length) * 1000) / 10,
    missing,
  };
}

function parseCliArgs(argv) {
  const options = {
    root: process.cwd(),
    json: false,
    minCoverage: 0,
    help: false,
    errors: [],
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--root") {
      const value = argv[index + 1];
      if (value === undefined) options.errors.push("option-missing-value: --root");
      else {
        options.root = resolve(value);
        index += 1;
      }
    } else if (arg.startsWith("--root=")) {
      options.root = resolve(arg.slice("--root=".length));
    } else if (arg === "--json") {
      options.json = true;
    } else if (arg === "--min-coverage") {
      const value = argv[index + 1];
      if (value === undefined) options.errors.push("option-missing-value: --min-coverage");
      else {
        options.minCoverage = Number(value);
        index += 1;
      }
    } else if (arg.startsWith("--min-coverage=")) {
      options.minCoverage = Number(arg.slice("--min-coverage=".length));
    } else if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else {
      options.errors.push(`option-unknown: ${arg}`);
    }
  }

  if (!Number.isFinite(options.minCoverage)) {
    options.errors.push("option-invalid: --min-coverage 값이 숫자가 아닙니다");
  }

  return options;
}

export function formatHumanReport(report, options = { minCoverage: 0 }) {
  const lines = [];
  const shown = new Set();
  lines.push(`교재 검사: ${report.root}`);

  if (report.chapters.length === 0) {
    lines.push("  경고 chapter-none: docs/study/part*/NN-*.md 장 파일이 없습니다");
    lines.push("");
    lines.push(`결과: 오류 ${report.errors.length}건, 경고 ${report.warnings.length}건`);
    return lines.join("\n");
  }

  lines.push(`장 ${report.chapters.length}개`);
  for (const chapter of report.chapters) {
    lines.push(`  - ${chapter.file} (${chapter.id})`);
    for (const error of chapter.errors) {
      lines.push(`      오류 ${error}`);
      shown.add(`${chapter.file}: ${error}`);
    }
    for (const warning of chapter.warnings) {
      lines.push(`      경고 ${warning}`);
      shown.add(`${chapter.file}: ${warning}`);
    }
  }

  if (report.index !== null) {
    const { errors, warnings } = report.index;
    lines.push("");
    lines.push(`색인: 오류 ${errors.length}건, 경고 ${warnings.length}건`);
    for (const error of errors) {
      lines.push(`  오류 ${error}`);
      shown.add(`docs/study/index.md: ${error}`);
    }
    for (const warning of warnings) {
      lines.push(`  경고 ${warning}`);
      shown.add(`docs/study/index.md: ${warning}`);
    }
  }

  if (report.glossary !== null) {
    const coverage = report.glossary;
    lines.push("");
    lines.push(`용어 사전 커버리지: ${coverage.covered}/${coverage.total} (${coverage.percentage}%)`);
    if (coverage.missing.length > 0 && options.minCoverage > 0) {
      lines.push(`  색인에 없는 용어: ${coverage.missing.join(", ")}`);
    }
  }

  const remainingErrors = report.errors.filter((message) => !shown.has(message));
  const remainingWarnings = report.warnings.filter((message) => !shown.has(message));
  if (remainingErrors.length > 0) {
    lines.push("");
    lines.push("그 밖의 오류");
    for (const error of remainingErrors) lines.push(`  오류 ${error}`);
  }
  if (remainingWarnings.length > 0) {
    lines.push("");
    lines.push("그 밖의 경고");
    for (const warning of remainingWarnings) lines.push(`  경고 ${warning}`);
  }

  lines.push("");
  lines.push(`결과: 오류 ${report.errors.length}건, 경고 ${report.warnings.length}건`);
  return lines.join("\n");
}

function emitReport(report, options) {
  console.log(options.json ? JSON.stringify(report, null, 2) : formatHumanReport(report, options));
}

/**
 * CLI 진입점. 오류가 있으면 1, 없으면 0을 돌려준다.
 */
export function main(argv = []) {
  const options = parseCliArgs(argv);

  if (options.help) {
    console.log(USAGE);
    return 0;
  }

  if (options.errors.length > 0) {
    if (options.json) {
      console.log(
        JSON.stringify(
          {
            root: options.root,
            chapters: [],
            index: null,
            glossary: null,
            errors: options.errors,
            warnings: [],
          },
          null,
          2,
        ),
      );
    } else {
      for (const error of options.errors) console.error(`오류 ${error}`);
      console.error(USAGE);
    }
    return 1;
  }

  const rootDir = options.root;
  const chapters = parseChapters(rootDir);
  const report = {
    root: rootDir,
    chapters: [],
    index: null,
    glossary: null,
    errors: [],
    warnings: [],
  };

  if (chapters.length === 0) {
    report.warnings.push("chapter-none");
    emitReport(report, options);
    return 0;
  }

  for (const chapter of chapters) {
    const result = checkChapter(chapter);
    const file = relative(rootDir, chapter.file).split(sep).join("/");
    report.chapters.push({ file, id: chapter.id, errors: result.errors, warnings: result.warnings });
    report.errors.push(...result.errors.map((message) => `${file}: ${message}`));
    report.warnings.push(...result.warnings.map((message) => `${file}: ${message}`));
  }

  const indexResult = checkIndex(rootDir);
  report.index = indexResult;
  report.errors.push(...indexResult.errors.map((message) => `docs/study/index.md: ${message}`));
  report.warnings.push(...indexResult.warnings.map((message) => `docs/study/index.md: ${message}`));

  const glossaryText = readTextIfExists(join(rootDir, ...GLOSSARY_PATH));
  const glossaryTerms = glossaryText === null ? [] : parseGlossary(glossaryText);
  if (glossaryText === null) {
    report.warnings.push("glossary-missing: docs/planning/03-policies-glossary.md가 없습니다");
  } else if (glossaryTerms.length === 0) {
    report.warnings.push("glossary-empty: '## 4. 용어 사전'에서 용어를 찾지 못했습니다");
  }

  const indexText = readTextIfExists(join(rootDir, "docs", "study", "index.md"));
  const indexTerms = indexText === null ? [] : parseIndexRows(indexText).map((row) => row.term);
  const coverage = checkGlossaryCoverage(indexTerms, glossaryTerms);
  report.glossary = coverage;

  if (coverage.percentage < options.minCoverage) {
    report.errors.push(`glossary-coverage: ${coverage.percentage}% (최소 ${options.minCoverage}%)`);
  }

  emitReport(report, options);
  return report.errors.length > 0 ? 1 : 0;
}

const invokedPath = process.argv[1] === undefined ? "" : resolve(process.argv[1]);
const modulePath = fileURLToPath(import.meta.url);
if (invokedPath !== "" && modulePath.toLowerCase() === invokedPath.toLowerCase()) {
  process.exitCode = main(process.argv.slice(2));
}
