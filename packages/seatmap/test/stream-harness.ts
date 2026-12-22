// 좌석 스트림 시험(stream-worker.test.ts·seat-refresh.test.ts)이 함께 쓰는 도구: 가짜 시계, 가짜 소켓, 가짜 스냅샷 응답, Worker 처리기 호스트.
import { vi } from 'vitest';
import { SEATS_PROTOCOL, type SeatSocket } from '../src/connection';
import { FromWorker } from '../src/protocol';
import { createHandler, type Host } from '../src/worker';
import { encodeSnapshot, fakeCtx, makeLayout } from './fixtures';

export const LAYOUT_URL = 'http://w/v1/events/evt-1/seatmap-layouts/3.json';
export const SNAPSHOT_URL = 'http://a/v1/events/evt-1/seatmap-snapshot';
export const STREAM_URL = 'ws://127.0.0.1:4010/v1/events/evt-1/seats/stream';
export const TOKEN = 'adm.token.sig';
/** 첫 그림 뒤 stream의 만료 시각(먼 미래) */
export const EXPIRES_AT = 10_000_000;

export type Posted = { type: string } & Record<string, unknown>;

/** 가짜 시계(connection.test.ts와 같은 방식). advance는 예약된 타이머를 시각 차례로 돌리고 마이크로태스크를 비운다 */
export function fakeTime(start = 1_000) {
  let now = start;
  let id = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const flush = async (n = 8) => {
    for (let i = 0; i < n; i++) await Promise.resolve();
  };
  const advance = async (ms: number) => {
    const end = now + ms;
    await flush();
    for (;;) {
      const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]);
      now = due[1].at;
      due[1].fn();
      await flush();
    }
    now = end;
    await flush();
  };
  return { now: () => now, setTimer: (fn: () => void, ms: number) => (timers.set(++id, { at: now + ms, fn }), id), clearTimer: (h: unknown) => void timers.delete(h as number), advance, flush, pending: () => timers.size };
}

export class FakeSocket implements SeatSocket {
  protocol = '';
  binaryType = 'blob';
  readyState = 0;
  sent: Uint8Array[] = [];
  closed: number | undefined;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(
    readonly url: string,
    readonly protocols: string[],
  ) {}
  send(d: Uint8Array) {
    this.sent.push(d);
  }
  close(code?: number) {
    this.closed = code ?? 1005;
    this.readyState = 3;
  }
  open(protocol = SEATS_PROTOCOL) {
    this.protocol = protocol;
    this.readyState = 1;
    this.onopen?.();
  }
  frame(u8: Uint8Array) {
    this.onmessage?.({ data: u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) });
  }
  drop(code: number) {
    this.readyState = 3;
    this.onclose?.({ code });
  }
}

/** section 스냅샷 한 장(flags 1). 구역 좌석 수는 좌석맵 파일에서 센다 */
export function sectionSnapshot(layout: ReturnType<typeof makeLayout>, section: number, version: number, seatEpoch = 1): Uint8Array {
  const sec = layout.sections[section]!;
  const n = sec.seatIndexRange.to - sec.seatIndexRange.from + 1;
  return encodeSnapshot({ flags: 1, layoutVersion: layout.layoutVersion, seatEpoch, sections: [[section, version]], occupied: Array(n).fill(false) });
}

export const listOf = (u: Uint8Array): number[] => {
  const v = new DataView(u.buffer, u.byteOffset, u.byteLength);
  const n = v.getUint16(2, true);
  return Array.from({ length: n }, (_, i) => v.getUint16(4 + i * 2, true));
};
/** 소켓이 보낸 SubscribeSections(16)의 구독 목록들 */
export const subscribeLists = (s: FakeSocket): number[][] => s.sent.filter((u) => u[1] === 16).map(listOf);
export const frameTypes = (s: FakeSocket): number[] => s.sent.map((u) => u[1]!);

/** 처리기 하나와 그 호스트. section 스냅샷은 defer면 시험이 응답 시각을 정한다. fetch를 주면 모든 요청(좌석맵 파일 포함)에 그 함수가 답하고, at은 요청한 가짜 시각이다 */
export function setup(o: { layout?: ReturnType<typeof makeLayout>; deferSection?: boolean; snapshot?: () => Uint8Array; fetch?: (url: string, init: RequestInit, at: number) => Promise<Response> } = {}) {
  const layout = o.layout ?? makeLayout({ sections: 4, rows: 10, perRow: 20, gap: 2000, jitter: false });
  const t = fakeTime();
  const posted: Posted[] = [];
  const sockets: FakeSocket[] = [];
  const sectionCalls: Array<{ url: string; section: number; respond: (res: Response) => void; fail: (err: unknown) => void }> = [];
  const fullSnapshot = encodeSnapshot({ layoutVersion: layout.layoutVersion, seatEpoch: 1, sections: Array.from({ length: layout.sections.length }, (_, s) => [s, 1] as [number, number]), occupied: Array(layout.seatCount).fill(false) });
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (o.fetch) return o.fetch(url, init ?? {}, t.now());
    if (url.endsWith('.json')) return new Response(JSON.stringify(layout));
    const section = new URL(url).searchParams.get('section');
    if (section === null) return new Response((o.snapshot?.() ?? fullSnapshot).slice().buffer as ArrayBuffer);
    const index = Number(section);
    if (!o.deferSection) return new Response(sectionSnapshot(layout, index, 1).slice().buffer as ArrayBuffer);
    return new Promise<Response>((resolve, reject) => {
      sectionCalls.push({ url, section: index, respond: resolve, fail: reject });
    });
  });
  const host: Host = {
    post: (m) => void posted.push(FromWorker.parse(m) as Posted),
    fetch,
    nextFrame: async () => {},
    now: t.now,
    openSocket: (url, protocols) => {
      const s = new FakeSocket(url, protocols);
      sockets.push(s);
      return s;
    },
    setTimer: t.setTimer,
    clearTimer: t.clearTimer,
    serverNow: t.now,
    random: () => 0.5,
  };
  const ctx = fakeCtx();
  const handle = createHandler(host, () => ctx);
  const init = (extra: Record<string, unknown> = {}) => ({ type: 'init', canvas: {}, layoutUrl: LAYOUT_URL, snapshotUrl: SNAPSHOT_URL, admission: { token: TOKEN, ephemeralKey: 'pub' }, width: 400, height: 300, dpr: 1, theme: 'light', ...extra });
  /** init → ready → stream → 소켓 open까지. 돌려주는 socket은 열린 소켓이다 */
  const ready = async (extra: Record<string, unknown> = {}) => {
    const started = handle(init(extra));
    await started;
    await handle({ type: 'stream', url: STREAM_URL, expiresAtMs: EXPIRES_AT });
    const socket = sockets.at(-1)!;
    socket.open();
    await t.flush();
    return socket;
  };
  return { layout, t, ctx, posted, sockets, sectionCalls, host, fetch, handle, init, ready, lastConnection: () => posted.filter((m) => m.type === 'connection').at(-1) as Posted | undefined, sections: () => posted.filter((m) => m.type === 'sections') as Posted[] };
}

/** 구역 스냅샷 응답 하나. version은 기다리던 델타의 앞 번호(놓친 판)를 준다 */
export const respondSection = (call: { section: number; respond: (res: Response) => void }, layout: ReturnType<typeof makeLayout>, version: number, seatEpoch = 1) => call.respond(new Response(sectionSnapshot(layout, call.section, version, seatEpoch).slice().buffer as ArrayBuffer));
