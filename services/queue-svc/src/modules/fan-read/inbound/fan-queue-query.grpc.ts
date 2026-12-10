// 팬 조회(SCR-066, F-06-5)의 queue-svc 대기 참여 이력 gRPC. 부르는 쪽은 ops-svc뿐이다(내부 gRPC 토큰·호출자).
// 순번·위험 점수·판정 근거는 싣지 않는다. 잘못된 입력은 INVALID_ARGUMENT다.
import * as grpc from '@grpc/grpc-js';
import { verifyInternalGrpcActor } from '@peaket/platform';
import { decodeCursor, FAN_PAGE_LIMIT_DEFAULT, FAN_PAGE_LIMIT_MAX, type FanQueueHistory } from '../domain/fan-queue-history.js';

type Req = Record<string, unknown>;
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function timestampOf(ms: number | null): { seconds: number; nanos: number } | undefined {
  if (ms === null || !Number.isFinite(ms)) return undefined;
  return { seconds: Math.floor(ms / 1000), nanos: Math.floor(ms % 1000) * 1_000_000 };
}

export interface FanQueueQueryGrpcOptions {
  readonly internalToken?: string;
}

export function fanQueueQueryHandlers(uc: { readonly history: FanQueueHistory }, onError?: (method: string, err: unknown) => void, o?: FanQueueQueryGrpcOptions): grpc.UntypedServiceImplementation {
  return {
    ListFanQueueEntries: (call: grpc.ServerUnaryCall<Req, Req>, cb: grpc.sendUnaryData<Req>) => {
      if (o?.internalToken) {
        const v = verifyInternalGrpcActor(call.metadata ?? new grpc.Metadata(), o.internalToken, { caller: 'ops-svc' });
        if (!v.ok) {
          cb({ code: v.reason === 'token' ? grpc.status.UNAUTHENTICATED : grpc.status.PERMISSION_DENIED, details: '부를 수 없는 호출자다' });
          return;
        }
      }
      const raw = Array.isArray(call.request.account_ids) ? call.request.account_ids.map(text) : [];
      if (raw.length === 0 || raw.length > 10 || raw.some((id) => !UUID.test(id))) {
        cb({ code: grpc.status.INVALID_ARGUMENT, details: '계정 목록이 올바르지 않다' });
        return;
      }
      const after = decodeCursor(text(call.request.cursor) || undefined);
      const limit = typeof call.request.limit === 'number' ? call.request.limit : FAN_PAGE_LIMIT_DEFAULT;
      if (after === undefined || !Number.isInteger(limit) || limit < 1 || limit > FAN_PAGE_LIMIT_MAX) {
        cb({ code: grpc.status.INVALID_ARGUMENT, details: '요청이 올바르지 않다' });
        return;
      }
      const accountIds = [...new Set(raw.map((id) => id.toLowerCase()))];
      uc.history.list(accountIds, { after, limit }).then(
        (page) =>
          cb(null, {
            entries: page.items.map((e) => ({
              event_id: e.eventId,
              status: e.status,
              ...(timestampOf(e.enteredAtMs) ? { entered_at: timestampOf(e.enteredAtMs)! } : {}),
              ...(timestampOf(e.endedAtMs) ? { ended_at: timestampOf(e.endedAtMs)! } : {}),
              entered_at_ms: e.enteredAtMs,
            })),
            ...(page.nextCursor ? { next_cursor: page.nextCursor } : {}),
          }),
        (err: unknown) => {
          onError?.('ListFanQueueEntries', err);
          cb({ code: grpc.status.INTERNAL, details: '대기 참여를 읽지 못했다' });
        },
      );
    },
  };
}
