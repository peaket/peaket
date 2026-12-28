// 가져오기 대화상자의 앞 검사와 결과 읽기(ADR-0264 결정 9, ADR-0257 결정 8, ADR-0613, d5 §6.5 '가져오기 결과').
// 10MB [가정]를 넘거나 앞부분이 압축 파일(gzip·zip)이면 보내지 않고 서버와 같은 문구를 보인다(문구는 오류 갈래로 고른다).
// 확장자와 내용이 고른 형식과 다른 파일도 보내지 않는다. 기준은 서버 해석기(core-svc seatmap-worker)가 읽는 것이고, 최종 판정은 서버가 한다.
// 파일 칸 이름은 seatmap.{svg|json|csv}로 바꿔 보낸다(사용자 파일 이름을 보내지 않는다, seat-hold ASVS 5.4.1).
// 오류는 표(줄·칸·쉬운 문구, 서버가 준 1,000개까지)로 보이고 반영하지 않는다. SVG_IGNORED는 이름만 글자로 보인다.
import { CSV_HEADER } from './export.ts';
import { issueText } from './issues.ts';
import { fieldLabel } from './save-answer.ts';
import { docFromLayout, seatTier, seatTotal, sectionsInOrder, type EditorDoc, type Issue } from '../../../entities/seatmap/index.ts';

/** 한 파일의 상한(바이트, 서버 SEATMAP_FILE_MAX_BYTES와 같은 10MB [가정]) */
export const IMPORT_MAX_BYTES = 10 * 1024 * 1024;
/** 오류 표에 싣는 상한(서버 SEATMAP_MAX_ISSUES) */
export const ISSUES_SHOWN_MAX = 1_000;

export type ImportFormat = 'SVG' | 'JSON' | 'CSV';

/** 413 seatmap-import-too-large와 같은 문구(화면 검사와 서버 답이 같은 글을 보인다) */
export const TOO_LARGE_TEXT = '좌석맵 파일은 10MB까지 올릴 수 있습니다. 압축 파일은 받지 않습니다';

/** 압축 파일의 앞부분(gzip 1F 8B, zip 50 4B 03 04). 서버 isCompressed와 같다 */
export function isCompressed(head: Uint8Array): boolean {
  if (head.length >= 2 && head[0] === 0x1f && head[1] === 0x8b) return true;
  return head.length >= 4 && head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04;
}

/** 보내기 전 검사. 보내도 되면 null */
export function precheck(size: number, head: Uint8Array): string | null {
  if (size > IMPORT_MAX_BYTES || isCompressed(head)) return TOO_LARGE_TEXT;
  if (size === 0) return '빈 파일입니다';
  return null;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** 형식마다의 확장자. 파일 고르기 창에 보이는 파일도 이것으로 거른다 */
export const IMPORT_EXTENSION: Record<ImportFormat, string> = { SVG: '.svg', JSON: '.json', CSV: '.csv' };

const NOT_UTF8_TEXT = '글자를 읽을 수 없는 파일입니다. UTF-8로 저장한 좌석맵 파일인지 확인해 주세요';
const NOT_SVG_TEXT = 'SVG 파일이 아닙니다. 확장자만 바꾼 파일은 가져올 수 없습니다';
const DOCTYPE_TEXT = '문서 선언(<!DOCTYPE>)이 든 SVG는 안전을 위해 읽지 않습니다. 그 줄을 지우고 다시 골라 주세요';
const ACTIVE_SVG_TEXT = '스크립트처럼 실행될 수 있는 내용이 든 SVG는 안전을 위해 가져오지 않습니다. 그리기 도구에서 도형만 남겨 다시 저장해 주세요';
/** 서버 읽개(seatmap-worker svg.ts)가 막는 것과 같은 갈래. 여기서는 빨리 알리려고 글자로만 찾고, 최종 판정은 서버가 한다 */
const ACTIVE_SVG = /<(?:[\w.-]+:)?(?:script|foreignObject|iframe|object|embed)[\s/>]|<[^>]*\son[a-z]+\s*=\s*["']/i;
const NOT_JSON_TEXT = '좌석맵 JSON 파일이 아닙니다. 에디터에서 내보낸 JSON과 같은 모양이어야 합니다';
const NOT_CSV_TEXT = `좌석맵 CSV 파일이 아닙니다. 첫 줄의 칸이 차례대로 ${CSV_HEADER.join(', ')}이어야 합니다`;
const UNREADABLE_TEXT = '파일을 읽지 못했습니다. 고른 뒤에 바뀌었거나 옮겨졌을 수 있습니다. 다시 골라 주세요';

/** 루트 요소가 svg인가. 앞에는 공백·처리 명령(<?xml …?>)·주석만 올 수 있다 */
function hasSvgRoot(text: string): boolean {
  let at = 0;
  for (;;) {
    while (/\s/.test(text.charAt(at))) at++;
    const end = text.startsWith('<?', at) ? '?>' : text.startsWith('<!--', at) ? '-->' : null;
    if (end === null) return /^<svg[\s/>]/.test(text.slice(at, at + 5));
    const close = text.indexOf(end, at + 2);
    if (close < 0) return false;
    at = close + end.length;
  }
}

function svgProblem(text: string): string | null {
  // 서버는 어디에 있든 받지 않는다(주석 안이라도)
  if (/<!(?:DOCTYPE|ENTITY)/i.test(text)) return DOCTYPE_TEXT;
  if (!hasSvgRoot(text)) return NOT_SVG_TEXT;
  return ACTIVE_SVG.test(text) ? ACTIVE_SVG_TEXT : null;
}

function jsonProblem(text: string): string | null {
  try {
    const layout: unknown = JSON.parse(text);
    return isObj(layout) && isObj(layout.canvas) && Array.isArray(layout.sections) ? null : NOT_JSON_TEXT;
  } catch {
    return NOT_JSON_TEXT;
  }
}

function csvProblem(text: string): string | null {
  const [firstLine = ''] = text.split(/\r?\n/, 1);
  // 엑셀처럼 머리 칸을 따옴표로 감싼 파일도 서버가 읽는다
  const header = firstLine.split(',').map((cell) => cell.replace(/^"([^"]*)"$/, '$1'));
  return header.join(',') === CSV_HEADER.join(',') ? null : NOT_CSV_TEXT;
}

const CONTENT_PROBLEM: Record<ImportFormat, (text: string) => string | null> = { SVG: svgProblem, JSON: jsonProblem, CSV: csvProblem };

/** 고른 형식으로 가져올 수 없는 파일이면 까닭, 보내도 되면 null. 파일은 이 브라우저 안에서만 읽는다 */
export async function importFileProblem(format: ImportFormat, file: File): Promise<string | null> {
  try {
    const extension = IMPORT_EXTENSION[format];
    if (!file.name.toLowerCase().endsWith(extension)) return `${format} 형식은 ${extension} 파일만 가져올 수 있습니다. 형식이나 파일을 바꿔 주세요`;
    const blocked = precheck(file.size, new Uint8Array(await file.slice(0, 4).arrayBuffer()));
    if (blocked) return blocked;
    const bytes = await file.arrayBuffer();
    let text: string;
    try {
      // 맨 앞 BOM 하나는 버린다(서버와 같다)
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      return NOT_UTF8_TEXT;
    }
    return CONTENT_PROBLEM[format](text);
  } catch {
    return UNREADABLE_TEXT;
  }
}

/** multipart 파일 칸의 이름 */
export const importFileName = (f: ImportFormat) => `seatmap.${f.toLowerCase()}`;

/** 파일 칸의 형식(서버는 형식만 믿고 이름·확장자는 보지 않는다) */
export const IMPORT_MIME: Record<ImportFormat, string> = { SVG: 'image/svg+xml', JSON: 'application/json', CSV: 'text/csv' };

export interface ImportRow {
  line: number;
  field: string;
  text: string;
}

/** 읽은 배치의 크기. 고른 파일이 그 공연장이 맞는지 사람이 보고 판단한다 */
export interface ImportSummary {
  sections: number;
  seats: number;
  tiers: number;
}

export interface ImportView {
  ok: boolean;
  summary: ImportSummary;
  /** 가져올 수는 있지만 올린 뒤 고쳐야 할 것 */
  cautions: string[];
  rows: ImportRow[];
  /** 서버가 준 오류 수(표는 1,000개까지) */
  errorCount: number;
  /** '읽지 않고 넘긴 요소: script, image'(SVG_IGNORED) */
  ignoredText: string | null;
  layout: unknown;
}

/** 줄 번호가 있으면 파일의 칸 이름 그대로, 없으면(배치를 다시 본 오류) 사람이 읽는 자리 */
const placeOf = (e: Issue) => (Number(e.line) > 0 ? String(e.field ?? '') : fieldLabel(String(e.field ?? ''), []));

const count = (n: number) => n.toLocaleString('ko-KR');

/** 좌석이 실제로 쓰는 등급 */
const usedTiers = (doc: EditorDoc) => [...new Set(sectionsInOrder(doc).flatMap((s) => s.seats.map((x) => seatTier(s, x)).filter((t) => t !== undefined)))];

function cautionsOf(doc: EditorDoc, warnings: readonly Record<string, unknown>[]): string[] {
  const seatsWith = (code: string) => Number(warnings.find((w) => w.code === code)?.seatCount) || 0;
  const [overlap, outside] = [seatsWith('SEAT_OVERLAP'), seatsWith('SEAT_OUTSIDE_SHAPE')];
  const empty = sectionsInOrder(doc).filter((s) => s.seats.length === 0).length;
  const priced = new Set(doc.priceTiers.filter((t) => t.price !== null).map((t) => t.tierId));
  const unpriced = usedTiers(doc).filter((t) => !priced.has(t));
  const noTier = sectionsInOrder(doc).reduce((n, s) => n + s.seats.filter((x) => seatTier(s, x) === undefined).length, 0);
  return [
    ...(doc.stage.length === 0 ? ['무대가 없습니다. 무대를 그려야 좌석 방향과 자동 배정 차례가 맞습니다'] : []),
    ...(empty > 0 ? [`좌석이 없는 구역이 ${count(empty)}개입니다. [좌석 채우기]에서 채워 주세요`] : []),
    ...(noTier > 0 ? [`등급이 없는 좌석이 ${count(noTier)}석입니다`] : []),
    ...(unpriced.length > 0 ? [`가격이 없는 등급이 ${count(unpriced.length)}개입니다. [등급과 가격]에서 가격을 넣어 주세요`] : []),
    ...(overlap > 0 ? [`서로 겹친 좌석이 ${count(overlap)}석입니다`] : []),
    ...(outside > 0 ? [`구역 밖에 있는 좌석이 ${count(outside)}석입니다`] : []),
  ];
}

/** 가져오기 200 결과(SeatMapImportResult) → 대화상자 */
export function importView(result: unknown): ImportView {
  const r = isObj(result) ? result : {};
  const errors = (Array.isArray(r.errors) ? r.errors : []).filter(isObj) as unknown as Issue[];
  const warnings = (Array.isArray(r.warnings) ? r.warnings : []).filter(isObj);
  const ignored = warnings.filter((w) => w.code === 'SVG_IGNORED').flatMap((w) => (Array.isArray(w.ignored) ? w.ignored.map(String) : []));
  const doc = docFromLayout(r.layout);
  return {
    ok: r.ok === true && errors.length === 0,
    summary: { sections: doc.order.length, seats: seatTotal(doc), tiers: usedTiers(doc).length },
    cautions: cautionsOf(doc, warnings),
    rows: errors.slice(0, ISSUES_SHOWN_MAX).map((e) => ({ line: Number(e.line) || 0, field: placeOf(e), text: issueText(String(e.code ?? '')) })),
    errorCount: errors.length,
    ignoredText: ignored.length > 0 ? `읽지 않고 넘긴 요소: ${[...new Set(ignored)].join(', ')}` : null,
    layout: r.layout,
  };
}

/** 가져오기 오류 답 → 문구 */
export function importFailureText(status: number, type: string, code?: unknown): string {
  if (type === 'feature-off') return '좌석맵 파일 가져오기는 아직 열지 않은 기능입니다. 편집 화면에서 직접 그려 주세요';
  if (status === 413 || type === 'seatmap-import-too-large') return TOO_LARGE_TEXT;
  if (type === 'seatmap-import-rejected' && typeof code === 'string') return `좌석맵 파일을 가져오지 않았습니다. ${issueText(code)}`;
  if (status === 422 || type === 'seatmap-import-rejected') return '좌석맵 파일을 읽지 않았습니다. 형식과 내용이 맞는지, 좌석 5만·구역 500개를 넘지 않는지 확인해 주세요';
  if (status === 429) return '지금 올리는 파일이 많습니다. 잠시 뒤 다시 올려 주세요';
  if (status === 503) return '좌석맵 파일을 잠시 확인할 수 없습니다. 잠시 뒤 파일을 다시 올려 주세요';
  if (status === 404) return '공연을 찾을 수 없습니다';
  if (status === 403) return '이 공연의 좌석맵을 가져올 권한이 없습니다';
  return '파일을 올리지 못했습니다. 다시 올려 주세요';
}
