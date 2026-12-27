// identity-svc ScannerSessionCheckService.CheckScannerSession 클라이언트(BUILD_ORDER GAT-170, offline-gate §6.2).
// 스캐너 경로 가드가 스태프 세션·배정·회차 유효를 요청마다 묻고 5초 캐시한다(ScannerAuthState).
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { identityV1Identity } from '@peaket/contracts/proto';
import { createGrpcClient, type GrpcLbProfile } from '@peaket/platform';
import type { ScannerSessionAnswer, ScannerSessionCheck, ScannerStaffRole } from '@peaket/platform';
import type { ScannerSessionTerminator } from '../domain/ports.js';

const DEADLINE_CAP_MS = 1_000;
const PROTO_LOAD_OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };

type Unary = (req: object, md: grpc.Metadata, opts: grpc.CallOptions, cb: (e: grpc.ServiceError | null, v?: Record<string, unknown>) => void) => grpc.ClientUnaryCall;

const roleOf = (v: unknown): ScannerStaffRole | undefined => {
  if (v === 'STAFF_ROLE_GATE_STAFF') return 'gate_staff';
  if (v === 'STAFF_ROLE_GATE_LEAD') return 'gate_lead';
  return undefined;
};

const nonEmptyText = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
const positiveMs = (v: unknown): number | undefined => (typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : undefined);

/** proto 기본값(빈 글·0)은 '없음'이다. 없는 칸은 답에 싣지 않는다 */
function answerOf(v: Record<string, unknown> | undefined): ScannerSessionAnswer {
  const role = roleOf(v?.role);
  const eventId = nonEmptyText(v?.event_id);
  const assignmentId = nonEmptyText(v?.assignment_id);
  const validFromMs = positiveMs(v?.valid_from_ms);
  const validUntilMs = positiveMs(v?.valid_until_ms);
  const proxy = typeof v?.proxy === 'boolean' ? v.proxy : undefined;
  const accountId = nonEmptyText(v?.account_id);
  return {
    valid: v?.valid === true,
    ...(role ? { role } : {}),
    ...(eventId ? { eventId } : {}),
    ...(assignmentId ? { assignmentId } : {}),
    ...(validFromMs !== undefined ? { validFromMs } : {}),
    ...(validUntilMs !== undefined ? { validUntilMs } : {}),
    ...(proxy !== undefined ? { proxy } : {}),
    ...(accountId ? { accountId } : {}),
  };
}

export class GrpcScannerSessionCheck implements ScannerSessionCheck, ScannerSessionTerminator {
  readonly #client: grpc.Client & { CheckScannerSession: Unary; TerminateScannerSessions: Unary };

  constructor(address: string, profile: GrpcLbProfile = 'service') {
    const def = protoLoader.fromJSON(identityV1Identity as Parameters<typeof protoLoader.fromJSON>[0], PROTO_LOAD_OPTIONS);
    const pkg = (grpc.loadPackageDefinition(def) as unknown as { peaket: { identity: { v1: Record<string, unknown> } } }).peaket.identity.v1;
    const at = address.lastIndexOf(':');
    const port = Number(address.slice(at + 1));
    if (at <= 0 || !Number.isInteger(port) || port <= 0) throw new Error(`PEAKET_IDENTITY_GRPC_URL이 host:port여야 한다: ${address}`);
    this.#client = createGrpcClient(pkg.ScannerSessionCheckService as grpc.ServiceClientConstructor, {
      host: address.slice(0, at),
      port,
      profile,
      dependency: 'identity-svc',
      timeoutCapMs: DEADLINE_CAP_MS,
    }) as unknown as grpc.Client & { CheckScannerSession: Unary; TerminateScannerSessions: Unary };
  }

  /** 기한은 가드가 준 시간(1초 [가정]와 남은 처리 시간 가운데 짧은 쪽, offline-gate §6.2)이고, 없으면 1초다 */
  check(q: { scannerSessionId: string; deviceId: string }, opts?: { timeoutMs: number; signal: AbortSignal }): Promise<ScannerSessionAnswer> {
    return new Promise((res, rej) => {
      const call = this.#client.CheckScannerSession(
        { scanner_session_id: q.scannerSessionId, device_id: q.deviceId },
        new grpc.Metadata(),
        { deadline: Date.now() + Math.min(DEADLINE_CAP_MS, opts?.timeoutMs ?? DEADLINE_CAP_MS) },
        (e, v) => {
          if (e) return rej(e);
          res(answerOf(v));
        },
      );
      opts?.signal.addEventListener('abort', () => call.cancel(), { once: true });
    });
  }

  terminateByDevice(i: { deviceId: string; reason: 'DEVICE_REVOKED'; atMs: number }): Promise<number> {
    return new Promise((res, rej) => {
      this.#client.TerminateScannerSessions(
        { device_id: i.deviceId, reason: i.reason, terminated_at_ms: i.atMs },
        new grpc.Metadata(),
        { deadline: Date.now() + DEADLINE_CAP_MS },
        (e, v) => {
          if (e) return rej(e);
          res(typeof v?.terminated === 'number' ? v.terminated : 0);
        },
      );
    });
  }

  close(): void {
    this.#client.close();
  }
}
