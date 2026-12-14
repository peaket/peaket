// F0112U ④ 스크립트 주소를 모르는 오류에 SDK가 넣는 화면 주소가 봉투에 남지 않는다 — 진짜 SDK의 전역 듣기 → beforeSend → 전송
// (FIX-sentry-frame-url-2026-12-14, OPS-070, V-T39 ②, docs/observability.md §11 '브라우저 사건은 허용 칸만으로 다시 만든다', ADR-0457).
// SDK는 처음 쓴 fetch를 기억하고 전역 듣기를 한 번만 건다. 그래서 sentry.test.ts의 진짜 SDK 시험과 파일을 나눈다(파일마다 격리된다).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startBrowserErrorReporting } from '../src/sentry';

// 공개 키는 16진수다(서버 isSentryDsn의 `^\w+$`). 가짜 값이다
const DSN = 'https://0123456789abcdef0123456789abcdef@o1.ingest.sentry.io/123';
const ROUTES = ['/events/[id]', '/booking/[eventId]/seats', '/my/tickets/[ticketId]', '/'];
const PAGE = 'https://www.peaket.example/events/evt-lumen-1025?token=query-secret&q=아이유#frag-secret';
const LEAKS = ['evt-lumen-1025', 'query-secret', 'token=', 'frag-secret', '아이유', encodeURIComponent('아이유'), 'fan.secret@example.com', '010-5555-0199'];

describe('F0112U ④ 스크립트 주소 없는 오류(진짜 SDK)', () => {
  interface SentEvent {
    exception: { values: Array<{ value: string; stacktrace?: { frames: Array<Record<string, unknown>> } }> };
    tags: Record<string, string>;
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('F0112U ④ 스크립트 주소 없는 오류를 토큰이 든 화면 주소에서 내도 봉투 어디에도 토큰·조각·경로 속 ID가 없고 프레임은 경로 틀이다', async () => {
    // 창과 주소, 네트워크만 시험용이다. 봉투는 진짜 SDK의 전역 듣기 → beforeSend → 전송 길을 지난다
    const sent: Array<{ url: string; body: string }> = [];
    const location = new URL(PAGE);
    vi.stubGlobal('window', globalThis);
    vi.stubGlobal('location', location);
    // SDK는 화면 주소를 document.location에서 읽는다(@sentry/browser-utils getLocationHref)
    vi.stubGlobal('document', { location });
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (input, init) => {
      sent.push({ url: String(input), body: typeof init?.body === 'string' ? init.body : new TextDecoder().decode(init?.body as Uint8Array) });
      return new Response(null, { status: 204 });
    }));
    const started = startBrowserErrorReporting({ app: 'scanner', dsn: DSN, environment: 'ci', release: 'dpl-9', routes: ROUTES });
    expect(started.enabled).toBe(true);
    const onerror = (globalThis as { onerror?: (...args: unknown[]) => unknown }).onerror;
    expect(onerror, 'SDK가 전역 오류 듣기를 걸지 않았다').toBeTypeOf('function');
    // 브라우저가 스크립트 주소를 모를 때의 호출(주소 빈 글자, 오류 객체 없음)
    onerror!(`입장 실패 fan.secret@example.com 010-5555-0199 ${PAGE}`, '', 0, 0, undefined);
    // 짝 확인: 우리 정적 파일에서 난 오류는 파일·줄·칸이 남는다
    onerror!('좌석 열기 실패', 'https://www.peaket.example/_next/static/chunks/a.js?dpl=d1', 12, 34, undefined);
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    started.close();

    for (const { body } of sent) for (const leak of LEAKS) expect(body.includes(leak), `${leak}이 봉투에 있다: ${body.slice(0, 800)}`).toBe(false);
    const events = sent.map(({ body }) => body.split('\n').map((line) => JSON.parse(line) as Record<string, unknown>).find((o) => 'exception' in o) as unknown as SentEvent);
    const [page, asset] = events.map((e) => e.exception.values[0]!);
    expect(page!.value).toBe('입장 실패 [REDACTED] [REDACTED] app:///events/[id]');
    expect(page!.stacktrace!.frames.map((f) => f.filename)).toEqual(['app:///events/[id]']);
    expect(asset!.stacktrace!.frames).toEqual([{ filename: 'https://www.peaket.example/_next/static/chunks/a.js', function: '?', lineno: 12, colno: 34, in_app: true }]);
    expect(events.map((e) => e.tags.route)).toEqual(['/events/[id]', '/events/[id]']);
  });
});
