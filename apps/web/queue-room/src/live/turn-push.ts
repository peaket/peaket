// 차례 임박 웹 푸시(ADR-0533): 이 브라우저를 구독시키고 지금 대기 참여에 신청한다. 창을 닫아도 서버가 한 번 보낸다.
// 구독이나 신청이 안 되면(권한 거부·미지원·비로그인·서버 실패) 탭 안 알림(alert.ts)이 그대로 맡는다. 실패를 다시 시도하지 않는다.
import type { Net, Reply } from './net.ts';

/** 새 참여가 시작되는 상태(다시 줄 서기·다시 참가) */
const NEW_ENTRY: ReadonlySet<string> = new Set(['enter', 'lobby-join']);
/** 참여가 서버에 기록된 상태 */
const JOINED: ReadonlySet<string> = new Set(['lobby', 'batching', 'waiting', 'paused', 'all-held']);
/** 참가 전에 켠 사람이 줄에 든 뒤 신청하는 때 5~30초 [가정]. 오픈 순간 모두가 한꺼번에 신청하지 않게 흩는다 */
const SPREAD_FROM_MS = 5_000;
const SPREAD_MS = 25_000;

export interface TurnPushDeps {
  /** 웹 푸시 구독 등록(POST /v1/push-subscriptions까지). 던지지 않는다 */
  subscribe(): Promise<boolean>;
  net: Pick<Net, 'send'>;
  /** 대기열 API 출처 */
  queue: string;
  eventId: string;
  refresh(): Promise<'ok' | 'rejected' | 'unavailable'>;
  later(f: () => void, ms: number): void;
  random(): number;
  /** 신청이 된 때 */
  onRequested(): void;
}

export function createTurnPush(d: TurnPushDeps) {
  const url = `${d.queue}/v1/queues/${encodeURIComponent(d.eventId)}/turn-alerts`;
  let subscribed = false;
  let joined = false;
  let requested = false;
  /** 이 참여에 이미 신청을 보냈거나 예약했다 */
  let tried = false;
  /** 참여가 바뀌면 오른다. 앞 참여의 늦은 응답을 새 참여의 것으로 보지 않는다 */
  let entry = 0;

  async function request(): Promise<void> {
    const mine = entry;
    try {
      let r: Reply = await d.net.send(url, 'POST');
      if (r.status === 401 && (await d.refresh()) === 'ok') r = await d.net.send(url, 'POST');
      if (r.status !== 204 || mine !== entry) return;
      requested = true;
      d.onRequested();
    } catch {
      /* 탭 안 알림이 맡는다 */
    }
  }

  return {
    /** 지금 참여에 서버 알림이 신청돼 있다(탭은 같은 알림을 또 띄우지 않는다) */
    on: (): boolean => requested,
    /** [알림 켜기]에서 권한을 받은 뒤 부른다. 아직 줄에 없으면 구독만 해 두고 줄에 든 뒤 신청한다 */
    async enable(): Promise<void> {
      subscribed ||= await d.subscribe();
      if (!subscribed || !joined || tried) return;
      tried = true;
      await request();
    },
    /** 화면 상태가 바뀔 때마다 부른다 */
    view(state: string): void {
      if (NEW_ENTRY.has(state) && (joined || tried)) {
        entry++;
        joined = tried = requested = false;
      }
      if (!JOINED.has(state)) return;
      joined = true;
      if (!subscribed || tried) return;
      tried = true;
      const mine = entry;
      d.later(() => {
        if (mine === entry) void request();
      }, SPREAD_FROM_MS + Math.floor(d.random() * SPREAD_MS));
    },
  };
}
