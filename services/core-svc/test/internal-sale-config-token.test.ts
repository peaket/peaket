// SEC-06 회귀: 내부 판매 설정 HTTP는 토큰 검사를 먼저 하고, 없거나 틀리면 401이다.
// 사본이 없는 회차라도 인증 전에는 404를 돌려주지 않는다(경로 존재·설정 유무를 먼저 흘리지 않는다).
import { createService } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemorySaleConfigStore } from '../src/modules/catalog/adapters/memory-sale-config-store.js';
import type { EventSaleConfig } from '../src/modules/catalog/domain/event-sale-config.js';
import { FakeIdentity, quiet } from './support.js';

const EVENT = '0190f3a1-7c2e-7a00-8000-000000000101';
const UNKNOWN = '0190f3a1-7c2e-7a00-8000-000000000999';
const TOKEN = 'internal-token-for-sale-config-regression';

const config: EventSaleConfig = {
  eventId: EVENT,
  productionId: '0190f3a1-7c2e-7a00-8000-000000000201',
  promoterId: '0190f3a1-7c2e-7a00-8000-000000000301',
  rev: 7,
  opensAtMs: Date.parse('2026-11-20T11:00:00.000Z'),
  startsAtMs: Date.parse('2026-12-24T10:00:00.000Z'),
  lobbyMinutes: 10,
  lobbyShuffle: true,
  openBatch: true,
  perPersonLimit: 4,
  saleEndsAtMs: Date.parse('2026-12-23T10:00:00.000Z'),
  layoutVersion: 3,
  salePolicy: [],
  eligGates: [],
  eligLists: [],
};

let svc: Awaited<ReturnType<typeof createService>>;
let previous: string | undefined;
const configs = new MemorySaleConfigStore();

beforeAll(async () => {
  previous = process.env.PEAKET_INTERNAL_TOKEN;
  process.env.PEAKET_INTERNAL_TOKEN = TOKEN;
  await configs.put([config], []);
  svc = await createService({ name: 'core-svc', module: AppModule.register({ memory: true, saleConfigs: configs }), env: { PEAKET_ENV: 'ci' }, logDestination: quiet(), adminAuthz: new FakeIdentity() });
});

afterAll(async () => {
  await svc?.close();
  if (previous === undefined) delete process.env.PEAKET_INTERNAL_TOKEN;
  else process.env.PEAKET_INTERNAL_TOKEN = previous;
});

const get = (eventId: string, token?: string) =>
  svc.http.inject({ method: 'GET', url: `/internal/v1/events/${eventId}/sale-config`, ...(token === undefined ? {} : { headers: { 'x-peaket-internal-token': token } }) });

describe('SEC-06 내부 판매 설정 토큰', () => {
  test('토큰이 없으면 사본이 없는 회차도 401이고 404로 존재 여부를 흘리지 않는다', async () => {
    expect((await get(UNKNOWN)).statusCode).toBe(401);
    expect((await get(EVENT)).statusCode).toBe(401);
  });

  test('틀린 토큰(길이·접두사·접미사)은 401이다', async () => {
    expect((await get(EVENT, 'short')).statusCode).toBe(401);
    expect((await get(EVENT, TOKEN.slice(0, -1))).statusCode).toBe(401);
    expect((await get(EVENT, `${TOKEN}x`)).statusCode).toBe(401);
  });

  test('맞는 토큰은 200이고, 같은 컨트롤러의 정산 대상 경로도 토큰 없이는 401이다', async () => {
    const ok = await get(EVENT, TOKEN);
    expect(ok.statusCode).toBe(200);
    expect(JSON.parse(ok.payload)).toMatchObject({ eventId: EVENT, promoterId: config.promoterId });
    const due = await svc.http.inject({ method: 'GET', url: '/internal/v1/events/settlement-due?through=2026-11-15' });
    expect(due.statusCode).toBe(401);
  });

  test('정산할 회차 목록은 그날(한국 시각)까지 끝난 회차를 회차 ID 차례로 주고, after로 다음 쪽을 이어 읽는다', async () => {
    const ended = (n: number, endsAt: string) => ({ ...config, eventId: `0190f25a-7c2e-7a00-8000-${String(n).padStart(12, '0')}`, endsAtMs: Date.parse(endsAt) });
    const rows = [ended(1, '2026-11-14T12:00:00.000Z'), ended(2, '2026-11-15T14:59:59.999Z'), ended(3, '2026-11-15T15:00:00.000Z'), ended(4, '2026-11-13T12:00:00.000Z')];
    await configs.put(rows, []);
    const list = async (query: string) => {
      const r = await svc.http.inject({ method: 'GET', url: `/internal/v1/events/settlement-due?through=2026-11-15${query}`, headers: { 'x-peaket-internal-token': TOKEN } });
      return { code: r.statusCode, ids: ((JSON.parse(r.payload) as { items?: { eventId: string }[] }).items ?? []).map((i) => i.eventId) };
    };
    const all = await list('');
    const seeded = all.ids.filter((id) => rows.some((row) => row.eventId === id));
    expect(seeded).toEqual([rows[0]!.eventId, rows[1]!.eventId, rows[3]!.eventId]);
    expect((await list(`&limit=1&after=${rows[0]!.eventId}`)).ids).toEqual([rows[1]!.eventId]);
    expect((await list(`&after=${rows[3]!.eventId}`)).ids.filter((id) => rows.some((row) => row.eventId === id))).toEqual([]);
    expect((await list('&after=not-an-id')).code).toBe(400);
  });
});
