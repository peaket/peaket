// ops-svc → queue-svc FanQueueQueryService 클라이언트(F-06-5, SCR-066). 계정별 대기 참여 이력만 읽는다.
// 순번·위험 점수·판정 근거는 계약에 없다. 공연명은 core 판매 설정에서 붙인다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { queueV1Queue } from '@peaket/contracts/proto';
import { createGrpcClient, type GrpcLbProfile } from '@peaket/platform';
import { encodeCursor, type FanPage, type FanQueueEntry } from '../domain/fan-lookup.js';
import type { PageQuery } from '../domain/ports.js';
import type { EventTitles } from './http-event-titles.js';

const PROTO_LOAD_OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
const DEADLINE_MS = 2_000;
type Reply = Record<string, unknown>;
type Unary = (req: object, md: grpc.Metadata, opts: grpc.CallOptions, cb: (e: grpc.ServiceError | null, v?: Reply) => void) => grpc.ClientUnaryCall;

const isoOfMs = (ms: unknown): string | null => (typeof ms === 'number' && Number.isFinite(ms) ? new Date(ms).toISOString() : null);
const isoOfTimestamp = (v: unknown): string | null => {
  if (typeof v !== 'object' || v === null) return null;
  const t = v as { seconds?: unknown; nanos?: unknown };
  const s = Number(t.seconds);
  if (!Number.isFinite(s)) return null;
  const n = Number(t.nanos);
  return new Date(s * 1000 + (Number.isFinite(n) ? Math.floor(n / 1_000_000) : 0)).toISOString();
};

export interface GrpcQueueFanOptions {
  readonly address: string;
  readonly profile?: GrpcLbProfile;
  readonly internalToken?: string;
  readonly titles: EventTitles;
}

export class GrpcQueueFan {
  readonly #client: grpc.Client & Record<string, Unary>;
  readonly #titles: EventTitles;

  constructor(o: GrpcQueueFanOptions) {
    this.#titles = o.titles;
    const at = o.address.lastIndexOf(':');
    const port = Number(o.address.slice(at + 1));
    if (at <= 0 || !Number.isInteger(port) || port <= 0 || port > 65_535) throw new Error('PEAKET_QUEUE_GRPC_URL은 host:port여야 한다');
    const def = protoLoader.fromJSON(queueV1Queue as Parameters<typeof protoLoader.fromJSON>[0], PROTO_LOAD_OPTIONS);
    const Service = (grpc.loadPackageDefinition(def) as unknown as { peaket: { queue: { v1: { FanQueueQueryService: grpc.ServiceClientConstructor } } } }).peaket.queue.v1.FanQueueQueryService;
    this.#client = createGrpcClient(Service, {
      host: o.address.slice(0, at),
      port,
      profile: o.profile ?? 'service',
      dependency: 'queue-svc',
      timeoutCapMs: DEADLINE_MS,
      caller: 'ops-svc',
      ...(o.internalToken ? { internalToken: o.internalToken } : {}),
    }) as unknown as grpc.Client & Record<string, Unary>;
  }

  async page(accountIds: readonly string[], _caseId: string, q: PageQuery): Promise<FanPage<FanQueueEntry>> {
    const r = await new Promise<Reply>((resolve, reject) => {
      this.#client.ListFanQueueEntries(
        { account_ids: [...accountIds], ...(q.after !== null ? { cursor: q.after } : {}), limit: q.limit },
        new grpc.Metadata(),
        { deadline: Date.now() + DEADLINE_MS },
        (e, v) => (e ? reject(e) : resolve(v ?? {})),
      );
    });
    const raw = Array.isArray(r.entries) ? r.entries : [];
    const items = await Promise.all(
      raw.flatMap((v) => {
        const e = (v ?? {}) as Record<string, unknown>;
        if (typeof e.event_id !== 'string') return [];
        const eventId = e.event_id;
        const enteredAt = isoOfMs(e.entered_at_ms) ?? isoOfTimestamp(e.entered_at);
        if (enteredAt === null) return [];
        return [
          this.#titles.titleOf(eventId).catch(() => '').then((title) => ({
            eventId,
            title,
            status: typeof e.status === 'string' ? e.status : '',
            enteredAt,
            endedAt: isoOfTimestamp(e.ended_at),
          } satisfies FanQueueEntry)),
        ];
      }),
    );
    return { items, nextCursor: typeof r.next_cursor === 'string' && r.next_cursor !== '' ? encodeCursor(r.next_cursor) : null };
  }
}
