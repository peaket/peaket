// 제어 gRPC ControlReceiver.ApplyControl의 시험 클라이언트(BUILD_ORDER F-02-1 OPS-300, ADR-0102·0103·0365).
// 생성물이 아니라 계약 원본 docs/api/proto/peaket/control/v1/control.proto를 그대로 읽어, 받는 쪽이 정본 계약으로 답하는지 본다.
// queue-svc·admission-ctrl·purchase-svc·ops-svc 통합 시험이 상대 경로로 함께 쓴다(admission-ctrl은 gRPC 의존이 없어 이 파일 자리의 의존을 쓴다).
import { randomInt } from 'node:crypto';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';

const PROTO_ROOT = fileURLToPath(new URL('../../../docs/api/proto', import.meta.url));
const PROTO_FILE = 'peaket/control/v1/control.proto';

/** gRPC 상태 코드(@grpc/grpc-js 상수 그대로) */
export const status = grpc.status;

export interface ApplyRequest {
  readonly commandId: string;
  readonly scope: string;
  readonly kind: string;
  /** 판 번호. 안전 정수 밖 값을 그대로 싣고 싶으면 10진 글로 준다(int64) */
  readonly version: number | string;
  readonly desiredStateJson: string;
}

export interface ApplyAck {
  readonly appliedVersion: number;
  readonly podName: string;
  readonly appliedAtMs: number;
}

export interface ControlClient {
  /** 데드라인 기본 1초(control-tower §5 '직접 제어 채널'의 1초 [가정]). 거절은 ServiceError(code·details)로 던진다 */
  apply(r: ApplyRequest, deadlineMs?: number): Promise<ApplyAck>;
  close(): void;
}

type Unary = (req: object, md: grpc.Metadata, opts: grpc.CallOptions, cb: (e: grpc.ServiceError | null, v?: Record<string, unknown>) => void) => void;

let ctor: grpc.ServiceClientConstructor | undefined;
function receiver(): grpc.ServiceClientConstructor {
  if (!ctor) {
    const def = protoLoader.loadSync(PROTO_FILE, { includeDirs: [PROTO_ROOT], keepCase: true, longs: String, enums: String, defaults: true, oneofs: true });
    const pkg = grpc.loadPackageDefinition(def) as { peaket: { control: { v1: { ControlReceiver: grpc.ServiceClientConstructor } } } };
    ctor = pkg.peaket.control.v1.ControlReceiver;
  }
  return ctor;
}

export function controlClient(address: string): ControlClient {
  const Ctor = receiver();
  const client = new Ctor(address, grpc.credentials.createInsecure());
  const call = (client as unknown as Record<string, Unary>).ApplyControl!.bind(client);
  return {
    apply: (r, deadlineMs = 1_000) =>
      new Promise<ApplyAck>((resolve, reject) => {
        call(
          { command_id: r.commandId, scope: r.scope, kind: r.kind, version: r.version, desired_state_json: r.desiredStateJson },
          new grpc.Metadata(),
          { deadline: new Date(Date.now() + deadlineMs) },
          (e, v) => {
            if (e) return reject(e);
            const at = v?.applied_at as { seconds?: string; nanos?: number } | undefined;
            resolve({
              appliedVersion: Number(v?.applied_version ?? 0),
              podName: String(v?.pod_name ?? ''),
              appliedAtMs: at ? Number(at.seconds ?? 0) * 1000 + Math.floor((at.nanos ?? 0) / 1_000_000) : 0,
            });
          },
        );
      }),
    close: () => client.close(),
  };
}

/** 서비스가 듣는 주소들. 윈도우는 같은 포트를 주소마다 따로 내주어(127.0.0.1과 0.0.0.0이 함께 듣는다) 하나만 보면 남의 서버가 대신 답한다(ADR-0725) */
const LISTEN_HOSTS = ['127.0.0.1', '0.0.0.0', '::'] as const;

/** 그 포트를 어느 주소로도 듣는 프로세스가 없는지 본다. 잠깐 빌려 보는 검사이고 예약이 아니다(닫는 순간 다른 프로세스가 잡을 수 있다) */
async function bindable(port: number): Promise<boolean> {
  for (const host of LISTEN_HOSTS) {
    const isFree = await new Promise<boolean>((resolve) => {
      const s = createServer();
      // IPv6가 꺼진 컴퓨터에는 그 주소로 듣는 프로세스도 없다
      s.once('error', (e: NodeJS.ErrnoException) => resolve(e.code === 'EADDRNOTAVAIL' || e.code === 'EAFNOSUPPORT'));
      s.listen(port, host, () => s.close(() => resolve(true)));
    });
    if (!isFree) return false;
  }
  return true;
}

/** 빈 TCP 포트 하나(통합 시험에서 서비스 시작 함수에 넘긴다). 시작 함수가 열 때까지 남이 잡지 않게 제어 포트와 같은 대역에서 고른다 */
export const freePort = (): Promise<number> => controlPortOutsideEphemeralRange();

/**
 * 제어 gRPC 포트를 OS 자동 임시 대역 **밖**(20000~29999)에서 고른다(FIXF21 ①, F-02-1/C-T50).
 * freePort()가 돌려준 포트는 start()가 제어 서버를 열 때까지 아무도 소유하지 않는다. 그 창에 같은 스위트의 다른 워커의 freePort(),
 * Docker의 동적 포트 매핑(-p 127.0.0.1::6379), 수많은 나가는 연결이 모두 OS 임시 대역에서 포트를 받아 잡을 수 있고,
 * admission-ctrl은 앱·관리·Redis·Nest·Kafka를 지나 제어 gRPC를 **마지막에** 열어 그 창이 길다(CI 48524954955의 EADDRINUSE).
 * 20000~29999는 리눅스 자동 대역(32768~60999)·윈도우·macOS 자동 대역(49152~65535) 밖이라 그 경쟁자들이 자동으로 받지 않는다.
 * 검사와 실제 바인딩 사이의 작은 창은 남는다. **예약이라고 주장하지 않는다.**
 */
export async function controlPortOutsideEphemeralRange(): Promise<number> {
  for (let i = 0; i < 20; i++) {
    const port = randomInt(20_000, 30_000);
    if (await bindable(port)) return port;
  }
  throw new Error('제어 gRPC 포트를 고르지 못했다(20000~29999에서 20회 시도, FIXF21 ①)');
}

/**
 * 조건이 참이 될 때까지 interval마다 다시 본다(beforeAll처럼 expect.poll을 못 쓰는 자리용). 시간 안에 안 되면 마지막 값과 함께 던진다
 * @returns 참이 된 때의 값
 */
export async function until<T>(probe: () => Promise<T>, ok: (v: T) => boolean, what: string, o: { timeoutMs?: number; intervalMs?: number } = {}): Promise<T> {
  const deadline = Date.now() + (o.timeoutMs ?? 30_000);
  let last: T | undefined;
  for (;;) {
    last = await probe();
    if (ok(last)) return last;
    if (Date.now() > deadline) throw new Error(`${what}이(가) 시간 안에 되지 않았다(마지막 값 ${JSON.stringify(last)})`);
    await new Promise((r) => setTimeout(r, o.intervalMs ?? 200));
  }
}
