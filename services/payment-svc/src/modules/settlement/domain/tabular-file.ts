// 표를 CSV·XLSX·PDF 파일 바이트로 만든다. 외부 라이브러리를 더하지 않으려고 최소 형식을 직접 쓴다.
// 글자 칸은 수식으로 읽힐 첫 글자를 막는다(guidelines §9 'CSV·XLSX 내려받기', ASVS v5.0.0-1.2.10). 숫자 칸은 서버가 센 수라 그대로 숫자로 쓴다.
import { crc32 } from 'node:zlib';
import type { StatementCell, StatementFileFormat, StatementSheet } from './statement-file.js';

const MEDIA_TYPE: Readonly<Record<StatementFileFormat, string>> = {
  CSV: 'text/csv; charset=utf-8',
  XLSX: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  PDF: 'application/pdf',
};

export function tabularFile(format: StatementFileFormat, title: string, sheets: readonly StatementSheet[]): { body: Buffer; contentType: string } {
  const body = format === 'CSV' ? csvOf(sheets) : format === 'XLSX' ? xlsxOf(sheets) : pdfOf(title, sheets);
  return { body, contentType: MEDIA_TYPE[format] };
}

const safeText = (v: string): string => (/^[=+\-@\t\r\0]/.test(v) ? `'${v}` : v);

/* ---------- CSV ---------- */

const csvCell = (v: StatementCell): string => (typeof v === 'number' ? String(v) : `"${safeText(v).replaceAll('"', '""')}"`);

/** 표가 여럿이면 빈 줄로 나눈다. BOM은 엑셀이 한글을 깨지 않게 한다 */
function csvOf(sheets: readonly StatementSheet[]): Buffer {
  const tables = sheets.map((s) => [s.header, ...s.rows].map((row) => row.map(csvCell).join(',')).join('\r\n'));
  return Buffer.from(`\uFEFF${tables.join('\r\n\r\n')}\r\n`, 'utf8');
}

/* ---------- XLSX ---------- */

const xml = (v: string): string =>
  v
    .replaceAll(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const SHEET_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml';

/** 칸 주소(r)는 선택이라 적지 않는다. 줄 안의 차례가 곧 칸이다 */
const xlsxCell = (v: StatementCell): string => (typeof v === 'number' ? `<c><v>${v}</v></c>` : `<c t="inlineStr"><is><t xml:space="preserve">${xml(safeText(v))}</t></is></c>`);

function xlsxOf(sheets: readonly StatementSheet[]): Buffer {
  const each = (f: (s: StatementSheet, n: number) => string): string => sheets.map((s, i) => f(s, i + 1)).join('');
  return zipOf([
    [
      '[Content_Types].xml',
      `${XML_HEAD}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="${SHEET_TYPE}.sheet.main+xml"/>${each((_, n) => `<Override PartName="/xl/worksheets/sheet${n}.xml" ContentType="${SHEET_TYPE}.worksheet+xml"/>`)}</Types>`,
    ],
    ['_rels/.rels', `${XML_HEAD}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${OFFICE}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${XML_HEAD}<workbook xmlns="${MAIN}" xmlns:r="${OFFICE}"><sheets>${each((s, n) => `<sheet name="${xml(s.name)}" sheetId="${n}" r:id="rId${n}"/>`)}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${XML_HEAD}<Relationships xmlns="${PACKAGE}/relationships">${each((_, n) => `<Relationship Id="rId${n}" Type="${OFFICE}/worksheet" Target="worksheets/sheet${n}.xml"/>`)}</Relationships>`],
    ...sheets.map((s, i): [string, string] => [
      `xl/worksheets/sheet${i + 1}.xml`,
      `${XML_HEAD}<worksheet xmlns="${MAIN}"><sheetData>${[s.header, ...s.rows].map((row) => `<row>${row.map(xlsxCell).join('')}</row>`).join('')}</sheetData></worksheet>`,
    ]),
  ]);
}

/** 압축하지 않는(STORE) ZIP. 수정 시각은 비운다 */
function zipOf(files: readonly (readonly [name: string, text: string])[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of files) {
    const nameBytes = Buffer.from(name, 'utf8');
    const data = Buffer.from(text, 'utf8');
    // 로컬 머리와 중앙 목록이 함께 쓰는 칸: 필요한 판(20), 표시, 방식, 시각, 날짜, CRC, 크기 둘, 이름 길이, 추가 칸 길이
    const shared = Buffer.alloc(26);
    shared.writeUInt16LE(20, 0);
    shared.writeUInt32LE(crc32(data), 10);
    shared.writeUInt32LE(data.length, 14);
    shared.writeUInt32LE(data.length, 18);
    shared.writeUInt16LE(nameBytes.length, 22);
    const local = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), shared, nameBytes, data]);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(offset, 10);
    centrals.push(Buffer.concat([Buffer.from([0x50, 0x4b, 1, 2, 20, 0]), shared, tail, nameBytes]));
    locals.push(local);
    offset += local.length;
  }
  const central = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, central, end]);
}

/* ---------- PDF ---------- */

const PDF_FONT_SIZE = 10;
const PDF_LINE_HEIGHT = 15;
const PDF_LINES_PER_PAGE = 50;
/** 한 줄의 폭(글자 크기의 배수). 여백 40pt를 뺀 A4 폭이다 */
const PDF_LINE_WIDTH = (595 - 80) / PDF_FONT_SIZE;

/** 줄마다 '항목: 값'. 고정 틀에 값을 글자로만 넣는다(ASVS v5.0.0-1.2.1) */
function pdfLines(title: string, sheets: readonly StatementSheet[]): string[] {
  const lines = [title];
  for (const s of sheets) {
    for (const row of s.rows) lines.push('', `[${s.name}]`, ...row.map((v, i) => `${s.header[i]}: ${typeof v === 'number' ? v.toLocaleString('ko-KR') : v}`));
  }
  return lines.flatMap(wrap);
}

/** 영문·숫자는 반 칸, 나머지는 한 칸으로 재어 폭을 넘으면 다음 줄로 넘긴다 */
function wrap(line: string): string[] {
  const out: string[] = [];
  let current = '';
  let width = 0;
  for (const ch of line) {
    const w = ch.charCodeAt(0) < 0x80 ? 0.5 : 1;
    if (width + w > PDF_LINE_WIDTH) {
      out.push(current);
      current = '';
      width = 0;
    }
    current += ch;
    width += w;
  }
  return [...out, current];
}

/** UTF-16BE 16진 문자열. 글꼴의 문자표가 기본 평면까지라 그 밖의 글자(이모지 등)와 제어 문자는 물음표로 바꾼다 */
function pdfText(v: string): string {
  const plain = v.replaceAll(/[\u{10000}-\u{10FFFF}\u0000-\u001F]/gu, '?');
  return `<${Buffer.from(plain, 'utf16le').swap16().toString('hex')}>`;
}

/** 글꼴 파일은 싣지 않는다. Adobe-Korea1 표준 글꼴 이름만 적고 한글은 보는 프로그램의 글꼴로 그린다 [가정] */
function pdfOf(title: string, sheets: readonly StatementSheet[]): Buffer {
  const lines = pdfLines(title, sheets);
  const pages = Array.from({ length: Math.ceil(lines.length / PDF_LINES_PER_PAGE) }, (_, i) => lines.slice(i * PDF_LINES_PER_PAGE, (i + 1) * PDF_LINES_PER_PAGE));
  const FIRST_PAGE = 6;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pages.map((_, i) => `${FIRST_PAGE + i * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`,
    '<< /Type /Font /Subtype /Type0 /BaseFont /HYSMyeongJo-Medium /Encoding /UniKS-UCS2-H /DescendantFonts [4 0 R] >>',
    // CID 1~95가 영문·숫자다. 폭을 반으로 적지 않으면 한 칸씩 벌어진다
    '<< /Type /Font /Subtype /CIDFontType0 /BaseFont /HYSMyeongJo-Medium /CIDSystemInfo << /Registry (Adobe) /Ordering (Korea1) /Supplement 2 >> /FontDescriptor 5 0 R /DW 1000 /W [1 95 500] >>',
    '<< /Type /FontDescriptor /FontName /HYSMyeongJo-Medium /Flags 6 /FontBBox [0 -148 1001 880] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 720 /StemV 60 >>',
    ...pages.flatMap((page, i) => {
      const content = ['BT', `/F1 ${PDF_FONT_SIZE} Tf`, '40 790 Td', `${PDF_LINE_HEIGHT} TL`, ...page.map((line) => `${pdfText(line)} Tj T*`), 'ET'].join('\n');
      return [
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${FIRST_PAGE + i * 2 + 1} 0 R >>`,
        `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
      ];
    }),
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((o, i) => {
    const at = pdf.length;
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return at;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}
