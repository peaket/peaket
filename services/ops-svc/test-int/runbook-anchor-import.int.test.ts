// 비상 런북 앵커의 감사 체인 편입(OPS-310, F-02-7, C-T13·C-T28, ADR-0535)의 실제 PostgreSQL 18·AWS 흉내 서버(moto KMS·S3) 통합 시험.
// 앵커는 admission-ctrl의 실제 CLI(draft → sign → run)가 moto KMS로 서명해 S3에 쓴 것을 읽는다. 가짜는 제어 gRPC를 받는 쪽뿐이다.
import { createHash, randomUUID } from 'node:crypto';
import { KMSClient, SignCommand } from '@aws-sdk/client-kms';
import { DeleteObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { canonicalizeRunbook, createDatabase, type Database, runbookOperatorKeysFromEnv } from '@peaket/platform';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { runControlCli, S3RunbookAuditSink, type RunbookControlTransport } from '../../admission-ctrl/src/modules/runbook/index.js';
import { AWS_CREDENTIALS, AWS_REGION, createAuditBucket, createRunbookKeys, fixedClock, keyListJson, type MotoServer, type OperatorKey, type RunbookKeySet, type S3Relay, startMoto, startS3Relay } from '../../admission-ctrl/test-int/f027-support.js';
import { migrateOps } from '../scripts/migrate.mjs';
import { runbookAnchorImport } from '../src/jobs/runbook-anchor-import.js';
import { DrizzleOpsAlertStore } from '../src/modules/alerts/index.js';
import {
  AuditChainVerifier,
  AuditChainWorker,
  AuditCheckpointPublisher,
  AuditCheckpointService,
  DrizzleAuditChain,
  DrizzleAuditCheckpointStore,
  DrizzleAuditIntakeStore,
  DrizzleAuditMacStore,
  DrizzleAuditPublishStore,
  DrizzleAuditVerifyStore,
  ephemeralAuditMacKey,
  ephemeralCheckpointSigner,
  MemoryAuditPublicStore,
  MemoryOpenTimestampsCalendar,
} from '../src/modules/audit/index.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const REASON = '담당자 홍길동 010-0000-0000 요청으로 다시 연다';
const SERVICES = ['admission-ctrl', 'purchase-svc', 'queue-svc'] as const;
const ADDRESSES = { 'purchase-svc': ['purchase:50061'], 'admission-ctrl': ['admission:50061'], 'queue-svc': ['queue:50061'] };

let moto: MotoServer;
let relay: S3Relay;
let kms: KMSClient;
let s3: S3Client;
let keys: RunbookKeySet;
let container: PostgresContainer;
let admin: pg.Client;
let db: Database;
let bucket = '';

beforeAll(async () => {
  vi.stubEnv('AWS_ACCESS_KEY_ID', AWS_CREDENTIALS.accessKeyId);
  vi.stubEnv('AWS_SECRET_ACCESS_KEY', AWS_CREDENTIALS.secretAccessKey);
  vi.stubEnv('AWS_REGION', AWS_REGION);
  [moto, container] = await Promise.all([startMoto(), startPostgres()]);
  relay = await startS3Relay(moto.endpoint);
  await migrateOps(container.url);
  admin = new pg.Client({ connectionString: container.url });
  await admin.connect();
  db = createDatabase({ url: container.url, applicationName: 'ops-svc-runbook-anchor-it' });
  kms = new KMSClient({ endpoint: moto.endpoint, region: AWS_REGION, credentials: AWS_CREDENTIALS });
  s3 = new S3Client({ endpoint: moto.endpoint, region: AWS_REGION, forcePathStyle: true, credentials: AWS_CREDENTIALS });
  keys = await createRunbookKeys(kms);
}, 180_000);

afterAll(async () => {
  await db?.close().catch(() => undefined);
  await admin?.end().catch(() => undefined);
  await relay?.close();
  container?.stop();
  moto?.stop();
  vi.unstubAllEnvs();
});

beforeEach(async () => {
  relay.setRule(undefined);
  await admin.query('truncate audit_chain, audit_record_intake, audit_verification_run, audit_mac_anchor, audit_checkpoint, audit_signing_key, ops_alert cascade');
  await admin.query("update audit_chain_head set last_seq = 0, last_hash = ''::bytea, mac_seq = 0, last_mac = ''::bytea where id = 1");
  bucket = `runbook-anchor-${randomUUID().slice(0, 8)}`;
  await createAuditBucket(moto.endpoint, bucket);
});

const kmsSign = async (keyId: string, message: Buffer): Promise<Buffer> =>
  Buffer.from((await kms.send(new SignCommand({ KeyId: keyId, Message: message, MessageType: 'RAW', SigningAlgorithm: 'ECDSA_SHA_256' }))).Signature!);

/** 실제 CLI로 묶음 하나를 만들고 서명해 보낸다. down에 든 주소는 받지 못한다 */
class Runbook {
  readonly down = new Set<string>();
  readonly #files = new Map<string, string>();
  constructor(
    readonly commandId: string = randomUUID(),
    readonly issuedAtMs: number = Date.now(),
  ) {}

  async #cli(argv: string[]): Promise<number> {
    const control: RunbookControlTransport = {
      send: async (address, request) => {
        if (this.down.has(address)) throw Object.assign(new Error('x'), { code: 14, details: `connect refused ${REASON}` });
        return { appliedVersion: request.version, podName: 'pod-secret-name', appliedAtMs: Date.now() };
      },
    };
    const lines: string[] = [];
    const clock = fixedClock(this.issuedAtMs);
    return runControlCli(argv, {
      clock,
      keys: runbookOperatorKeysFromEnv(keys.listJson),
      readFile: (p) => this.#files.get(p)!,
      writeFile: (p, c) => void this.#files.set(p, c),
      print: (l) => void lines.push(l),
      kmsSign,
      control,
      audit: new S3RunbookAuditSink({ bucket, endpoint: moto.endpoint, region: AWS_REGION, clock }),
      controlAddresses: ADDRESSES,
    });
  }

  async prepare(preset = 'sale-resume', signers: readonly OperatorKey[] = [keys.commanderA, keys.commanderB]): Promise<this> {
    expect(await this.#cli(['draft', preset, '--event', randomUUID(), '--reason', REASON, '--command-id', this.commandId, '--out', 'b.json'])).toBe(0);
    for (const k of signers) expect(await this.#cli(['sign', '--in', 'b.json', '--signer', k.id, '--key', k.arn])).toBe(0);
    return this;
  }

  run = (): Promise<number> => this.#cli(['run', '--in', 'b.json']);
  file = (): { bundle: Record<string, unknown> & { issuedAt: number; expiresAt: number; requests: Record<string, unknown> }; signatures: { keyId: string; signature: string }[] } => JSON.parse(this.#files.get('b.json')!);

  /** CLI의 확인을 거치지 않고 쓴 intent(버킷에 쓸 수 있는 누군가가 만든 것) */
  intentBody(change: (b: Record<string, unknown>) => void = () => undefined): Record<string, unknown> {
    const { bundle, signatures } = this.file();
    const body = {
      v: 1,
      type: 'intent',
      commandId: this.commandId,
      services: Object.keys(bundle.requests).sort(),
      canonicalBundle: Buffer.from(canonicalizeRunbook(bundle)).toString('base64'),
      signatures,
      issuedAt: bundle.issuedAt,
      expiresAt: bundle.expiresAt,
      writtenAtMs: bundle.issuedAt,
    };
    change(body);
    return body;
  }
}

async function put(commandId: string, type: 'intent' | 'result', body: unknown, locked = true): Promise<void> {
  const until = new Date();
  until.setUTCFullYear(until.getUTCFullYear() + 7);
  await s3.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: `runbook/v1/${commandId}/${type}.json`,
      Body: JSON.stringify(body),
      ChecksumAlgorithm: 'SHA256',
      ...(locked ? { ObjectLockMode: 'COMPLIANCE', ObjectLockRetainUntilDate: until } : {}),
    }),
  );
}

interface Logged {
  readonly level: string;
  readonly fields: Record<string, unknown>;
}
async function importJob(o: { keyList?: string; endpoint?: string } = {}): Promise<{ code: number; logs: Logged[] }> {
  const logs: Logged[] = [];
  const env = { PEAKET_ENV: 'ci', PEAKET_DATABASE_URL: container.url, PEAKET_RUNBOOK_AUDIT_BUCKET: bucket, PEAKET_RUNBOOK_AUDIT_S3_ENDPOINT: o.endpoint ?? moto.endpoint, PEAKET_RUNBOOK_COMMANDER_KEYS: o.keyList ?? keys.listJson };
  const code = await runbookAnchorImport(env, (level, fields) => void logs.push({ level, fields }));
  return { code, logs };
}

interface ChainRow {
  seq: number;
  type: string;
  id: string;
  payload: Record<string, unknown>;
}
const chainRows = async (): Promise<ChainRow[]> =>
  (await admin.query<ChainRow>("select seq::int as seq, record_type as type, record_id::text as id, record_json->'payload' as payload from audit_chain order by seq")).rows;
const openAlerts = async (): Promise<{ event_key: string; reasons: string[] }[]> =>
  (await admin.query<{ event_key: string; detail: { failures: { reason: string }[] } }>("select event_key, detail from ops_alert where kind = 'runbook-anchor-invalid' and resolved_at is null order by event_key")).rows.map((r) => ({
    event_key: r.event_key,
    reasons: r.detail.failures.map((f) => f.reason).sort(),
  }));

const macKey = ephemeralAuditMacKey();
/** mac을 채운 뒤 정기 검증 잡과 같은 확인을 체인 처음부터 돌린다 */
async function verifyChain() {
  const mac = new DrizzleAuditMacStore(db);
  const worker = new AuditChainWorker({ store: mac, key: macKey });
  for (;;) {
    const r = await worker.runOnce(Date.now());
    if (r.error) throw new Error(r.error);
    if (r.filled === 0) break;
  }
  const chain = new DrizzleAuditChain(db);
  const checkpoints = new AuditCheckpointService(new DrizzleAuditCheckpointStore(db), chain, () => Date.now());
  const run = await new AuditChainVerifier({ store: new DrizzleAuditVerifyStore(db), key: macKey, ledger: mac, sourceMatches: (e) => chain.sourceMatches(e), checkpoints }).verify({}, Date.now());
  return { result: run.result, reason: run.reason, toSeq: run.toSeq };
}

describe('C-T13 ops-svc 복구 뒤 런북 앵커의 감사 체인 편입(ADR-0535)', () => {
  test('C-T13 ⑤ 일부 실패 뒤 다시 보낸 명령은 묶음 하나와 결과 둘이 차례로 남고, 다시 돌려도 늘지 않으며 사유·주소·서명은 남지 않는다', async () => {
    const rb = await new Runbook().prepare();
    rb.down.add('queue:50061');
    expect(await rb.run()).toBe(4);
    rb.down.clear();
    expect(await rb.run()).toBe(0);

    expect((await importJob()).code).toBe(0);
    const rows = await chainRows();
    expect(rows.map((r) => [r.type, r.id, r.payload.outcome])).toEqual([
      ['RUNBOOK_ANCHOR_INTENT', rb.commandId, undefined],
      ['RUNBOOK_ANCHOR_RESULT', rb.commandId, 'PARTIAL'],
      ['RUNBOOK_ANCHOR_RESULT', rb.commandId, 'APPLIED'],
    ]);
    const digest = createHash('sha256').update(canonicalizeRunbook(rb.file().bundle)).digest('hex');
    expect(rows.map((r) => r.payload.bundleSha256)).toEqual([digest, digest, digest]);
    expect(rows[0]!.payload).toMatchObject({ kind: 'CONTROL_KIND_SALE_PAUSE', approval: 'TWO_COMMANDERS', services: [...SERVICES], signerKeyIds: [keys.commanderA.id, keys.commanderB.id].sort() });
    expect(rows[1]!.payload.services).toEqual([
      { service: 'admission-ctrl', applied: 1, replayed: 0, failed: 0, failureCodes: [] },
      { service: 'purchase-svc', applied: 1, replayed: 0, failed: 0, failureCodes: [] },
      { service: 'queue-svc', applied: 0, replayed: 0, failed: 1, failureCodes: ['unavailable'] },
    ]);
    expect(new Set(rows.map((r) => r.payload.versionId)).size).toBe(3);
    const text = JSON.stringify(rows);
    for (const secret of ['홍길동', '010-0000', 'connect refused', 'pod-secret-name', ':50061', ...rb.file().signatures.map((s) => s.signature)]) expect(text).not.toContain(secret);

    const again = await importJob();
    expect(again).toMatchObject({ code: 0, logs: [{ fields: { appended: 0, alreadyImported: 3, failed: 0 } }] });
    expect(await chainRows()).toEqual(rows);
  });

  test('C-T13 ⑥ 정기 검증과 체크포인트 게시, 검증 묶음 내보내기가 새 기록 종류에서도 통과한다', async () => {
    const rb = await new Runbook().prepare('sale-pause', [keys.commanderA]);
    expect(await rb.run()).toBe(0);
    expect((await importJob()).code).toBe(0);
    expect(await verifyChain()).toMatchObject({ result: 'VALID', toSeq: 2 });

    const chain = new DrizzleAuditChain(db);
    const service = new AuditCheckpointService(new DrizzleAuditCheckpointStore(db), chain, () => Date.now());
    const publisher = new AuditCheckpointPublisher({
      store: new DrizzleAuditPublishStore(db),
      chain,
      signer: ephemeralCheckpointSigner('runbook-anchor-it'),
      calendars: [new MemoryOpenTimestampsCalendar('https://cal-it.audit-test.invalid')],
      targets: [new MemoryAuditPublicStore('public'), new MemoryAuditPublicStore('anchor')],
      log: () => undefined,
    });
    // 이틀 뒤 00:10이 지난 때: 앞 날의 기록을 묶는 일 체크포인트가 생긴다
    expect(await publisher.run(Date.now() + 2 * 24 * 60 * 60_000)).toMatchObject({ created: [{ no: 1 }], signed: 1, mismatches: [], errors: [] });
    const [cp] = await service.list(1);
    const bundle = await service.exportBundle({ checkpointId: cp!.checkpointId, seq: 1, reason: '분쟁 확인', actorAdminAccountId: randomUUID(), actorRole: 'commander' });
    expect(JSON.stringify(bundle)).toContain('RUNBOOK_ANCHOR_INTENT');
    expect(await verifyChain()).toMatchObject({ result: 'VALID', toSeq: 3 });
  });

  test('C-T13 ⑦ 여러 파드가 다른 감사 기록과 겹쳐 동시에 돌아도 앵커마다 한 줄이고 체인이 이어진다', async () => {
    const books = await Promise.all(Array.from({ length: 4 }, () => new Runbook().prepare()));
    for (const b of books) expect(await b.run()).toBe(0);
    const other = new DrizzleAuditChain(db);
    const [runs] = await Promise.all([
      Promise.all(Array.from({ length: 4 }, () => importJob())),
      Promise.all(Array.from({ length: 20 }, (_, i) => other.append({ recordType: 'TEST_OTHER', recordId: randomUUID(), payload: { i }, nowMs: Date.now() }))),
    ]);
    expect(runs.map((r) => r.code)).toEqual([0, 0, 0, 0]);
    const rows = await chainRows();
    expect(rows.map((r) => r.seq)).toEqual(Array.from({ length: 28 }, (_, i) => i + 1));
    for (const b of books) expect(rows.filter((r) => r.id === b.commandId).map((r) => r.type)).toEqual(['RUNBOOK_ANCHOR_INTENT', 'RUNBOOK_ANCHOR_RESULT']);
    expect(await verifyChain()).toMatchObject({ result: 'VALID', toSeq: 28 });
  });

  test('C-T13 ⑧ 덧붙이는 도중에 끊기면 그 줄은 흔적 없이 되돌아가고 다음 실행이 남은 것만 넣는다', async () => {
    const rb = await new Runbook().prepare();
    expect(await rb.run()).toBe(0);
    // 체인 행을 넣은 뒤 머리를 옮기는 순간 그 연결을 서버가 끊는다(파드가 죽은 것과 같다)
    await admin.query(`create function it_kill() returns trigger language plpgsql as $$ begin
      if new.last_seq = 2 then perform pg_terminate_backend(pg_backend_pid()); end if; return new; end $$`);
    await admin.query('create trigger it_kill before update on audit_chain_head for each row execute function it_kill()');
    try {
      await expect(importJob()).rejects.toThrow();
    } finally {
      await admin.query('drop trigger it_kill on audit_chain_head; drop function it_kill()');
    }
    expect((await chainRows()).map((r) => r.type)).toEqual(['RUNBOOK_ANCHOR_INTENT']);
    expect((await admin.query('select 1 from audit_record_intake')).rowCount).toBe(1);

    expect(await importJob()).toMatchObject({ code: 0, logs: [{ fields: { appended: 1, alreadyImported: 1 } }] });
    expect((await chainRows()).map((r) => r.type)).toEqual(['RUNBOOK_ANCHOR_INTENT', 'RUNBOOK_ANCHOR_RESULT']);
    expect(await verifyChain()).toMatchObject({ result: 'VALID', toSeq: 2 });
  });

  test('C-T28 ⑦ 서명 하나, 같은 사람 둘, 만료, 고친 묶음, 잠기지 않은 객체는 넣지 않고 경보로 드러내며 성한 앵커는 넣는다', async () => {
    const good = await new Runbook().prepare();
    expect(await good.run()).toBe(0);

    const one = await new Runbook().prepare('sale-resume', [keys.commanderA]);
    await put(one.commandId, 'intent', one.intentBody());
    const twice = await new Runbook().prepare('sale-resume', [keys.commanderA]);
    await put(twice.commandId, 'intent', twice.intentBody((b) => Object.assign(b, { signatures: [...twice.file().signatures, ...twice.file().signatures] })));
    // 작업 시계를 되돌려 CLI의 만료 확인을 지나간 묶음. 저장소가 받은 시각으로 보면 만료다
    const stale = await new Runbook(randomUUID(), Date.now() - 10 * 60_000).prepare();
    expect(await stale.run()).toBe(0);
    const edited = await new Runbook().prepare();
    const other = await new Runbook(edited.commandId, edited.issuedAtMs).prepare();
    await put(edited.commandId, 'intent', edited.intentBody((b) => Object.assign(b, { canonicalBundle: other.intentBody().canonicalBundle })));
    const unlocked = await new Runbook().prepare();
    await put(unlocked.commandId, 'intent', unlocked.intentBody(), false);

    expect((await importJob()).code).toBe(1);
    expect((await chainRows()).map((r) => r.id)).toEqual([good.commandId, good.commandId]);
    const expected = [
      [one.commandId, ['signature-count']],
      [twice.commandId, ['same-operator']],
      [stale.commandId, ['expired', 'intent-missing']],
      [edited.commandId, ['bad-signature']],
      [unlocked.commandId, ['retention']],
    ] as const;
    expect(await openAlerts()).toEqual(expected.map(([id, reasons]) => ({ event_key: `runbook-anchor:${id}`, reasons: [...reasons] })).sort((a, b) => (a.event_key < b.event_key ? -1 : 1)));
    expect(await verifyChain()).toMatchObject({ result: 'VALID', toSeq: 2 });
  });

  test('C-T28 ⑧ 다른 묶음을 가리키는 결과, 같은 명령 ID의 다른 묶음, 삭제 표시는 드러내고 앞의 기록은 잃지 않는다', async () => {
    const rb = await new Runbook().prepare();
    expect(await rb.run()).toBe(0);
    const swapped = await new Runbook(rb.commandId).prepare();
    await put(rb.commandId, 'intent', swapped.intentBody());
    await put(rb.commandId, 'result', {
      v: 1,
      type: 'result',
      commandId: rb.commandId,
      bundleSha256: createHash('sha256').update(canonicalizeRunbook(swapped.file().bundle)).digest('hex'),
      outcome: 'APPLIED',
      applied: SERVICES.map((service) => ({ service, address: 'x', podName: 'x', appliedVersion: 1, appliedAtMs: 1 })),
      failed: [],
      postReviewRequired: false,
      finishedAtMs: Date.now(),
    });
    await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: `runbook/v1/${rb.commandId}/result.json` }));

    expect((await importJob()).code).toBe(1);
    expect((await chainRows()).map((r) => r.type)).toEqual(['RUNBOOK_ANCHOR_INTENT', 'RUNBOOK_ANCHOR_RESULT']);
    expect(await openAlerts()).toEqual([{ event_key: `runbook-anchor:${rb.commandId}`, reasons: ['bundle-conflict', 'bundle-mismatch', 'delete-marker'] }]);
  });

  test('C-T28 ⑨ 넣은 뒤 운영자 키를 바꿔도 옛 앵커는 그대로이고, 모르는 키의 앵커는 키 목록을 고친 뒤 들어가며 경보가 풀린다', async () => {
    const before = await new Runbook().prepare();
    expect(await before.run()).toBe(0);
    expect((await importJob()).code).toBe(0);

    const after = await new Runbook().prepare();
    expect(await after.run()).toBe(0);
    const rotated = keyListJson([keys.commanderB, keys.operator]);
    expect((await importJob({ keyList: rotated })).code).toBe(1);
    expect(await openAlerts()).toEqual([{ event_key: `runbook-anchor:${after.commandId}`, reasons: ['intent-missing', 'unknown-key'] }]);
    expect(await chainRows()).toHaveLength(2);

    expect((await importJob()).code).toBe(0);
    expect(await openAlerts()).toEqual([]);
    expect(await chainRows()).toHaveLength(4);
  });

  test('C-T13 ⑨ 저장소를 읽지 못한 명령은 틀린 앵커로 몰지 않고 끝 코드 2로 남겨 다음 실행이 넣는다. 결과 없는 명령은 알린다', async () => {
    const rb = await new Runbook().prepare();
    expect(await rb.run()).toBe(0);
    const died = await new Runbook(randomUUID(), Date.now() - 5 * 60_000 - 5_000).prepare();
    await put(died.commandId, 'intent', died.intentBody());

    relay.setRule((r) => (r.path.includes(`${rb.commandId}/intent.json`) ? { status: 503 } : undefined));
    const broken = await importJob({ endpoint: relay.url });
    expect(broken.code).toBe(2);
    expect(await openAlerts()).toEqual([]);
    expect(broken.logs.filter((l) => l.fields.commandIds)).toEqual([
      { level: 'warn', fields: { commandIds: [died.commandId] } },
      { level: 'error', fields: { commandIds: [rb.commandId] } },
    ]);

    relay.setRule(undefined);
    expect((await importJob()).code).toBe(0);
    expect((await chainRows()).filter((r) => r.id === rb.commandId)).toHaveLength(2);
  });

  test('C-T28 ⑩ 다른 기록이 사건 키를 먼저 차지했으면 이미 넣은 것으로 보지 않고 드러낸다', async () => {
    const rb = await new Runbook().prepare('sale-pause', [keys.commanderA]);
    const body = rb.intentBody();
    await put(rb.commandId, 'intent', body);
    const eventKey = `runbook-anchor:${rb.commandId}:intent:${createHash('sha256').update(JSON.stringify(body)).digest('hex')}`;
    await new DrizzleAuditIntakeStore(db).accept(eventKey, { recordType: 'SHUFFLE_COMMIT_DISCLOSED', recordId: randomUUID(), payload: {}, nowMs: Date.now() });
    expect((await importJob()).code).toBe(1);
    expect(await openAlerts()).toEqual([{ event_key: `runbook-anchor:${rb.commandId}`, reasons: ['event-key-taken'] }]);
  });
});
