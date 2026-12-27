// 표 하나를 A4 여러 쪽의 PDF로 만든다(파트너가 내려받는 명단). 외부 라이브러리를 더하지 않으려고 최소 형식을 직접 쓴다.
// 글꼴 파일은 싣지 않는다. Adobe-Korea1 표준 글꼴 이름만 적고 한글은 보는 프로그램의 글꼴로 그린다 [가정](ADR-0537).
// 값은 고정 틀에 16진 글자로만 넣어, 받은 글이 PDF 명령으로 읽히지 않는다(ASVS v5.0.0-1.2.1).

export interface PdfColumn {
  label: string;
  /** 표 폭에서 차지하는 비율. 모든 칸의 합으로 나눈다 */
  weight: number;
}

export interface PdfTable {
  title: string;
  /** 제목 아래 한 줄(건수, 만든 시각 등) */
  note?: string;
  columns: readonly PdfColumn[];
  /** 칸 차례는 columns와 같다 */
  rows: readonly (readonly string[])[];
}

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

/** 표를 쪽마다의 그리기 명령으로 나눈다. 쪽마다 머리 줄을 되풀이하고, 한 줄은 두 쪽에 걸치지 않는다 */
function pagesOf(table: PdfTable): string[][] {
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
  const pages: string[][] = [];
  let page: string[] = [];
  let y = 0;
  const startPage = () => {
    page = [];
    pages.push(page);
    y = pages.length === 1 ? FIRST_TABLE_TOP : TABLE_TOP;
    if (pages.length === 1) {
      page.push(textAt(MARGIN, PAGE_HEIGHT - MARGIN, TITLE_SIZE, table.title));
      if (table.note !== undefined) page.push(textAt(MARGIN, PAGE_HEIGHT - MARGIN - 20, FONT_SIZE, table.note));
    }
    page.push(...draw(header, y));
    y -= header.height;
    page.push(ruleAt(y, 0));
  };
  startPage();
  for (const values of table.rows) {
    const row = rowOf(values);
    if (y - row.height < TABLE_BOTTOM) startPage();
    page.push(...draw(row, y));
    y -= row.height;
    page.push(ruleAt(y, 0.8));
  }
  return pages;
}

export function pdfTable(table: PdfTable): Buffer {
  const pages = pagesOf(table);
  const FIRST_PAGE = 6;
  const chunks: Buffer[] = [Buffer.from('%PDF-1.4\n', 'latin1')];
  const offsets: number[] = [];
  let at = chunks[0]!.length;
  const push = (text: string) => {
    const bytes = Buffer.from(text, 'latin1');
    chunks.push(bytes);
    at += bytes.length;
  };
  const object = (body: string) => {
    offsets.push(at);
    push(`${offsets.length} 0 obj\n${body}\nendobj\n`);
  };
  object('<< /Type /Catalog /Pages 2 0 R >>');
  object(`<< /Type /Pages /Kids [${pages.map((_, i) => `${FIRST_PAGE + i * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`);
  object('<< /Type /Font /Subtype /Type0 /BaseFont /HYSMyeongJo-Medium /Encoding /UniKS-UCS2-H /DescendantFonts [4 0 R] >>');
  // CID 1~95가 영문·숫자다. 폭을 반으로 적지 않으면 한 칸씩 벌어진다
  object('<< /Type /Font /Subtype /CIDFontType0 /BaseFont /HYSMyeongJo-Medium /CIDSystemInfo << /Registry (Adobe) /Ordering (Korea1) /Supplement 2 >> /FontDescriptor 5 0 R /DW 1000 /W [1 95 500] >>');
  object('<< /Type /FontDescriptor /FontName /HYSMyeongJo-Medium /Flags 6 /FontBBox [0 -148 1001 880] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 720 /StemV 60 >>');
  pages.forEach((page, i) => {
    const content = [...page, textAt(PAGE_WIDTH / 2 - 12, PAGE_NUMBER_Y, FONT_SIZE, `${i + 1} / ${pages.length}`)].join('\n');
    object(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${FIRST_PAGE + i * 2 + 1} 0 R >>`);
    object(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  });
  const xref = at;
  push(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`);
  push(`trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return Buffer.concat(chunks);
}
