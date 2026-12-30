// 파트너사 하나의 공연정보 1일 전송 기록을 한 쪽씩 준다(SCR-065, FR-054, ADR-0679).
import { ProblemError } from '@peaket/platform';
import { decodeReportCursor, encodeReportCursor, isSentLate, type KopisReportRecord, type KopisReportRecords } from '../domain/report-records.js';

const PAGE_SIZE = 20;

export type KopisReportLine = Omit<KopisReportRecord, 'lastError'> & { isLate: boolean; failureCode: string | null };

export class PromoterKopisReports {
  constructor(private readonly records: KopisReportRecords) {}

  async page(q: { promoterId: string; cursor?: string | undefined; limit?: number | undefined }): Promise<{ items: KopisReportLine[]; nextCursor: string | null }> {
    const after = q.cursor === undefined ? undefined : decodeReportCursor(q.cursor);
    if (q.cursor !== undefined && !after) throw new ProblemError({ type: 'invalid-query', status: 400, title: '목록 조건이 올바르지 않습니다', detail: '커서가 올바르지 않습니다' });
    const limit = q.limit ?? PAGE_SIZE;
    const rows = await this.records.ofPromoter({ promoterId: q.promoterId, ...(after ? { after } : {}), limit: limit + 1 });
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      // 보낸 뒤에도 표에는 앞선 실패의 까닭이 남는다. 지금 실패 중인 것처럼 읽히지 않게 뺀다
      items: page.map(({ lastError, ...r }) => ({ ...r, isLate: isSentLate(r), failureCode: r.status === 'SENT' ? null : lastError })),
      nextCursor: rows.length > limit && last ? encodeReportCursor(last) : null,
    };
  }
}
