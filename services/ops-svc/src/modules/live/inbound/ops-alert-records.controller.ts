// 지난 경보 GET /v1/ops/alert-records(openapi listOpsAlertRecords, SCR-031 인시던트 리플레이, control-tower §7).
// 리플레이가 경보 → 명령 → 회복을 한 시간축에 놓으려고, 그 기간에 걸려 있던 경보를 시작한 차례로 읽는다. 본문은 경보 목록과 같은 규칙(alertBodyOf)이다.
import { Controller, Get, Header, Inject } from '@nestjs/common';
import { ListOpsAlertRecordsQueryParams, ListOpsAlertRecordsResponse } from '@peaket/contracts/openapi/ops';
import { ContractQuery, ContractRouteSchema, ProblemError, Roles } from '@peaket/platform';
import type { z } from 'zod';
import type { AlertRecordHistory } from '../../alerts/index.js';
import { alertBodyOf, recordAsOpsAlert } from '../domain/alert-body.js';
import { ALERT_RECORD_LIST } from '../tokens.js';

/** 한 번에 볼 수 있는 기간 31일(openapi listOpsAlertRecords) */
const PERIOD_MAX_MS = 31 * 24 * 60 * 60_000;
/** 응답 상한 500건 [가정](openapi OpsAlertHistory) */
const RECORDS_MAX = 500;

@Controller('v1/ops/alert-records')
export class OpsAlertRecordsController {
  constructor(@Inject(ALERT_RECORD_LIST) private readonly records: AlertRecordHistory) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @Roles(['viewer', 'operator', 'commander'])
  @ContractRouteSchema({ query: ListOpsAlertRecordsQueryParams, responses: { 200: ListOpsAlertRecordsResponse } })
  async list(@ContractQuery(ListOpsAlertRecordsQueryParams) query: z.output<typeof ListOpsAlertRecordsQueryParams>) {
    const fromMs = Date.parse(query.from);
    const toMs = Date.parse(query.to);
    if (fromMs < 0 || fromMs >= toMs || toMs - fromMs > PERIOD_MAX_MS) {
      throw new ProblemError({ type: 'invalid-period', status: 400, title: '기간이 올바르지 않습니다', detail: '시작이 끝보다 앞이어야 하고, 31일까지 볼 수 있습니다' });
    }
    const found = await this.records.overlapping({
      fromMs,
      toMs,
      ...(query.eventId !== undefined ? { eventKey: query.eventId.toLowerCase() } : {}),
      limit: RECORDS_MAX + 1,
    });
    return { items: found.slice(0, RECORDS_MAX).map((r) => alertBodyOf(recordAsOpsAlert(r))), hasMore: found.length > RECORDS_MAX };
  }
}
