// 예매자 명단 내려받기·다운로드 이력(BUILD_ORDER BAT-610 잔여, FR-027·064, POL-020·023, I-T53, J-T26).
// 파일은 서버에 남기지 않는다(한 번 돌려주고 끝). 이력 행은 감사용으로 남는다.
import type { AttendeeRecord } from '../../shop/index.js';

export type ExportFormat = 'CSV' | 'XLSX' | 'PDF';
export type ExportResult = 'COMPLETED' | 'FAILED';

export class ExportProblem extends Error {
  /** 사정(Problem detail). 제목은 오류 목록 값으로 두고 사정은 여기 적는다(guidelines §2, W7-audit 리뷰 C1) */
  readonly detail?: string;
  /** Retry-After 초 */
  readonly retryAfterSeconds?: number;

  constructor(
    readonly type: string,
    readonly status: number,
    readonly title: string,
    o: { detail?: string; retryAfterSeconds?: number } = {},
  ) {
    super(o.detail ?? title);
    this.name = 'ExportProblem';
    if (o.detail !== undefined) this.detail = o.detail;
    if (o.retryAfterSeconds !== undefined) this.retryAfterSeconds = o.retryAfterSeconds;
  }
}

/** 원천을 쓸 수 없을 때 다시 해 보라는 시각 [가정](docs/features/settlement.md §9 '원천 오류의 응답 계약', openapi ServiceUnavailable) */
const ATTENDEE_SOURCE_RETRY_AFTER_SECONDS = 30;

/**
 * 원천을 쓸 수 없음: 503 dependency-unavailable, 제목은 오류 목록 값, 사정은 detail, Retry-After 30초 [가정](docs/features/settlement.md §9 '원천 오류의 응답 계약').
 * 조립 없음·응답 모양 틀림·같은 커서 되풀이가 쓴다(W7-audit 리뷰 C1)
 */
export function attendeeSourceUnavailable(detail: string): ExportProblem {
  return new ExportProblem('dependency-unavailable', 503, '의존 서비스를 잠시 쓸 수 없습니다', { detail, retryAfterSeconds: ATTENDEE_SOURCE_RETRY_AFTER_SECONDS });
}

export interface AttendeeExportRecord {
  exportId: string;
  promoterId: string;
  eventId: string;
  actorAccountId: string;
  actorDisplayName: string;
  actorRole: string;
  reason: string;
  format: ExportFormat;
  count: number;
  result: ExportResult;
  createdAt: Date;
  /** 파일은 남기지 않으므로 이 값은 이력 보존·표시용이다(30일 [가정]). */
  expiresAt: Date;
}

export interface AttendeeExportView {
  exportId: string;
  exportedAt: string;
  actorDisplayName: string;
  actorRole: string;
  reason: string;
  count: number;
  format: ExportFormat;
  result: ExportResult;
}

export const exportView = (r: AttendeeExportRecord): AttendeeExportView => ({
  exportId: r.exportId,
  exportedAt: r.createdAt.toISOString(),
  actorDisplayName: r.actorDisplayName,
  actorRole: r.actorRole,
  reason: r.reason,
  count: r.count,
  format: r.format,
  result: r.result,
});

export function validateExportBody(body: { reason?: unknown; format?: unknown }): { reason: string; format: ExportFormat } {
  if (typeof body.reason !== 'string' || body.reason.trim().length === 0) throw new ExportProblem('invalid-query', 422, '다운로드 사유가 필요합니다');
  if (body.reason.length > 500) throw new ExportProblem('invalid-query', 422, '다운로드 사유는 500자까지입니다');
  const format = body.format ?? 'CSV';
  if (format !== 'CSV' && format !== 'XLSX' && format !== 'PDF') throw new ExportProblem('invalid-query', 422, '파일 형식이 맞지 않습니다');
  return { reason: body.reason.trim(), format };
}

/** 회차 종료 1개월 뒤 닫는다(연기 회차는 바뀐 회차 기준, POL-023). */
export const RETENTION_MS = 31 * 24 * 60 * 60 * 1000;

export function retentionEnded(eventEndsAt: Date, now: Date): boolean {
  return now.getTime() > eventEndsAt.getTime() + RETENTION_MS;
}

/**
 * 접속기록 보존 끝: UTC 달력으로 2년 뒤 같은 월·일·시각(2월 29일 → 3월 1일). 730일이 아니다(W7-audit A2-19, docs/data.md §2).
 * Date.UTC는 없는 날(2년 뒤 2월 29일)을 다음 달 1일로 넘긴다.
 */
export function accessLogRetainUntil(createdAt: Date): Date {
  return new Date(
    Date.UTC(
      createdAt.getUTCFullYear() + 2,
      createdAt.getUTCMonth(),
      createdAt.getUTCDate(),
      createdAt.getUTCHours(),
      createdAt.getUTCMinutes(),
      createdAt.getUTCSeconds(),
      createdAt.getUTCMilliseconds(),
    ),
  );
}

/** 내려받는 동안 서버가 들고 있는 행 수를 제한한다(J-T26 ② 스트리밍, 50만 행 [가정] 상한). */
export const MAX_EXPORT_ROWS = 500_000;

/** PDF로 만드는 행 수의 상한 [가정]. 만드는 동안 이 프로세스가 다른 요청을 받지 못하므로(2만 건에 약 0.6초), 그보다 크면 엑셀·CSV로 받게 한다 */
export const MAX_PDF_EXPORT_ROWS = 20_000;

export interface ExportFile {
  readonly body: Uint8Array;
  readonly contentType: string;
  readonly filename: string;
}

/**
 * CSV·XLSX 수식 주입을 막는다. `=`, `+`, `-`, `@`, 탭, 캐리지 리턴으로 시작하는 값은 스프레드시트가 수식으로 읽으므로
 * 앞에 작은따옴표를 붙여 글자로 만든다.
 */
const safeCell = (value: string): string => (/^[=+\-@\t\r\0]/.test(value) ? `'${value}` : value);

export const ATTENDEE_COLUMNS = ['예매자', '휴대폰', '예매번호', '좌석', '매수'];
export const attendeeCells = (r: AttendeeRecord): string[] => [r.buyerName, r.buyerPhone, r.orderId, r.seatLabel ?? '', String(r.quantity)];

/** 예매자 명단 CSV. 엑셀이 한글을 바로 읽도록 BOM을 붙이고, 줄은 CRLF로 끝낸다. 머리줄을 뺀 칸은 모두 따옴표로 감싼다 */
export function csvFile(rows: readonly AttendeeRecord[], eventLabel: string): ExportFile {
  const lines = [ATTENDEE_COLUMNS.join(',')];
  for (const r of rows) lines.push(attendeeCells(r).map((v) => `"${safeCell(v).replaceAll('"', '""')}"`).join(','));
  const body = new TextEncoder().encode(`\uFEFF${lines.join('\r\n')}\r\n`);
  return { body, contentType: 'text/csv; charset=utf-8', filename: `${eventLabel}_예매자명단.csv` };
}

// ---- 최소 XLSX(압축 없는 ZIP, inlineStr) ----
// 외부 라이브러리를 더하지 않으려고 xlsx 한 장짜리 묶음을 직접 만든다. 수식 주입은 CSV와 같은 규칙으로 막는다.

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of data) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

interface ZipEntry {
  name: string;
  data: Uint8Array;
}

/** 압축 없이(ZIP store 방식) 파일들을 한 ZIP으로 묶는다. 각 파일의 CRC32와 중앙 목록을 직접 적는다 */
function zipStore(entries: readonly ZipEntry[]): Uint8Array {
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const enc = new TextEncoder();
  for (const e of entries) {
    const name = enc.encode(e.name);
    const crc = crc32(e.data);
    const local = new Uint8Array(30 + name.length + e.data.length);
    const dv = new DataView(local.buffer);
    dv.setUint32(0, 0x04034b50, true);
    dv.setUint16(4, 20, true);
    dv.setUint16(6, 0, true);
    dv.setUint16(8, 0, true);
    dv.setUint16(10, 0, true);
    dv.setUint16(12, 0, true);
    dv.setUint32(14, crc, true);
    dv.setUint32(18, e.data.length, true);
    dv.setUint32(22, e.data.length, true);
    dv.setUint16(26, name.length, true);
    dv.setUint16(28, 0, true);
    local.set(name, 30);
    local.set(e.data, 30 + name.length);
    chunks.push(local);
    const cd = new Uint8Array(46 + name.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, e.data.length, true);
    cv.setUint32(24, e.data.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    cd.set(name, 46);
    central.push(cd);
    offset += local.length;
  }
  const centralSize = central.reduce((s, c) => s + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  const total = chunks.reduce((s, c) => s + c.length, 0) + centralSize + end.length;
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of [...chunks, ...central, end]) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

const xmlEscape = (v: string): string => v.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

function columnName(i: number): string {
  let n = i + 1;
  let out = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    out = String.fromCharCode(65 + r) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/** 최소 XLSX 한 장. 공유 문자열 표 없이 칸마다 inlineStr로 써서 파일 구조를 단순하게 둔다(수식 주입은 CSV와 같은 규칙) */
export function xlsxFile(rows: readonly AttendeeRecord[], eventLabel: string): ExportFile {
  const all = [ATTENDEE_COLUMNS, ...rows.map(attendeeCells)];
  const sheetRows = all
    .map((row, r) => `<row r="${r + 1}">${row.map((v, c) => `<c r="${columnName(c)}${r + 1}" t="inlineStr"><is><t>${xmlEscape(safeCell(v))}</t></is></c>`).join('')}</row>`)
    .join('');
  const files: ZipEntry[] = [
    {
      name: '[Content_Types].xml',
      data: new TextEncoder().encode(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
      ),
    },
    {
      name: '_rels/.rels',
      data: new TextEncoder().encode(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
      ),
    },
    {
      name: 'xl/workbook.xml',
      data: new TextEncoder().encode(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="예매자 명단" sheetId="1" r:id="rId1"/></sheets></workbook>',
      ),
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: new TextEncoder().encode(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
      ),
    },
    {
      name: 'xl/worksheets/sheet1.xml',
      data: new TextEncoder().encode(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetRows}</sheetData></worksheet>`,
      ),
    },
  ];
  return {
    body: zipStore(files),
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    filename: `${eventLabel}_예매자명단.xlsx`,
  };
}
