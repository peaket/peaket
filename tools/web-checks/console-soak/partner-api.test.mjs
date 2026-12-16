// FE-T27 ⑨ 파트너 판매 현황 대역 시험. 모양은 docs/api/openapi.yaml의 LiveSnapshot·PartnerProductionDetail·PartnerEventDetail에서 읽는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { corsHeaders } from '../budgets/partner-home.mjs';
import { PARTNER_PRODUCTION_ID, partnerLiveResponse } from './partner-api.mjs';
import { enumOf, loadCanon, propertiesOf, requiredOf } from './soak.test.fixtures.mjs';

const canon = loadCanon();
const ORIGIN = 'http://127.0.0.1:4102';
const MIN = 60_000;
const NOW = Date.parse('2026-12-17T03:00:20.000Z');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const get = (path, nowMs = NOW) => partnerLiveResponse({ method: 'GET', path, origin: ORIGIN, nowMs });
const overviewPath = `/v1/partner/productions/${PARTNER_PRODUCTION_ID}`;
const overview = () => JSON.parse(get(overviewPath).body);
const snapshotPath = () => `/v1/partner/events/${overview().events[0].eventId}/live-snapshot`;
const snapshot = (nowMs) => JSON.parse(get(snapshotPath(), nowMs).body);

/** 응답의 CORS 머리가 요청 출처를 그대로 돌려주는지 */
function assertCors(res) {
  for (const [name, value] of Object.entries(corsHeaders(ORIGIN))) assert.equal(res.headers[name], value, name);
}

test('FE-T27 ⑨-1 공연 개요는 계약의 필수 칸을 채우고 판매 중인 회차 둘을 준다', () => {
  const res = get(overviewPath);
  assert.equal(res.status, 200);
  assert.match(res.headers['content-type'], /^application\/json/);
  assertCors(res);
  const body = JSON.parse(res.body);
  assert.match(PARTNER_PRODUCTION_ID, UUID);
  assert.equal(body.productionId, PARTNER_PRODUCTION_ID);
  for (const key of requiredOf('PartnerProductionDetail')) assert.ok(key in body, key);
  assert.equal(body.saleReview, 'APPROVED');
  assert.ok(enumOf('PartnerProductionDetail', 'progressStage').includes(body.progressStage), body.progressStage);
  assert.equal(body.events.length, 2);
  assert.equal(new Set(body.events.map((e) => e.eventId)).size, 2);
  for (const event of body.events) {
    assert.match(event.eventId, UUID);
    for (const key of requiredOf('PartnerEventDetail')) assert.ok(key in event, key);
    assert.equal(event.saleStatus, 'ON_SALE');
  }
});

test('FE-T27 ⑨-2 판매 현황은 계약에 있는 칸만 쓰고 필수 칸의 값이 맞다', () => {
  for (const { eventId } of overview().events) {
    const res = get(`/v1/partner/events/${eventId}/live-snapshot`);
    assert.equal(res.status, 200, eventId);
    assert.match(res.headers['content-type'], /^application\/json/);
    assert.equal(res.headers['cache-control'], 'no-store');
    assertCors(res);
    const body = JSON.parse(res.body);
    for (const key of requiredOf('LiveSnapshot')) assert.ok(key in body, key);
    assert.deepEqual(Object.keys(body).filter((k) => !propertiesOf('LiveSnapshot').includes(k)), []);
    assert.ok(Number.isInteger(body.sold) && body.sold > 0, `sold ${body.sold}`);
    assert.ok(Number.isInteger(body.remaining) && body.remaining >= 0, `remaining ${body.remaining}`);
    assert.ok(Date.parse(body.asOf) <= NOW, body.asOf);
    const wait = Date.parse(body.nextUpdateAt) - NOW;
    assert.ok(wait > 0 && wait <= MIN, `다음 집계까지 ${wait}ms`);
  }
});

test('FE-T27 ⑨-3 분당 판매는 처음부터 계약의 상한만큼이고 1분씩 이어져 지금에 닿는다', () => {
  const points = snapshot(NOW).soldPerMinute;
  assert.equal(points.length, canon.minutePoints);
  const minutes = points.map((p) => Date.parse(p.minute));
  assert.deepEqual([...new Set(minutes.slice(1).map((m, i) => m - minutes[i]))], [MIN]);
  assert.ok(minutes.at(-1) <= NOW && minutes.at(-1) > NOW - 3 * MIN, points.at(-1).minute);
  assert.deepEqual(points.filter((p) => !Number.isInteger(p.sold) || p.sold < 0), []);
});

test('FE-T27 ⑨-4 같은 1분 안에서는 같은 값이고 1분이 지나면 판매와 그래프가 바뀐다', () => {
  const at = Date.parse('2026-12-17T03:00:00.000Z');
  assert.deepEqual(snapshot(at + 59_999), snapshot(at));
  const before = snapshot(at + 59_999);
  const after = snapshot(at + MIN);
  assert.notEqual(after.sold, before.sold);
  assert.notEqual(after.asOf, before.asOf);
  assert.notDeepEqual(after.soldPerMinute, before.soldPerMinute);
});

test('FE-T27 ⑨-5 정식 길이 내내 1분마다 값이 바뀌고 점 수와 잔여석이 계약을 벗어나지 않는다', () => {
  let previous = null;
  for (let t = 0; t <= canon.partnerMs; t += MIN) {
    const body = snapshot(NOW + t);
    assert.equal(body.soldPerMinute.length, canon.minutePoints, `${t}`);
    assert.ok(Number.isInteger(body.remaining) && body.remaining >= 0, `${t} 잔여석 ${body.remaining}`);
    assert.notEqual(body.sold, previous, `${t} 판매 값이 멈췄다`);
    previous = body.sold;
  }
});

test('FE-T27 ⑨-6 미리 묻기는 204, 모르는 경로·회차·공연·메서드는 503이다', () => {
  const options = partnerLiveResponse({ method: 'OPTIONS', path: snapshotPath(), origin: ORIGIN, nowMs: NOW });
  assert.equal(options.status, 204);
  assert.equal(options.body, undefined);
  assertCors(options);
  const unknown = '0190f3a1-7c2e-7a00-8000-00000000ffff';
  for (const req of [
    { method: 'GET', path: '/v1/partner/not-stubbed' },
    { method: 'GET', path: `/v1/partner/productions/${unknown}` },
    { method: 'GET', path: `/v1/partner/events/${unknown}/live-snapshot` },
    { method: 'GET', path: `${snapshotPath()}/more` },
    { method: 'POST', path: snapshotPath() },
  ]) {
    const res = partnerLiveResponse({ ...req, origin: ORIGIN, nowMs: NOW });
    assert.equal(res.status, 503, `${req.method} ${req.path}`);
    assertCors(res);
  }
});
