// 회차 공연일 배포 값(docs/streaming.md §6.4 '보존', F-04-10 계획 §1.2).
// 사건 열에는 공연일이 없어 retain_until을 이 파일에서 정한다. 정기 작업(event-dates-job.ts)이 회차 일정으로 이 파일을 다시 쓰고, 작업자는 켜 둔 채로 다시 읽는다(ADR-0729).
import { readFileSync } from 'node:fs';
import { retainUntilOf } from './retention.js';

export type EventDates = ReadonlyMap<string, string>;

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * 회차 ID → 공연일(YYYY-MM-DD) 표를 읽는다. `{ "events": {...} }`와 평평한 객체 둘 다 받는다.
 * 날짜 꼴이 틀리거나 달력에 없는 날이면 던진다(보존 기한을 잘못 계산하지 않게).
 */
export function parseEventDates(json: unknown): EventDates {
  const body = json as { events?: Record<string, string> } | Record<string, string>;
  const events = (body as { events?: Record<string, string> }).events ?? (body as Record<string, string>);
  const out = new Map<string, string>();
  for (const [eventId, date] of Object.entries(events)) {
    if (eventId === 'events') continue;
    if (typeof date !== 'string' || !DATE.test(date) || !retainUntilOf(date, 'inv.inv_request', 'split')) throw new Error(`공연일 모양이 틀렸다: ${eventId}=${String(date)}`);
    out.set(eventId, date);
  }
  return out;
}

export function fileEventDates(path: string): EventDates {
  return parseEventDates(JSON.parse(readFileSync(path, 'utf8')));
}

/** 공연일 파일을 다시 읽는 간격 [가정]. 회차는 오픈보다 먼저 승인되므로 첫 기록 전에 들어온다 */
export const EVENT_DATES_RELOAD_MS = 10_000;

export interface WatchedEventDates {
  /** 파일이 바뀌면 이 표의 내용이 바뀐다. 묶음 하나를 바꾸는 일은 끊기지 않아 그 묶음은 한 판만 본다 */
  readonly dates: EventDates;
  stop(): void;
}

/**
 * 파일을 되풀이해 읽는다. 첫 읽기가 틀리면 던지고, 그 뒤로는 마지막 판을 쓰며 onError로 알린다(같은 글이면 한 번만 읽는다).
 */
export function watchEventDates(o: { path: string; onError: (err: unknown) => void; reloadMs?: number; readFile?: (p: string) => string }): WatchedEventDates {
  const read = o.readFile ?? ((p: string) => readFileSync(p, 'utf8'));
  let text = read(o.path);
  const dates = new Map(parseEventDates(JSON.parse(text)));
  const reload = (): void => {
    const next = read(o.path);
    if (next === text) return;
    text = next;
    const parsed = parseEventDates(JSON.parse(next));
    dates.clear();
    for (const [eventId, date] of parsed) dates.set(eventId, date);
  };
  const timer = setInterval(() => {
    try {
      reload();
    } catch (err) {
      o.onError(err);
    }
  }, o.reloadMs ?? EVENT_DATES_RELOAD_MS);
  timer.unref();
  return { dates, stop: () => clearInterval(timer) };
}

/** PEAKET_INV_EVENT_DATES(JSON 글)를 먼저 보고, 없으면 PEAKET_INV_EVENT_DATES_FILE 경로를 읽는다. 둘 다 없으면 던진다 */
export function eventDatesFromEnv(env: Record<string, string | undefined>, readFile: (p: string) => string = (p) => readFileSync(p, 'utf8')): EventDates {
  const inline = env.PEAKET_INV_EVENT_DATES;
  if (inline) return parseEventDates(JSON.parse(inline));
  const path = env.PEAKET_INV_EVENT_DATES_FILE;
  if (!path) throw new Error('PEAKET_INV_EVENT_DATES 또는 PEAKET_INV_EVENT_DATES_FILE이 없다');
  return parseEventDates(JSON.parse(readFile(path)));
}
