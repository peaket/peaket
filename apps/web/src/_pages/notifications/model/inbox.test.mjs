// SCR-072 알림함 화면이 실제 알림 API(get /v1/notifications, post .../read·notification-read-all)에 이어졌는지 확인한다.
// ① 목록 매핑·안 읽음 ② 읽음 처리·이동 ③ 커서 ④ 401·5xx ⑤ 빈 목록 ⑥ ?state= 미리보기 보드.
// 순수 모델은 직접 부르고, 화면 배선은 소스로 확인한다(앱의 node --test 방식).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  appendNotificationPage,
  categoryParamOf,
  filterNotificationItems,
  isSafeNotificationUrl,
  markAllRead,
  notificationFailureScreen,
  notificationItems,
  notificationTarget,
  notificationTraceId,
  timeAgoText,
  unreadCountOf,
  withRead,
} from './inbox.ts';
import { NOTIFICATION_PREVIEW_STATES, previewNotificationItems } from './preview.ts';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

/** 2026-12-02 12:00 KST */
const NOW = Date.parse('2026-12-02T03:00:00.000Z');

const ROWS = [
  {
    notificationId: 'ntf-1',
    category: 'BOOKING',
    kind: 'BOOKING_CONFIRMED',
    title: 'LUMEN 콘서트 예매가 확정되었습니다',
    body: 'R석 2매 · 마이 티켓에서 확인하세요.',
    url: '/my/orders/ord-1',
    createdAt: '2026-12-02T02:50:00.000Z',
    readAt: null,
  },
  {
    notificationId: 'ntf-2',
    category: 'CANCEL_REFUND',
    kind: 'REFUNDED',
    title: '회차가 취소되어 환급을 진행합니다',
    body: '환급은 결제한 수단으로 3영업일 안에 돌아갑니다.',
    url: '/my/orders/ord-2',
    createdAt: '2026-12-01T01:00:00.000Z',
    readAt: '2026-12-01T02:00:00.000Z',
  },
  {
    notificationId: 'ntf-3',
    category: 'ENTRY',
    kind: 'OPEN_VERIFY',
    title: '입장 확인이 곧 시작됩니다',
    body: '공연 당일 입장 확인을 미리 마치면 현장에서 빠르게 들어갈 수 있습니다.',
    url: 'https://evil.example/phish',
    createdAt: '2026-12-02T02:30:00.000Z',
    readAt: null,
  },
  {
    notificationId: 'ntf-4',
    category: 'AD',
    kind: 'AD',
    title: '이번 주 새로 열리는 공연을 만나 보세요',
    body: '관심 있는 공연을 찜하면 오픈 알림을 받을 수 있습니다.',
    url: null,
    createdAt: '2026-11-24T03:00:00.000Z',
    readAt: '2026-11-24T04:00:00.000Z',
  },
  {
    notificationId: 'ntf-5',
    category: 'SECURITY',
    kind: 'LOGIN_METHOD_LINKED',
    title: '새 기기에서 로그인했습니다',
    body: '본인이 아니라면 계정 설정에서 로그인한 기기를 확인하세요.',
    url: '/my/settings',
    createdAt: '2026-11-30T03:00:00.000Z',
    readAt: null,
  },
];

test('N-T34 ① 목록을 최근 순 그대로 옮기고 서버 제목·본문을 바꾸지 않으며 안 읽음을 센다', () => {
  const items = notificationItems(ROWS, NOW);

  assert.deepEqual(
    items.map((item) => item.id),
    ['ntf-1', 'ntf-2', 'ntf-3', 'ntf-4', 'ntf-5'],
    '서버가 정한 최근 순서를 그대로 둔다',
  );
  assert.equal(items[0].title, ROWS[0].title);
  assert.equal(items[0].body, ROWS[0].body);
  assert.equal(items[0].categoryLabel, '예매');
  assert.equal(items[0].icon, 'ticket');
  assert.equal(items[0].timeText, '10분 전');
  assert.equal(items[1].categoryLabel, '취소·환불');
  assert.equal(items[1].timeText, '어제');
  assert.equal(items[4].timeText, '11/30');

  assert.deepEqual(
    items.map((item) => item.unread),
    [true, false, true, false, true],
  );
  assert.equal(unreadCountOf(items), 3);

  // 분류 칩은 서버 category(쉼표)로 보낸다. 예매·결제와 문의·보안은 한 칩이다
  assert.equal(categoryParamOf('booking'), 'BOOKING,PAYMENT');
  assert.equal(categoryParamOf('support'), 'SUPPORT,SECURITY');
  assert.equal(categoryParamOf(null), undefined);
  assert.deepEqual(
    filterNotificationItems(items, 'unread', 'booking').map((item) => item.id),
    ['ntf-1'],
  );
  assert.deepEqual(
    filterNotificationItems(items, 'all', 'support').map((item) => item.id),
    ['ntf-5'],
  );

  // 잘못 든 분류는 공연 알림으로 두고, 시각을 읽을 수 없으면 빈 글로 둔다(계약 밖 값이 화면을 깨지 않는다)
  const odd = notificationItems([{ notificationId: 'ntf-x', category: 'UNKNOWN', title: '제목', body: '본문', createdAt: '언제' }], NOW);
  assert.equal(odd[0].categoryLabel, '공연 알림');
  assert.equal(odd[0].timeText, '');
});

test('N-T34 ② 읽음은 낙관적으로 바꾸고, 실패를 되돌릴 수 있게 누르기 전 목록을 남기며, 안전한 내부 경로로만 간다', () => {
  const items = notificationItems(ROWS, NOW);
  const readAt = '2026-12-02T03:00:00.000Z';

  const after = withRead(items, 'ntf-1', readAt);
  assert.equal(after.find((item) => item.id === 'ntf-1').unread, false);
  assert.equal(after.find((item) => item.id === 'ntf-1').readAt, readAt);
  assert.equal(unreadCountOf(after), 2);
  // 실패하면 before 그대로 되돌린다(화면은 before를 그대로 다시 그린다)
  assert.equal(unreadCountOf(items), 3);

  const unreadTab = withRead(items, 'ntf-1', readAt, true);
  assert.equal(unreadTab.some((item) => item.id === 'ntf-1'), false, '읽지 않음 탭에서는 읽은 항목을 뺀다');
  assert.equal(unreadTab.length, 4);

  const allRead = markAllRead(items, readAt);
  assert.equal(unreadCountOf(allRead), 0);
  assert.ok(allRead.every((item) => item.readAt !== null));

  assert.deepEqual(notificationTarget({ url: '/my/orders/ord-1', category: 'BOOKING' }), { href: '/my/orders/ord-1', fallback: false });
  for (const bad of ['https://evil.example/x', '//evil.example/x', '/admin', '/my-evil', '/my\\orders', null, undefined]) {
    assert.equal(isSafeNotificationUrl(bad), false, String(bad));
  }
  assert.deepEqual(notificationTarget({ url: null, category: 'ENTRY' }), { href: '/my/tickets', fallback: true });
  assert.deepEqual(notificationTarget({ url: null, category: 'SUPPORT' }), { href: '/help/inquiries', fallback: true });
  assert.deepEqual(notificationTarget({ url: null, category: 'AD' }), { href: '/', fallback: true });
  assert.deepEqual(notificationTarget({ url: 'https://evil.example/x', category: 'SECURITY' }), { href: '/my/settings', fallback: true });

  const live = read('../ui/NotificationsLive.tsx');
  assert.match(live, /createNotificationRead\(item\.id\)/, '항목을 열 때 POST /v1/notifications/{id}/read를 보낸다');
  // 이동은 openHref를 거친다(권한이 더 필요한 화면이면 문서를 새로 연다, 계획 FIX-demo-findings-2026-12-14 T7)
  assert.match(live, /openHref\(\s*item\.href\s*,/, '읽음이 끝나면 서버가 허용한 url로 이동한다');
  assert.ok(live.includes('setItems(before.items)'), '실패하면 누르기 전 목록으로 되돌린다');
  const rows = read('../ui/NotificationRows.tsx');
  assert.ok(rows.includes('새 알림') && rows.includes('읽은 알림'), '안 읽음은 색만이 아니라 글자로도 알린다');
  assert.ok(rows.includes('aria-label'), '항목 링크 이름에 분류·제목·시각을 넣는다');
});

test('N-T34 ③ 다음 커서 쪽을 이어 붙이되 같은 알림은 한 번만 두고, [더 보기]가 커서를 쓴다', () => {
  const first = notificationItems(ROWS.slice(0, 3), NOW);
  const second = notificationItems([ROWS[2], ROWS[3]], NOW);
  const merged = appendNotificationPage(first, second);

  assert.deepEqual(
    merged.map((item) => item.id),
    ['ntf-1', 'ntf-2', 'ntf-3', 'ntf-4'],
    '겹친 ntf-3은 처음 것만 남긴다',
  );
  assert.deepEqual(appendNotificationPage([], first), first);
  assert.deepEqual(appendNotificationPage(first, []), first);

  const live = read('../ui/NotificationsLive.tsx');
  assert.ok(live.includes('nextCursor'), '응답의 nextCursor를 읽는다');
  assert.match(live, /cursor:\s*query\.cursor/, '다음 쪽은 커서를 보낸다');
  assert.ok(live.includes('limit: PAGE_SIZE'), '한 쪽 크기를 정해 보낸다');
  assert.ok(live.includes('더 보기'), '다음 커서가 있으면 [더 보기]를 그린다');
  assert.ok(live.includes('seenCursor'), '같은 커서가 반복되면 멈춘다');
});

test('N-T34 ④ 401(갱신 뒤 401)은 로그인으로, 5xx는 문의 번호·다시 시도로 보인다', () => {
  assert.equal(notificationFailureScreen({ status: 401 }), 'login');
  assert.equal(notificationFailureScreen({ status: 500, traceId: 'tr-072' }), 'error');
  assert.equal(notificationFailureScreen({ status: 503, type: 'https://peaket.example/problems/refresh-unavailable' }), 'error');
  assert.equal(notificationTraceId({ status: 500, traceId: 'tr-072' }), 'tr-072');
  assert.equal(notificationTraceId({ status: 503, traceId: 'tr-072' }), 'tr-072');
  assert.equal(notificationTraceId({ status: 404, traceId: 'tr-072' }), undefined, '4xx의 내부 값은 보이지 않는다');
  assert.equal(notificationTraceId({ status: 500 }), undefined);

  const live = read('../ui/NotificationsLive.tsx');
  assert.ok(live.includes('loginHrefAfterRefresh(PATH)'), '로그인 뒤 같은 주소로 돌아온다');
  assert.ok(live.includes('문의 번호'), '5xx에 문의 번호를 보인다');
  assert.ok(live.includes('다시 시도'), '[다시 시도]를 둔다');
  assert.ok(live.includes('인터넷 연결이 없습니다'), '오프라인 안내를 둔다');
  assert.ok(live.includes('연결되면 불러옵니다'));
});

test('N-T34 ⑤ 목록이 0건이면 빈 화면이고, 읽지 않음 탭은 다른 빈 문구를 쓴다', () => {
  assert.deepEqual(notificationItems([], NOW), []);
  assert.equal(unreadCountOf([]), 0);
  assert.deepEqual(filterNotificationItems([], 'all', null), []);
  assert.deepEqual(filterNotificationItems([], 'unread', 'entry'), []);

  const live = read('../ui/NotificationsLive.tsx');
  assert.ok(live.includes("'알림이 없습니다'"));
  assert.ok(live.includes("'새로운 알림이 없습니다'"));
  assert.ok(live.includes("href=\"/\""), '빈 화면에서 홈으로 갈 수 있다');
});

test('N-T34 ⑥ ?state= 미리보기 보드는 목업을 남기고, 실서버 모드는 목업을 쓰지 않는다', () => {
  assert.deepEqual([...NOTIFICATION_PREVIEW_STATES], ['기본', '빈 화면', '읽지 않음 없음', '에러', '로그인 필요', '오프라인']);
  const preview = previewNotificationItems(NOW);
  assert.equal(unreadCountOf(preview), 2);
  assert.equal(unreadCountOf(previewNotificationItems(NOW, true)), 0);

  const page = read('../ui/NotificationsPage.tsx');
  assert.ok(page.includes('PreviewSwitcher'));
  assert.ok(page.includes("NOTIFICATION_PREVIEW_STATES"));
  assert.match(page, /live \? <NotificationsLive \/> : <NotificationsPreview/, '실서버 모드와 보드를 가른다');

  const live = read('../ui/NotificationsLive.tsx');
  assert.doesNotMatch(live, /previewNotification|previewNotificationRows/, '실서버 화면은 미리보기 목업을 가져오지 않는다');
});

test('N-T34 ⑦ 셸의 계정 메뉴와 휴대폰 메뉴에서 알림함으로 들어간다', () => {
  const shell = read('../../../../../../packages/ds/src/components/WebShell/WebShell.tsx');
  assert.ok(shell.includes('notifications: "/my/notifications"'), '기본 주소가 /my/notifications다');
  const panels = read('../../../../../../packages/ds/src/components/WebShell/HeaderPanels.tsx');
  assert.ok(panels.includes('label: "알림함", href: h.notifications'), '데스크톱 계정 메뉴에 알림함이 있다');
  const menu = read('../../../../../../packages/ds/src/components/WebShell/MenuSheet.tsx');
  assert.ok(menu.includes('row(hrefs.notifications, "알림함"'), '휴대폰 메뉴에 알림함이 있다');
});
