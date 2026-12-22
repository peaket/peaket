// 시안 공연 ID는 개발 서버에서만 열린다(ADR-0520 결정 7, ADR-0505). 계획 FEAT-partner-event-truth-2026-12-23 ET-19.
// 공연 문맥 레이아웃을 NODE_ENV 값마다 새 문서로 읽어 부른다. notFound()의 대역은 던진다(render.test.resolve.mjs).
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { test } from 'node:test';
import { open, serverOf } from '../../shared/lib/render.test.harness.mjs';

const REAL = '0190f3a1-7c2e-7a00-8000-00000000a001';
const MOCKS = ['evt-lumen-2026', 'evt-autumn-musical', 'evt-winter-fanmeet'];

/** 이 주소가 열리면 'open', 404면 'not-found' */
async function visit(t, NODE_ENV, id) {
  let result;
  await open(t, {
    pathname: `/events/${id}`,
    server: serverOf({}),
    env: { NODE_ENV },
    screen: async (load) => {
      const { default: Layout } = await load('../app/(console)/events/[id]/layout.tsx');
      const child = createElement('p', null, '본문');
      try {
        const out = await Layout({ children: child, params: Promise.resolve({ id }) });
        result = 'open';
        return out;
      } catch (e) {
        assert.match(e.message, /notFound\(\)를 불렀다/);
        result = 'not-found';
        return child;
      }
    },
  });
  return result;
}

for (const [n, env, id, wanted] of [
  ...MOCKS.map((id, i) => [`①-${i + 1}`, 'production', id, 'not-found']),
  ...MOCKS.map((id, i) => [`②-${i + 1}`, 'development', id, 'open']),
  ['③', 'production', REAL, 'open'],
  ['④', 'development', REAL, 'open'],
  ['⑤', 'production', 'no-such-event', 'not-found'],
  ['⑥', 'development', 'no-such-event', 'not-found'],
  ['⑦', 'production', REAL.toUpperCase(), 'not-found'],
]) {
  test(`ET-19 ${n} ${env === 'production' ? '운영 빌드' : '개발 서버'}에서 /events/${id}는 ${wanted === 'open' ? '열린다' : '404다'} [ASVS v5.0.0-13.4.2]`, async (t) => {
    assert.equal(await visit(t, env, id), wanted);
  });
}
