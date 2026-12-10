// F-02-7-local(A, OPS-310) S3 감사 sink 단위 시험. 기록하는 가짜 send만 쓰고, 짝은 moto S3 통합
// (services/admission-ctrl/test-int/f027-runbook-kms-anchor.int.test.ts)이 본다.
// 정본: docs/features/control-tower.md:206·:210, docs/security/asvs/control-tower.md:263(16.5.2),
// docs/review/plans/F-02-7-local.md §3.1~§3.3·§5.3, ADR-0053 결정 11·ADR-0341 결정 5(달력 7년),
// ADR-0366 결정 8(흉내 주소는 local·ci만), ADR-0149 결정 5(키 ID 이름).
// 단언 값: 버킷 이름·키 경로·보존 7년·SHA-256·Object Lock 컴플라이언스는 계획 §3.1, 환경 표는 §3.2, 재전송은 §3.3.
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { S3Client } from '@aws-sdk/client-s3';
import type { Clock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { runControlCli, type ControlCliDeps, FileRunbookAuditSink, type RunbookAuditIntent, type RunbookAuditResult, type RunbookAuditSink } from '../src/modules/runbook/index.js';
import { RUNBOOK_AUDIT_PREFIX, runbookAuditObjectKey, S3RunbookAuditSink } from '../src/modules/runbook/adapters/s3-audit-sink.js';
import { runbookAuditSinkFromEnv, runRunbookCliMain } from '../src/runbook-cli-main.js';

const COMMAND = '0193a000-0000-7000-9000-00000000d001';
const NOW = Date.parse('2024-02-29T12:00:00.000Z');
const RETAINED = Date.parse('2031-03-01T12:00:00.000Z');
const BUCKET = 'peaket-runbook-audit';
const REASON = '결제사 장애로 판매를 멈춘다';
const UUID = (n: number): string => `0193a000-0000-7000-9000-00000000e${String(n).padStart(3, '0')}`;

const clock: Clock = { now: () => NOW, monotonicMs: () => 0 };
const fixedClock = (now: number): Clock => ({ now: () => now, monotonicMs: () => 0 });

const intentOf = (commandId = COMMAND): RunbookAuditIntent => ({
  v: 1,
  type: 'intent',
  commandId,
  services: ['admission-ctrl', 'purchase-svc'],
  canonicalBundle: Buffer.from('{"commandId":"x"}').toString('base64'),
  signatures: [{ keyId: 'op-key-ca', signature: 'c2lnbmF0dXJl' }],
  issuedAt: NOW,
  expiresAt: NOW + 5 * 60_000,
  writtenAtMs: NOW,
});
const resultOf = (commandId = COMMAND, outcome: RunbookAuditResult['outcome'] = 'APPLIED'): RunbookAuditResult => ({
  v: 1,
  type: 'result',
  commandId,
  outcome,
  applied: [{ service: 'admission-ctrl', address: '127.0.0.1:50061', podName: 'admission-1', appliedVersion: NOW, appliedAtMs: NOW }],
  failed: [],
  postReviewRequired: false,
  finishedAtMs: NOW + 1_000,
});

interface FakeCall {
  name: string;
  input: Record<string, unknown>;
}
interface FakeBody {
  transformToString(): Promise<string>;
  transformToByteArray(): Promise<Uint8Array>;
}
type FakeCommand = { constructor: { name: string }; input: Record<string, unknown> };

/**
 * SDK S3 send를 대신하는 기록기. 진짜 send의 오버로드를 그대로 맞추기 어려워 반환 자리만 좁게 단언한다.
 * 타입 탈출 없이 호출 기록을 시험이 정확한 값으로 본다.
 */
function recordingClient(handler: (call: FakeCall) => unknown): { calls: FakeCall[]; client: Pick<S3Client, 'send'> } {
  const calls: FakeCall[] = [];
  const send = async (command: FakeCommand): Promise<unknown> => {
    const call: FakeCall = { name: command.constructor.name, input: command.input };
    calls.push(call);
    return handler(call);
  };
  return { calls, client: { send: send as S3Client['send'] } };
}

function s3Error(name: string, status: number): Error {
  const e = new Error(name);
  e.name = name;
  Object.assign(e, { $metadata: { httpStatusCode: status } });
  return e;
}

const jsonBody = (text: string, status = 200): FakeBody & { $metadata: { httpStatusCode: number } } => ({
  transformToString: async () => text,
  transformToByteArray: async () => Buffer.from(text),
  $metadata: { httpStatusCode: status },
});

describe('F-02-7-local S3 Object Lock 감사 sink', () => {
  test('F027L-03 ① PutObject는 컴플라이언스·달력 7년·SHA-256·본문 그대로다', async () => {
    const { calls, client } = recordingClient(() => ({}));
    const sink = new S3RunbookAuditSink({ bucket: BUCKET, client, clock });
    const intent = intentOf();
    await sink.writeIntent(intent);

    expect(RUNBOOK_AUDIT_PREFIX).toBe('runbook/v1/');
    expect(runbookAuditObjectKey(COMMAND, 'intent')).toBe(`runbook/v1/${COMMAND}/intent.json`);
    expect(runbookAuditObjectKey(COMMAND, 'result')).toBe(`runbook/v1/${COMMAND}/result.json`);

    expect(calls).toHaveLength(1);
    expect(calls[0]!.name).toContain('PutObject');
    const input = calls[0]!.input;
    expect(Object.keys(input).sort()).toEqual(['Body', 'Bucket', 'ChecksumAlgorithm', 'ContentType', 'Key', 'ObjectLockMode', 'ObjectLockRetainUntilDate']);
    expect(input).toMatchObject({
      Bucket: BUCKET,
      Key: `runbook/v1/${COMMAND}/intent.json`,
      ContentType: 'application/json',
      ChecksumAlgorithm: 'SHA256',
      ObjectLockMode: 'COMPLIANCE',
    });
    expect(input.ObjectLockRetainUntilDate).toBeInstanceOf(Date);
    // 2024-02-29 + 7년 = 2031-03-01. 7×365일(2031-02-28)·7×366일·1년·90일과 갈린다
    expect((input.ObjectLockRetainUntilDate as Date).getTime()).toBe(RETAINED);
    expect(String(input.Body)).toBe(JSON.stringify(intent));

    await sink.writeResult(resultOf());
    expect(calls).toHaveLength(2);
    const put = calls[1]!.input;
    expect(put.Key).toBe(`runbook/v1/${COMMAND}/result.json`);
    expect(Object.keys(put).sort()).toEqual(['Body', 'Bucket', 'ChecksumAlgorithm', 'ContentType', 'Key', 'ObjectLockMode', 'ObjectLockRetainUntilDate']);
    expect(String(put.Body)).toBe(JSON.stringify(resultOf()));
  });

  test('F027L-03 ② readResult는 NoSuchKey·404만 null이고 나머지 오류·깨진 JSON은 던진다', async () => {
    const missing = recordingClient(() => {
      throw s3Error('NoSuchKey', 404);
    });
    await expect(new S3RunbookAuditSink({ bucket: BUCKET, client: missing.client, clock }).readResult(COMMAND)).resolves.toBeNull();

    const notFound = recordingClient(() => {
      throw s3Error('NotFound', 404);
    });
    await expect(new S3RunbookAuditSink({ bucket: BUCKET, client: notFound.client, clock }).readResult(COMMAND)).resolves.toBeNull();

    for (const error of [s3Error('AccessDenied', 403), s3Error('InternalError', 500), s3Error('TimeoutError', 0)]) {
      const failing = recordingClient(() => {
        throw error;
      });
      await expect(new S3RunbookAuditSink({ bucket: BUCKET, client: failing.client, clock }).readResult(COMMAND), error.name).rejects.toThrow(error.name);
    }

    const broken = recordingClient(() => ({ Body: jsonBody('{') }));
    await expect(new S3RunbookAuditSink({ bucket: BUCKET, client: broken.client, clock }).readResult(COMMAND)).rejects.toThrow();
    expect(broken.calls[0]!.name).toContain('GetObject');

    const found = recordingClient(() => ({ Body: jsonBody(JSON.stringify(resultOf())) }));
    await expect(new S3RunbookAuditSink({ bucket: BUCKET, client: found.client, clock }).readResult(COMMAND)).resolves.toEqual(resultOf());
  });

  test('F027L-03 ③ 경로 꼴 commandId는 쓰기·읽기 전에 던지고 send를 부르지 않는다', async () => {
    for (const id of ['../x', 'a/b', '']) {
      const { calls, client } = recordingClient(() => ({}));
      const sink = new S3RunbookAuditSink({ bucket: BUCKET, client, clock });
      await expect(sink.writeIntent(intentOf(id)), id).rejects.toThrow();
      await expect(sink.writeResult({ ...resultOf(), commandId: id }), id).rejects.toThrow();
      await expect(sink.readResult(id), id).rejects.toThrow();
      expect(calls, id).toHaveLength(0);
    }
    const { calls, client } = recordingClient(() => ({}));
    await new S3RunbookAuditSink({ bucket: BUCKET, client, clock }).writeIntent(intentOf(COMMAND));
    expect(calls).toHaveLength(1);
  });

  test('F027L-04 환경별 sink와 흉내 주소·SIMULATOR 허용 목록이 계획 §3.2 표와 같다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'peaket-f027-sink-'));
    try {
      // 파일 sink: local·ci만, AUDIT_DIR이 있으면 버킷보다 먼저다
      for (const env of ['local', 'ci']) {
        const sink = runbookAuditSinkFromEnv({ PEAKET_ENV: env, PEAKET_RUNBOOK_AUDIT_DIR: dir, PEAKET_RUNBOOK_AUDIT_BUCKET: BUCKET });
        expect(sink, env).toBeInstanceOf(FileRunbookAuditSink);
      }
      expect(runbookAuditSinkFromEnv({ PEAKET_ENV: 'local', PEAKET_RUNBOOK_AUDIT_DIR: dir, PEAKET_RUNBOOK_AUDIT_BUCKET: BUCKET })).toBeInstanceOf(FileRunbookAuditSink);

      // S3 sink: local·ci는 흉내 주소를 받고, prod·staging·demo·값 없음은 주소가 있으면 던진다
      for (const env of ['prod', 'staging', 'demo', undefined]) {
        const envs = env === undefined ? {} : { PEAKET_ENV: env };
        expect(() => runbookAuditSinkFromEnv({ ...envs, PEAKET_RUNBOOK_AUDIT_DIR: dir }), `${env} dir`).toThrow();
        expect(() => runbookAuditSinkFromEnv({ ...envs, PEAKET_RUNBOOK_AUDIT_DIR: dir, PEAKET_RUNBOOK_AUDIT_BUCKET: BUCKET }), `${env} dir+bucket`).toThrow();
        expect(() => runbookAuditSinkFromEnv({ ...envs, PEAKET_RUNBOOK_AUDIT_BUCKET: BUCKET, PEAKET_RUNBOOK_AUDIT_S3_ENDPOINT: 'http://127.0.0.1:1' }), `${env} endpoint`).toThrow();
        const fake = recordingClient(() => ({}));
        const sink = runbookAuditSinkFromEnv({ ...envs, PEAKET_RUNBOOK_AUDIT_BUCKET: BUCKET }, { clock, s3Client: fake.client });
        expect(sink, `${env} s3`).toBeInstanceOf(S3RunbookAuditSink);
        await sink!.writeIntent(intentOf());
        expect(fake.calls[0]!.input.Bucket).toBe(BUCKET);
      }
      for (const env of ['local', 'ci']) {
        const fake = recordingClient(() => ({}));
        const sink = runbookAuditSinkFromEnv({ PEAKET_ENV: env, PEAKET_RUNBOOK_AUDIT_BUCKET: BUCKET, PEAKET_RUNBOOK_AUDIT_S3_ENDPOINT: 'http://127.0.0.1:1' }, { clock, s3Client: fake.client });
        expect(sink, env).toBeInstanceOf(S3RunbookAuditSink);
        // 흉내 S3 주소가 없어도 local·ci의 버킷은 S3 sink다(§3.2 표 둘째 줄)
        const bare = recordingClient(() => ({}));
        const noEndpoint = runbookAuditSinkFromEnv({ PEAKET_ENV: env, PEAKET_RUNBOOK_AUDIT_BUCKET: BUCKET }, { clock, s3Client: bare.client });
        expect(noEndpoint, `${env} no endpoint`).toBeInstanceOf(S3RunbookAuditSink);
        await noEndpoint!.writeIntent(intentOf());
        expect(bare.calls[0]!.input.Bucket, `${env} no endpoint bucket`).toBe(BUCKET);
      }
      for (const envs of [{ PEAKET_ENV: 'local' }, { PEAKET_ENV: 'prod' }, {}]) {
        expect(runbookAuditSinkFromEnv(envs)).toBeUndefined();
      }

      // KMS 흉내 주소도 local·ci만이다
      const keyPairs = [generateKeyPairSync('ec', { namedCurve: 'prime256v1' }), generateKeyPairSync('ec', { namedCurve: 'prime256v1' })];
      const pub = (pair: ReturnType<typeof generateKeyPairSync>): string => pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
      const commanderKeys = JSON.stringify([
        { id: 'op-key-ca', operatorId: 'op-key-ca', role: 'commander', publicKey: pub(keyPairs[0]!), kmsKeyArn: 'arn:aws:kms:ap-northeast-2:000000000000:key/op-key-ca' },
        { id: 'op-key-cb', operatorId: 'op-key-cb', role: 'commander', publicKey: pub(keyPairs[1]!), kmsKeyArn: 'arn:aws:kms:ap-northeast-2:000000000000:key/op-key-cb' },
      ]);
      for (const env of ['prod', 'staging', 'demo', undefined]) {
        const envs = env === undefined ? {} : { PEAKET_ENV: env };
        await expect(
          runRunbookCliMain({
            argv: ['draft', 'sale-pause', '--event', UUID(1), '--reason', REASON, '--command-id', UUID(2), '--out', join(dir, 'b.json')],
            env: { ...envs, PEAKET_RUNBOOK_COMMANDER_KEYS: commanderKeys, PEAKET_KMS_ENDPOINT: 'http://127.0.0.1:1' },
          }),
          `${env} kms endpoint`,
        ).rejects.toThrow();
      }
      const local = await runRunbookCliMain({
        argv: ['draft', 'sale-pause', '--event', UUID(1), '--reason', REASON, '--command-id', UUID(3), '--out', join(dir, 'local.json')],
        env: { PEAKET_ENV: 'ci', PEAKET_RUNBOOK_COMMANDER_KEYS: commanderKeys, PEAKET_KMS_ENDPOINT: 'http://127.0.0.1:1' },
      });
      expect(local).toBe(0);

      // demo의 SIMULATOR는 프리셋 오류 2이고 파일을 만들지 않는다
      const simulatorOut = join(dir, 'simulator.json');
      const simulator = await runRunbookCliMain({
        argv: ['draft', 'entry-pause-release', '--scope', 'platform', '--param', 'pg=SIMULATOR', '--param', `actor=${UUID(4)}`, '--reason', REASON, '--command-id', UUID(5), '--out', simulatorOut],
        env: { PEAKET_ENV: 'demo' },
      });
      expect(simulator).toBe(2);
      expect(() => readFileSync(simulatorOut)).toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('F027L-05 PARTIAL·FAILED는 실패 주소에만 다시 보내고 replayed는 적용으로, conflict는 거부다', async () => {
    const partial = harness({
      existing: {
        ...resultOf(COMMAND, 'PARTIAL'),
        applied: [{ service: 'admission-ctrl', address: 'admission-ctrl:50061', podName: 'old-pod', appliedVersion: NOW - 1_000, appliedAtMs: NOW - 1_000 }],
        failed: [{ service: 'queue-svc', address: 'queue-svc:50061', reason: 'unavailable:connection refused' }],
      },
    });
    expect(await draft(partial, 'sale-pause')).toBe(0);
    expect(await signAs(partial, 'op-key-ca')).toBe(0);
    expect(await run(partial)).toBe(0);
    expect(partial.sent.map((s) => s.address)).toEqual(['queue-svc:50061']);
    const merged = lastResult(partial);
    expect(merged).toMatchObject({ outcome: 'APPLIED', failed: [] });
    expect(merged.applied.map((a) => a.service).sort()).toEqual(['admission-ctrl', 'queue-svc']);
    // 앞 결과의 admission-ctrl 적용값(podName·appliedVersion·appliedAtMs)은 새 값으로 바뀌지 않는다
    expect(merged.applied.filter((a) => a.service === 'admission-ctrl')).toEqual([
      { service: 'admission-ctrl', address: 'admission-ctrl:50061', podName: 'old-pod', appliedVersion: NOW - 1_000, appliedAtMs: NOW - 1_000 },
    ]);
    expect(merged.applied.find((a) => a.service === 'queue-svc')).toMatchObject({ address: 'queue-svc:50061', appliedVersion: NOW, podName: 'queue-svc:50061-pod' });

    // replayed(6)는 '이미 적용됨'이다: applied에 replayed: true로 싣고 APPLIED·0
    const replayed = harness({
      existing: { ...resultOf(COMMAND, 'PARTIAL'), applied: [], failed: [{ service: 'queue-svc', address: 'queue-svc:50061', reason: 'send-failed' }] },
      send: (address) => (address === 'queue-svc:50061' ? Object.assign(new Error('replayed'), { code: 6 }) : undefined),
    });
    expect(await draft(replayed, 'sale-pause')).toBe(0);
    expect(await signAs(replayed, 'op-key-ca')).toBe(0);
    expect(await run(replayed)).toBe(0);
    const replayResult = lastResult(replayed);
    expect(replayResult).toMatchObject({ outcome: 'APPLIED', failed: [] });
    expect(replayResult.applied).toEqual([{ service: 'queue-svc', address: 'queue-svc:50061', podName: '', appliedVersion: NOW, appliedAtMs: 0, replayed: true }]);

    const conflict = harness({
      existing: { ...resultOf(COMMAND, 'PARTIAL'), applied: [], failed: [{ service: 'queue-svc', address: 'queue-svc:50061', reason: 'send-failed' }] },
      send: () => Object.assign(new Error('conflict'), { code: 6 }),
    });
    expect(await draft(conflict, 'sale-pause')).toBe(0);
    expect(await signAs(conflict, 'op-key-ca')).toBe(0);
    expect(await run(conflict)).toBe(5);
    expect(lastResult(conflict)).toMatchObject({ outcome: 'REJECTED', failed: [{ service: 'queue-svc', address: 'queue-svc:50061', reason: 'conflict' }] });

    // APPLIED·REJECTED는 보내지 않는다(회귀)
    for (const [outcome, code] of [['APPLIED', 0], ['REJECTED', 5]] as const) {
      const h = harness({ existing: resultOf(COMMAND, outcome) });
      expect(await draft(h, 'sale-pause')).toBe(0);
      expect(await signAs(h, 'op-key-ca')).toBe(0);
      expect(await run(h), outcome).toBe(code);
      expect(h.sent, outcome).toHaveLength(0);
    }

    // 만료는 보내지 않고 3, 빈 failed의 PARTIAL·FAILED는 6
    const expired = harness({ existing: { ...resultOf(COMMAND, 'PARTIAL'), failed: [{ service: 'queue-svc', address: 'queue-svc:50061', reason: 'send-failed' }] } });
    expect(await draft(expired, 'sale-pause')).toBe(0);
    expect(await signAs(expired, 'op-key-ca')).toBe(0);
    expect(await runControlCli(['run', '--in', 'bundle.json'], { ...expired.deps, clock: fixedClock(NOW + 5 * 60_000 + 1_000) })).toBe(3);
    expect(expired.sent).toHaveLength(0);
    expect(expired.lines.join('\n')).toContain('expired');
    expect(expired.lines.join('\n')).toContain('새 명령 ID');

    const emptyPartial = harness({ existing: { ...resultOf(COMMAND, 'PARTIAL'), applied: [], failed: [] } });
    expect(await draft(emptyPartial, 'sale-pause')).toBe(0);
    expect(await signAs(emptyPartial, 'op-key-ca')).toBe(0);
    expect(await run(emptyPartial)).toBe(6);
    expect(emptyPartial.sent).toHaveLength(0);
  });
});

interface TestKey {
  id: string;
  role: 'commander' | 'operator';
  publicKey: ReturnType<typeof generateKeyPairSync>['publicKey'];
  privateKey: ReturnType<typeof generateKeyPairSync>['privateKey'];
}
interface Sent {
  address: string;
  request: Parameters<NonNullable<ControlCliDeps['control']>['send']>[1];
}
interface Harness {
  deps: ControlCliDeps;
  sent: Sent[];
  audits: { intent: RunbookAuditIntent[]; result: RunbookAuditResult[] };
  lines: string[];
}

const keyOf = (id: string, role: TestKey['role']): TestKey => {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  return { id, role, publicKey, privateKey };
};
const KEY_A = keyOf('op-key-ca', 'commander');
const KEY_B = keyOf('op-key-cb', 'commander');
const KEY_O = keyOf('op-key-op', 'operator');
const KEYS = new Map([KEY_A, KEY_B, KEY_O].map((k) => [k.id, k]));
const ADDRESSES: Record<string, string[]> = {
  'purchase-svc': ['purchase-svc:50061'],
  'admission-ctrl': ['admission-ctrl:50061'],
  'queue-svc': ['queue-svc:50061'],
};

function harness(o: { existing?: RunbookAuditResult | null; send?: (address: string) => Error | undefined } = {}): Harness {
  const files = new Map<string, string>();
  const sent: Sent[] = [];
  const audits = { intent: [] as RunbookAuditIntent[], result: [] as RunbookAuditResult[] };
  const lines: string[] = [];
  let existing = o.existing ?? null;
  const audit: RunbookAuditSink = {
    writeIntent: async (i) => {
      audits.intent.push(i);
    },
    writeResult: async (r) => {
      audits.result.push(r);
      existing = r;
    },
    readResult: async (commandId) => (existing && existing.commandId === commandId ? existing : null),
  };
  const deps: ControlCliDeps = {
    clock,
    keys: new Map([...KEYS.values()].map((k) => [k.id, { id: k.id, operatorId: k.id, role: k.role, key: k.publicKey, kmsKeyArn: k.id }])),
    readFile: (path) => {
      const value = files.get(path);
      if (value === undefined) throw new Error(`없는 파일: ${path}`);
      return value;
    },
    writeFile: (path, content) => void files.set(path, content),
    print: (line) => void lines.push(line),
    kmsSign: async (keyId, message) => {
      const key = KEYS.get(keyId);
      if (!key) throw new Error(`모르는 키: ${keyId}`);
      return sign('sha256', message, { key: key.privateKey, dsaEncoding: 'der' });
    },
    newCommandId: () => COMMAND,
    defaultSigningKey: 'op-key-ca',
    controlAddresses: ADDRESSES,
    control: {
      send: async (address, request) => {
        sent.push({ address, request });
        const err = o.send?.(address);
        if (err) throw err;
        return { appliedVersion: request.version, podName: `${address}-pod`, appliedAtMs: NOW };
      },
    },
    audit,
  };
  return { deps, sent, audits, lines };
}

async function draft(h: Harness, preset: string): Promise<number> {
  return runControlCli(['draft', preset, '--event', UUID(1), '--reason', REASON, '--command-id', COMMAND, '--out', 'bundle.json'], h.deps);
}
const signAs = (h: Harness, signer: string): Promise<number> => runControlCli(['sign', '--in', 'bundle.json', '--signer', signer], h.deps);
const run = (h: Harness): Promise<number> => runControlCli(['run', '--in', 'bundle.json'], h.deps);
const lastResult = (h: Harness): RunbookAuditResult => h.audits.result.at(-1)!;
