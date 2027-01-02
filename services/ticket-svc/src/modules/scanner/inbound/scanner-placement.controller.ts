// 받는 층: 현장 책임자의 기기 배치(openapi PUT /v1/scanner/events/{eventId}/device-placements/{deviceId}, SCR-052).
// 같은 파트너 기기만, 온라인에서만. If-Match는 배치 판(`"<version>"`, 새 배치는 `"0"`)이다.
import { Controller, Headers, HttpCode, Put, Res } from '@nestjs/common';
import { PutScannerEventDevicePlacementBody, PutScannerEventDevicePlacementParams, PutScannerEventDevicePlacementResponse } from '@peaket/contracts/openapi/scanner';
import { ContractBody, ContractParams, ContractRouteSchema, CurrentPrincipal, ProblemError, Roles, ScannerAuth, type Principal } from '@peaket/platform';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { ScannerDeviceInactive, ScannerDeviceNotFound } from '../application/scanner-devices.js';
import { ScannerPlacementForbidden, ScannerPlacements, ScannerPlacementPolicyUnavailable } from '../application/scanner-shift.js';
import {
  ScannerPlacementConflict,
  ScannerPlacementDeviceInactive,
  ScannerPlacementInUse,
  ScannerPlacementPreconditionRequired,
  ScannerPlacementReentryNotAllowed,
  ScannerShiftInputError,
  type ScannerPlacementResultView,
} from '../domain/scanner-shift.js';

export function rejectPlacement(e: unknown): never {
  if (e instanceof ScannerShiftInputError) throw new ProblemError({ type: 'invalid-placement' });
  if (e instanceof ScannerDeviceNotFound) throw new ProblemError({ type: 'scanner-device-not-found' });
  if (e instanceof ScannerDeviceInactive || e instanceof ScannerPlacementDeviceInactive) throw new ProblemError({ type: 'scanner-device-inactive' });
  if (e instanceof ScannerPlacementForbidden) throw new ProblemError({ type: 'other-partner-device' });
  if (e instanceof ScannerPlacementPreconditionRequired) throw new ProblemError({ type: 'precondition-required' });
  if (e instanceof ScannerPlacementConflict) throw new ProblemError({ type: 'precondition-failed' });
  if (e instanceof ScannerPlacementInUse) throw new ProblemError({ type: 'scanner-placement-in-use' });
  if (e instanceof ScannerPlacementReentryNotAllowed) throw new ProblemError({ type: 'scanner-placement-reentry-not-allowed' });
  if (e instanceof ScannerPlacementPolicyUnavailable) throw new ProblemError({ type: 'dependency-unavailable', retryAfterSeconds: 1 });
  throw e;
}

@Controller('v1/scanner/events')
export class ScannerPlacementController {
  constructor(private readonly placements: ScannerPlacements) {}

  @Put(':eventId/device-placements/:deviceId')
  @HttpCode(200)
  @ContractRouteSchema({
    params: PutScannerEventDevicePlacementParams,
    body: PutScannerEventDevicePlacementBody,
    responses: { 200: PutScannerEventDevicePlacementResponse },
  })
  @Roles(['gate_lead'])
  @ScannerAuth()
  async put(
    @ContractParams(PutScannerEventDevicePlacementParams) params: z.output<typeof PutScannerEventDevicePlacementParams>,
    @ContractBody(PutScannerEventDevicePlacementBody) body: z.output<typeof PutScannerEventDevicePlacementBody>,
    @Headers('if-match') ifMatch: unknown,
    @CurrentPrincipal() me: Principal,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<ScannerPlacementResultView> {
    void reply.header('cache-control', 'no-store');
    try {
      const placed = await this.placements.put({
        eventIdRaw: params.eventId,
        deviceIdRaw: params.deviceId,
        ...(me.eventId !== undefined ? { sessionEventId: me.eventId } : {}),
        tenantId: me.tenantId ?? '',
        actorId: me.accountId,
        ifMatch,
        body,
      });
      void reply.header('etag', ScannerPlacements.etagOf(placed.version));
      return placed;
    } catch (e) {
      rejectPlacement(e);
    }
  }
}
