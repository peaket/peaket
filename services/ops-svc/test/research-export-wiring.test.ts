// F-04-19 연구 내보내기 조립 시험(동결 로컬, LCH-330, RV0419-15).
// 정본: 계획 docs/review/plans/F-04-19.md §4.3, docs/features/forensic-replay.md §6.3.
// 환경 값이 없으면 경로가 404이고, 있으면 메모리·DB 갈래 모두 ResearchExportsModule과 ResearchExports provider를 싣는다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { DynamicModule } from '@nestjs/common';
import { createDatabase, createService, fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import {
  LoggingResearchAlerts,
  MemoryResearchExportBuffer,
  MemoryResearchExportStore,
  ResearchExports,
  ResearchExportsModule,
  UnavailableResearchSilverSource,
} from '../src/modules/research-exports/index.js';
import { FakeAdminIdentity, reauthKit } from './admin-support.js';
import { FakeIdentity, quiet } from './support.js';

const DAY = 86_400_000;
const HALF_HOUR = 1_800_000;
const NOW = Date.UTC(2026, 10, 27, 9, 0, 0);
const EVENT = '0194b240-0000-7000-8000-000000000301';

const researchDeps = () => ({
  store: new MemoryResearchExportStore(),
  buffer: new MemoryResearchExportBuffer(),
  silver: new UnavailableResearchSilverSource(),
  audit: { append: async () => undefined },
  log: { append: async () => undefined },
  config: { allowlistVersion: 'v1', approvedReviewVersions: ['v1'], keyVersion: 'analytics-v1' },
  alerts: new LoggingResearchAlerts({ ref: () => 'ref', write: () => undefined }),
  schedule: {
    get: async (_eventId: string) => ({ opensAtMs: NOW - 10 * DAY, saleEndsAtMs: NOW - 9 * DAY }),
  },
  now: () => NOW,
});

const isDynamicModule = (m: unknown): m is DynamicModule =>
  typeof m === 'object' && m !== null && 'module' in m;
const researchModuleOf = (mod: DynamicModule) =>
  (mod.imports ?? []).filter(isDynamicModule).find((m) => m.module === ResearchExportsModule);
const researchProviderUseValueOf = (providers: readonly unknown[] | undefined): unknown => {
  for (const p of providers ?? []) {
    if (typeof p === 'object' && p !== null && 'provide' in p && 'useValue' in p && p.provide === ResearchExports) return p.useValue;
  }
  return undefined;
};

describe('F-04-19 연구 내보내기 조립', () => {
  test('RV0419-15 환경 값이 없어 research를 넘기지 않으면 AppModule 메모리 조립에서 연구 경로가 404다', async () => {
    const identity = new FakeIdentity();
    const admin = new FakeAdminIdentity();
    const who = identity.ops('commander');
    admin.seed({ adminAccountId: who['x-user-id']!, role: 'commander', designations: ['PSEUDONYM_HANDLER'] });
    const svc = await createService({
      name: 'ops-svc-research-export-wiring-404',
      module: AppModule.register({ memory: true, adminAccounts: { identity: admin } }),
      env: { PEAKET_ENV: 'ci', PEAKET_INTERNAL_TOKEN: 'f0419-internal-token' },
      clock: fakeClock({ now: NOW }),
      logDestination: quiet(),
      adminAuthz: identity,
    });
    try {
      const post = await svc.http.inject({
        method: 'POST',
        url: '/v1/ops/research-exports',
        headers: { ...who, 'content-type': 'application/json', 'idempotency-key': randomUUID() },
        payload: JSON.stringify({ eventId: EVENT, fromMs: 0, toMs: HALF_HOUR, reason: '다음 회차 봇 판정 규칙 개선' }),
      });
      expect(post.statusCode, post.payload).toBe(404);
      const get = await svc.http.inject({
        method: 'GET',
        url: `/v1/ops/research-exports/${randomUUID()}`,
        headers: { ...who, 'sec-fetch-mode': 'cors', 'sec-fetch-site': 'same-origin' },
      });
      expect(get.statusCode, get.payload).toBe(404);
    } finally {
      await svc.close();
    }
  });

  test('RV0419-15 research가 있으면 AppModule 메모리 조립에서 ResearchExports provider와 202 경로가 선다', async () => {
    const identity = new FakeIdentity();
    const admin = new FakeAdminIdentity();
    const who = identity.ops('commander');
    admin.seed({ adminAccountId: who['x-user-id']!, role: 'commander', designations: ['PSEUDONYM_HANDLER'] });
    const clock = fakeClock({ now: NOW });
    const kit = reauthKit(() => clock.now());
    const svc = await createService({
      name: 'ops-svc-research-export-wiring-202',
      module: AppModule.register({
        memory: true,
        adminAccounts: { identity: admin, reauth: kit.verifier },
        research: { ...researchDeps(), now: () => clock.now() },
      }),
      env: { PEAKET_ENV: 'ci', PEAKET_INTERNAL_TOKEN: 'f0419-internal-token' },
      clock,
      logDestination: quiet(),
      adminAuthz: identity,
    });
    try {
      expect(svc.app.get(ResearchExports)).toBeInstanceOf(ResearchExports);
      const post = await svc.http.inject({
        method: 'POST',
        url: '/v1/ops/research-exports',
        headers: { ...who, 'content-type': 'application/json', 'idempotency-key': randomUUID() },
        payload: JSON.stringify({ eventId: EVENT, fromMs: 0, toMs: HALF_HOUR, reason: '다음 회차 봇 판정 규칙 개선' }),
      });
      expect(post.statusCode, post.payload).toBe(202);
      expect(JSON.parse(post.payload)).toMatchObject({ eventId: EVENT, status: 'PENDING' });
    } finally {
      await svc.close();
    }
  });

  test('RV0419-15 AppModule.register DB 분기는 adminAccounts·research가 있으면 ResearchExportsModule과 provider를 싣는다', async () => {
    const admin = new FakeAdminIdentity();
    const database = createDatabase({ url: 'postgres://ops_app@127.0.0.1:1/ops' });
    try {
      const withResearch = AppModule.register({
        database,
        adminAccounts: { identity: admin },
        research: researchDeps(),
        background: false,
      });
      const dm = researchModuleOf(withResearch);
      expect(dm).toBeDefined();
      expect(researchProviderUseValueOf(dm?.providers)).toBeInstanceOf(ResearchExports);
      expect(dm?.controllers?.length ?? 0).toBeGreaterThan(0);

      const withoutResearch = AppModule.register({
        database,
        adminAccounts: { identity: admin },
        background: false,
      });
      expect(researchModuleOf(withoutResearch)).toBeUndefined();
    } finally {
      await database.close();
    }
  });
});
