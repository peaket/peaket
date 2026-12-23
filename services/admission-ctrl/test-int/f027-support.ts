// F-02-7-local 시험 보조: moto 5.2.5(KMS·S3)와 S3 앞 HTTP 중계, moto 운영자 키 목록, 감사 객체 읽기.
// 정본: docs/features/control-tower.md §5·§7·§14 C-T13·C-T28, docs/review/plans/F-02-7-local.md §3·§5.
// 진짜: moto KMS·S3, Valkey, 받는 쪽 start(). 가짜: S3 앞 중계(바이트 그대로 넘김)와 주입한 clock뿐이다.
import { execFileSync } from 'node:child_process';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { type AddressInfo, connect, type Socket } from 'node:net';
import { CreateKeyCommand, GetPublicKeyCommand, type KMSClient } from '@aws-sdk/client-kms';
import type { Clock } from '@peaket/platform';

export const MOTO_IMAGE = 'motoserver/moto:5.2.5';
export const AWS_REGION = 'ap-northeast-2';
export const AWS_CREDENTIALS = { accessKeyId: 'test', secretAccessKey: 'test' } as const;
/** moto S3는 서명을 확인하지 않지만 Authorization 머리가 없으면 GET을 403으로 막는다. 모양만 맞춘 값을 쓴다. */
const UNSIGNED_AUTH = 'AWS4-HMAC-SHA256 Credential=test/20261209/ap-northeast-2/s3/aws4_request, SignedHeaders=host, Signature=deadbeef';

const docker = (args: string[]): string => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 300_000 }).trim();

export interface MotoServer {
  readonly endpoint: string;
  stop(): void;
}

/** moto 하나(5000/tcp). KMS와 S3를 같은 서버에 둔다(deploy/local/aws.yaml과 같은 이미지). */
export async function startMoto(): Promise<MotoServer> {
  const id = docker(['run', '-d', '--rm', '-p', '127.0.0.1::5000', MOTO_IMAGE]);
  const mapped = docker(['port', id, '5000/tcp']).split('\n')[0]!;
  const endpoint = `http://127.0.0.1:${mapped.slice(mapped.lastIndexOf(':') + 1)}`;
  const stop = (): void => {
    try {
      docker(['rm', '-f', '-v', id]);
    } catch {
      // 이미 멈췄다
    }
  };
  try {
    await until(
      async () => {
        try {
          await fetch(endpoint);
          return true;
        } catch {
          return false;
        }
      },
      (v) => v,
      'moto 문이 열리기',
      { timeoutMs: 60_000 },
    );
  } catch (e) {
    stop();
    throw e;
  }
  return { endpoint, stop };
}

export type OperatorRole = 'commander' | 'operator';

export interface OperatorKey {
  readonly id: string;
  readonly role: OperatorRole;
  readonly arn: string;
  /** KMS GetPublicKey가 돌려준 SPKI DER base64(정본 runbook-keys 형식) */
  readonly publicKeyB64: string;
}

export interface RunbookKeySet {
  readonly commanderA: OperatorKey;
  readonly commanderB: OperatorKey;
  readonly operator: OperatorKey;
  /** 목록 밖 키. --key로 서명하면 bad-signature를 만든다 */
  readonly stray: OperatorKey;
  /** DisableKey로 KMS 실패를 만드는 목록 밖 키 */
  readonly disabled: OperatorKey;
  readonly listJson: string;
}

const keyOf = (id: string, role: OperatorRole, arn: string, publicKeyB64: string): OperatorKey => ({ id, role, arn, publicKeyB64 });

/** moto에 ECC_NIST_P256/SIGN_VERIFY 키 넷과 목록 밖 키 둘을 만든다. 공개키는 SPKI DER base64다. */
export async function createRunbookKeys(kms: KMSClient): Promise<RunbookKeySet> {
  const create = async (description: string): Promise<OperatorKey> => {
    const arn = (await kms.send(new CreateKeyCommand({ KeySpec: 'ECC_NIST_P256', KeyUsage: 'SIGN_VERIFY', Description: description }))).KeyMetadata!.Arn!;
    const publicKey = (await kms.send(new GetPublicKeyCommand({ KeyId: arn }))).PublicKey!;
    return keyOf(description, 'commander', arn, Buffer.from(publicKey).toString('base64'));
  };
  const commanderA = await create('op-key-ca');
  const commanderB = await create('op-key-cb');
  const operatorBase = await create('op-key-op');
  const operator: OperatorKey = { ...operatorBase, role: 'operator' };
  const stray = await create('op-key-stray');
  const disabled = await create('op-key-dead');
  return { commanderA, commanderB, operator, stray, disabled, listJson: keyListJson([commanderA, commanderB, operator]) };
}

/** PEAKET_RUNBOOK_COMMANDER_KEYS 값. id = operatorId = op-key-…(ADR-0149 결정 5). */
export function keyListJson(keys: readonly OperatorKey[]): string {
  return JSON.stringify(keys.map((k) => ({ id: k.id, operatorId: k.id, role: k.role, publicKey: k.publicKeyB64, kmsKeyArn: k.arn })));
}

/** Object Lock을 켠 버킷(moto는 CreateBucket 헤더만 본다) */
export async function createAuditBucket(endpoint: string, bucket: string): Promise<void> {
  const r = await fetch(`${endpoint}/${bucket}`, { method: 'PUT', headers: { 'x-amz-bucket-object-lock-enabled': 'true' } });
  if (r.status !== 200) throw new Error(`버킷을 만들지 못했다: ${bucket} (${r.status} ${await r.text()})`);
}

export interface S3Object {
  readonly status: number;
  readonly body: string;
  readonly headers: Headers;
}

/** 시험 쪽에서 moto S3 객체를 직접 읽는다(서명 확인은 하지 않는다). */
export async function getS3Object(endpoint: string, bucket: string, key: string): Promise<S3Object> {
  const path = key.split('/').map(encodeURIComponent).join('/');
  const r = await fetch(`${endpoint}/${bucket}/${path}`, { headers: { authorization: UNSIGNED_AUTH } });
  return { status: r.status, body: await r.text(), headers: r.headers };
}

/** 404면 undefined, 그 밖의 오류는 던진다. JSON이 깨져도 던진다. */
export async function readS3Json<T>(endpoint: string, bucket: string, key: string): Promise<T | undefined> {
  const r = await getS3Object(endpoint, bucket, key);
  if (r.status === 404) return undefined;
  if (r.status !== 200) throw new Error(`S3 GET ${bucket}/${key}가 ${r.status}다: ${r.body}`);
  return JSON.parse(r.body) as T;
}

export interface RelayRequest {
  readonly method: string;
  readonly path: string;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  readonly body: Buffer;
  readonly atMs: number;
}

/** 중계가 이 요청을 어떻게 다룰지. undefined면 moto로 그대로 넘긴다. */
export type RelayRule = (r: RelayRequest) => { readonly status: number } | 'hang' | undefined;

export interface S3Relay {
  readonly url: string;
  readonly requests: RelayRequest[];
  setRule(rule: RelayRule | undefined): void;
  close(): Promise<void>;
}

/** S3 앞 HTTP 중계. 머리·본문을 기록하고, 시험이 정한 요청만 503·500·무응답으로 바꾼다. */
export async function startS3Relay(target: string): Promise<S3Relay> {
  const sockets = new Set<Socket>();
  const requests: RelayRequest[] = [];
  let rule: RelayRule | undefined;
  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    void (async () => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const item: RelayRequest = { method: req.method ?? 'GET', path: req.url ?? '/', headers: req.headers, body: Buffer.concat(chunks), atMs: Date.now() };
      requests.push(item);
      const verdict = rule?.(item);
      if (verdict === 'hang') return;
      if (verdict) {
        res.writeHead(verdict.status, { 'content-type': 'application/xml' });
        res.end(`<Error><Code>Injected</Code><Message>injected ${verdict.status}</Message></Error>`);
        return;
      }
      const headers: Record<string, string> = {};
      for (const [name, value] of Object.entries(req.headers)) {
        if (value === undefined || name === 'host' || name === 'content-length' || name === 'connection') continue;
        headers[name] = Array.isArray(value) ? value.join(', ') : value;
      }
      const forwarded = await fetch(`${target}${item.path}`, {
        method: item.method,
        headers,
        ...(item.method === 'GET' || item.method === 'HEAD' ? {} : { body: item.body }),
      });
      const body = Buffer.from(await forwarded.arrayBuffer());
      // 체크섬·보존 잠금(x-amz-*)도 그대로 넘긴다(ops-svc의 앵커 편입이 읽는다)
      const amz = [...forwarded.headers].filter(([name]) => name.startsWith('x-amz-'));
      res.writeHead(forwarded.status, { 'content-type': forwarded.headers.get('content-type') ?? 'application/xml', ...Object.fromEntries(amz) });
      res.end(body);
    })().catch((err: unknown) => {
      res.writeHead(500, { 'content-type': 'application/xml' });
      res.end(`<Error><Code>RelayError</Code><Message>${err instanceof Error ? err.message : 'relay-failed'}</Message></Error>`);
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  server.on('connection', (s) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
  });
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    setRule: (next) => {
      rule = next;
    },
    close: async () => {
      for (const s of sockets) s.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

/** 달력 해 더하기(UTC). 2024-02-29 + 7년 = 2031-03-01(7×365일과 갈린다). */
export function calendarYearsLater(ms: number, years: number): number {
  const d = new Date(ms);
  d.setUTCFullYear(d.getUTCFullYear() + years);
  return d.getTime();
}

export function fixedClock(ms: number): Clock {
  return { now: () => ms, monotonicMs: () => 0 };
}

/** 조건이 참이 될 때까지 다시 본다(고정 대기 대신 조건으로 기다린다). */
export async function until<T>(probe: () => Promise<T>, ok: (v: T) => boolean, what: string, o: { timeoutMs?: number; intervalMs?: number } = {}): Promise<T> {
  const deadline = Date.now() + (o.timeoutMs ?? 30_000);
  for (;;) {
    const v = await probe();
    if (ok(v)) return v;
    if (Date.now() > deadline) throw new Error(`${what}이(가) 시간 안에 되지 않았다(마지막 값 ${JSON.stringify(v)})`);
    await new Promise((r) => setTimeout(r, o.intervalMs ?? 200));
  }
}

/** 포트가 연결을 받을 때까지 기다린다(서비스를 같은 포트로 다시 띄운 뒤 쓴다). */
export async function waitPort(port: number, host = '127.0.0.1'): Promise<void> {
  await until(
    () =>
      new Promise<boolean>((resolve) => {
        const s = connect({ host, port });
        s.once('connect', () => {
          s.destroy();
          resolve(true);
        });
        s.once('error', () => {
          s.destroy();
          resolve(false);
        });
      }),
    (v) => v,
    `포트 ${host}:${port}가 열리기`,
  );
}
