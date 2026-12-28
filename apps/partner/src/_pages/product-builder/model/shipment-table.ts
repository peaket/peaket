// 올린 송장 파일을 표(줄과 칸의 글자)로 읽는다(SCR-023, ADR-0649). 파일은 브라우저 밖으로 나가지 않는다.
// 엑셀이 한글 윈도우에서 저장한 CSV는 글자 표가 CP949라 UTF-8로 읽히지 않을 때만 그렇게 읽는다.

const FILE_MAX_BYTES = 5 * 1024 * 1024;

export const TOO_LARGE = '파일이 5MB를 넘습니다. 여러 파일로 나눠 올려 주세요.';
export const UNREADABLE = '파일의 글자를 읽을 수 없습니다. 엑셀에서 "Excel 통합 문서(xlsx)"나 "CSV UTF-8(쉼표로 분리)"로 다시 저장해 주세요.';
const BROKEN_WORKBOOK = '엑셀 파일을 읽을 수 없습니다. 엑셀에서 열어 "Excel 통합 문서(xlsx)"로 다시 저장해 주세요.';
const OLD_WORKBOOK = '옛 엑셀 형식(xls)이거나 암호가 걸린 파일이라 읽을 수 없습니다. 엑셀에서 열어 암호 없이 "Excel 통합 문서(xlsx)"로 다시 저장해 주세요.';

/** 줄마다 칸의 글자. 첫 줄이 0번이다 */
export type Table = readonly (readonly string[])[];

export type TableFile =
  | { ok: true; kind: 'csv'; text: string; sheets: readonly Table[] }
  | { ok: true; kind: 'workbook'; sheets: readonly Table[] }
  | { ok: false; reason: string };

/** 압축 파일의 첫 네 바이트(xlsx는 압축 파일이다) */
const ZIP_HEAD = [0x50, 0x4b, 0x03, 0x04];
/** 옛 엑셀 파일과 암호를 건 xlsx가 함께 쓰는 묶음 파일의 첫 네 바이트 */
const OLE_HEAD = [0xd0, 0xcf, 0x11, 0xe0];
/** 확장자는 xls인데 속은 웹 문서인 파일. 일부 택배사 프로그램이 이렇게 저장한다 */
const HTML_HEAD = /^\uFEFF?\s*<(!doctype|html|table|meta|\?xml)/i;

const startsWith = (bytes: Uint8Array, head: readonly number[]) => head.every((byte, i) => bytes[i] === byte);

export async function readTableFile(file: Blob): Promise<TableFile> {
  if (file.size > FILE_MAX_BYTES) return { ok: false, reason: TOO_LARGE };
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (startsWith(bytes, OLE_HEAD)) return { ok: false, reason: OLD_WORKBOOK };
  if (startsWith(bytes, ZIP_HEAD)) return readWorkbook(bytes);
  const text = decode(bytes);
  if (text === null) return { ok: false, reason: UNREADABLE };
  if (HTML_HEAD.test(text)) return { ok: false, reason: OLD_WORKBOOK };
  return { ok: true, kind: 'csv', text, sheets: [parseCsv(text)] };
}

async function readWorkbook(bytes: Uint8Array): Promise<TableFile> {
  try {
    // 워커를 쓰는 입구는 blob: 주소로 워커를 띄워 CSP(worker-src 'self')에 막힌다
    const { default: readSheets } = await import('read-excel-file/universal-single-thread');
    const sheets = await readSheets(bytes);
    return { ok: true, kind: 'workbook', sheets: sheets.map(({ data }) => data.map((row) => row.map(cellText))) };
  } catch {
    return { ok: false, reason: BROKEN_WORKBOOK };
  }
}

/** 숫자로 저장된 송장 번호(최대 14자리)는 자바스크립트의 수가 정확히 담는다 */
function cellText(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  return typeof value === 'number' ? String(value) : '';
}

/** UTF-8로 읽히지 않을 때만 CP949로 읽는다. 어느 쪽도 아니면 null */
function decode(bytes: Uint8Array): string | null {
  for (const encoding of ['utf-8', 'euc-kr']) {
    try {
      const text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
      return text.includes('\0') ? null : text;
    } catch {
      // 다음 글자 표로 읽어 본다
    }
  }
  return null;
}

/** 따옴표로 감싼 칸(RFC 4180)을 푼다. 칸은 쉼표나 탭으로 가른다 */
export function parseCsv(text: string): string[][] {
  const separator = firstLine(text).includes('\t') ? '\t' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let isQuoted = false;
  const endCell = () => {
    row.push(withoutTextMark(cell.trim()));
    cell = '';
  };
  const endRow = () => {
    endCell();
    rows.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]!;
    if (isQuoted) {
      if (char !== '"') cell += char;
      else if (text[i + 1] === '"') cell += text[(i += 1)]!;
      else isQuoted = false;
    } else if (char === '"' && cell.trim() === '') {
      isQuoted = true;
      cell = '';
    } else if (char === separator) endCell();
    else if (char === '\n') endRow();
    else if (char !== '\r') cell += char;
  }
  if (cell !== '' || row.length > 0) endRow();
  return rows;
}

/** 엑셀이 긴 번호를 줄이지 않게 붙인 표시(="6880…", '6880…)를 뗀다 */
const withoutTextMark = (cell: string) => cell.replace(/^="(.*)"$/, '$1').replace(/^'/, '');

const firstLine = (text: string) => text.slice(0, text.search(/\n|$/));
