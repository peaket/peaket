// 표 하나를 A4 여러 쪽의 PDF로 만든다(파트너가 내려받는 명단). 외부 라이브러리를 더하지 않으려고 최소 형식을 직접 쓴다.
// 글꼴 파일은 싣지 않는다. Adobe-Korea1 표준 글꼴 이름만 적고 한글은 보는 프로그램의 글꼴로 그린다 [가정](ADR-0537).
// 행을 묶음마다 받아 쪽이 차는 대로 압축해 둔다. 명단이 길어도 원문을 쥐지 않고 이벤트 루프를 오래 막지 않는다.
// 값은 고정 틀에 16진 글자로만 넣어, 받은 글이 PDF 명령으로 읽히지 않는다(ASVS v5.0.0-1.2.1).

import { promisify } from 'node:util';
import { constants, deflate } from 'node:zlib';

export interface PdfColumn {
  label: string;
  /** 표 폭에서 차지하는 비율. 모든 칸의 합으로 나눈다 */
  weight: number;
}

export interface PdfTable {
  title: string;
  columns: readonly PdfColumn[];
}

export interface PdfTableWriter {
  /** 칸 차례는 columns와 같다. 앞 호출이 끝난 뒤에 부른다 */
  add(rows: readonly (readonly string[])[]): Promise<void>;
  /** note는 첫 쪽 제목 아래 한 줄(건수, 만든 시각 등)이다. 돌려준 조각을 차례로 이으면 파일 하나다 */
  finish(note?: string): Promise<readonly Uint8Array[]>;
}

const compress = promisify(deflate);

const PAGE_WIDTH = 595;
const PAGE_HEIGHT = 842;
const MARGIN = 40;
const TABLE_WIDTH = PAGE_WIDTH - 2 * MARGIN;
const FONT_SIZE = 9;
const TITLE_SIZE = 14;
const LINE_HEIGHT = 12;
const CELL_GAP = 6;
const ROW_PADDING = 5;
/** 첫 쪽은 제목과 설명 줄만큼 표가 아래에서 시작한다 */
const FIRST_TABLE_TOP = PAGE_HEIGHT - MARGIN - 40;
const TABLE_TOP = PAGE_HEIGHT - MARGIN;
/** 쪽 번호 자리 */
const TABLE_BOTTOM = MARGIN + 16;
const PAGE_NUMBER_Y = MARGIN - 8;
/** 글자 윗선에서 기준선까지(글자 크기의 배수) */
const ASCENT = 0.88;

/** 영문·숫자는 반 칸, 나머지는 한 칸이다(글자 크기의 배수). 글꼴의 폭 표(/W)와 같아야 한다 */
const widthOf = (ch: string): number => (ch >= ' ' && ch <= '~' ? 0.5 : 1);

/** 칸 폭을 넘는 글을 여러 줄로 나눈다. 띄어쓰기가 있으면 거기서 나눈다. 빈 글도 한 줄이다 */
function wrap(text: string, width: number): string[] {
  const limit = width / FONT_SIZE;
  const lines: string[] = [];
  let line = '';
  let used = 0;
  for (const ch of text) {
    const w = widthOf(ch);
    if (line !== '' && used + w > limit) {
      const space = line.lastIndexOf(' ');
      const cut = space > 0 && ch !== ' ' ? space + 1 : line.length;
      lines.push(line.slice(0, cut));
      line = line.slice(cut);
      used = [...line].reduce((sum, c) => sum + widthOf(c), 0);
    }
    line += ch;
    used += w;
  }
  return [...lines, line];
}

/** UTF-16BE 16진 글자. 글꼴의 문자표가 기본 평면까지라 그 밖의 글자(이모지 등)와 제어 문자는 물음표로 바꾼다 */
function hexText(text: string): string {
  const plain = text.replaceAll(/[\u{10000}-\u{10FFFF}\u0000-\u001F\u007F]/gu, '?');
  return `<${Buffer.from(plain, 'utf16le').swap16().toString('hex')}>`;
}

const textAt = (x: number, top: number, size: number, text: string): string => `BT /F1 ${size} Tf ${x.toFixed(1)} ${(top - size * ASCENT).toFixed(1)} Td ${hexText(text)} Tj ET`;
const ruleAt = (y: number, gray: number): string => `${gray} G 0.5 w ${MARGIN} ${y.toFixed(1)} m ${PAGE_WIDTH - MARGIN} ${y.toFixed(1)} l S`;

interface Row {
  cells: string[][];
  height: number;
}

/** 쪽마다 머리 줄을 되풀이하고, 한 줄은 두 쪽에 걸치지 않는다 */
export function pdfTableWriter(table: PdfTable): PdfTableWriter {
  const total = table.columns.reduce((sum, c) => sum + c.weight, 0);
  const widths = table.columns.map((c) => (c.weight / total) * TABLE_WIDTH);
  const lefts = widths.map((_, i) => MARGIN + widths.slice(0, i).reduce((sum, w) => sum + w, 0));
  // 칸 하나가 한 쪽보다 길면 그 뒤를 줄임표로 바꾼다
  const maxLines = Math.floor((FIRST_TABLE_TOP - TABLE_BOTTOM - 2 * ROW_PADDING - LINE_HEIGHT * 4) / LINE_HEIGHT);
  const rowOf = (values: readonly string[]): Row => {
    const cells = widths.map((w, i) => {
      const lines = wrap(values[i] ?? '', w - CELL_GAP);
      return lines.length > maxLines ? [...lines.slice(0, maxLines - 1), '…'] : lines;
    });
    return { cells, height: Math.max(...cells.map((c) => c.length)) * LINE_HEIGHT + 2 * ROW_PADDING };
  };
  const draw = (row: Row, top: number): string[] => row.cells.flatMap((lines, i) => lines.map((line, n) => textAt(lefts[i]!, top - ROW_PADDING - n * LINE_HEIGHT, FONT_SIZE, line)));

  const header = rowOf(table.columns.map((c) => c.label));
  const donePages: Buffer[] = [];
  let page: string[] = [];
  let y = 0;
  const startPage = (top: number) => {
    page = [...draw(header, top), ruleAt(top - header.height, 0)];
    y = top - header.height;
  };
  startPage(FIRST_TABLE_TOP);
  const packed = (commands: readonly string[]) => compress(Buffer.from(commands.join('\n'), 'latin1'), { level: constants.Z_BEST_SPEED });

  return {
    add: async (rows) => {
      const full: string[][] = [];
      for (const values of rows) {
        const row = rowOf(values);
        if (y - row.height < TABLE_BOTTOM) {
          full.push(page);
          startPage(TABLE_TOP);
        }
        page.push(...draw(row, y));
        y -= row.height;
        page.push(ruleAt(y, 0.8));
      }
      donePages.push(...(await Promise.all(full.map(packed))));
    },
    finish: async (note) => {
      donePages.push(await packed(page));
      return fileOf(table.title, note, donePages);
    },
  };
}

/** 쪽마다 객체 셋: 쪽, 압축한 표, 쪽 번호. 전체 쪽수와 설명 줄은 다 읽은 뒤에야 알아 쪽 번호와 함께 따로 그린다 */
function fileOf(title: string, note: string | undefined, pages: readonly Buffer[]): Uint8Array[] {
  const FIRST_PAGE = 6;
  const PER_PAGE = 3;
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let at = 0;
  const push = (bytes: Uint8Array) => {
    chunks.push(bytes);
    at += bytes.length;
  };
  const text = (value: string) => push(Buffer.from(value, 'latin1'));
  const object = (...body: (string | Uint8Array)[]) => {
    offsets.push(at);
    text(`${offsets.length} 0 obj\n`);
    for (const part of body) push(typeof part === 'string' ? Buffer.from(part, 'latin1') : part);
    text('\nendobj\n');
  };
  text('%PDF-1.4\n');
  object('<< /Type /Catalog /Pages 2 0 R >>');
  object(`<< /Type /Pages /Kids [${pages.map((_, i) => `${FIRST_PAGE + i * PER_PAGE} 0 R`).join(' ')}] /Count ${pages.length} >>`);
  object('<< /Type /Font /Subtype /Type0 /BaseFont /HYSMyeongJo-Medium /Encoding /UniKS-UCS2-H /DescendantFonts [4 0 R] >>');
  // CID 1~95가 영문·숫자다. 폭을 반으로 적지 않으면 한 칸씩 벌어진다
  object('<< /Type /Font /Subtype /CIDFontType0 /BaseFont /HYSMyeongJo-Medium /CIDSystemInfo << /Registry (Adobe) /Ordering (Korea1) /Supplement 2 >> /FontDescriptor 5 0 R /DW 1000 /W [1 95 500] >>');
  object('<< /Type /FontDescriptor /FontName /HYSMyeongJo-Medium /Flags 6 /FontBBox [0 -148 1001 880] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 720 /StemV 60 >>');
  pages.forEach((table, i) => {
    const self = FIRST_PAGE + i * PER_PAGE;
    const notes = [textAt(PAGE_WIDTH / 2 - 12, PAGE_NUMBER_Y, FONT_SIZE, `${i + 1} / ${pages.length}`)];
    if (i === 0) {
      notes.push(textAt(MARGIN, PAGE_HEIGHT - MARGIN, TITLE_SIZE, title));
      if (note !== undefined) notes.push(textAt(MARGIN, PAGE_HEIGHT - MARGIN - 20, FONT_SIZE, note));
    }
    const drawn = notes.join('\n');
    object(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] /Resources << /Font << /F1 3 0 R >> >> /Contents [${self + 1} 0 R ${self + 2} 0 R] >>`);
    object(`<< /Length ${table.length} /Filter /FlateDecode >>\nstream\n`, table, '\nendstream');
    object(`<< /Length ${drawn.length} >>\nstream\n${drawn}\nendstream`);
  });
  const xref = at;
  text(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`);
  text(`trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return chunks;
}
