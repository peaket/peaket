// SCR-059 '판매 일시 중단'의 바깥 상태 페이지 링크(ADR-0032). 주소를 넣지 않은 빌드가 열리지 않는 링크를 보이지 않는지 본다.
import '../../../shared/lib/test-render.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const { SystemNoticeCard } = await import('./SystemNoticeCard.tsx');

const salePausedHtml = (t, statusPageUrl) => {
  const before = process.env.NEXT_PUBLIC_STATUS_PAGE_URL;
  t.after(() => {
    if (before === undefined) delete process.env.NEXT_PUBLIC_STATUS_PAGE_URL;
    else process.env.NEXT_PUBLIC_STATUS_PAGE_URL = before;
  });
  process.env.NEXT_PUBLIC_STATUS_PAGE_URL = statusPageUrl;
  return renderToStaticMarkup(createElement(SystemNoticeCard, { variant: '판매 일시 중단' }));
};
const linksIn = (html) => [...html.matchAll(/<a [^>]*href="([^"]*)"/g)].map((m) => m[1]);

test('SCR-059 상태 페이지 주소가 없으면 판매 일시 중단 안내에 링크도 링크 설명도 없다', (t) => {
  const html = salePausedHtml(t, '');
  assert.ok(html.includes('지금은 예매를 잠시 멈췄습니다'));
  assert.deepEqual(linksIn(html), []);
  assert.ok(!html.includes('별도 안내 페이지'));
});

test('SCR-059 상태 페이지 주소를 넣으면 그 주소로 복구 소식 보기를 연다', (t) => {
  const html = salePausedHtml(t, 'https://status.test/');
  assert.deepEqual(linksIn(html), ['https://status.test/']);
  assert.ok(html.includes('복구 소식 보기'));
});
