// 시작 파일 start()가 seat_store_unavailable{event_id}를 관리 포트로 내는지 실제 Valkey로 본다(S-T9, G-02, ADR-0121 결정 2·3).
// 단위 시험은 판단 규칙을 본다. 여기서는 시작 파일에 이어졌는지와, 저장소가 멈췄을 때 실제 연결의 빠른 실패로 1이 되고 되살리면 0이 되는지를 본다.
import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { type AddressInfo, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { createHotRedis, type HotRedis } from '@peaket/platform';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { RedisSeatStore } from '../src/modules/inventory/index.js';
import { start, type StartedService } from '../src/start.js';
import { startValkey, type ValkeyContainer } from './valkey.js';

const EVENT = `it-avail-${Date.now().toString(36)}`;
let valkey: ValkeyContainer;
let redis: HotRedis;
let svc: StartedService;
let seatDir: string;
let managementPort = 0;

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as AddressInfo;
      s.close(() => resolve(port));
    });
  });

const value = async (): Promise<string | undefined> => {
  const text = await (await fetch(`http://127.0.0.1:${managementPort}/metrics`)).text();
  return new RegExp(`^seat_store_unavailable\\{event_id="${EVENT}"\\} (\\S+)`, 'm').exec(text)?.[1];
};

beforeAll(async () => {
  valkey = await startValkey();
  redis = await createHotRedis({ url: valkey.url });
  await new RedisSeatStore(redis).openSale({ eventId: EVENT, seatCount: 3, keepUntilMs: Date.now() + 3 * 86_400_000 });
  seatDir = await mkdtemp(join(tmpdir(), 'peaket-avail-'));
  managementPort = await freePort();
  const jwk = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  svc = await start({
    env: {
      PEAKET_ENV: 'ci',
      PEAKET_SEAT_REDIS_URL: valkey.url,
      PEAKET_ADMISSION_JWKS: JSON.stringify({ keys: [{ ...jwk.publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'ES256', use: 'sig' }] }),
      PEAKET_ADMISSION_ISSUER: 'https://queue.peaket.example',
      PEAKET_SEATMAP_DIR: seatDir,
      PEAKET_PURCHASE_ECDH_KEY: JSON.stringify({ ...jwk.privateKey.export({ format: 'jwk' }), kid: 'e1' }),
      PORT: String(await freePort()),
      PEAKET_MANAGEMENT_PORT: String(managementPort),
      PEAKET_GRPC_PORT: String(await freePort()),
      PEAKET_GRPC_HOST: '127.0.0.1',
      PEAKET_LOG_PSEUDONYM_KEY: Buffer.alloc(32, 7).toString('base64'),
      PEAKET_LOG_LEVEL: 'fatal',
    },
    logDestination: new Writable({ write: (_c, _e, cb) => cb() }),
  });
}, 120_000);

afterAll(async () => {
  await svc?.close();
  await redis?.close();
  await valkey?.stop();
  await rm(seatDir, { recursive: true, force: true });
});

test('S-T9 시작한 서비스가 회차마다 0을 내고, 좌석 Redis가 멈추면 1, 되살리면 0이다', async () => {
  const becomes = (want: string) => vi.waitFor(async () => expect(await value()).toBe(want), { timeout: 15_000, interval: 200 });
  await becomes('0');
  // 6초 동안 모든 명령을 붙잡는다. 서비스 쪽에는 답 없는 주 노드로 보인다
  await redis.command(['CLIENT', 'PAUSE', '6000', 'ALL']);
  await becomes('1');
  await becomes('0');
}, 60_000);
