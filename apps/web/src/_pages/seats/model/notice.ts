// SCR-010 좌석 화면의 운영 공지(관제 명령 7, ADR-0437 — ADR-0103 결정 1 표의 명령 7 purchase-svc 몫을 바꾼 소유자 결정 2026-12-05).
// 좌석 화면도 대기실·로비와 같은 대기 상태 파일 구간 0의 banner를 읽는다(공연 상세 model/live-sale.ts와 같은 요청 설정, ADR-0272 결정 1 선례).
// - 때: 화면이 처음 그려질 때 한 번, 그 뒤 보이는 동안 30초 [가정] 하한 + 0~20% 지터. 숨기면 묻지 않고, 다시 보일 때 마지막 읽기에서 30초가 지났으면 바로 한 번
// - 실패: 200에 글이 없거나(공백뿐 포함) 404면 지우고, 5xx·연결 실패·시간 한도·모양 틀림은 직전 값을 둔다
// - 상태 배너(판매 일시정지·판매 종료·홀드 만료·지연·복구 중)가 공지를 가리지 않는다: 상태 → 공지 차례로 둘 다 둔다
// 순수 함수와 읽기 운전자만 둔다(node --test가 상대 경로로 바로 불러 본다). 받기·시계·타이머는 밖에서 넣는다.
import type { SeatsView } from './view';

/** 보이는 동안 읽기 하한(30초 [가정], 계획 F-03-5-lobby §3.3) */
export const SEAT_NOTICE_FLOOR_MS = 30_000;

/** 상태 파일 요청 설정(쿠키 없이 브라우저 HTTP 캐시만 건너뛴다, docs/frontend.md §5.9) */
export const SEAT_NOTICE_FETCH_INIT: RequestInit = { credentials: 'omit', cache: 'no-store' };

/** 대기 상태 파일 구간 0의 주소(회차 ID는 인코딩, 쿼리·캐시 버스터 없음) */
export function seatNoticeUrl(filesOrigin: string, eventId: string): string {
  return `${filesOrigin.replace(/\/+$/, '')}/v1/queues/${encodeURIComponent(eventId)}/segment-states/0.json`;
}

const isInt = (v: unknown): boolean => typeof v === 'number' && Number.isInteger(v) && v >= 0;

/** 응답 → 공지 값. httpStatus 0은 연결 실패·시간 한도. 판단할 수 없으면 직전 값 */
export function nextSeatNotice(prev: string | null, httpStatus: number, body: unknown): string | null {
  if (httpStatus === 404) return null;
  if (httpStatus !== 200 || typeof body !== 'object' || body === null || Array.isArray(body)) return prev;
  const b = body as { serving?: unknown; generatedAtMs?: unknown; banner?: unknown };
  // 상태 파일 모양(openapi QueueState의 필수 칸 일부)이 아니면 모양 틀림이다
  if (!isInt(b.serving) || !isInt(b.generatedAtMs)) return prev;
  return typeof b.banner === 'string' && b.banner.trim() !== '' ? b.banner : null;
}

/** 다음 안내 시각과 네 언어 문장(openapi QueueState.nextNotice, ADR-0709). 문장은 서버가 채웠다 */
export interface NextNotice {
  readonly atMs: number;
  readonly texts: Readonly<Record<'ko' | 'en' | 'ja' | 'zh', string>>;
}

/** 공지가 있을 때만 읽는다. 네 언어가 모두 있지 않으면 없는 것으로 본다 */
export function nextNoticeOf(body: unknown): NextNotice | null {
  const { banner, nextNotice } = (typeof body === 'object' && body !== null ? body : {}) as { banner?: unknown; nextNotice?: { atMs?: unknown; texts?: Record<string, unknown> } | null };
  if (typeof banner !== 'string' || banner.trim() === '' || !isInt(nextNotice?.atMs)) return null;
  const { ko, en, ja, zh } = nextNotice?.texts ?? {};
  if (typeof ko !== 'string' || typeof en !== 'string' || typeof ja !== 'string' || typeof zh !== 'string') return null;
  return { atMs: nextNotice!.atMs as number, texts: { ko, en, ja, zh } };
}

export interface SeatNoticeDeps {
  eventId: string;
  filesOrigin: string;
  /** 받기. 던지면 연결 실패다 */
  fetchFile(url: string, init: RequestInit): Promise<{ status: number; body: unknown }>;
  now(): number;
  /** ms 뒤 fn을 부른다. 돌려준 함수로 취소한다 */
  setTimer(fn: () => void, ms: number): () => void;
  random(): number;
  hidden(): boolean;
}

export interface SeatNotice {
  /** 첫 그리기에 부른다(바로 한 번 읽는다) */
  start(): void;
  /** 보이기가 바뀌면 부른다 */
  onVisibility(): void;
  /** 화면을 떠나면 부른다. 그 뒤로는 읽지 않는다 */
  stop(): void;
  get(): string | null;
  /** 지금 공지의 다음 안내 시각. 지났는지는 그리는 쪽이 본다 */
  next(): NextNotice | null;
  listen(l: () => void): () => void;
}

/**
 * 좌석 화면의 운영 공지 읽기 운전자. 보이는 동안 30초[가정] + 0~20% 지터로 다시 읽고,
 * 숨은 동안에는 묻지 않는다. 404·빈 글은 지우고, 일시 실패는 직전 공지를 그대로 둔다.
 */
export function createSeatNotice(d: SeatNoticeDeps): SeatNotice {
  const url = seatNoticeUrl(d.filesOrigin, d.eventId);
  const listeners = new Set<() => void>();
  let value: string | null = null;
  let nextNotice: NextNotice | null = null;
  let running = false;
  let last: number | null = null;
  let next = 0;
  let cancel: (() => void) | null = null;

  const clear = () => {
    cancel?.();
    cancel = null;
  };
  const set = (v: string | null, next: NextNotice | null) => {
    if (v === value && next?.atMs === nextNotice?.atMs) return;
    value = v;
    nextNotice = next;
    for (const l of [...listeners]) l();
  };
  const schedule = (at: number) => {
    clear();
    cancel = d.setTimer(tick, Math.max(0, at - d.now()));
  };

  function read(): void {
    clear();
    last = d.now();
    next = last + SEAT_NOTICE_FLOOR_MS * (1 + d.random() * 0.2);
    let call: Promise<{ status: number; body: unknown }>;
    try {
      call = d.fetchFile(url, SEAT_NOTICE_FETCH_INIT);
    } catch (e) {
      call = Promise.reject(e);
    }
    void call
      .then(
        (r) => ({ text: nextSeatNotice(value, r.status, r.body), following: r.status === 200 ? nextNoticeOf(r.body) : r.status === 404 ? null : nextNotice }),
        () => ({ text: nextSeatNotice(value, 0, undefined), following: nextNotice }),
      )
      .then(({ text, following }) => {
        if (!running) return;
        set(text, following);
        if (!d.hidden()) schedule(next);
      });
  }

  /** 예정한 때가 됐다. 숨긴 동안은 묻지 않고 다시 보일 때를 기다린다 */
  function tick(): void {
    cancel = null;
    if (!running || d.hidden()) return;
    read();
  }

  return {
    start() {
      if (running) return;
      running = true;
      if (!d.hidden()) read();
    },
    onVisibility() {
      if (!running) return;
      if (d.hidden()) return clear();
      if (last === null || d.now() - last >= SEAT_NOTICE_FLOOR_MS) return read();
      schedule(next);
    },
    stop() {
      running = false;
      clear();
    },
    get: () => value,
    next: () => nextNotice,
    listen(l) {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
  };
}

export type SeatBanner = { kind: NonNullable<SeatsView['banner']>; text?: string };

/** 위쪽 배너 차례: 상태 배너 → 운영 공지. 미리보기의 'notice' 상태는 글 없이 하나(미리보기 문구) */
export function seatBanners(statusBanner: SeatsView['banner'], notice: string | null): SeatBanner[] {
  const out: SeatBanner[] = [];
  if (statusBanner) out.push({ kind: statusBanner });
  if (notice !== null && statusBanner !== 'notice') out.push({ kind: 'notice', text: notice });
  return out;
}
