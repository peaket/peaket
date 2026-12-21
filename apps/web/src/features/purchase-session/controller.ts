// 구매 세션 프레즌스 컨트롤러(순수 실행부). 화면이 보이면 하트비트를 보내고, 숨겨지면 keepalive 숨김 신호를 보낸다.
// 타이머·가시성은 브라우저마다 다르게 멈출 수 있으므로 최종 세션 종료는 서버의 프레즌스 기한·스위퍼가 판단한다.
// stop()은 화면을 떠날 때 타이머·듣기만 정리하고 숨김 신호를 보내지 않는다(좌석 → 결제 이동은 이탈이 아니다).

export type PresenceSendResult = 'ok' | 'refresh' | 'ended' | 'error';

export interface PresenceDoc {
  readonly visibilityState: DocumentVisibilityState;
  addEventListener(type: 'visibilitychange', listener: () => void): void;
  removeEventListener(type: 'visibilitychange', listener: () => void): void;
}

export interface PresenceWin {
  setTimeout(handler: () => void, ms: number): number;
  clearTimeout(id: number): void;
  addEventListener(type: 'pagehide' | 'pageshow', listener: (event: { persisted?: boolean }) => void): void;
  removeEventListener(type: 'pagehide' | 'pageshow', listener: (event: { persisted?: boolean }) => void): void;
}

export interface PresenceControllerDeps {
  doc: PresenceDoc;
  win: PresenceWin;
  heartbeatMs: number;
  send: (visible: boolean, keepalive: boolean) => Promise<PresenceSendResult>;
  refreshToken?: () => Promise<'ok' | 'rejected' | 'unavailable'>;
  onEnded?: () => void;
  onError?: (result: PresenceSendResult) => void;
}

export function startPresenceController(d: PresenceControllerDeps): () => void {
  let stopped = false;
  let timer: number | null = null;
  /** 보낸 순서를 지킨다(숨김 뒤의 보임이 먼저 서버에 닿아 away가 남지 않게) */
  let queue: Promise<void> = Promise.resolve();

  const clearTimer = () => {
    if (timer !== null) {
      d.win.clearTimeout(timer);
      timer = null;
    }
  };
  const hidden = () => d.doc.visibilityState === 'hidden';

  const finish = () => {
    if (stopped) return;
    stopped = true;
    clearTimer();
    d.onEnded?.();
  };

  async function deliver(visible: boolean, keepalive: boolean): Promise<void> {
    if (stopped) return;
    let refreshed = false;
    for (;;) {
      let result: PresenceSendResult;
      try {
        result = await d.send(visible, keepalive);
      } catch {
        result = 'error';
      }
      if (stopped) return;
      if (result === 'ended') return finish();
      if (result === 'refresh' && !refreshed && d.refreshToken) {
        refreshed = true;
        const r = await d.refreshToken().catch((): 'unavailable' => 'unavailable');
        if (stopped) return;
        if (r === 'rejected') return finish();
        if (r === 'ok') continue;
        d.onError?.('refresh');
        return;
      }
      if (result === 'error' || result === 'refresh') d.onError?.(result);
      return;
    }
  }

  const enqueue = (visible: boolean, keepalive: boolean): Promise<void> => {
    queue = queue.then(
      () => deliver(visible, keepalive),
      () => undefined,
    );
    return queue;
  };

  function schedule(): void {
    clearTimer();
    if (stopped || hidden()) return;
    timer = d.win.setTimeout(() => {
      timer = null;
      void (async () => {
        if (stopped || hidden()) return;
        await enqueue(true, false);
        if (!stopped && !hidden() && timer === null) schedule();
      })();
    }, d.heartbeatMs);
  }

  const onVisibility = () => {
    if (stopped) return;
    if (hidden()) {
      clearTimer();
      void enqueue(false, true);
    } else {
      void enqueue(true, false);
      schedule();
    }
  };
  const onPageHide = (event: { persisted?: boolean }) => {
    if (stopped) return;
    clearTimer();
    if (event.persisted === true) return;
    void enqueue(false, true);
  };
  const onPageShow = () => {
    if (stopped) return;
    if (hidden()) return;
    void enqueue(true, false);
    schedule();
  };

  d.doc.addEventListener('visibilitychange', onVisibility);
  d.win.addEventListener('pagehide', onPageHide);
  d.win.addEventListener('pageshow', onPageShow);
  if (hidden()) void enqueue(false, true);
  else {
    void enqueue(true, false);
    schedule();
  }

  return () => {
    if (stopped) return;
    stopped = true;
    clearTimer();
    d.doc.removeEventListener('visibilitychange', onVisibility);
    d.win.removeEventListener('pagehide', onPageHide);
    d.win.removeEventListener('pageshow', onPageShow);
  };
}
