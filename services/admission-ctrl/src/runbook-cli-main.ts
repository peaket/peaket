// peaket-runbook 진입점 조립(IR027-01·02): 제어 갈래는 대기열 Redis를 열지 않고 실제 gRPC·감사·주소로 간다.
// RB-35 갈래만 대기열 Redis를 연다. KMS·S3 Object Lock은 실제 어댑터를 쓰고, 흉내 주소·파일 sink는 local·ci만 허용한다.
import { readFileSync, writeFileSync } from 'node:fs';
import { KMSClient } from '@aws-sdk/client-kms';
import type { S3Client } from '@aws-sdk/client-s3';
import { type Clock, systemClock } from '@peaket/platform';
import { RedisBatchStore } from './modules/batch/index.js';
import { commanderKeysFromProcess, kmsRunbookSigner, RedisRb35Store, runRunbookCli, type Rb35Store, type RunbookDeps } from './modules/rb35/index.js';
import { FileRunbookAuditSink, GrpcRunbookControlTransport, isControlFile, isControlPreset, S3RunbookAuditSink, type RunbookAuditSink, type RunbookControlService } from './modules/runbook/index.js';

/** 흉내 KMS·S3·파일 sink를 허용하는 환경(ADR-0366 결정 8). demo는 셋 다 거부한다(계획 §3.2) */
const LOCAL_ENVS = ['local', 'ci'];
/** 시뮬레이터 파라미터를 허용하는 환경도 local·ci뿐이다(계획 §3.2) */
const SIMULATOR_ENVS = ['local', 'ci'];
/** PEAKET_ENV가 없으면 운영(prod)으로 본다 */
const envNameOf = (env: Readonly<Record<string, string | undefined>>): string => env.PEAKET_ENV ?? 'prod';
const CONTROL_ADDR_ENV: Readonly<Record<RunbookControlService, string>> = {
  'purchase-svc': 'PEAKET_PURCHASE_CONTROL_GRPC_ADDRS',
  'admission-ctrl': 'PEAKET_ADMISSION_CONTROL_GRPC_ADDRS',
  'queue-svc': 'PEAKET_QUEUE_CONTROL_GRPC_ADDRS',
  'payment-svc': 'PEAKET_PAYMENT_CONTROL_GRPC_ADDRS',
};

/** 제어 갈래인가(대기열 Redis를 열기 전에 argv와 파일만으로 가른다) */
export function isControlInvocation(argv: readonly string[], env: Readonly<Record<string, string | undefined>>): boolean {
  const [sub, first] = argv;
  if (sub === 'draft') return isControlPreset(first);
  if (sub !== 'sign' && sub !== 'run') return false;
  const at = argv.indexOf('--in');
  const path = at >= 0 ? argv[at + 1] : undefined;
  if (!path) return false;
  try {
    return isControlFile({ readFile: (p: string) => readFileSync(p, 'utf8') } as never, path);
  } catch {
    return false;
  }
}

/** 서비스별 제어 gRPC 주소 목록(쉼표로 나눈 환경 값). 값이 없는 서비스는 넣지 않는다 */
function controlAddresses(env: Readonly<Record<string, string | undefined>>): Partial<Record<RunbookControlService, string[]>> {
  const out: Partial<Record<RunbookControlService, string[]>> = {};
  for (const [service, name] of Object.entries(CONTROL_ADDR_ENV) as [RunbookControlService, string][]) {
    const list = (env[name] ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (list.length > 0) out[service] = list;
  }
  return out;
}

/**
 * 제어 갈래의 감사 sink 조립(계획 §3.2 표). 파일 sink·흉내 S3 주소는 local·ci만이고,
 * prod·staging·demo·값 없음에서 그것들을 주면 시작하지 않고 던진다. 아무것도 없으면 undefined다.
 */
export function runbookAuditSinkFromEnv(
  env: Readonly<Record<string, string | undefined>>,
  o: { clock?: Clock; s3Client?: Pick<S3Client, 'send'> } = {},
): RunbookAuditSink | undefined {
  const local = LOCAL_ENVS.includes(envNameOf(env));
  const dir = env.PEAKET_RUNBOOK_AUDIT_DIR;
  if (dir) {
    if (!local) throw new Error(`PEAKET_RUNBOOK_AUDIT_DIR는 ${LOCAL_ENVS.join('·')}에서만 쓴다`);
    return new FileRunbookAuditSink(dir);
  }
  const bucket = env.PEAKET_RUNBOOK_AUDIT_BUCKET;
  if (!bucket) return undefined;
  const endpoint = env.PEAKET_RUNBOOK_AUDIT_S3_ENDPOINT;
  if (endpoint && !local) throw new Error(`PEAKET_RUNBOOK_AUDIT_S3_ENDPOINT는 ${LOCAL_ENVS.join('·')}에서만 쓴다`);
  return new S3RunbookAuditSink({ bucket, endpoint, clock: o.clock, client: o.s3Client });
}

const noStore: Rb35Store = {
  scheduleOf: async () => {
    throw new Error('제어 갈래는 RB-35 저장소를 쓰지 않는다');
  },
  state: async () => {
    throw new Error('제어 갈래는 RB-35 저장소를 쓰지 않는다');
  },
  deposit: async () => {
    throw new Error('제어 갈래는 RB-35 저장소를 쓰지 않는다');
  },
  pending: async () => {
    throw new Error('제어 갈래는 RB-35 저장소를 쓰지 않는다');
  },
  apply: async () => {
    throw new Error('제어 갈래는 RB-35 저장소를 쓰지 않는다');
  },
  reject: async () => {
    throw new Error('제어 갈래는 RB-35 저장소를 쓰지 않는다');
  },
  result: async () => {
    throw new Error('제어 갈래는 RB-35 저장소를 쓰지 않는다');
  },
};

export interface RunbookCliMainOptions {
  readonly argv: string[];
  readonly env: Readonly<Record<string, string | undefined>>;
  /** 시험만 KMS 서명을 바꾼다(실제 KMS는 미실행) */
  readonly kmsSign?: (keyId: string, message: Buffer) => Promise<Buffer>;
  readonly print?: (line: string) => void;
  readonly clock?: Clock;
}

/** argv와 환경 값으로 진입점을 조립하고 CLI 끝 코드를 돌려준다(제어 갈래는 대기열 Redis를 열지 않는다) */
export async function runRunbookCliMain(o: RunbookCliMainOptions): Promise<number> {
  const env = o.env;
  const clock = o.clock ?? systemClock;
  const print = o.print ?? ((line: string) => void process.stdout.write(`${line}\n`));
  const envName = envNameOf(env);
  const local = LOCAL_ENVS.includes(envName);
  // kmsSign을 주입해도 흉내 KMS 주소는 운영 환경에서 진입점부터 막는다(계획 §3.2)
  const kmsEndpoint = env.PEAKET_KMS_ENDPOINT;
  if (kmsEndpoint && !local) throw new Error(`PEAKET_KMS_ENDPOINT는 ${LOCAL_ENVS.join('·')}에서만 쓴다`);
  const keys = commanderKeysFromProcess(env as Record<string, string | undefined>);
  const control = isControlInvocation(o.argv, env);
  const kms =
    o.kmsSign ??
    (() => {
      const region = env.AWS_REGION ?? 'ap-northeast-2';
      const client = new KMSClient({ region, ...(kmsEndpoint ? { endpoint: kmsEndpoint } : {}), maxAttempts: 2, requestHandler: { connectionTimeout: 1_000, requestTimeout: 2_000, throwOnRequestTimeout: true } });
      return kmsRunbookSigner(client);
    })();
  const common: RunbookDeps = {
    store: noStore,
    clock,
    keys,
    readFile: (p) => readFileSync(p, 'utf8'),
    writeFile: (p, s) => writeFileSync(p, s, 'utf8'),
    print,
    kmsSign: kms,
    ...(env.PEAKET_RUNBOOK_SIGNING_KEY ? { defaultSigningKey: env.PEAKET_RUNBOOK_SIGNING_KEY } : {}),
    allowSimulator: SIMULATOR_ENVS.includes(envName),
  };
  if (control) {
    const transport = new GrpcRunbookControlTransport();
    const audit = runbookAuditSinkFromEnv(env);
    try {
      return await runRunbookCli(o.argv, {
        ...common,
        control: transport,
        ...(audit ? { audit } : {}),
        controlAddresses: controlAddresses(env),
      });
    } finally {
      transport.close();
    }
  }

  // RB-35 갈래만 대기열 Redis를 연다
  const clusterUrls = (env.PEAKET_QUEUE_REDIS_CLUSTER_URLS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const url = env.PEAKET_QUEUE_REDIS_URL;
  if (!url && clusterUrls.length === 0) throw new Error('PEAKET_QUEUE_REDIS_URL이나 PEAKET_QUEUE_REDIS_CLUSTER_URLS가 없다');
  const { createHotRedis } = await import('@peaket/platform');
  const redis = await createHotRedis(clusterUrls.length > 0 ? { clusterUrls } : { url });
  try {
    return await runRunbookCli(o.argv, { ...common, store: new RedisRb35Store(redis, new RedisBatchStore(redis)) });
  } finally {
    await redis.close();
  }
}
