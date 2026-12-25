// 검색 결과와 공연장 목록이 서버 값 캐시로 읽는지 본다(FE-T50 웹 ⑪~⑭, SCR-003, docs/frontend.md §3.1.1, ADR-0600).
import assert from 'node:assert/strict';
import { createElement, useState } from 'react';
import { test } from 'node:test';
import { FAN_API, fanServer, held, ok, open, status } from '../../../shared/lib/test-render.mjs';

process.env.NEXT_PUBLIC_API_ORIGIN = FAN_API;
globalThis.HTMLElement ??= class HTMLElement {};

const SEARCH = '/v1/search';
const result = (title) => ({ items: [{ productionId: `p-${title}`, eventId: `e-${title}`, title, saleStatus: 'ON_SALE' }], total: 1, page: 1 });
/** 정렬마다 다른 결과를 준다 */
const bySort = ({ query }) => ok(result(new URLSearchParams(query).get('sort') === 'POPULAR' ? '인기 공연' : '정확한 공연'))();
const HOME = { places: [{ placeId: 'pl-1', name: '올림픽홀' }] };

const openSearch = (t, routes = {}) =>
  open(t, {
    pathname: '/search',
    search: '?q=노래',
    server: fanServer({ [`GET ${SEARCH}`]: bySort, 'GET /v1/home': ok(HOME), ...routes }),
    screen: async () => {
      const { SearchResults } = await import('./SearchResults.tsx');
      function Page() {
        const [, setTurn] = useState(0);
        const goTo = (search) => () => {
          globalThis.testNext.search = search;
          setTurn((n) => n + 1);
        };
        return createElement(
          'div',
          null,
          createElement('button', { type: 'button', onClick: goTo('?q=노래&sort=popular') }, '인기순으로'),
          createElement('button', { type: 'button', onClick: goTo('?q=노래') }, '정확도순으로'),
          createElement('button', { type: 'button', onClick: goTo('?q=노래&filter=venue') }, '공연장 시트 주소로'),
          createElement(SearchResults),
        );
      }
      return createElement(Page);
    },
  });
const searches = (s) => s.server.count('GET', SEARCH);

test('FE-T50 웹 ⑪ 정렬을 바꾸면 앞 결과를 둔 채 새 결과를 받고, 본 조건으로 돌아가면 다시 묻지 않는다', async (t) => {
  const s = await openSearch(t);
  await s.until(() => s.text().includes('정확한 공연'), '첫 결과');
  const popular = held(bySort);
  s.server.routes[`GET ${SEARCH}`] = popular;
  await s.click(s.button('인기순으로'));
  assert.ok(s.text().includes('정확한 공연') && s.text().includes('검색 결과를 불러오는 중'), '앞 결과를 둔 채 기다린다');
  popular.release();
  await s.until(() => s.text().includes('인기 공연') && !s.text().includes('정확한 공연'), '새 결과');
  await s.click(s.button('정확도순으로'));
  assert.ok(s.text().includes('정확한 공연') && !s.text().includes('검색 결과를 불러오는 중'));
  assert.equal(searches(s), 2);
});

test('FE-T50 웹 ⑫ 결과와 상관없는 주소 칸(필터 시트)이 바뀌어도 다시 찾지 않는다', async (t) => {
  const s = await openSearch(t);
  await s.until(() => s.text().includes('정확한 공연'), '첫 결과');
  await s.click(s.button('공연장 시트 주소로'));
  assert.equal(searches(s), 1);
});

test('FE-T50 웹 ⑬ 실패하면 앞 결과 대신 실패를 보이고 [다시 시도]로 같은 조건을 다시 찾는다', async (t) => {
  const s = await openSearch(t);
  await s.until(() => s.text().includes('정확한 공연'), '첫 결과');
  s.server.routes[`GET ${SEARCH}`] = status(400, 'invalid-query');
  await s.click(s.button('인기순으로'));
  await s.until(() => s.alerts().includes('검색하지 못했습니다'), '실패');
  const retried = held(bySort);
  s.server.routes[`GET ${SEARCH}`] = retried;
  await s.click(s.button('다시 시도'));
  assert.ok(!s.text().includes('정확한 공연'), '실패를 보인 뒤 앞 조건의 결과로 돌아가지 않는다');
  retried.release();
  await s.until(() => s.text().includes('인기 공연'), '다시 찾은 결과');
});

test('FE-T50 웹 ⑭ 공연장 목록은 휴대폰 칩과 데스크톱 패널이 함께 써도 한 번만 받는다', async (t) => {
  const s = await openSearch(t);
  await s.until(() => s.server.count('GET', '/v1/home') > 0, '공연장 목록');
  await s.settle();
  assert.equal(s.server.count('GET', '/v1/home'), 1);
});
