// SCR-072 ⑧·SCR-015 ⑥: 헤더의 장바구니·알림 버튼과 알림 팝오버가 실제 API·화면에 이어졌는지 소스로 확인한다.
// 정본: docs/design/d5 §3.1·§5.36, openapi getNotificationUnreadCount·listNotifications·createNotificationRead.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const app = read('./AppShell.tsx');
const hook = read('./header-notifications.tsx');
const shell = read('../../../../../packages/ds/src/components/WebShell/WebShell.tsx');
const panels = read('../../../../../packages/ds/src/components/WebShell/HeaderPanels.tsx');
const cart = read('./model/cart-count.ts');

test('SCR-072 ⑧ 머리 알림은 안 읽은 수와 최근 목록을 API로 읽고 항목을 읽음 처리한 뒤 이동한다', () => {
  assert.match(hook, /export const HEADER_NOTIFICATIONS_LIMIT = 5/);
  assert.match(hook, /getNotificationUnreadCount\(\)/);
  assert.match(hook, /listNotifications\(\{ limit: HEADER_NOTIFICATIONS_LIMIT \}\)/);
  assert.match(hook, /createNotificationRead\(item\.id\)/);
  assert.match(hook, /withFanRefresh/);
  assert.match(hook, /openHref\(item\.href/);
  assert.match(hook, /NOTIFICATIONS_CHANGED_EVENT/);
  assert.match(hook, /visibilitychange/);
  assert.match(hook, /withRead\(current, item\.id, readAt\)/);
  assert.match(hook, /setUnreadCount\(beforeUnread\)/, '실패하면 안 읽은 수를 되돌린다');
});

test('SCR-072 ⑧ 셸 머리 알림 버튼은 안 읽은 수 배지와 팝오버·더보기·전체 알림함 링크를 그린다', () => {
  assert.match(shell, /cart: "\/shop\/cart"/);
  assert.match(shell, /ic-cart/);
  assert.match(shell, /ic-bell/);
  assert.match(shell, /count-dot/);
  assert.match(panels, /role="dialog"/);
  assert.match(panels, /aria-label="알림"/);
  assert.match(shell, /알림, 읽지 않음 \$\{unreadCount\}개/);
  assert.match(panels, /읽지 않은 알림 \$\{unreadCount\}건/);
  assert.match(panels, /notifications\.items\.length > 1 \? "더보기" : "알림함 가기"/);
  assert.match(panels, /notifications\.onOpenItem/);
});

test('SCR-015 ⑥·SCR-072 ⑧ AppShell은 로그인 계정으로 장바구니를 바꾸고 머리 알림을 넘긴다', () => {
  assert.match(app, /useShopCartCount\(cartOwner\)/);
  assert.match(cart, /subscribeShopCart\(read\)/);
  assert.match(cart, /syncShopCartOwner\(owner\)/);
  assert.match(app, /session\.status === 'member' \? session\.me\.name/);
  assert.match(app, /signedIn \? <HeaderNotificationsSource onChange=\{setHeaderNotifications\}/);
  assert.match(hook, /useHeaderNotifications\(true\)/);
  assert.match(app, /cartCount=\{cartCount\}/);
  assert.match(app, /notifications=\{/);
});
