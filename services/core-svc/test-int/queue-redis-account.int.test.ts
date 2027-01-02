// core-svc가 대기열 Redis에 붙는 계정의 권한(HOT-430, docs/infra.md §9). 배포 원천 deploy/data/peaket-data.yaml의 계정 그대로 실제 Valkey에 만들고,
// 그 계정으로 회차 판매 설정과 선예매 명단 사본을 쓴다. 권한이 모자라면 로컬에서는 드러나지 않고 배포한 뒤 판매 승인이 멈춘다.
import { createHotRedis, RedisReauthJtiStore, type HotRedis } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { parse } from 'yaml';
import { QueueSaleConfigStore, QueueSaleEligibilityCopy, type EventSaleConfig } from '../src/modules/catalog/index.js';
import { startValkey, type ValkeyContainer } from '../../queue-svc/test-int/valkey.js';

const ACCOUNT = 'core-eligibility';
const PASSWORD = 'test-only';
// real-time: 수명(PEXPIREAT)은 Valkey 서버의 실제 시계로 판정한다
const NOW = Date.now();
const DAY = 86_400_000;

let server: ValkeyContainer;
let admin: HotRedis;
let core: HotRedis;

beforeAll(async () => {
  const spec = parse(readFileSync(new URL('../../../deploy/data/peaket-data.yaml', import.meta.url), 'utf8'));
  const account = spec.redis.aclUsers.find((u: { name: string }) => u.name === ACCOUNT);
  // 스크립트 안의 CLUSTER MYID까지 계정 권한으로 검사되므로 운영과 같은 클러스터 모드로 띄운다
  server = await startValkey({ cluster: true });
  admin = await createHotRedis({ url: server.url });
  await admin.command(['ACL', 'SETUSER', ACCOUNT, 'reset', 'on', `>${PASSWORD}`, ...account.keys, ...account.commands], { key: 'x' });
  core = await createHotRedis({ url: server.url.replace('redis://', `redis://${ACCOUNT}:${PASSWORD}@`) });
}, 120_000);

afterAll(async () => {
  await Promise.allSettled([core?.close(), admin?.close()]);
  server?.stop();
});

const config = (eventId: string): EventSaleConfig => ({
  eventId,
  productionId: randomUUID(),
  promoterId: randomUUID(),
  rev: 1,
  opensAtMs: NOW + 7 * DAY,
  startsAtMs: NOW + 10 * DAY,
  lobbyMinutes: 10,
  lobbyShuffle: true,
  openBatch: true,
  perPersonLimit: 4,
  saleEndsAtMs: NOW + 9 * DAY,
  salePolicy: [],
  eligGates: [],
  eligLists: [],
});

test('HOT-430 ① 배포 계정의 권한으로 회차 판매 설정을 쓰고 다시 읽는다', async () => {
  const eventId = randomUUID();
  const store = new QueueSaleConfigStore(core);

  await store.put([config(eventId)], [{ eventId, startsAtMs: NOW + 10 * DAY }]);

  expect(await store.get(eventId)).toMatchObject({ eventId, rev: 1, perPersonLimit: 4 });
  expect(Number(await admin.command(['ZSCORE', 'q:{admission}:events', eventId], { key: 'q:{admission}:events' }))).toBe(NOW + 10 * DAY);
});

test('HOT-430 ② 배포 계정의 권한으로 선예매 명단을 올리고 비우고 지운다', async () => {
  const eventId = randomUUID();
  const list = { productionId: randomUUID(), eventIds: [eventId], listKey: 'fanclub' };
  const copy = new QueueSaleEligibilityCopy(core);
  const members = () => admin.command(['SCARD', `q:{event:${eventId}}:elig:fanclub`], { key: `q:{event:${eventId}}:elig:fanclub` });

  await copy.put({ ...list, version: 1, accountIds: [randomUUID(), randomUUID()], expiresAt: new Date(NOW + DAY) });
  expect(Number(await members())).toBe(2);
  await copy.put({ ...list, version: 2, accountIds: [], expiresAt: new Date(NOW + DAY) });
  expect(Number(await members())).toBe(0);
  expect(await copy.isMissing(list)).toBe(false);
  await copy.drop({ ...list, version: 2 });
  expect(await copy.isMissing(list)).toBe(true);
});

test('HOT-430 ④ 배포 계정의 권한으로 재인증 토큰을 한 번만 받는다', async () => {
  const jti = new RedisReauthJtiStore(core);
  const id = randomUUID();

  expect(await jti.claim(id, NOW + 60_000, NOW)).toBe(true);
  expect(await jti.claim(id, NOW + 60_000, NOW)).toBe(false);
});

test('HOT-430 ③ 배포 계정은 입장 순번 같은 다른 대기열 키를 읽지도 쓰지도 못한다', async () => {
  const key = `q:{event:${randomUUID()}}:waiting`;

  await expect(core.command(['GET', key], { key })).rejects.toThrow('NOPERM');
  await expect(core.command(['DEL', key], { key })).rejects.toThrow('NOPERM');
});
