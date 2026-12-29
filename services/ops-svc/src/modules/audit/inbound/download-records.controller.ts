// 받는 층: 개인정보 자료 내려받기 기록(openapi listOpsDownloadRecords, SCR-031 '명단 다운로드 기록', FR-064, control-tower §7).
// 접속지 IP는 읽지도 싣지도 않는다(이 표에만 두는 값이다). 사유에 개인정보가 섞일 수 있어 operator·commander만 읽는다.
import { Controller, Get, Header, Inject } from '@nestjs/common';
import { ListOpsDownloadRecordsQueryParams, ListOpsDownloadRecordsResponse } from '@peaket/contracts/openapi/ops';
import { ContractQuery, ContractRouteSchema, ProblemError, Roles } from '@peaket/platform';
import { z } from 'zod';
import type { DownloadRecord, DownloadRecordPosition, DownloadRecordReader } from '../data-access.js';
import { DOWNLOAD_RECORDS } from '../tokens.js';

const DEFAULT_PAGE = 50;
/** 네 자리 연도의 끝. 이보다 뒤의 시각은 DB가 읽지 못한다 */
const MAX_TIME_MS = Date.UTC(9999, 11, 31);

const Position = z.tuple([z.int().min(0).max(MAX_TIME_MS), z.uuid()]);

const encodeCursor = ({ occurredAtMs, id }: DownloadRecordPosition): string => Buffer.from(JSON.stringify([occurredAtMs, id]), 'utf8').toString('base64url');

function decodeCursor(raw: string): DownloadRecordPosition {
  try {
    const [occurredAtMs, id] = Position.parse(JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')));
    return { occurredAtMs, id };
  } catch {
    throw new ProblemError({ type: 'invalid-query', status: 400, title: '목록 조건이 올바르지 않습니다', detail: '커서를 읽지 못했습니다' });
  }
}

const viewOf = ({ id, occurredAtMs, ...rest }: DownloadRecord) => ({ recordId: id, occurredAt: new Date(occurredAtMs).toISOString(), ...rest });

@Controller('v1/ops/download-records')
export class DownloadRecordsController {
  constructor(@Inject(DOWNLOAD_RECORDS) private readonly records: DownloadRecordReader) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @Roles(['operator', 'commander'])
  @ContractRouteSchema({ query: ListOpsDownloadRecordsQueryParams, responses: { 200: ListOpsDownloadRecordsResponse } })
  async list(@ContractQuery(ListOpsDownloadRecordsQueryParams) query: z.output<typeof ListOpsDownloadRecordsQueryParams>) {
    const limit = query.limit ?? DEFAULT_PAGE;
    const found = await this.records.downloads({
      ...(query.eventId !== undefined ? { eventId: query.eventId.toLowerCase() } : {}),
      ...(query.cursor !== undefined ? { after: decodeCursor(query.cursor) } : {}),
      limit: limit + 1,
    });
    const page = found.slice(0, limit);
    const last = page.at(-1);
    return { items: page.map(viewOf), nextCursor: found.length > limit && last ? encodeCursor(last) : null };
  }
}
