// 스트림 작업자 analytics-ingest 관리 HTTP의 /livez 시험 F112L ② (F-11-2-livez-2026-12-16, F-11-2, BOT-080, FR-049).
// 정본: docs/architecture.md §5 '프로브 규칙'(생존 /livez는 이벤트 루프가 답하는지만 보고 준비 상태·의존성을 보지 않는다),
// docs/streaming.md §2.3(관리 API 없음). 공용 차트의 peaket.probes가 관리 포트의 /livez를 부른다.
import { Counter, Registry } from '@prometheus-io/client';
import type { FastifyInstance } from 'fastify';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, test } from 'vitest';
import * as main from '../src/main.js';

type AdminFactory = (o: { registry: Registry; isReady(): boolean }) => FastifyInstance;
const createAdminApp = (main as unknown as { createAdminApp?: AdminFactory }).createAdminApp;

const apps: FastifyInstance[] = [];
function admin(o: { registry: Registry; isReady(): boolean }): FastifyInstance {
  if (typeof createAdminApp !== 'function') throw new Error('src/main.ts가 createAdminApp을 내보내지 않는다');
  const app = createAdminApp(o);
  apps.push(app);
  return app;
}

afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close()));
});

describe('F-11-2 스트림 작업자 analytics-ingest 관리 HTTP의 /livez', () => {
  test('F112L ② /livez는 준비 전·준비 뒤·종료 중 모두 200이고 준비 상태를 부르지 않으며, /ready·/metrics는 그대로다', async () => {
    const state = { ready: false, calls: 0 };
    const registry = new Registry();
    new Counter({ name: 'f112l_analytics_ingest_livez_total', help: '관리 HTTP 시험 지표', registers: [registry] }).inc();
    const app = admin({
      registry,
      isReady: () => {
        state.calls += 1;
        return state.ready;
      },
    });

    expect(state.calls).toBe(0);
    const liveBefore = await app.inject('/livez');
    expect(liveBefore.statusCode).toBe(200);
    expect(liveBefore.json()).toEqual({ status: 'live' });
    expect(state.calls).toBe(0);
    expect((await app.inject('/ready')).statusCode).toBe(503);
    expect(state.calls).toBe(1);

    state.ready = true;
    expect((await app.inject('/ready')).statusCode).toBe(200);
    expect(state.calls).toBe(2);
    const liveReady = await app.inject('/livez');
    expect(liveReady.statusCode).toBe(200);
    expect(liveReady.json()).toEqual({ status: 'live' });
    expect(state.calls).toBe(2);

    state.ready = false;
    expect((await app.inject('/ready')).statusCode).toBe(503);
    expect(state.calls).toBe(3);
    const liveStopping = await app.inject('/livez');
    expect(liveStopping.statusCode).toBe(200);
    expect(liveStopping.json()).toEqual({ status: 'live' });
    expect(state.calls).toBe(3);

    const metrics = await app.inject('/metrics');
    expect(metrics.statusCode).toBe(200);
    expect(metrics.headers['content-type']).toBe(registry.contentType);
    expect(metrics.body).toContain('f112l_analytics_ingest_livez_total 1');
  });

  test('F112L ② 시작 파일은 관리 HTTP를 createAdminApp({ registry, isReady: () => ready })로 조립한다', () => {
    const source = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
    expect(source).toMatch(/createAdminApp\(\{\s*registry,\s*isReady:\s*\(\)\s*=>\s*ready\s*\}\)/);
  });
});
