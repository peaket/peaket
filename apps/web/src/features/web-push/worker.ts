/// <reference lib="webworker" />
// 웹 푸시 전용 워커의 처리기(docs/frontend.md §5.4 '웹 푸시를 받는 서비스 워커는 따로 둔다', docs/features/notify.md §3.4·§3.5, ADR-0363 결정 7, FE-T48).
// app/push-sw.ts가 installPushWorker(self)로 싣는다. 시험은 이벤트 대역을 가진 가짜 전역으로 부른다.
// - 처리기는 push·notificationclick·pushsubscriptionchange 셋뿐이다. fetch 처리기와 Cache Storage는 두지 않는다(화면을 제어하지 않는다).
// - 새 판은 바로 활성화한다(skipWaiting). 화면을 제어하지 않으므로 clients.claim은 하지 않는다.
// - push: Safari가 권한을 거두지 않게 본문을 풀지 못해도 늘 showNotification을 한 번 부른다(풀지 못하면 기본 문구와 알림 목록 링크 [가정]).
// - notificationclick: 본문의 url이 같은 출처의 `/`로 시작하고 허용한 앞부분일 때만 그 주소를 열고, 그 밖이면 홈을 연다.
// - pushsubscriptionchange: 새 구독을 IndexedDB `peaket-push`에 '다시 등록 필요'(pending)로 적는다. 액세스 토큰이 없을 수 있어 직접 등록하지 않는다.
import { indexedDbPendingStore, type PendingPushStore } from './pending-store.ts';

/** 알림을 누르면 열어도 되는 앞부분(notify §3.5 [가정]) */
export const PUSH_OPEN_PREFIXES = ['/events/', '/productions/', '/my/', '/queue/', '/help/'] as const;
/** 풀지 못한 푸시의 기본 문구와 링크(notify §3.5 [가정]) */
export const PUSH_FALLBACK = { title: '피켓 알림이 도착했습니다', body: '알림 목록에서 내용을 확인해 주세요', url: '/my/likes' } as const;

export interface PushPayload {
  title: string;
  body: string;
  url: string;
  tag?: string;
  /** 광고에만 있다: 로그인 없이 수신을 거부하는 팬 API 경로(core-svc가 서명한 토큰) */
  optOut?: string;
}

/** 광고 알림의 버튼(정보통신망법 §50④ 2호, notify §7.4) */
export const AD_OPT_OUT_ACTION = { action: 'ad-opt-out', title: '무료 수신 거부' } as const;
const OPT_OUT_PATH = /^\/v1\/subscription-opt-outs\/[A-Za-z0-9_-]{16,200}$/;
const OPT_OUT_DONE = { title: '광고성 정보 수신을 거부했습니다', body: '이 계정에 피켓 광고를 더 보내지 않습니다' } as const;
const OPT_OUT_FAILED = { title: '수신 거부를 처리하지 못했습니다', body: '아래 버튼을 다시 눌러 주세요' } as const;

/** 받은 푸시 본문(core-svc가 싣는 `{v, kind, title, body, url?, tag}`)을 알림 값으로. 풀지 못하면 기본 문구 */
export function pushPayloadOf(data: { json(): unknown } | null | undefined): PushPayload {
  try {
    const raw = data?.json() as { title?: unknown; body?: unknown; url?: unknown; tag?: unknown; optOut?: unknown } | undefined;
    if (!raw || typeof raw.title !== 'string' || raw.title === '') return { ...PUSH_FALLBACK };
    return {
      title: raw.title,
      body: typeof raw.body === 'string' ? raw.body : '',
      url: typeof raw.url === 'string' ? raw.url : '/',
      ...(typeof raw.tag === 'string' && raw.tag !== '' ? { tag: raw.tag } : {}),
      ...(typeof raw.optOut === 'string' && OPT_OUT_PATH.test(raw.optOut) ? { optOut: raw.optOut } : {}),
    };
  } catch {
    return { ...PUSH_FALLBACK };
  }
}

/** 알림을 누르면 열 주소: 같은 출처 상대 경로이고 허용한 앞부분이면 그 주소, 아니면 홈 */
export function pushOpenPath(url: unknown): string {
  if (typeof url !== 'string' || !url.startsWith('/') || url.startsWith('//') || url.includes('\\')) return '/';
  return PUSH_OPEN_PREFIXES.some((p) => url.startsWith(p)) ? url : '/';
}

/** 이 워커가 쓰는 전역(ServiceWorkerGlobalScope의 일부) */
export interface PushWorkerScope {
  addEventListener(type: string, listener: (event: never) => void): void;
  skipWaiting(): Promise<void>;
  registration: Pick<ServiceWorkerRegistration, 'showNotification' | 'pushManager'>;
  clients: Pick<Clients, 'openWindow'>;
  location: { origin: string };
}

export interface InstallPushWorkerOptions {
  pending?: PendingPushStore;
  now?: () => number;
  /** 팬 API 출처(수신 거부 요청을 보내는 곳). 비면 지금 출처 */
  apiOrigin?: string;
  /** 수신 거부를 보내는 길(시험 대역) */
  post?: (url: string) => Promise<boolean>;
}

/** 버튼이 붙은 알림의 보기 값(actions는 서비스 워커 알림에만 있다) */
type ActionNotificationOptions = NotificationOptions & { actions?: readonly { action: string; title: string }[] };

async function postOptOut(url: string): Promise<boolean> {
  const r = await fetch(url, { method: 'POST', credentials: 'omit', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' });
  return r.ok;
}

export function installPushWorker(scope: PushWorkerScope, o: InstallPushWorkerOptions = {}): void {
  const pending = o.pending ?? indexedDbPendingStore(typeof indexedDB === 'undefined' ? undefined : indexedDB);
  const now = o.now ?? (() => Date.now());
  const post = o.post ?? postOptOut;
  const show = (title: string, options: ActionNotificationOptions) => scope.registration.showNotification(title, options);

  scope.addEventListener('install', () => {
    void scope.skipWaiting();
  });

  scope.addEventListener('push', ((event: PushEvent) => {
    const p = pushPayloadOf(event.data);
    event.waitUntil(
      show(p.title, {
        body: p.body,
        data: { url: p.url, ...(p.optOut ? { optOut: p.optOut } : {}) },
        ...(p.tag ? { tag: p.tag } : {}),
        ...(p.optOut ? { actions: [AD_OPT_OUT_ACTION] } : {}),
      }),
    );
  }) as (event: never) => void);

  scope.addEventListener('notificationclick', ((event: NotificationEvent) => {
    event.notification.close();
    const data = event.notification.data as { url?: unknown; optOut?: unknown } | null;
    if (event.action === AD_OPT_OUT_ACTION.action && typeof data?.optOut === 'string' && OPT_OUT_PATH.test(data.optOut)) {
      const optOut = data.optOut;
      event.waitUntil(
        post(new URL(optOut, o.apiOrigin || scope.location.origin).href)
          .catch(() => false)
          .then((ok) => (ok ? show(OPT_OUT_DONE.title, { body: OPT_OUT_DONE.body, data: { url: '/' } }) : show(OPT_OUT_FAILED.title, { body: OPT_OUT_FAILED.body, data: { url: '/', optOut }, actions: [AD_OPT_OUT_ACTION] }))),
      );
      return;
    }
    const path = pushOpenPath(data?.url);
    event.waitUntil(scope.clients.openWindow(new URL(path, scope.location.origin).href).then(() => undefined));
  }) as (event: never) => void);

  scope.addEventListener('pushsubscriptionchange', ((event: Event & { newSubscription?: PushSubscription | null; oldSubscription?: PushSubscription | null; waitUntil(p: Promise<unknown>): void }) => {
    event.waitUntil(
      (async () => {
        let sub = event.newSubscription ?? null;
        if (!sub && event.oldSubscription?.options) {
          try {
            sub = await scope.registration.pushManager.subscribe(event.oldSubscription.options);
          } catch {
            sub = null;
          }
        }
        if (!sub) return;
        const j = sub.toJSON();
        if (typeof j.endpoint !== 'string' || typeof j.keys?.p256dh !== 'string' || typeof j.keys?.auth !== 'string') return;
        await pending.write({ endpoint: j.endpoint, keys: { p256dh: j.keys.p256dh, auth: j.keys.auth }, expirationTime: typeof j.expirationTime === 'number' ? j.expirationTime : null, at: now() });
      })(),
    );
  }) as (event: never) => void);
}
