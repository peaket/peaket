// F0112U ①~③ 브라우저 오류 사건을 허용 칸만으로 다시 만든다: 주소 바꾸기·글 바꾸기·칸 목록
// (FIX-sentry-frame-url-2026-12-14, OPS-070, V-T39 ②, docs/observability.md §11 '브라우저 사건은 허용 칸만으로 다시 만든다'·§7, ADR-0457).
// 브라우저(beforeSend)와 수집기가 같은 함수를 부른다. 브라우저는 자기 출처와 경로 틀을 넘기고, 수집기는 둘 다 모른 채 부른다.
// 단언 값은 정본 §11과 계획의 표에서 가져왔다. 바깥 경계가 없는 순수 함수라 가짜가 없다.
import { describe, expect, it } from 'vitest';
import { PEAKET_ENVS } from '../src/config.js';
import { cleanEventText, cleanEventUrl, rebuildBrowserEvent, routeTemplate, type BrowserEventRules } from '../src/browser-event.js';

const ORIGIN = 'https://www.peaket.example';
const BROWSER: BrowserEventRules = { origin: ORIGIN, routes: ['/', '/search', '/events/new', '/events/[id]', '/booking/[eventId]/seats', '/my/tickets/[ticketId]'] };

/** 사건 어디에도 남으면 안 되는 값. 토큰·이메일·전화·검색어·조각·경로 속 ID·UUID·서명 토큰 */
const SECRET = {
  token: 'query-secret-3302',
  hash: 'frag-secret-8841',
  pathId: 'evt-lumen-1025',
  search: '아이유',
  searchEncoded: encodeURIComponent('아이유'),
  email: 'fan.secret@example.com',
  phone: '010-5555-0199',
  phoneE164: '+821055550199',
  uuid: '0194b080-0000-7000-8000-0000000000e1',
  ulid: '01JF8Z7Q9X3K5M2N4P6R8T0V1W',
  jwt: 'eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJhY2N0In0.c2lnbmF0dXJl',
} as const;
const PAGE = `${ORIGIN}/events/${SECRET.pathId}?token=${SECRET.token}&q=${SECRET.search}#${SECRET.hash}`;

/** 결과 전체를 글로 바꿔, 안쪽 칸까지 어느 값도 남지 않았는지 본다 */
function expectNoSecrets(out: unknown, what: string) {
  const text = typeof out === 'string' ? out : JSON.stringify(out);
  for (const [name, value] of Object.entries(SECRET)) expect(text.includes(value), `${what}: ${name}이 남았다 → ${text.slice(0, 600)}`).toBe(false);
}

describe('F0112U ① 주소', () => {
  /** [들어온 것, 브라우저가 내는 것, 수집기가 내는 것] */
  const cases: Array<[string, string, string]> = [
    // 파일이 아닌 표시는 그대로
    ['<anonymous>', '<anonymous>', '<anonymous>'],
    ['[native code]', '[native code]', '[native code]'],
    ['native', 'native', 'native'],
    ['?', '?', '?'],
    // 우리 정적 파일: 출처와 경로는 남고 쿼리·조각만 빠진다
    [`${ORIGIN}/_next/static/chunks/a.js?dpl=d1`, `${ORIGIN}/_next/static/chunks/a.js`, `${ORIGIN}/_next/static/chunks/a.js`],
    [`${ORIGIN}/assets/index-BSWYb6D8.js?token=${SECRET.token}#${SECRET.hash}`, `${ORIGIN}/assets/index-BSWYb6D8.js`, `${ORIGIN}/assets/index-BSWYb6D8.js`],
    [`${ORIGIN}/assets/487.95f39ef7.chunk.mjs`, `${ORIGIN}/assets/487.95f39ef7.chunk.mjs`, `${ORIGIN}/assets/487.95f39ef7.chunk.mjs`],
    [`${ORIGIN}/remotes/remote-purchase/0a1b2c.js`, `${ORIGIN}/remotes/remote-purchase/0a1b2c.js`, `${ORIGIN}/remotes/remote-purchase/0a1b2c.js`],
    [`${ORIGIN}/assets/zxing_reader-9h.wasm:wasm-function[12]`, `${ORIGIN}/assets/zxing_reader-9h.wasm:wasm-function[12]`, `${ORIGIN}/assets/zxing_reader-9h.wasm:wasm-function[12]`],
    [`${ORIGIN}/seed-color-mode.js`, `${ORIGIN}/seed-color-mode.js`, `${ORIGIN}/seed-color-mode.js`],
    [`${ORIGIN}/sw.js?v=1`, `${ORIGIN}/sw.js`, `${ORIGIN}/sw.js`],
    [`${ORIGIN}/push/sw.js`, `${ORIGIN}/push/sw.js`, `${ORIGIN}/push/sw.js`],
    [`https://u:p@www.peaket.example/assets/a.js`, `${ORIGIN}/assets/a.js`, `${ORIGIN}/assets/a.js`],
    // 화면 주소: 브라우저는 경로 틀, 수집기는 출처만
    [PAGE, 'app:///events/[id]', `${ORIGIN}/(path)`],
    [`HTTPS://WWW.PEAKET.EXAMPLE/events/${SECRET.pathId}?token=${SECRET.token}`, 'app:///events/[id]', `${ORIGIN}/(path)`],
    [`https://u:p@www.peaket.example/events/${SECRET.pathId}`, 'app:///events/[id]', `${ORIGIN}/(path)`],
    [`${ORIGIN}/events/new`, 'app:///events/new', `${ORIGIN}/(path)`],
    [`${ORIGIN}/?ref=${SECRET.token}`, 'app:///', `${ORIGIN}/(path)`],
    [`${ORIGIN}/fans/${SECRET.pathId}/orders`, 'app:///(unknown)', `${ORIGIN}/(path)`],
    // 정적 파일처럼 보이지만 아닌 것
    [`${ORIGIN}/events/1/assets/x.js`, 'app:///(unknown)', `${ORIGIN}/(path)`],
    [`${ORIGIN}/assets/../events/${SECRET.pathId}`, 'app:///events/[id]', `${ORIGIN}/(path)`],
    [`${ORIGIN}/assets/%2e%2e/events/${SECRET.pathId}`, 'app:///events/[id]', `${ORIGIN}/(path)`],
    [`${ORIGIN}/assets/..%2fevents%2f${SECRET.pathId}.js`, 'app:///(unknown)', `${ORIGIN}/(path)`],
    [`${ORIGIN}/assets/a.js/${SECRET.pathId}`, 'app:///(unknown)', `${ORIGIN}/(path)`],
    [`${ORIGIN}/assets/report-${SECRET.pathId}.pdf`, 'app:///(unknown)', `${ORIGIN}/(path)`],
    [`${ORIGIN}/sw.js/${SECRET.pathId}`, 'app:///(unknown)', `${ORIGIN}/(path)`],
    // 바깥 주소는 출처만. 브라우저는 자기 출처의 정적 파일만 남긴다(수집기는 출처를 모른다)
    ['https://cdn.other.example/assets/x.js?k=1', 'https://cdn.other.example/(path)', 'https://cdn.other.example/assets/x.js'],
    [`https://u:p@host.example/x/${SECRET.pathId}?token=${SECRET.token}`, 'https://host.example/(path)', 'https://host.example/(path)'],
    [`http://localhost:3000/events/${SECRET.pathId}`, 'http://localhost:3000/(path)', 'http://localhost:3000/(path)'],
    // 이미 바꾼 주소
    ['app:///events/[id]', 'app:///events/[id]', 'app:///events/[id]'],
    ['app:///booking/[eventId]/seats', 'app:///booking/[eventId]/seats', 'app:///booking/[eventId]/seats'],
    ['app:///', 'app:///', 'app:///'],
    ['app:///(unknown)', 'app:///(unknown)', 'app:///(unknown)'],
    ['app:///(other)', 'app:///(other)', 'app:///(other)'],
    [`app:///events/${SECRET.pathId}`, 'app:///(unknown)', 'app:///(unknown)'],
    // 스킴 없는 주소는 https: 주소로 본다(감독 결정 2026-12-14, 정본 §11). 호스트 꼴이 아니면 주소로 치지 않는다
    [`//www.peaket.example/events/${SECRET.pathId}?token=${SECRET.token}`, 'app:///events/[id]', `${ORIGIN}/(path)`],
    ['//u:p@host.example/x', 'https://host.example/(path)', 'https://host.example/(path)'],
    [`//${SECRET.pathId}/x`, 'app:///(other)', 'app:///(other)'],
    // 그 밖
    [`blob:${ORIGIN}/${SECRET.uuid}`, 'app:///(other)', 'app:///(other)'],
    [`data:text/javascript,${SECRET.token}`, 'app:///(other)', 'app:///(other)'],
    // SDK는 data: 주소를 꺾쇠로 싸서 준다(integrations/globalhandlers.js)
    [`<data:text/javascript,${SECRET.token}>`, 'app:///(other)', 'app:///(other)'],
    [`chrome-extension://${SECRET.token}/content.js`, 'app:///(other)', 'app:///(other)'],
    [`file:///C:/Users/${SECRET.pathId}/a.js`, 'app:///(other)', 'app:///(other)'],
    [`ws://rt.peaket.example/ws?ticket=${SECRET.token}`, 'app:///(other)', 'app:///(other)'],
    [`/events/${SECRET.pathId}?token=${SECRET.token}`, 'app:///(other)', 'app:///(other)'],
    [`https://[${SECRET.token}`, 'app:///(other)', 'app:///(other)'],
    ['', 'app:///(other)', 'app:///(other)'],
  ];

  it('F0112U ① 정적 파일은 쿼리만 떼고, 화면 주소는 경로 틀(브라우저)이나 출처(수집기)로, 바깥 주소는 출처만 남긴다', () => {
    for (const [url, browser, collector] of cases) {
      expect(cleanEventUrl(url, BROWSER), `브라우저 ${url}`).toBe(browser);
      expect(cleanEventUrl(url), `수집기 ${url}`).toBe(collector);
    }
  });

  it('F0112U ① 한 번 바꾼 주소는 브라우저와 수집기 어느 쪽에서 다시 바꿔도 그대로다', () => {
    for (const [url] of cases) {
      const once = cleanEventUrl(url, BROWSER);
      expect(cleanEventUrl(once, BROWSER), `브라우저 두 번 ${url}`).toBe(once);
      expect(cleanEventUrl(once), `브라우저 → 수집기 ${url}`).toBe(once);
      const collected = cleanEventUrl(url);
      expect(cleanEventUrl(collected), `수집기 두 번 ${url}`).toBe(collected);
    }
  });

  it('F0112U ① 경로 틀은 고정 조각이 많은 것을 고르고, 쿼리·조각을 쓰지 않고, 모르면 (unknown)이다', () => {
    const routes = BROWSER.routes!;
    expect(routeTemplate(PAGE, routes)).toBe('/events/[id]');
    expect(routeTemplate(`${ORIGIN}/events/new?x=1`, routes)).toBe('/events/new');
    expect(routeTemplate(`${ORIGIN}/fans/${SECRET.pathId}`, routes)).toBe('(unknown)');
    expect(routeTemplate('https://[', routes)).toBe('(unknown)');
  });
});

describe('F0112U ② 글', () => {
  /** [들어온 글, 브라우저, 수집기] */
  const cases: Array<[string, string, string]> = [
    // 덩어리·모듈을 받지 못한 글은 파일 이름이 남아야 원인을 찾는다
    [`Failed to fetch dynamically imported module: ${ORIGIN}/assets/page-Ab1.js?dpl=d1`, `Failed to fetch dynamically imported module: ${ORIGIN}/assets/page-Ab1.js`, `Failed to fetch dynamically imported module: ${ORIGIN}/assets/page-Ab1.js`],
    [`Loading chunk 12 failed. (error: ${ORIGIN}/_next/static/chunks/12.js)`, `Loading chunk 12 failed. (error: ${ORIGIN}/_next/static/chunks/12.js)`, `Loading chunk 12 failed. (error: ${ORIGIN}/_next/static/chunks/12.js)`],
    // replaceState 거절: 바깥 주소와 화면 주소가 한 글에 있다
    [
      `Failed to execute 'replaceState' on 'History': A history state object with URL 'https://evil.example/login?token=${SECRET.token}' cannot be created in a document with URL '${PAGE}'.`,
      "Failed to execute 'replaceState' on 'History': A history state object with URL 'https://evil.example/(path)' cannot be created in a document with URL 'app:///events/[id]'.",
      `Failed to execute 'replaceState' on 'History': A history state object with URL 'https://evil.example/(path)' cannot be created in a document with URL '${ORIGIN}/(path)'.`,
    ],
    [`(${ORIGIN}/events/${SECRET.pathId}?token=${SECRET.token}).`, '(app:///events/[id]).', `(${ORIGIN}/(path)).`],
    // 상대 주소: 쿼리·조각을 떼고 판(v1) 말고 숫자가 든 조각은 [id]
    [`GET /v1/orders/${SECRET.uuid}?q=${SECRET.search} 실패`, 'GET /v1/orders/[id] 실패', 'GET /v1/orders/[id] 실패'],
    [`이동 실패 /events/${SECRET.pathId}/holds#${SECRET.hash}`, '이동 실패 /events/[id]/holds', '이동 실패 /events/[id]/holds'],
    // 쿼리가 없는 상대 주소도 고정 낱말만 남긴다(감독 결정 2026-12-14, 정본 §11). ID의 꼴을 찾지 않으므로 처음 보는 꼴도 막힌다
    [`이동 실패 /events/${SECRET.pathId}`, '이동 실패 /events/[id]', '이동 실패 /events/[id]'],
    [`/my/tickets/${SECRET.ulid}/reissue`, '/my/tickets/[id]/reissue', '/my/tickets/[id]/reissue'],
    ['/orders/1', '/orders/[id]', '/orders/[id]'],
    [`/search/${SECRET.search}`, '/search/[id]', '/search/[id]'],
    [`/search/${SECRET.searchEncoded}`, '/search/[id]', '/search/[id]'],
    ['/x/AbCdEfGhIjKlMnOpQrStUvWx', '/x/[id]', '/x/[id]'],
    [`'/events/${SECRET.pathId}'.`, "'/events/[id]'.", "'/events/[id]'."],
    [`요청 실패 (url=/events/${SECRET.pathId}, next:/my/tickets/${SECRET.uuid})`, '요청 실패 (url=/events/[id], next:/my/tickets/[id])', '요청 실패 (url=/events/[id], next:/my/tickets/[id])'],
    // 따옴표·괄호 바로 뒤의 상대 주소와 쿼리 붙은 상대 정적 파일
    [`{"url":"/events/${SECRET.pathId}"}`, '{"url":"/events/[id]"}', '{"url":"/events/[id]"}'],
    [`(/events/${SECRET.pathId})`, '(/events/[id])', '(/events/[id])'],
    [`/assets/a.js?token=${SECRET.token}`, '/assets/a.js', '/assets/a.js'],
    // 스킴 없는 주소: 상대 주소 규칙이 빗금 둘을 건너뛰면 토큰과 ID가 글자 그대로 나간다(시험 리뷰 RV-01)
    [`이동 실패 //www.peaket.example/events/${SECRET.pathId}?token=${SECRET.token}`, '이동 실패 app:///events/[id]', `이동 실패 ${ORIGIN}/(path)`],
    [`실패://www.peaket.example/events/${SECRET.pathId}`, '실패:app:///events/[id]', `실패:${ORIGIN}/(path)`],
    [`//www.peaket.example/assets/a.js?token=${SECRET.token}`, `${ORIGIN}/assets/a.js`, `${ORIGIN}/assets/a.js`],
    [`//${SECRET.pathId}/x`, 'app:///(other)', 'app:///(other)'],
    // 우리 정적 파일과 고정 낱말·판은 남는다. 주소가 아닌 빗금도 그대로다
    ...['/assets/page-Ab1.js', '/remotes/queue/0a1b2c3d4e5f/remoteEntry.js', '/v1/seller-profile-change-decisions', '/_t/err', '1/2 실패', '초당 3/4건', '</div>'].map((s): [string, string, string] => [s, s, s]),
    // UUID·ULID와 서명 토큰 꼴
    [`주문 ${SECRET.ulid} 없음`, '주문 [ID] 없음', '주문 [ID] 없음'],
    [`주문 ${SECRET.uuid} 없음`, '주문 [ID] 없음', '주문 [ID] 없음'],
    [`주문 ${SECRET.uuid.toUpperCase()} 없음`, '주문 [ID] 없음', '주문 [ID] 없음'],
    [`Bearer ${SECRET.jwt} 만료`, 'Bearer [REDACTED] 만료', 'Bearer [REDACTED] 만료'],
    // 쿼리 속 이메일: 주소를 먼저 바꾸지 않으면 가린 글 뒤의 쿼리가 남는다
    [`${ORIGIN}/search?email=${SECRET.email}&q=${SECRET.search} 로딩 실패`, 'app:///search 로딩 실패', `${ORIGIN}/(path) 로딩 실패`],
    // 로그인 정보가 든 주소: 이메일 꼴 가림을 먼저 걸면 호스트까지 지워져 주소로 읽지 못한다
    [`받지 못함 https://u:p@host.example.com/x/${SECRET.pathId}?token=${SECRET.token} (504)`, '받지 못함 https://host.example.com/(path) (504)', '받지 못함 https://host.example.com/(path) (504)'],
    [`연결 끊김 wss://rt.peaket.example/ws?ticket=${SECRET.token}`, '연결 끊김 app:///(other)', '연결 끊김 app:///(other)'],
    // §7의 꼴 가림은 그대로 건다
    [`주문 실패 ${SECRET.email} ${SECRET.phone}`, '주문 실패 [REDACTED] [REDACTED]', '주문 실패 [REDACTED] [REDACTED]'],
    // 주소가 없는 글과 오류 번호는 그대로
    ['Minified React error #418', 'Minified React error #418', 'Minified React error #418'],
    ["Cannot read properties of undefined (reading 'seats')", "Cannot read properties of undefined (reading 'seats')", "Cannot read properties of undefined (reading 'seats')"],
    [
      'Minified React error #418; visit https://react.dev/errors/418?args[]=HTML&args[]= for the full message',
      'Minified React error #418; visit https://react.dev/(path) for the full message',
      'Minified React error #418; visit https://react.dev/(path) for the full message',
    ],
  ];

  it('F0112U ② 글 속 주소·상대 주소·UUID·토큰을 바꾸고 파일 이름과 오류 번호는 남긴다', () => {
    for (const [text, browser, collector] of cases) {
      expect(cleanEventText(text, BROWSER), `브라우저 ${text}`).toBe(browser);
      expect(cleanEventText(text), `수집기 ${text}`).toBe(collector);
    }
  });

  it('F0112U ② 어느 값도 남지 않고, 두 번 걸어도 결과가 같다', () => {
    for (const [text] of cases) {
      for (const rules of [BROWSER, undefined]) {
        const once = cleanEventText(text, rules);
        expectNoSecrets(once, text);
        expect(cleanEventText(once, rules), text).toBe(once);
        expect(cleanEventText(once), text).toBe(once);
      }
    }
  });

  it('F0112U ② 4,096자에서 자르고, 자른 자리에 걸친 주소의 값도 남기지 않는다', () => {
    // 4,096자 [가정]과 끝 토막 256자는 정본 §7 '오류 수집 가림 꼴'이다. 잘리지 않은 글은 손대지 않는다
    expect(cleanEventText('가'.repeat(4_096))).toBe('가'.repeat(4_096));
    expect(cleanEventText('가'.repeat(4_097))).toBe('가'.repeat(4_096 - 256));
    expect(cleanEventText(`${'가'.repeat(4_000)} ${'나'.repeat(200)}`)).toBe('가'.repeat(4_000));
    for (const room of [20, 45, 70, 90]) {
      const out = cleanEventText(`${'가'.repeat(4_096 - room)} ${PAGE}`, BROWSER);
      for (const part of ['evt-lumen', 'query-secret', 'token=']) expect(out.includes(part), `${room}자 남음: ${out.slice(-120)}`).toBe(false);
    }
  });
});

describe('F0112U ② 긴 글', () => {
  // 잘린 이메일·전화번호·카드 번호는 꼴에 맞지 않아 가려지지 않는다. 그래서 잘린 끝 토막을 버린다(정본 §7, 시험 리뷰 RV-04)
  const VALUES = [SECRET.email, SECRET.phone, SECRET.phoneE164, '4111 1111 1111 1111'];

  it('F0112U ② 이메일·전화·카드 번호가 자른 자리 어디에 걸려도 앞부분이 남지 않는다', () => {
    for (const value of VALUES) {
      for (let inside = 1; inside <= value.length + 1; inside += 1) {
        const out = cleanEventText(`${'가'.repeat(4_096 - 1 - inside)} ${value} 뒤의 글 ${'나'.repeat(300)}`);
        expect(out.includes(value.slice(0, 4)), `${value} ${inside}자까지: …${out.slice(-40)}`).toBe(false);
        // 네 글자가 안 되는 앞부분도 끝에 걸려 있지 않다
        expect(out.endsWith(value.slice(0, Math.min(inside, 3))), `${value} ${inside}자까지: …${out.slice(-40)}`).toBe(false);
        expect(out.startsWith('가'.repeat(3_700)), '앞의 글까지 버렸다').toBe(true);
      }
    }
  });

  it('F0112U ② 빈칸 없는 긴 글에서 끝 토막을 버리는 자리에 걸린 이메일도 남지 않는다(가린 뒤에 버린다)', () => {
    for (let inside = 1; inside < SECRET.email.length; inside += 1) {
      const out = cleanEventText(`${'가'.repeat(4_096 - 256 - inside)}${SECRET.email}${'나'.repeat(400)}`);
      expect(out.includes(SECRET.email.slice(0, Math.max(3, Math.min(inside, 4)))), `${inside}자: …${out.slice(-40)}`).toBe(false);
    }
  });

  it('F0112U ② 바꾸기 전의 글에서 자른다: 4,096자 뒤의 글은 앞의 값이 짧게 바뀌어도 나가지 않는다', () => {
    // 다 바꾼 뒤에 자르면 긴 주소가 줄어든 만큼 뒤의 글이 딸려 온다. 시간을 재지 않고도 차례가 갈린다
    const out = cleanEventText(`앞의 글 ${ORIGIN}/search?q=${'a'.repeat(5_000)} 뒤의글 끝 끝 끝`, BROWSER);
    expect(out).toContain('앞의 글');
    expect(out).not.toContain('뒤의글');
  });

  // real-time: 되돌아가며 맞추는 정규식이 길이의 제곱으로 느려지면 수십 초 멈춘다. 5초는 정상(수십 ms)과 두 자릿수 넘게 떨어진 상한이다 FIX-sentry-frame-url-2026-12-14
  it.each([
    ['a 되풀이', 'a'], ['x@ 뒤의 a', 'a', 'x@'], ['x@ 뒤의 1.', '1.', 'x@'], ['빗금', '/'], ['빗금 둘', '//'], ['/a', '/a'],
    ['https://', 'https://'], ['eyJ', 'eyJ'], ['16진', '0123456789abcdef'],
  ])('F0112U ② 60,000자를 넣어도 5초 안에 끝난다(정규식보다 먼저 자른다): %s', (_what, unit, head = '') => {
    const text = `${head}${unit.repeat(Math.ceil(60_000 / unit.length))}`.slice(0, 60_000);
    const started = performance.now();
    const out = cleanEventText(text, BROWSER);
    expect(performance.now() - started).toBeLessThan(5_000);
    expect(out.length).toBeLessThanOrEqual(4_096);
  }, 120_000);
});

describe('F0112U ③ 칸', () => {
  /** 남길 수 있는 칸을 모두 채우고, 그 안팎에 화면 주소를 넣은 사건. 칸은 계획 '남는 칸마다 무엇이 들어올 수 있나' 표의 줄 그대로다 */
  const full = () => ({
    event_id: 'a'.repeat(32),
    timestamp: 1_766_000_000.25,
    platform: 'javascript',
    level: 'error',
    release: 'dpl-123',
    environment: 'production',
    exception: {
      values: [
        {
          type: 'TypeError',
          value: `주문 실패 ${PAGE} ${SECRET.email} ${SECRET.phoneE164}`,
          module: PAGE,
          thread_id: PAGE,
          raw_stacktrace: { frames: [{ filename: PAGE }] },
          mechanism: {
            type: 'auto.browser.global_handlers.onerror', handled: false, synthetic: true, source: 'cause', exception_id: 1, parent_id: 0, is_exception_group: false,
            data: { url: PAGE }, description: PAGE, help_link: PAGE, meta: { errno: { name: PAGE } },
          },
          stacktrace: {
            frames_omitted: PAGE,
            registers: { pc: PAGE },
            frames: [
              {
                filename: PAGE, function: '?', lineno: 1, colno: 2, in_app: true,
                abs_path: PAGE, module: PAGE, raw_function: PAGE, context_line: PAGE, pre_context: [PAGE], post_context: [PAGE], vars: { token: SECRET.token }, debug_id: SECRET.uuid, source_link: PAGE,
              },
              { filename: `${ORIGIN}/_next/static/chunks/a.js?dpl=d1`, function: 'async Seats.<anonymous>', lineno: 10, colno: 0, in_app: false },
              { filename: '<anonymous>', function: `열기 (${PAGE})`, lineno: -1, colno: 1.5, in_app: PAGE },
            ],
          },
        },
      ],
      other: PAGE,
    },
    message: `알림 ${PAGE}`,
    fingerprint: ['checkout', PAGE, SECRET.phone],
    transaction: `/events/${SECRET.pathId}`,
    tags: { route: '/events/[id]', browserTraceId: 'b'.repeat(32), path: PAGE, email: SECRET.email },
    user: { id: 'AcctRef22_AcctRef22-Ab', email: SECRET.email, ip_address: '203.0.113.77', username: SECRET.pathId },
    contexts: {
      browser: { name: 'Chrome', version: '141.0', type: PAGE },
      os: { name: 'Windows', version: '11', kernel_version: PAGE },
      device: { family: 'Desktop', model: 'PC', brand: 'Peaket', name: 'Desk', device_unique_identifier: SECRET.uuid },
      trace: { trace_id: 'c'.repeat(32), span_id: 'd'.repeat(16), parent_span_id: 'e'.repeat(16), op: PAGE, data: { 'url.full': PAGE } },
      request: { url: PAGE },
      culture: { timezone: PAGE },
    },
    sdk: { name: 'sentry.javascript.browser', version: '11.15.0', settings: { infer_ip: 'auto', url: PAGE }, packages: [{ name: PAGE }], integrations: [PAGE] },
    request: { url: PAGE, query_string: `token=${SECRET.token}`, headers: { Referer: PAGE } },
    breadcrumbs: [{ message: PAGE, data: { to: PAGE } }],
    extra: { note: PAGE },
    server_name: PAGE,
    logger: PAGE,
    dist: PAGE,
    modules: { a: PAGE },
    logentry: { message: PAGE },
    debug_meta: { images: [{ type: 'sourcemap', code_file: PAGE, debug_id: SECRET.uuid }] },
  });
  /** 브라우저가 내야 하는 사건 전체 */
  const EXPECTED = {
    event_id: 'a'.repeat(32),
    timestamp: 1_766_000_000.25,
    platform: 'javascript',
    level: 'error',
    release: 'dpl-123',
    environment: 'production',
    exception: {
      values: [
        {
          type: 'TypeError',
          value: '주문 실패 app:///events/[id] [REDACTED] [REDACTED]',
          mechanism: { type: 'auto.browser.global_handlers.onerror', handled: false, synthetic: true, source: 'cause', exception_id: 1, parent_id: 0, is_exception_group: false },
          stacktrace: {
            frames: [
              { filename: 'app:///events/[id]', function: '?', lineno: 1, colno: 2, in_app: true },
              { filename: `${ORIGIN}/_next/static/chunks/a.js`, function: 'async Seats.<anonymous>', lineno: 10, colno: 0, in_app: false },
              { filename: '<anonymous>', function: '?' },
            ],
          },
        },
      ],
    },
    message: '알림 app:///events/[id]',
    fingerprint: ['checkout', 'app:///events/[id]', '[REDACTED]'],
    tags: { route: '/events/[id]', browserTraceId: 'b'.repeat(32) },
    user: { id: 'AcctRef22_AcctRef22-Ab' },
    contexts: {
      browser: { name: 'Chrome', version: '141.0' },
      os: { name: 'Windows', version: '11' },
      device: { family: 'Desktop', model: 'PC', brand: 'Peaket', name: 'Desk' },
      trace: { trace_id: 'c'.repeat(32), span_id: 'd'.repeat(16), parent_span_id: 'e'.repeat(16) },
    },
    sdk: { name: 'sentry.javascript.browser', version: '11.15.0', settings: { infer_ip: 'never' } },
  };
  type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
  const plain = (v: unknown) => JSON.parse(JSON.stringify(v)) as Json;
  /** 객체마다(배열 안까지) 다음 판의 SDK가 더할 수 있는 모르는 칸을 넣는다 */
  const withUnknownKeys = (v: Json): Json => {
    if (Array.isArray(v)) return v.map(withUnknownKeys);
    if (v === null || typeof v !== 'object') return v;
    return { ...Object.fromEntries(Object.entries(v).map(([k, x]) => [k, withUnknownKeys(x)])), zz_next: PAGE, zz_next_object: { deep: [PAGE, { token: SECRET.token }] } };
  };
  /** 글 칸을 모두(안쪽까지) value로 바꾼다 */
  const everyText = (v: Json, value: string): Json => {
    if (Array.isArray(v)) return v.map((x) => everyText(x, value));
    if (v !== null && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, everyText(x, value)]));
    return typeof v === 'string' ? value : v;
  };

  it('F0112U ③ 허용 칸만 남고 화면 주소는 경로 틀이 되며, 정적 파일·줄·칸·함수 이름은 남는다', () => {
    const out = rebuildBrowserEvent(full(), BROWSER);
    expect(plain(out)).toEqual(plain(EXPECTED));
    expectNoSecrets(out, '브라우저');
  });

  it('F0112U ③ 어느 깊이에 모르는 칸이 새로 생겨도 결과가 같다', () => {
    expect(plain(rebuildBrowserEvent(withUnknownKeys(plain(full())), BROWSER))).toEqual(plain(EXPECTED));
  });

  it('F0112U ③ 모든 글 칸이 화면 주소·토큰·개인정보로 채워져도 결과 어디에도 남지 않는다(브라우저·수집기)', () => {
    const mixed = `실패 ${PAGE} /events/${SECRET.pathId}?q=${SECRET.search} ${SECRET.email} ${SECRET.phone} ${SECRET.phoneE164} ${SECRET.uuid} ${SECRET.jwt}`;
    for (const rules of [BROWSER, undefined]) {
      const who = rules ? '브라우저' : '수집기';
      expectNoSecrets(rebuildBrowserEvent(everyText(plain(full()), mixed), rules), `${who} 섞은 글`);
      // 값 하나가 칸을 통째로 차지해도 남지 않는다
      for (const [name, value] of Object.entries({ PAGE, email: SECRET.email, phone: SECRET.phone, phoneE164: SECRET.phoneE164, uuid: SECRET.uuid, ulid: SECRET.ulid, jwt: SECRET.jwt, relative: `/events/${SECRET.pathId}?token=${SECRET.token}`, relativeOnly: `/events/${SECRET.pathId}` })) {
        expectNoSecrets(rebuildBrowserEvent(everyText(plain(full()), value), rules), `${who} ${name}`);
      }
    }
  });

  it('F0112U ③ 글 칸에 객체·배열이, 수·참거짓 칸에 글이 들어와도 던지지 않고 값을 흘리지 않는다', () => {
    const everyLeaf = (v: Json, value: Json): Json => {
      if (Array.isArray(v)) return v.map((x) => everyLeaf(x, value));
      if (v !== null && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, everyLeaf(x, value)]));
      return value;
    };
    const withObjectMessage = { ...full(), message: { message: 'a', formatted: 'b', params: ['c', 4, true] } };
    for (const [what, value] of [['글', PAGE], ['배열', [PAGE]], ['객체', { a: PAGE }]] as const) {
      for (const event of [full(), withObjectMessage]) {
        for (const rules of [BROWSER, undefined]) {
          const out = rebuildBrowserEvent(everyLeaf(plain(event), value as Json), rules);
          expectNoSecrets(out, `모든 잎이 ${what}`);
          // 안쪽에 객체째 남은 것도 없다
          expect(JSON.stringify(out), `모든 잎이 ${what}`).not.toContain('"a":');
        }
      }
    }
  });

  it('F0112U ③ 꼴이 틀린 값은 버리거나 정한 값으로 바꾼다', () => {
    const one = (patch: Record<string, unknown>) => plain(rebuildBrowserEvent({ ...full(), ...patch }, BROWSER)) as Record<string, Json>;
    for (const [key, bad] of [['event_id', PAGE], ['event_id', 'A'.repeat(31)], ['timestamp', PAGE], ['platform', 'node'], ['level', PAGE], ['release', PAGE], ['release', SECRET.email], ['release', SECRET.phone], ['release', 'a'.repeat(39)], ['release', 'a'.repeat(41)], ['release', 'dpl-'], ['release', `dpl-${'a'.repeat(41)}`], ['environment', PAGE], ['environment', 'qa'], ['environment', 'Prod'], ['environment', SECRET.email]] as const) {
      expect(one({ [key]: bad })[key], `${key}=${bad.slice(0, 20)}`).toBeUndefined();
    }
    // 설정값 칸의 꼴과 목록은 정본 §11 '설정값 칸'이다
    for (const release of ['0123456789abcdef0123456789abcdef01234567', 'dpl-9', `dpl-${'a'.repeat(40)}`]) expect(one({ release }).release).toBe(release);
    const environments = ['local', 'ci', 'demo', 'staging', 'prod'];
    expect([...PEAKET_ENVS].sort(), '플랫폼의 환경 목록이 정본 §11과 다르다').toEqual([...environments].sort());
    for (const environment of [...environments, 'production']) expect(one({ environment }).environment).toBe(environment);
    expect(one({ user: { id: 'AcctRef22_AcctRef22-Ab' } }).user).toEqual({ id: 'AcctRef22_AcctRef22-Ab' });
    for (const id of [PAGE, SECRET.email, SECRET.phone, SECRET.uuid, 'x'.repeat(21), 'x'.repeat(23), `${'x'.repeat(21)}/`, 7, '']) expect(one({ user: { id } }).user, String(id).slice(0, 20)).toBeUndefined();
    expect(one({ tags: { route: `/events/${SECRET.pathId}`, browserTraceId: 'zz' } }).tags).toEqual({ route: '(unknown)' });
    expect(one({ contexts: { trace: { trace_id: PAGE, span_id: 'd'.repeat(16) } } }).contexts).toEqual({ trace: { span_id: 'd'.repeat(16) } });
    const typed = (type: unknown) => (one({ exception: { values: [{ type, value: 'x' }] } }).exception as { values: Array<{ type?: Json }> }).values[0]!.type;
    expect(typed('ChunkLoadError')).toBe('ChunkLoadError');
    for (const bad of [PAGE, '오류 이름', 'E'.repeat(101)]) expect(typed(bad), bad.slice(0, 20)).toBe('Error');
    // 객체 꼴 message는 세 칸만
    expect(one({ message: { message: `a ${PAGE}`, formatted: PAGE, params: [PAGE], other: PAGE } }).message).toEqual({ message: 'a app:///events/[id]', formatted: 'app:///events/[id]', params: ['app:///events/[id]'] });
  });

  it('F0112U ③ 예외는 6개, 프레임은 50개까지이고, 넘으면 둘 다 뒤쪽이 남는다', () => {
    const frame = (n: number) => ({ filename: `${ORIGIN}/assets/a.js`, function: 'f', lineno: n, colno: 1, in_app: true });
    const build = (exceptions: number, frames: number) => {
      const values = Array.from({ length: exceptions }, (_, n) => ({ type: 'Error', value: `예외 ${n + 1}`, stacktrace: { frames: Array.from({ length: frames }, (_, i) => frame(i + 1)) } }));
      return (rebuildBrowserEvent({ ...full(), exception: { values } }, BROWSER).exception as { values: Array<{ value: string; stacktrace: { frames: Array<{ lineno: number }> } }> }).values;
    };
    expect(build(6, 50).map((v) => v.stacktrace.frames.length)).toEqual([50, 50, 50, 50, 50, 50]);
    const over = build(7, 51);
    expect(over.map((v) => v.stacktrace.frames.length)).toEqual([50, 50, 50, 50, 50, 50]);
    // SDK는 처음 난 원인을 앞에, 잡힌 오류를 맨 뒤에 둔다. 프레임도 오래된 호출부터라 마지막이 오류가 난 줄이다
    expect(over.map((v) => v.value)).toEqual(['예외 2', '예외 3', '예외 4', '예외 5', '예외 6', '예외 7']);
    for (const v of over) expect(v.stacktrace.frames.at(-1)!.lineno).toBe(51);
  });

  it('F0112U ③ 객체가 아닌 값과 모양이 이상한 값에 던지지 않고, 값을 흘리지 않는다', () => {
    let deep: unknown = PAGE;
    for (let i = 0; i < 2_000; i += 1) deep = { a: [deep] };
    const odd: unknown[] = [
      null, undefined, 3, PAGE, [], [PAGE], {},
      { exception: null }, { exception: PAGE }, { exception: { values: PAGE } }, { exception: { values: [null, 3, PAGE, [PAGE]] } },
      { exception: { values: [{ stacktrace: PAGE, mechanism: PAGE }, { stacktrace: { frames: PAGE } }, { stacktrace: { frames: [null, PAGE, { filename: { a: PAGE }, function: [PAGE], lineno: PAGE }] } }] } },
      { tags: PAGE }, { tags: [PAGE] }, { contexts: PAGE }, { contexts: { trace: PAGE, browser: [PAGE], os: null } }, { user: PAGE }, { sdk: PAGE },
      { message: [PAGE] }, { message: { params: PAGE } }, { fingerprint: PAGE }, { fingerprint: [{ a: PAGE }, null, 3] }, { extra: deep, message: deep, exception: deep, contexts: { trace: deep, browser: deep } },
      JSON.parse(`{"__proto__":{"message":"${PAGE}"},"constructor":"${PAGE}"}`),
    ];
    for (const [i, value] of odd.entries()) {
      for (const rules of [BROWSER, undefined]) {
        const out = rebuildBrowserEvent(value, rules);
        expect(out !== null && typeof out === 'object' && !Array.isArray(out), `${i}번째`).toBe(true);
        expectNoSecrets(out, `${i}번째`);
        // 상속받은 칸으로도 흘리지 않는다
        expect((out as { message?: unknown }).message === PAGE, `${i}번째 원형`).toBe(false);
      }
    }
  });

  it('F0112U ③ 두 번 만든 결과가 한 번과 같고, 브라우저가 만든 것을 수집기가 다시 만들어도 그대로다', () => {
    const once = plain(rebuildBrowserEvent(full(), BROWSER));
    expect(plain(rebuildBrowserEvent(once, BROWSER))).toEqual(once);
    expect(plain(rebuildBrowserEvent(once))).toEqual(once);
    const collected = plain(rebuildBrowserEvent(full()));
    expect(plain(rebuildBrowserEvent(collected))).toEqual(collected);
  });

  it('F0112U ③ 받은 사건을 고치지 않는다', () => {
    const input = full();
    rebuildBrowserEvent(input, BROWSER);
    expect(input).toEqual(full());
  });
});
