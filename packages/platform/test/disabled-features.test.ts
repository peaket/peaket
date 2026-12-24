// 바깥 값이 없어 끄고 뜬 기능을 네 곳에 드러내는지(소유자 결정 D25-6): 시작 로그, /ready 칸, 지표. 경보는 deploy/platform/observability/test/service-features.test.yaml이 본다.
import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { afterEach, describe, expect, test } from 'vitest';
import { createService, fakeClock, type DisabledFeature, type PlatformService } from '../src/index.js';
import { collector } from './fixture.js';

@Module({})
class EmptyModule {}

let svc: PlatformService | undefined;
afterEach(async () => {
  await svc?.close();
  svc = undefined;
});

const OFF: DisabledFeature[] = [
  { feature: 'image-processing', missing: 'PEAKET_IMAGE_GRPC_URL', effect: '이미지를 올릴 수 없다' },
  { feature: 'seatmap-import', missing: 'PEAKET_SEATMAP_GRPC_URL', effect: '좌석맵 파일을 가져올 수 없다' },
];
async function boot(disabledFeatures?: DisabledFeature[]) {
  const out = collector();
  svc = await createService({ name: 'off-svc', module: EmptyModule, env: { PEAKET_ENV: 'ci' }, clock: fakeClock(), logDestination: out.stream, sigtermReadiness: false, ...(disabledFeatures ? { disabledFeatures } : {}) });
  const ready = await svc.management.inject({ method: 'GET', url: '/ready' });
  const metrics = (await svc.management.inject({ method: 'GET', url: '/metrics' })).payload;
  return { out, ready, metrics };
}

describe('D25-6 끄고 뜬 기능 드러내기', () => {
  test('D25-6 ① 꺼진 기능마다 경고 로그 한 줄과 지표 1이 있고, /ready는 200이면서 이름을 싣는다', async () => {
    const { out, ready, metrics } = await boot(OFF);
    expect([ready.statusCode, JSON.parse(ready.payload)]).toEqual([200, { status: 'ready', disabledFeatures: ['image-processing', 'seatmap-import'] }]);
    for (const f of OFF) expect(metrics).toContain(`service_feature_disabled{service="off-svc",feature="${f.feature}"} 1`);
    const lines = out.lines().filter((l) => l.kind === 'feature-disabled');
    expect(lines.map((l) => [l.level, l.feature, l.missing])).toEqual(OFF.map((f) => ['warn', f.feature, f.missing]));
  });

  test('D25-6 ② 준비 전과 종료 중에는 503이고 꺼진 기능 이름도 함께 싣는다', async () => {
    await boot(OFF);
    svc!.readiness.register('warm-up');
    const r = await svc!.management.inject({ method: 'GET', url: '/ready' });
    expect([r.statusCode, JSON.parse(r.payload)]).toEqual([503, { status: 'starting', pending: ['warm-up'], disabledFeatures: ['image-processing', 'seatmap-import'] }]);
  });

  test('D25-6 ③ 꺼진 기능이 없으면 칸도 지표도 로그도 없다', async () => {
    const { out, ready, metrics } = await boot();
    expect(JSON.parse(ready.payload)).toEqual({ status: 'ready' });
    expect(metrics).not.toContain('service_feature_disabled');
    expect(out.lines().filter((l) => l.kind === 'feature-disabled')).toEqual([]);
  });
});
