// 시연 목록의 알림함(로컬 전용, openapi listNotifications·getNotificationUnreadCount·createNotificationRead·createNotificationReadAll, SCR-072).
// 24개: 읽지 않음 9, 읽음 15. kind는 서버의 알림 종류(services/core-svc/src/modules/notify/domain)와 같은 이름을 쓰고, 문구도 그 문안을 따른다.
import { http } from 'msw';
import { pageOf, respond } from './demo-http.mjs';
import { iso, timeText, uuidOf } from './demo-model.mjs';
import { reject } from './shared/rejection.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const CATEGORIES = new Set(['BOOKING', 'PAYMENT', 'CANCEL_REFUND', 'TRANSFER', 'ENTRY', 'SUPPORT', 'SECURITY', 'EVENT_ALERT', 'AD']);
const won = (n) => `${n.toLocaleString('ko-KR')}원`;

/**
 * 알림 원자료. 차례는 만들 때 시각으로 다시 맞춘다. [지난 시간, 읽음, 분류, 종류, 제목, 본문, 주소]
 * @param {ReturnType<typeof import('./demo-model.mjs').createDemoModel>} model
 * @param {number} startedAt
 * @param {{ ticketIds: Record<string, string>, orderIds: Record<string, string>, inquiryIds: Record<string, string> }} ids
 */
function rowsOf(model, startedAt, { ticketIds, orderIds, inquiryIds }) {
  const p = (key) => model.byKey.get(key);
  /** 그 날짜·시각부터 지금까지의 시간 */
  const since = (...at) => startedAt - model.at(...at);
  const event = (key) => `/events/${p(key).rounds[0].eventId}`;
  const first = (key) => timeText(p(key).rounds[0].startsAt);
  const opens = (key) => timeText(p(key).openAt);
  const order = (key) => `/my/orders/${orderIds[key]}`;
  const ticket = (key) => `/my/tickets/${ticketIds[key]}`;
  return [
    [12 * MINUTE, false, 'BOOKING', 'CANCELLATION_ALERT', '취소표가 나왔습니다', `${p('lumen-fanmeet').title} ${first('lumen-fanmeet')} 회차에 좌석이 돌아왔습니다. 먼저 고르는 분이 예매합니다.`, event('lumen-fanmeet')],
    [48 * MINUTE, false, 'EVENT_ALERT', 'OPEN_REMINDER', '내일 티켓이 열립니다', `${p('bampop-solo').title} 예매가 ${opens('bampop-solo')}에 열립니다. 대기실은 10분 전에 열립니다.`, event('bampop-solo')],
    [3 * HOUR, false, 'SUPPORT', 'INQUIRY_REPLIED', '문의에 답변이 등록되었습니다', '주차 할인은 공연 당일 로비 안내소에서 받을 수 있습니다. 자세한 답변을 확인해 주세요.', `/help/inquiries/${inquiryIds.parking}`],
    [5 * HOUR, false, 'TRANSFER', 'TRANSFER_ACCEPTED', '티켓을 받았습니다', `하늘 님이 보낸 ${p('swan').title} 티켓입니다. 입장할 휴대폰에서 입장용으로 등록해야 QR이 나옵니다.`, ticket('swan')],
    [9 * HOUR, false, 'ENTRY', 'WALLET_OPEN_REMINDER', '공연 전에 티켓을 한 번 열어 두세요', `${p('redzone-tour').title} 공연장에서 통신이 느려도 들어갈 수 있게 티켓을 휴대폰에 저장해 둡니다.`, ticket('redzone-tour')],
    [21 * HOUR, false, 'SECURITY', 'LOGIN_METHOD_LINKED', '로그인 수단을 연결했습니다', '구글 로그인 수단을 연결했습니다. 본인이 아니라면 고객센터에 알려 주세요.', '/my/settings'],
    [26 * HOUR, false, 'CANCEL_REFUND', 'REFUNDED', '환급이 완료되었습니다', `${p('jazz-night').title} 환급 금액 ${won(p('jazz-night').tiers[2].price)}이 결제 수단으로 돌아갑니다.`, order('jazz-night')],
    [30 * HOUR, false, 'AD', 'AD', '(광고) 겨울에 어울리는 무대를 모았습니다', '촛불과 현악기, 강가의 담요 한 장. 오픈 예정 공연을 찜하면 여는 날을 알려 드립니다. 수신 거부는 계정 설정에서 할 수 있습니다.', event('winter-light')],
    [2 * DAY, false, 'PAYMENT', 'GOODS_SHIPPED', '주문한 굿즈를 보냈습니다', '레드존 투어 티셔츠를 택배로 보냈습니다. 주문 상세에서 송장 번호를 볼 수 있습니다.', order('redzone-tshirt')],
    [since(-2, 10, 13), true, 'BOOKING', 'BOOKING_CONFIRMED', `${p('redzone-tour').title} 예매가 확정되었습니다`, `${first('redzone-tour')} · S석 1매 · 마이 티켓에서 확인하세요.`, order('redzone-tour')],
    [since(-2, 10, 12), true, 'PAYMENT', 'PAYMENT_APPROVED', '결제가 완료되었습니다', `${p('redzone-tour').title} ${won(p('redzone-tour').tiers[1].price)} · 신용카드`, order('redzone-tour')],
    [3 * DAY, true, 'EVENT_ALERT', 'OPEN_REMINDER', '찜한 공연의 오픈 일정이 나왔습니다', `${p('lumen-orbit').title} 선예매가 ${opens('lumen-orbit')}에 열립니다.`, event('lumen-orbit')],
    [28 * HOUR, true, 'TRANSFER', 'TRANSFER_OFFERED', '양도 요청이 도착했습니다', `하늘 님이 ${p('swan').title} 티켓 1매를 보냈습니다. 48시간 안에 받아 주세요.`, '/my/tickets'],
    [5 * DAY, true, 'ENTRY', 'DEVICE_KEY_REISSUED', '티켓 입장 키를 새 휴대폰에 등록했습니다', '이전 휴대폰에서는 입장 QR이 나오지 않습니다. 본인이 아니라면 고객센터에 알려 주세요.', '/my/tickets'],
    [since(-2, 11, 30), true, 'SUPPORT', 'INQUIRY_REPLIED', '문의 진행 경과가 등록되었습니다', '투어 티셔츠의 사이즈 교환을 판매자에게 확인하고 있습니다. 3영업일 안에 다시 알려 드립니다.', `/help/inquiries/${inquiryIds.exchange}`],
    [since(-7, 9, 40), true, 'CANCEL_REFUND', 'CANCEL_REQUESTED', '예매 취소를 접수했습니다', `${p('jazz-night').title} 1매를 취소했습니다. 환급은 3영업일 안에 돌아갑니다.`, order('jazz-night')],
    [8 * DAY, true, 'EVENT_ALERT', 'EVENT_POSTPONED', '공연 시작 시각이 바뀌었습니다', `${p('fireworks').title}의 시작이 30분 늦춰졌습니다. 바뀐 시각은 공연 상세에서 확인해 주세요.`, event('fireworks')],
    [10 * DAY, true, 'PAYMENT', 'PAYMENT_APPROVED', '결제가 완료되었습니다', '별빛 정원 프로그램북 2개 · 24,000원 · 현장에서 교환권을 보여 주세요.', order('garden-program')],
    [11 * DAY, true, 'SECURITY', 'DEVICE_LOGIN', '새 기기에서 로그인했습니다', 'Chrome · Windows에서 로그인했습니다. 본인이 아니라면 계정 설정에서 그 기기를 로그아웃해 주세요.', '/my/settings'],
    [12 * DAY, true, 'AD', 'AD', '(광고) 이번 주 새로 열리는 공연', '재즈, 발레, 연극까지 새로 올라온 공연을 만나 보세요. 수신 거부는 계정 설정에서 할 수 있습니다.', event('toe-shoes')],
    [14 * DAY, true, 'TRANSFER', 'TRANSFER_EXPIRED', '양도 요청 기한이 지났습니다', '받는 분이 48시간 안에 받지 않았습니다. 티켓은 보낸 분에게 그대로 있습니다.', '/my/tickets'],
    [since(-19, 16, 20), true, 'ENTRY', 'ENTRY_SCANNED', '입장이 확인되었습니다', `${p('ferris').title}에 오신 것을 환영합니다. 즐거운 시간 보내세요.`, ticket('ferris')],
    [since(-18, 11), true, 'EVENT_ALERT', 'REVIEW_REMINDER', '공연은 어떠셨나요?', `${p('ferris').title}의 후기를 남겨 주세요. 다른 관객에게 도움이 됩니다.`, `${event('ferris')}?review=new`],
    [since(-33, 14, 3), true, 'BOOKING', 'BOOKING_CONFIRMED', `${p('ferris').title} 예매가 확정되었습니다`, `${timeText(p('ferris').rounds[1].startsAt)} · A석 1매 · 마이 티켓에서 확인하세요.`, order('ferris')],
  ];
}

/** 알림함 처리기. signedIn은 로그인한 팬만 지나가게 하는 겹이다 */
export function notificationHandlers({ model, now, startedAt, ids, signedIn }) {
  const items = rowsOf(model, startedAt, ids)
    .map(([ago, read, category, kind, title, body, url], i) => ({
      notificationId: uuidOf(`notification:${i}`),
      category,
      kind,
      title,
      body,
      url,
      createdAt: iso(startedAt - ago),
      // 읽은 때는 온 지 20분 뒤로 본다
      readAt: read ? iso(startedAt - ago + 20 * MINUTE) : null,
    }))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const unreadCount = () => items.filter((n) => n.readAt === null).length;

  /** 분류(쉼표로 여럿)와 읽지 않음으로 고른 알림 */
  function filtered(query) {
    const categories = (query.get('category') ?? '').split(',').filter(Boolean);
    if (categories.some((c) => !CATEGORIES.has(c))) reject('validation-failed');
    const unreadOnly = query.get('unreadOnly') === 'true';
    return items.filter((n) => (!unreadOnly || n.readAt === null) && (categories.length === 0 || categories.includes(n.category)));
  }

  function markRead(notificationId) {
    const item = items.find((n) => n.notificationId === notificationId) ?? reject('not-found');
    item.readAt ??= iso(now());
  }

  function markAllRead() {
    for (const n of items) n.readAt ??= iso(now());
  }

  return [
    http.get('/v1/notifications', signedIn(respond(({ request }) => ({ ...pageOf(request, filtered(new URL(request.url).searchParams), 20), unreadCount: unreadCount() })))),
    http.get('/v1/notification-unread-count', signedIn(respond(() => ({ count: unreadCount() })))),
    http.post('/v1/notifications/:notificationId/read', signedIn(respond(({ params }) => markRead(params.notificationId)))),
    http.post('/v1/notification-read-all', signedIn(respond(markAllRead))),
  ];
}
