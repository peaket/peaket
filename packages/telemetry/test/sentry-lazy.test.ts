// F0112L ①② 오류 SDK를 늦게 싣는 시작 조각: 첫 그리기(문서 load) 전까지 오류를 모으고, 실으면 넘기고, 못 실으면 버린다
// (FIX-sentry-lazy-2026-12-14, OPS-070, docs/frontend.md §5.8 '관측 라이브러리의 몫'·§5.16 '오류 도구', ADR-0457).
// 정본에서 가져온 값: 대기열은 먼저 난 20건 [가정], `load` 사건 뒤에 한 번만 싣기, 못 실으면 다시 받지 않고 듣기를 멈춤,
// 대기열은 저장소나 콘솔에 남기지 않음.
// 가짜는 경계 둘뿐이다: 브라우저 창(사건 듣기·문서 상태)과 타이머. 대기열·차례·실패 처리는 진짜 코드가 한다.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ERROR_QUEUE_LIMIT, queueErrorsUntilLoaded, type ErrorCollectorModule, type TakeQueuedErrors } from '../src/sentry-lazy';

const ERROR_EVENTS = ['error', 'unhandledrejection'] as const;

/** 시험용 창. 사건 전달은 Node의 진짜 EventTarget이 하고, 걸려 있는 듣기 수만 더 센다 */
class FakeWindow extends EventTarget {
  readonly document: { readyState: DocumentReadyState };
  readonly #active: Array<{ type: string; listener: unknown }> = [];

  constructor(readyState: DocumentReadyState) {
    super();
    this.document = { readyState };
  }

  // 창의 타이머와 전역 타이머 어느 쪽을 써도 같은 가짜 시계를 탄다
  setTimeout(handler: () => void, ms?: number): ReturnType<typeof globalThis.setTimeout> {
    return globalThis.setTimeout(handler, ms);
  }

  override addEventListener(type: string, listener: EventListener | null, options?: AddEventListenerOptions | boolean): void {
    super.addEventListener(type, listener, options);
    if (!this.#active.some((a) => a.type === type && a.listener === listener)) this.#active.push({ type, listener });
  }

  override removeEventListener(type: string, listener: EventListener | null, options?: EventListenerOptions | boolean): void {
    super.removeEventListener(type, listener, options);
    const at = this.#active.findIndex((a) => a.type === type && a.listener === listener);
    if (at >= 0) this.#active.splice(at, 1);
  }

  listening(type: string): number {
    return this.#active.filter((a) => a.type === type).length;
  }

  finishLoading(): void {
    this.document.readyState = 'complete';
    this.dispatchEvent(new Event('load'));
  }
}

// type-escape: Window는 칸이 수백 개라 통째로 구현할 수 없다. 시작 조각이 쓰는 칸(사건 듣기·readyState·타이머)만 짝지었고, 진짜 창은 F0112L ⑦이 본다 FIX-sentry-lazy-2026-12-14
const asWindow = (w: FakeWindow): Window => w as unknown as Window;

/** 브라우저의 오류 사건과 같은 칸(error·message)을 단 사건 */
function errorEvent(n: number): Event {
  return Object.assign(new Event('error', { cancelable: true }), { error: new Error(`오류 ${n}`), message: `Uncaught Error: 오류 ${n}` });
}

function rejectionEvent(reason: unknown): Event {
  return Object.assign(new Event('unhandledrejection', { cancelable: true }), { reason });
}

/** 늦게 온 시작 모듈. 넘겨받은 take를 담아 두기만 한다 */
function collector() {
  const takes: TakeQueuedErrors[] = [];
  const module: ErrorCollectorModule = { start: (take) => void takes.push(take) };
  return { takes, module };
}

/** 다음 작업까지 민다: 0ms 타이머와 그 뒤의 약속 이음 */
const nextTask = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('F0112L ① 대기열과 싣는 때', () => {
  it('F0112L ① 부르자마자 처리되지 않은 예외와 거절을 하나씩 듣고, load 전에는 싣지 않고 load 뒤 다음 작업에 정확히 한 번 싣는다', async () => {
    for (const before of ['loading', 'interactive'] as const) {
      const host = new FakeWindow(before);
      const { takes, module } = collector();
      const load = vi.fn<() => Promise<ErrorCollectorModule>>(async () => module);
      queueErrorsUntilLoaded(load, asWindow(host));
      for (const type of ERROR_EVENTS) expect(host.listening(type), `${before} ${type}`).toBe(1);

      // 문서가 아직이면 시간이 아무리 흘러도 싣지 않는다
      host.dispatchEvent(new Event('DOMContentLoaded'));
      await vi.advanceTimersByTimeAsync(60_000);
      expect(load, before).not.toHaveBeenCalled();

      host.finishLoading();
      expect(load, `${before}: load 사건을 처리하는 작업 안`).not.toHaveBeenCalled();
      await nextTask();
      expect(load, before).toHaveBeenCalledTimes(1);
      expect(takes, before).toHaveLength(1);

      // load 사건이 다시 와도 한 번뿐이다
      host.finishLoading();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(load, before).toHaveBeenCalledTimes(1);
      expect(takes, before).toHaveLength(1);
    }
  });

  it('F0112L ① 이미 complete인 문서에서는 같은 작업 안에서 싣지 않고 다음 작업에 한 번 싣는다', async () => {
    const host = new FakeWindow('complete');
    const { takes, module } = collector();
    const load = vi.fn<() => Promise<ErrorCollectorModule>>(async () => module);
    queueErrorsUntilLoaded(load, asWindow(host));
    for (const type of ERROR_EVENTS) expect(host.listening(type), type).toBe(1);
    await Promise.resolve();
    expect(load).not.toHaveBeenCalled();
    await nextTask();
    expect(load).toHaveBeenCalledTimes(1);
    expect(takes).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('F0112L ① 먼저 난 20건만 난 차례로 준다(19·20·21·45건)', async () => {
    // 20은 docs/frontend.md §5.16 '늦게 싣기'의 대기열 상한 [가정]이다
    expect(ERROR_QUEUE_LIMIT).toBe(20);
    for (const [count, kept] of [[19, 19], [20, 20], [21, 20], [45, 20]] as const) {
      const host = new FakeWindow('loading');
      const { takes, module } = collector();
      queueErrorsUntilLoaded(async () => module, asWindow(host));
      // 예외와 거절이 섞여도 난 차례를 지킨다
      const events = Array.from({ length: count }, (_, i) => (i % 3 === 2 ? rejectionEvent(`거절 ${i}`) : errorEvent(i)));
      for (const e of events) host.dispatchEvent(e);
      host.finishLoading();
      await nextTask();
      const got = takes[0]!();
      expect(got, `${count}건`).toHaveLength(kept);
      got.forEach((e, i) => expect(e, `${count}건 가운데 ${i + 1}번째`).toBe(events[i]));
    }
  });

  it('F0112L ① 싣는 동안 난 오류도 모으고, take() 뒤에는 듣지 않으며 두 번째 take()는 빈 목록이다', async () => {
    const host = new FakeWindow('loading');
    const { takes, module } = collector();
    let arrive: (m: ErrorCollectorModule) => void = () => {};
    queueErrorsUntilLoaded(() => new Promise((resolve) => void (arrive = resolve)), asWindow(host));
    const early = errorEvent(1);
    const during = rejectionEvent('내려받는 동안의 거절');
    host.dispatchEvent(early);
    host.finishLoading();
    await nextTask();
    host.dispatchEvent(during);
    expect(takes).toHaveLength(0);
    arrive(module);
    await nextTask();

    const take = takes[0]!;
    // take를 부르기 전까지는 계속 듣는다(SDK가 자기 듣기를 걸 때까지 비는 틈이 없게)
    for (const type of ERROR_EVENTS) expect(host.listening(type), `take 전 ${type}`).toBe(1);
    expect([...take()]).toEqual([early, during]);
    for (const type of ERROR_EVENTS) expect(host.listening(type), `take 뒤 ${type}`).toBe(0);
    host.dispatchEvent(errorEvent(2));
    host.dispatchEvent(rejectionEvent('넘긴 뒤의 거절'));
    expect(take()).toHaveLength(0);
  });

  it('F0112L ① 모으기만 하고 브라우저의 기본 처리(콘솔 오류 표시)를 막지 않는다', () => {
    const host = new FakeWindow('loading');
    queueErrorsUntilLoaded(async () => collector().module, asWindow(host));
    for (const e of [errorEvent(1), rejectionEvent('x')]) {
      host.dispatchEvent(e);
      expect(e.defaultPrevented, e.type).toBe(false);
    }
  });
});

describe('F0112L ② 못 실었을 때', () => {
  const CONSOLE_METHODS = ['error', 'warn', 'log', 'info', 'debug'] as const;

  /** 콘솔 호출과 처리되지 않은 거절을 세며 돌린다 */
  async function quietly(run: () => Promise<void>): Promise<{ consoleCalls: unknown[][]; rejections: unknown[] }> {
    const consoleCalls: unknown[][] = [];
    for (const m of CONSOLE_METHODS) vi.spyOn(console, m).mockImplementation((...args: unknown[]) => void consoleCalls.push([m, ...args]));
    const rejections: unknown[] = [];
    const onRejection = (reason: unknown) => void rejections.push(reason);
    process.on('unhandledRejection', onRejection);
    try {
      await run();
      // Node는 마이크로태스크가 빈 뒤에 처리되지 않은 거절을 알린다(setImmediate는 가짜 시계에 넣지 않았다)
      await new Promise((resolve) => setImmediate(resolve));
      await new Promise((resolve) => setImmediate(resolve));
    } finally {
      process.off('unhandledRejection', onRejection);
    }
    return { consoleCalls, rejections };
  }

  it('F0112L ② 덩어리를 받지 못하면 듣기를 떼고, 다시 받지 않고, 콘솔과 처리되지 않은 거절이 0이다', async () => {
    const failures: Array<[string, () => Promise<ErrorCollectorModule>]> = [
      ['거절', () => Promise.reject(new TypeError('Failed to fetch dynamically imported module'))],
      ['모듈 평가 중 예외(거절 이유가 Error가 아님)', () => Promise.reject('차단됨')],
    ];
    for (const [name, fail] of failures) {
      const host = new FakeWindow('loading');
      const load = vi.fn<() => Promise<ErrorCollectorModule>>(fail);
      const quiet = await quietly(async () => {
        queueErrorsUntilLoaded(load, asWindow(host));
        host.dispatchEvent(errorEvent(1));
        host.finishLoading();
        await nextTask();
        for (const type of ERROR_EVENTS) expect(host.listening(type), `${name} ${type}`).toBe(0);
        // 뒤에 또 나도, load가 또 와도, 한 시간이 지나도 다시 받지 않는다
        host.dispatchEvent(errorEvent(2));
        host.finishLoading();
        await vi.advanceTimersByTimeAsync(3_600_000);
      });
      expect(load, name).toHaveBeenCalledTimes(1);
      expect(quiet, name).toEqual({ consoleCalls: [], rejections: [] });
      vi.restoreAllMocks();
    }
  });

  it('F0112L ② 시작 모듈이 던지면 대기열을 비우고 듣기를 떼며, 다시 받지 않고, 콘솔과 처리되지 않은 거절이 0이다', async () => {
    const host = new FakeWindow('loading');
    let handed: TakeQueuedErrors | undefined;
    const load = vi.fn<() => Promise<ErrorCollectorModule>>(async () => ({
      start(take) {
        handed = take;
        throw new Error('SDK 시작 실패');
      },
    }));
    const quiet = await quietly(async () => {
      queueErrorsUntilLoaded(load, asWindow(host));
      host.dispatchEvent(errorEvent(1));
      host.dispatchEvent(rejectionEvent('fan.secret@example.com'));
      host.finishLoading();
      await nextTask();
      for (const type of ERROR_EVENTS) expect(host.listening(type), type).toBe(0);
      host.finishLoading();
      await vi.advanceTimersByTimeAsync(3_600_000);
    });
    expect(handed, '시작 모듈에 take를 넘기지 않았다').toBeTypeOf('function');
    expect(handed!()).toHaveLength(0);
    expect(load).toHaveBeenCalledTimes(1);
    expect(quiet).toEqual({ consoleCalls: [], rejections: [] });
  });
});
