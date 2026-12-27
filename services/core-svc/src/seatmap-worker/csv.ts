// 좌석맵 CSV 읽기(ADR-0257 결정 7, docs/features/seat-hold.md §10).
// - 첫 줄은 머리 section,row,number,x,y,tier,wheelchair,gate,shape(순서대로)다. 다르면 FORMAT_MISMATCH.
// - 좌석 한 줄이 한 행이고, 구역의 첫 행만 shape에 꼭짓점 'x y;x y;…'를 적는다. 따옴표 칸(RFC 4180)을 읽는다.
// - 글자 정리(NFC·제어 문자 지우기)와 길이 상한은 배치 모으기(layout-builder)가 한다.
import type { Point } from '../modules/catalog/domain/seatmap-import.js';
import { coord, LayoutBuilder, Rejected, type ParsedLayout } from './layout-builder.js';
import { cleanLabel } from './text.js';

export const CSV_HEADER = ['section', 'row', 'number', 'x', 'y', 'tier', 'wheelchair', 'gate', 'shape'] as const;

interface Record {
  line: number;
  fields: string[];
  /** 따옴표 밖에 따옴표가 있었다 */
  broken: boolean;
}

/** 칸 하나. next는 칸을 끝낸 글자(쉼표·줄 끝) 또는 글의 끝 자리다 */
interface Field {
  value: string;
  next: number;
  /** 따옴표 안에서 지난 줄 수 */
  lines: number;
  broken: boolean;
}

/** 줄 끝(CRLF·LF)의 글자 수. 줄 끝이 아니면 0(홀로 있는 CR은 보통 글자다) */
function lineEndLength(text: string, i: number): number {
  if (text[i] === '\n') return 1;
  return text[i] === '\r' && text[i + 1] === '\n' ? 2 : 0;
}

/** 여는 따옴표 다음(from)부터 닫는 따옴표까지. 겹따옴표 둘은 따옴표 한 글자다. 닫지 않고 글이 끝나면 FORMAT_MISMATCH */
function readQuoted(text: string, from: number, recordLine: number): Omit<Field, 'broken'> {
  let value = '';
  let lines = 0;
  let i = from;
  while (i < text.length) {
    const ch = text[i]!;
    if (ch !== '"') {
      if (ch === '\n') lines++;
      value += ch;
      i++;
    } else if (text[i + 1] === '"') {
      value += '"';
      i += 2;
    } else {
      return { value, next: i + 1, lines };
    }
  }
  throw new Rejected('FORMAT_MISMATCH', recordLine, 'csv');
}

function readField(text: string, from: number, recordLine: number): Field {
  const opened = text[from] === '"' ? readQuoted(text, from + 1, recordLine) : undefined;
  let value = opened?.value ?? '';
  const plainFrom = opened?.next ?? from;
  let broken = false;
  let i = plainFrom;
  while (i < text.length && text[i] !== ',' && lineEndLength(text, i) === 0) {
    if (text[i] === '"') broken = true;
    else value += text[i]!;
    i++;
  }
  // 닫은 따옴표 다음은 쉼표·줄바꿈·끝이어야 한다
  if (opened && i > plainFrom) broken = true;
  return { value, next: i, lines: opened?.lines ?? 0, broken };
}

/** RFC 4180 칸 나누기. 줄 끝은 CRLF·LF. 닫지 않은 따옴표로 끝나면 FORMAT_MISMATCH */
function* records(text: string): Generator<Record> {
  let i = 0;
  let line = 1;
  while (i < text.length) {
    const start = line;
    const fields: string[] = [];
    let broken = false;
    for (;;) {
      const field = readField(text, i, start);
      fields.push(field.value);
      broken ||= field.broken;
      line += field.lines;
      i = field.next;
      if (text[i] !== ',') break;
      i++;
    }
    const lineEnd = lineEndLength(text, i);
    if (lineEnd > 0) line++;
    i += lineEnd;
    yield { line: start, fields, broken };
  }
}

/** shape 칸 'x y;x y;…' */
function shapePoints(raw: string, line: number): Point[] | 'invalid' {
  const parts = raw.split(';').map((p) => p.trim()).filter((p) => p !== '');
  LayoutBuilder.checkPoints(parts.length, line, 'shape');
  const pts: Point[] = [];
  for (const p of parts) {
    const xy = p.split(/\s+/);
    if (xy.length !== 2) return 'invalid';
    const x = coord(xy[0]);
    const y = coord(xy[1]);
    if (x === undefined || y === undefined) return 'invalid';
    pts.push([x, y]);
  }
  return pts.length >= 3 ? pts : 'invalid';
}

const BOOL = new Map([
  ['', undefined],
  ['true', true],
  ['false', false],
]);

/**
 * 수식 방지 작은따옴표 하나를 벗긴다(내보내기가 =·+·-·@·탭·CR로 시작하는 칸 앞에 붙인다, ADR-0264 결정 41).
 * 작은따옴표 다음이 그 글자가 아니면 그대로 둔다(사용자가 쓴 작은따옴표다)
 */
export const unguardCell = (v: string): string => (v.length >= 2 && v[0] === "'" && /^[=+\-@\t\r]$/.test(v[1]!) ? v.slice(1) : v);

/** 칸 단위로 견준다(따옴표 한 칸에 머리 전체를 넣은 줄은 머리가 아니다) */
const isHeader = (r: Record): boolean => !r.broken && r.fields.length === CSV_HEADER.length && r.fields.every((f, i) => f === CSV_HEADER[i]);

const isBlankLine = (r: Record): boolean => r.fields.length === 1 && r.fields[0] === '';

/** 구역의 첫 행에 적은 꼭짓점으로 구역을 만든다. 없거나 틀리면 행 오류다 */
function addSectionOf(b: LayoutBuilder, section: string, shape: string, line: number): void {
  if (shape.trim() === '') {
    b.issue(line, 'shape', 'SHAPE_MISSING');
    return;
  }
  const points = shapePoints(shape, line);
  if (points === 'invalid') b.issue(line, 'shape', 'SHAPE_INVALID');
  else b.addSection(section, { kind: 'POLYGON', points }, line);
}

/** 좌석으로 만들지 못한 행. 개수는 세고 오류를 남긴다 */
function rejectSeat(b: LayoutBuilder, line: number, field: string, code: string): void {
  b.countSeat(line);
  b.issue(line, field, code);
}

/** CSV 글 → 배치. 해석하지 않는 파일이면 Rejected를 던진다 */
export function readCsv(text: string): { layout: ParsedLayout; builder: LayoutBuilder } {
  const b = new LayoutBuilder();
  const it = records(text);
  const head = it.next();
  if (head.done || !isHeader(head.value)) throw new Rejected('FORMAT_MISMATCH', 1, 'header');
  /** 이미 본 구역(정리한 이름으로 가린다. 제어 문자만 다른 두 이름은 같은 구역이다) */
  const seen = new Set<string>();
  for (const r of it) {
    if (isBlankLine(r)) continue;
    if (r.broken) {
      rejectSeat(b, r.line, 'csv', 'CSV_QUOTE');
      continue;
    }
    if (r.fields.length !== CSV_HEADER.length) {
      rejectSeat(b, r.line, 'csv', 'COLUMN_COUNT');
      continue;
    }
    const [section, row, number, xs, ys, tier, wheel, gate, shape] = r.fields.map(unguardCell) as [string, string, string, string, string, string, string, string, string];
    const key = cleanLabel(section);
    if (!seen.has(key)) {
      seen.add(key);
      addSectionOf(b, section, shape, r.line);
    } else if (shape.trim() !== '') b.issue(r.line, 'shape', 'SHAPE_REPEATED');
    const x = coord(xs);
    const y = coord(ys);
    if (x === undefined || y === undefined) {
      rejectSeat(b, r.line, x === undefined ? 'x' : 'y', 'COORD_INVALID');
      continue;
    }
    if (!BOOL.has(wheel.trim())) {
      rejectSeat(b, r.line, 'wheelchair', 'WHEELCHAIR_INVALID');
      continue;
    }
    const wheelchair = BOOL.get(wheel.trim());
    b.addSeat({
      line: r.line,
      section,
      row,
      number,
      x,
      y,
      ...(tier !== '' ? { tierId: tier } : {}),
      ...(wheelchair !== undefined ? { wheelchair } : {}),
      ...(gate !== '' ? { gateZone: gate } : {}),
    });
  }
  return { layout: b.finish(), builder: b };
}
