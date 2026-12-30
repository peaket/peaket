// 받는 층: 감사 원장 목록과 기간 내보내기(openapi listOpsAuditRecords·createOpsAuditRecordExport, SCR-031 ①④⑤, FR-031, ADR-0679).
// 명령뿐 아니라 승인·계정·법정 조치의 기록이 모두 있어 operator·commander만 읽고, 원문을 내보내는 것은 commander만 한다.
import { Controller, Get, Header, HttpCode, Inject, Post, Req } from '@nestjs/common';
import { CreateOpsAuditRecordExportBody, CreateOpsAuditRecordExportResponse, ListOpsAuditRecordsQueryParams, ListOpsAuditRecordsResponse } from '@peaket/contracts/openapi/ops';
import { ContractBody, ContractQuery, ContractRouteSchema, CurrentPrincipal, ProblemError, Roles, type Principal } from '@peaket/platform';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { clientIpOf } from '../../fan-lookup/index.js';
import type { AuditLedgerExports } from '../audit-ledger-export.js';
import { isAuditCategory, type AuditLedgerFilter, type AuditLedgerPosition, type AuditLedgerRow } from '../audit-ledger.js';
import { AUDIT_LEDGER } from '../tokens.js';

const DEFAULT_PAGE = 50;
const DAY_MS = 24 * 60 * 60_000;
/** 한 번에 보는 기간의 끝. 지난 경보 목록과 같다 */
const MAX_PERIOD_MS = 31 * DAY_MS;
/** 네 자리 연도의 끝. 이보다 뒤의 시각은 DB가 읽지 못한다 */
const MAX_TIME_MS = Date.UTC(9999, 11, 31);

const Position = z.tuple([z.int().min(0).max(MAX_TIME_MS), z.int().min(1)]);

const encodeCursor = ({ recordedAtMs, seq }: AuditLedgerPosition): string => Buffer.from(JSON.stringify([recordedAtMs, seq]), 'utf8').toString('base64url');

function decodeCursor(raw: string): AuditLedgerPosition {
  try {
    const [recordedAtMs, seq] = Position.parse(JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')));
    return { recordedAtMs, seq };
  } catch {
    throw new ProblemError({ type: 'invalid-query', status: 400, title: '목록 조건이 올바르지 않습니다', detail: '커서를 읽지 못했습니다' });
  }
}

type Conditions = Pick<z.output<typeof ListOpsAuditRecordsQueryParams>, 'from' | 'to' | 'category' | 'actorKind' | 'actorId'>;

function filterOf({ from, to, category, actorKind, actorId }: Conditions): AuditLedgerFilter {
  const fromMs = Date.parse(from);
  const toMs = Date.parse(to);
  if (!(fromMs < toMs) || toMs - fromMs > MAX_PERIOD_MS || toMs > MAX_TIME_MS) {
    throw new ProblemError({ type: 'invalid-period', status: 400, title: '기간이 올바르지 않습니다', detail: '끝이 시작보다 뒤여야 하고, 한 번에 31일까지 볼 수 있습니다' });
  }
  if (category !== undefined && !isAuditCategory(category)) throw new ProblemError({ type: 'invalid-query', status: 400, title: '목록 조건이 올바르지 않습니다', detail: '모르는 기록 종류입니다' });
  return {
    fromMs,
    toMs,
    ...(category === undefined ? {} : { category }),
    ...(actorKind === undefined ? {} : { actorKind }),
    ...(actorId === undefined ? {} : { actorId: actorId.toLowerCase() }),
  };
}

const viewOf = ({ recordedAtMs, ...rest }: AuditLedgerRow) => ({ ...rest, recordedAt: new Date(recordedAtMs).toISOString() });

@Controller('v1/ops')
export class AuditRecordsController {
  constructor(@Inject(AUDIT_LEDGER) private readonly exports: AuditLedgerExports) {}

  @Get('audit-records')
  @Header('Cache-Control', 'no-store')
  @Roles(['operator', 'commander'])
  @ContractRouteSchema({ query: ListOpsAuditRecordsQueryParams, responses: { 200: ListOpsAuditRecordsResponse } })
  async list(@ContractQuery(ListOpsAuditRecordsQueryParams) query: z.output<typeof ListOpsAuditRecordsQueryParams>) {
    const limit = query.limit ?? DEFAULT_PAGE;
    const found = await this.exports.ledger.list(filterOf(query), { ...(query.cursor === undefined ? {} : { after: decodeCursor(query.cursor) }), limit: limit + 1 });
    const page = found.slice(0, limit);
    const last = page.at(-1);
    return { items: page.map(viewOf), nextCursor: found.length > limit && last ? encodeCursor(last) : null };
  }

  @Post('audit-record-exports')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  @Roles(['commander'])
  @ContractRouteSchema({ body: CreateOpsAuditRecordExportBody, responses: { 201: CreateOpsAuditRecordExportResponse } })
  async export(@ContractBody(CreateOpsAuditRecordExportBody) body: z.output<typeof CreateOpsAuditRecordExportBody>, @CurrentPrincipal() me: Principal, @Req() request: FastifyRequest) {
    const { reason, ...conditions } = body;
    const { exportId, exportedAtMs, records } = await this.exports.exportRecords(filterOf(conditions), reason, { accountId: me.accountId, role: me.role ?? 'commander', sourceIp: clientIpOf(request) });
    return { version: 1 as const, exportId, exportedAt: new Date(exportedAtMs).toISOString(), from: body.from, to: body.to, records: records.map((r) => ({ ...r })) };
  }
}
