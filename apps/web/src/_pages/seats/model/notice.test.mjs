// SCR-010 좌석 화면의 운영 공지(묶음 F-03-5-lobby, 계획 docs/review/plans/F-03-5-lobby.md §3.3·§4.2, D-4 (나) 소유자 결정 2026-12-05).
// 좌석 화면도 대기 상태 파일 구간 0의 banner를 읽는다(공연 상세 live-sale.ts와 같은 요청 설정, ADR-0272 결정 1 선례). purchase-svc 몫은 없다.
// 화면 없이 순수 함수(응답 → 공지 값, 주소, 배너 차례)와 읽기 운전자(가짜 시계·가짜 받기)를 본다.
// 약속한 공개 인터페이스(model/notice.ts, 상대 경로만 가져와 node --test로 불러진다):
//   seatNoticeUrl(filesOrigin, eventId) → 구간 0 주소
//   nextSeatNotice(prev, httpStatus, body) → string | null  (httpStatus 0 = 연결 실패·시간 한도)
//   createSeatNotice({ eventId, filesOrigin, fetchFile(url, init), now, setTimer(fn, ms) → 취소 함수, random, hidden })
//     → { start(), onVisibility(), stop(), get() → string | null, listen(l) → 끊기 }
//   seatBanners(statusBanner: SeatsView['banner'], notice: string | null) → { kind, text? }[]
// 시간 값은 정본(계획 §3.3: 30초 [가정] 하한 + 0~20% 지터)에서 가져왔다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { seatsView } from './view.ts';

register('../../../shared/lib/test-ts-resolve.mjs', import.meta.url);
const m = await import('./notice.ts').catch((e) => ({ missing: e }));
const need = () => {
  assert.equal(m.missing, undefined, `model/notice.ts를 불러오지 못했다: ${m.missing?.code ?? m.missing}`);
  return m;
};

const BASE = Date.parse('2026-12-24T09:55:00Z');
/** 구간 0 상태 파일(openapi QueueState) */
const file = (o = {}) => ({ serving: 120, servingRate: 1.5, saleStatus: 'ON_SALE', generatedAtMs: BASE, pollHintMs: 0, ...o });

function fakeTime() {
  let now = BASE;
  const timers = [];
  const tick = async () => {
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
  };
  return {
    now: () => now,
    setTimer: (fn, ms) => {
      const t = { at: now + ms, fn };
      timers.push(t);
      return () => {
        const i = timers.indexOf(t);
        if (i >= 0) timers.splice(i, 1);
      };
    },
    tick,
    async advance(ms) {
      const end = now + ms;
      await tick();
      for (;;) {
        timers.sort((a, b) => a.at - b.at);
        const t = timers[0];
        if (!t || t.at > end) break;
        timers.shift();
        now = t.at;
        t.fn();
        await tick();
      }
      now = end;
      await tick();
    },
  };
}

/** 진짜 운전자 + 가짜 시계·가짜 받기. respond(now)가 응답을 내거나 던진다(연결 실패) */
function driver({ random = 0.5, respond = () => ({ status: 200, body: file({ banner: '공지 A' }) }) } = {}) {
  const { createSeatNotice } = need();
  const time = fakeTime();
  const calls = [];
  let hidden = false;
  const reader = createSeatNotice({
    eventId: 'evt 1',
    filesOrigin: 'https://queue-files.example/',
    fetchFile: async (url, init) => {
      calls.push({ url, init, at: time.now() });
      return respond(time.now());
    },
    now: time.now,
    setTimer: time.setTimer,
    random: () => random,
    hidden: () => hidden,
  });
  return {
    time,
    calls,
    reader,
    async setHidden(v) {
      hidden = v;
      reader.onVisibility();
      await time.tick();
    },
  };
}
const gaps = (ts) => ts.slice(1).map((t, i) => t - ts[i]);

test('F035-SB ① 응답 → 공지 값: 200과 글이면 그 글, 200에 banner 없음·공백뿐·404면 없음, 503·500·연결 실패·모양 틀림은 직전 값 유지', async () => {
  const { nextSeatNotice, createSeatNotice } = need();
  assert.equal(typeof createSeatNotice, 'function');
  for (const prev of [null, '이전 공지']) {
    assert.equal(nextSeatNotice(prev, 200, file({ banner: '입장 게이트가 바뀌었습니다' })), '입장 게이트가 바뀌었습니다', `${prev}: 200 글`);
    assert.equal(nextSeatNotice(prev, 200, file()), null, `${prev}: 200 banner 없음`);
    assert.equal(nextSeatNotice(prev, 200, file({ banner: ' \n\t ' })), null, `${prev}: 200 공백뿐`);
    assert.equal(nextSeatNotice(prev, 404, { type: 'https://peaket.example/problems/queue-not-found' }), null, `${prev}: 404`);
    for (const [status, body, label] of [
      [503, undefined, '503'],
      [500, file({ banner: '다른 글' }), '500'],
      [0, undefined, '연결 실패·시간 한도(status 0)'],
      [200, null, '본문 null'],
      [200, undefined, 'JSON 아님'],
      [200, 'banner', '문자열 본문'],
      [200, [file({ banner: '다른 글' })], '배열 본문'],
    ]) {
      assert.equal(nextSeatNotice(prev, status, body), prev, `${prev}: ${label}는 직전 값 유지`);
    }
  }
  // 운전자도 같은 규칙: 503·연결 실패는 남기고 404는 지운다
  let mode = () => ({ status: 200, body: file({ banner: '공지 A' }) });
  const d = driver({ respond: (now) => mode(now) });
  const seen = [];
  d.reader.listen(() => seen.push(d.reader.get()));
  d.reader.start();
  await d.time.tick();
  assert.equal(d.reader.get(), '공지 A');
  assert.ok(seen.includes('공지 A'), '값이 바뀌면 듣는 쪽에 알린다');
  mode = () => ({ status: 503, body: undefined });
  await d.time.advance(36_000);
  assert.equal(d.reader.get(), '공지 A', '503');
  mode = () => {
    throw new TypeError('Failed to fetch');
  };
  await d.time.advance(36_000);
  assert.equal(d.reader.get(), '공지 A', '연결 실패');
  mode = () => ({ status: 404, body: undefined });
  await d.time.advance(36_000);
  assert.equal(d.reader.get(), null, '404');
  assert.equal(d.calls.length, 4);
  d.reader.stop();
});

test('F035-SB ② 읽는 때: 첫 그리기에 한 번, 보이는 동안 [30초, 36초] 간격, 숨긴 동안 없음, 다시 보일 때 마지막 읽기에서 30초가 지났으면 바로 한 번, 멈추면 없음', async () => {
  const firstGap = {};
  for (const random of [0, 0.5, 0.999]) {
    const d = driver({ random });
    const at = () => d.calls.map((c) => c.at);
    d.reader.start();
    await d.time.tick();
    assert.deepEqual(at(), [BASE], `r=${random}: 첫 그리기에 한 번`);
    await d.time.advance(29_999);
    assert.equal(d.calls.length, 1, `r=${random}: 30초 전에는 다시 읽지 않는다`);
    await d.time.advance(36_000 - 29_999);
    assert.equal(d.calls.length, 2, `r=${random}: 36초 안에 다음 읽기`);
    firstGap[random] = at()[1] - at()[0];
    // 숨긴 동안(5분) 읽지 않는다
    await d.setHidden(true);
    await d.time.advance(5 * 60_000);
    assert.equal(d.calls.length, 2, `r=${random}: 숨긴 동안 읽지 않는다`);
    // 다시 보이면(30초 넘음) 바로 한 번
    await d.setHidden(false);
    assert.equal(d.calls.length, 3, `r=${random}: 다시 보이면 바로 한 번`);
    assert.equal(at()[2], d.time.now());
    // 10초 뒤 숨겼다가 5초 뒤 다시 보이면(마지막 읽기에서 15초) 바로 읽지 않는다
    const last = at()[2];
    await d.time.advance(10_000);
    await d.setHidden(true);
    await d.time.advance(5_000);
    await d.setHidden(false);
    assert.equal(d.calls.length, 3, `r=${random}: 30초가 안 지났으면 다시 보여도 읽지 않는다`);
    await d.time.advance(last + 29_999 - d.time.now());
    assert.equal(d.calls.length, 3, `r=${random}: 마지막 읽기에서 30초 전에는 읽지 않는다`);
    await d.time.advance(last + 30_000 + 36_000 - d.time.now());
    assert.ok(d.calls.length >= 4, `r=${random}: 보이는 동안 읽기를 이어 간다`);
    assert.ok(gaps(at()).every((g) => g >= 30_000), `r=${random}: 어느 두 읽기도 30초보다 가깝지 않다 ${gaps(at())}`);
    // 화면을 떠나면(멈춤) 더 읽지 않는다
    d.reader.stop();
    const n = d.calls.length;
    await d.time.advance(5 * 60_000);
    await d.setHidden(true);
    await d.setHidden(false);
    assert.equal(d.calls.length, n, `r=${random}: 멈춘 뒤에는 읽지 않는다`);
  }
  for (const r of [0, 0.5, 0.999]) assert.ok(firstGap[r] >= 30_000 && firstGap[r] <= 36_000, `r=${r}: 간격 ${firstGap[r]}`);
  assert.ok(firstGap[0.999] - firstGap[0] >= 5_000, `0~20% 지터: ${JSON.stringify(firstGap)}`);
});

test('F035-SB ③ 화면 배너: 상태 배너(판매 일시정지 등)와 운영 공지가 함께면 둘 다 있고 차례가 상태 → 공지다. 미리보기 운영 공지 상태는 그대로 그려진다', () => {
  const { seatBanners } = need();
  const NOTICE = '3층 출입구는 닫혀 있습니다';
  assert.deepEqual(seatBanners('sale-paused', NOTICE), [{ kind: 'sale-paused' }, { kind: 'notice', text: NOTICE }], '판매 일시정지 + 공지');
  for (const status of ['degraded', 'reconnecting', 'sale-ended', 'hold-expired']) {
    assert.deepEqual(seatBanners(status, NOTICE), [{ kind: status }, { kind: 'notice', text: NOTICE }], `${status} + 공지(상태 배너가 공지를 가리지 않는다)`);
  }
  assert.deepEqual(seatBanners(null, NOTICE), [{ kind: 'notice', text: NOTICE }], '공지만');
  assert.deepEqual(seatBanners('sale-paused', null), [{ kind: 'sale-paused' }], '상태 배너만');
  assert.deepEqual(seatBanners(null, null), [], '둘 다 없음');
  // 미리보기(?state=운영 공지)는 지금처럼 'notice' 상태 하나(글은 미리보기 문구)
  assert.equal(seatsView('운영 공지').banner, 'notice');
  assert.deepEqual(seatBanners(seatsView('운영 공지').banner, null), [{ kind: 'notice' }]);
  assert.deepEqual(seatBanners(seatsView('판매 일시정지').banner, NOTICE), [{ kind: 'sale-paused' }, { kind: 'notice', text: NOTICE }]);
});

test('F035-SB ④ (D-4 (나)) 주소는 {files}/v1/queues/{eventId}/segment-states/0.json이고 쿠키를 싣지 않으며 브라우저 캐시를 건너뛴다', async () => {
  const { seatNoticeUrl } = need();
  assert.equal(seatNoticeUrl('https://queue-files.example', 'evt-1'), 'https://queue-files.example/v1/queues/evt-1/segment-states/0.json');
  assert.equal(seatNoticeUrl('https://queue-files.example/', 'evt 1/x'), 'https://queue-files.example/v1/queues/evt%201%2Fx/segment-states/0.json', '회차 ID는 인코딩, 끝 빗금 하나는 떼고 쿼리를 붙이지 않는다');
  const d = driver();
  d.reader.start();
  await d.time.tick();
  assert.equal(d.calls.length, 1);
  assert.equal(d.calls[0].url, 'https://queue-files.example/v1/queues/evt%201/segment-states/0.json');
  assert.equal(d.calls[0].init?.credentials, 'omit', '쿠키를 싣지 않는다');
  assert.equal(d.calls[0].init?.cache, 'no-store', '브라우저 HTTP 캐시를 건너뛴다');
  assert.equal(d.calls[0].init?.method ?? 'GET', 'GET');
  d.reader.stop();
});

test('C-T80 ⑤ 좌석 화면은 공지와 함께 온 다음 안내 시각을 읽고, 시각이 없는 새 공지가 오면 앞 시각을 버린다. 읽지 못하면 그대로 둔다', async () => {
  const { nextNoticeOf } = need();
  const next = { atMs: 1_798_704_000_000, texts: { ko: '다음 안내는 20:00에', en: 'at 20:00', ja: '20:00', zh: '20:00' } };
  assert.deepEqual(nextNoticeOf(file({ banner: '공지 A', nextNotice: next })), next);
  assert.equal(nextNoticeOf(file({ nextNotice: next })), null, '공지 글이 없으면 시각도 보이지 않는다');
  assert.equal(nextNoticeOf(file({ banner: '공지 A', nextNotice: { ...next, texts: { ko: '한국어만' } } })), null);
  const answers = [{ status: 200, body: file({ banner: '공지 A', nextNotice: next }) }, { status: 503 }, { status: 200, body: file({ banner: '공지 A' }) }];
  const d = driver({ respond: () => answers.shift() ?? { status: 503 } });
  const seen = [];
  d.reader.listen(() => seen.push(d.reader.next()?.atMs ?? null));
  d.reader.start();
  await d.time.advance(36_000 * 3);
  assert.deepEqual(seen, [next.atMs, null], '503은 앞 시각을 남기고, 시각이 없는 공지는 지운다');
});
