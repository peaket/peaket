// 예매자 명단 내려받기·다운로드 이력(BUILD_ORDER BAT-610 잔여, FR-027·064, POL-020·023, I-T53, J-T26).
// 파일은 서버에 남기지 않는다(한 번 돌려주고 끝). 이력 행은 감사용으로 남는다.
import { type AttendeeRecord, CSV_CONTENT_TYPE, csvWriter, type ExportFile, XLSX_CONTENT_TYPE, xlsxWriter } from '../../shop/index.js';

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
  if (typeof body.reason !== 'string' || body.reason.trim().length === 0) throw new ExportProblem('invalid-query', 400, '다운로드 사유가 필요합니다');
  if (body.reason.length > 500) throw new ExportProblem('invalid-query', 400, '다운로드 사유는 500자까지입니다');
  const format = body.format ?? 'CSV';
  if (format !== 'CSV' && format !== 'XLSX' && format !== 'PDF') throw new ExportProblem('invalid-query', 400, '파일 형식이 맞지 않습니다');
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

export const ATTENDEE_COLUMNS = ['예매자', '휴대폰', '예매번호', '좌석', '매수'];
export const attendeeCells = (r: AttendeeRecord): string[] => [r.buyerName, r.buyerPhone, r.orderId, r.seatLabel ?? '', String(r.quantity)];

export interface AttendeeFileWriter {
  add(rows: readonly AttendeeRecord[]): Promise<void>;
  finish(): Promise<ExportFile>;
}

/** 예매자 명단 파일을 행 묶음마다 이어 쓴다(J-T26 ②). PDF는 application/attendee-pdf.ts가 만든다 */
export function attendeeFileWriter(format: 'CSV' | 'XLSX', eventLabel: string): AttendeeFileWriter {
  const csv = format === 'CSV';
  const writer = csv ? csvWriter(ATTENDEE_COLUMNS) : xlsxWriter('예매자 명단', ATTENDEE_COLUMNS);
  return {
    add: (rows) => writer.add(rows.map(attendeeCells)),
    finish: async () => ({ chunks: await writer.finish(), contentType: csv ? CSV_CONTENT_TYPE : XLSX_CONTENT_TYPE, filename: `${eventLabel}_예매자명단.${csv ? 'csv' : 'xlsx'}` }),
  };
}
