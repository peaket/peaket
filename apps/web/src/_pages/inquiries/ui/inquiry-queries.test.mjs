// 문의 목록과 상세가 같은 캐시를 쓰는지 본다(FE-T50 웹 ㉗~㉙, SCR-056, R-T27, docs/frontend.md §3.1.1, ADR-0600).
import assert from 'node:assert/strict';
import { createElement, useState } from 'react';
import { test } from 'node:test';
import { FAN_API, fanServer, ok, open } from '../../../shared/lib/test-render.mjs';

process.env.NEXT_PUBLIC_API_ORIGIN = FAN_API;
globalThis.HTMLElement ??= class HTMLElement {};

const LIST = '/v1/inquiries';
const inquiry = (n, over = {}) => ({ inquiryId: `q-${n}`, inquiryNumber: `Q-${n}`, category: 'BOOKING', title: `문의 제목 ${n}`, status: 'ANSWERED', hasNewAnswer: false, createdAt: '2026-12-01T00:00:00Z', messages: [], ...over });
const TOTAL = 21;
const page = ({ query }) => {
  const p = new URLSearchParams(query);
  const [from, limit] = [(Number(p.get('page')) - 1) * Number(p.get('limit')), Number(p.get('limit'))];
  const all = Array.from({ length: p.get('status') ? 1 : TOTAL }, (_, i) => inquiry(i + 1));
  return ok({ items: all.slice(from, from + limit), total: all.length })();
};

const openInquiries = (t, routes = {}) =>
  open(t, {
    pathname: '/help/inquiries',
    server: fanServer({ [`GET ${LIST}`]: page, [`GET ${LIST}/q-1`]: ok(inquiry(1)), ...routes }),
    screen: async () => {
      const { InquiryListLive } = await import('./InquiryListLive.tsx');
      const { InquiryDetailLive } = await import('../../inquiry-detail/ui/InquiryDetailLive.tsx');
      function Page() {
        const [isDetail, setIsDetail] = useState(false);
        return createElement('div', null, createElement('button', { type: 'button', onClick: () => setIsDetail(!isDetail) }, '화면 옮기기'), isDetail ? createElement(InquiryDetailLive, { id: 'q-1', submitted: false }) : createElement(InquiryListLive));
      }
      return createElement(Page);
    },
  });
const lists = (s) => s.server.count('GET', LIST);

test('FE-T50 웹 ㉗ [더 보기]로 이은 목록은 상세를 보고 돌아와도 그대로이고 다시 묻지 않는다', async (t) => {
  const s = await openInquiries(t);
  await s.until(() => s.text().includes('문의 제목 20'), '첫 쪽');
  await s.click(s.button('더 보기'));
  await s.until(() => s.text().includes('문의 제목 21') && s.buttons('더 보기').length === 0, '마지막 쪽');
  await s.click(s.button('화면 옮기기'));
  await s.click(s.button('화면 옮기기'));
  assert.ok(s.text().includes('문의 제목 21'));
  assert.equal(lists(s), 2);
});

test('FE-T50 웹 ㉘ 상태 칩을 바꿨다 돌아오면 받아 둔 목록을 바로 보인다', async (t) => {
  const s = await openInquiries(t);
  await s.until(() => s.text().includes('문의 제목 20'), '전체');
  await s.click(s.button('답변 완료'));
  await s.until(() => !s.text().includes('문의 제목 20'), '한 상태만');
  await s.click(s.button('전체'));
  assert.ok(s.text().includes('문의 제목 20'));
  assert.equal(lists(s), 2);
});

test('FE-T50 웹 ㉙ 새 답변이 있는 문의를 열고 돌아오면 목록을 새로 받아 표시를 끈다', async (t) => {
  const s = await openInquiries(t, { [`GET ${LIST}/q-1`]: ok(inquiry(1, { hasNewAnswer: true })) });
  await s.until(() => s.text().includes('문의 제목 1'), '목록');
  await s.click(s.button('화면 옮기기'));
  await s.until(() => s.server.count('GET', `${LIST}/q-1`) === 1, '상세');
  await s.click(s.button('화면 옮기기'));
  await s.until(() => lists(s) === 2, '새로 받은 목록');
});
