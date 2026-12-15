// 공연 상세 장소의 지도 주소와 지도 앱 링크(d5 §5.2 ⑮, ADR-0461)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mapAppLinks, mapEmbedUrl } from './venue-map.ts';
import { toEventDetail } from './detail.ts';

test('VENUE-MAP ① 지도 주소는 공연장을 가운데 두고 표식을 찍는다', () => {
  const u = new URL(mapEmbedUrl({ latitude: 37.5206, longitude: 127.1214 }));
  assert.equal(u.origin, 'https://www.openstreetmap.org');
  assert.equal(u.searchParams.get('marker'), '37.52060,127.12140');
  const [w, s, e, n] = u.searchParams.get('bbox').split(',').map(Number);
  assert.ok(Math.abs((w + e) / 2 - 127.1214) < 1e-5);
  assert.ok(Math.abs((s + n) / 2 - 37.5206) < 1e-5);
});

test('VENUE-MAP ② 주소의 특수 글자는 링크의 경로와 쿼리를 바꾸지 못한다', () => {
  const [kakao, , google] = mapAppLinks('홀 A&B', '서울 1/2?x=1#z');
  assert.equal(new URL(kakao.href).pathname.split('/').length, 4);
  assert.equal(new URL(kakao.href).search, '');
  assert.equal(new URL(google.href).searchParams.get('query'), '서울 1/2?x=1#z 홀 A&B');
});

const base = { eventId: 'e', productionId: 'p', title: 't', startsAt: '2026-12-24T10:00:00Z', openAt: '2026-11-20T11:00:00Z', saleEndsAt: '2026-12-23T10:00:00Z', placeName: '피켓 아레나' };

test('VENUE-MAP ③ 좌표가 없거나 지구 밖 값이면 지도를 그리지 않는다', () => {
  assert.equal(toEventDetail(base).place.location, undefined);
  assert.equal(toEventDetail({ ...base, placeLocation: { latitude: 137, longitude: 127 } }).place.location, undefined);
  assert.deepEqual(toEventDetail({ ...base, placeLocation: { latitude: 37.5, longitude: 127 } }).place.location, { latitude: 37.5, longitude: 127 });
});
