// 콘솔 레이아웃(파트너 셸) 아래에 실제 페이지를 얹어 여는 시험 도우미(시험 전용, 계획 FEAT-partner-shell-account-2026-12-22 §5).
// 시험이 기대는 입구는 이미 있는 것뿐이다: _app/layouts/ConsoleLayout, 각 페이지, 그리고 서버로 나가는 요청.
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { flat, isOff, nameOf, ok, open, serverOf, textOf } from './render.test.harness.mjs';

export const SESSION = 'GET /v1/partner/auth/sessions/me';
export const SELLER = 'GET /v1/partner/seller-profile';
export const LOGOUT = 'DELETE /v1/partner/auth/sessions/me';
export const NOTICES = 'GET /v1/partner/notifications';
export const UNREAD = 'GET /v1/partner/notification-unread-count';
export const READ_ALL = 'POST /v1/partner/notification-read-all';
export const TOUCHED_KEY = 'peaket.partner.sessionTouchedAt';
/** 시안에만 있어야 하는 값 */
export const MOCK_WORDS = ['파트너 담당자', '스텔라', 'stella.example', '가을 뮤지컬', '정산서 이의 기한 내일', '웹훅 수신 실패 3회', 'LUMEN 콘서트'];
export const ROLE_WORDS = ['파트너 관리자', '파트너 실무자'];

export const sessionOf = (over = {}) => ({ displayName: '한하늘', emailMasked: 'ha***@haeoreum.example', role: 'partner_admin', ...over });
export const sellerOf = (legalName = '해오름컴퍼니') => ({
  seller: { legalName, representative: '한하늘', address: '서울 마포구', phone: '02-000-0000', email: 'help@haeoreum.example', businessRegNo: '000-00-00000', mailOrderReportNo: null },
  verifiedAt: '2026-10-01T00:00:00Z',
  pendingChange: null,
  lastDecision: null,
});
export const MEMBER = sessionOf({ displayName: '매표 담당', emailMasked: 'ti***@haeoreum.example', role: 'partner_member' });

/** 내 계정 화면이 함께 읽는 보안 요약·로그인 기기·패스키 */
const ACCOUNT_READS = {
  'GET /v1/partner/auth/security-settings': ok({ totpRegistered: true, recoveryCodesRemaining: 9, passkeyCount: 1, sessionLimit: 2 }),
  'GET /v1/partner/auth/sessions': ok({ items: [] }),
  'GET /v1/partner/auth/passkeys': ok({ items: [{ passkeyId: '0190f3a1-7c2e-7a00-8000-000000000001', name: '사무실 노트북', createdAt: '2026-10-01T15:30:00.000Z', lastUsedAt: null, backedUp: true, deviceType: 'multiDevice', transports: ['internal'] }] }),
};

/** 알림이 하나도 없는 알림함 */
const EMPTY_INBOX = { [UNREAD]: ok({ count: 0, capped: false }), [NOTICES]: ok({ items: [], nextCursor: null }) };

export const consoleServer = (routes = {}) => serverOf({ [SESSION]: ok(sessionOf()), [SELLER]: ok(sellerOf()), ...ACCOUNT_READS, ...EMPTY_INBOX, ...routes });

/** pick은 페이지 함수를 돌려준다. 기본은 '내 계정' */
export function openConsole(t, { server, pathname = '/settings/account', search = '', params = {}, module = '_pages/partner-settings/ui/AccountPage.tsx', pick = (m) => m.default, storage = {}, ...rest }) {
  return open(t, {
    ...rest,
    pathname,
    search,
    server,
    storage: { [TOUCHED_KEY]: String(Date.now()), ...storage },
    screen: async (load) => {
      const { default: Layout } = await load('_app/layouts/ConsoleLayout.tsx');
      const page = pick(await load(module));
      const searchParams = Object.fromEntries(new URLSearchParams(search));
      return createElement(Layout, null, await page({ params: Promise.resolve(params), searchParams: Promise.resolve(searchParams) }));
    },
  });
}

const one = (nodes, what) => {
  assert.equal(nodes.length, 1, `${what}가 하나가 아니다(${nodes.length}개)`);
  return nodes[0];
};
export const topBar = (s) => one(s.all((n) => n.tag === 'header' && (n.getAttribute('class') ?? '').includes('ps-top')), '위 바');
export const accountButton = (s) => {
  const [b] = s.buttons(/계정 메뉴/);
  assert.ok(b, '계정 메뉴 버튼이 없다');
  return b;
};
export const accountMenu = (s) => one(s.all((n) => n.getAttribute('role') === 'dialog' && n.getAttribute('aria-label') === '계정 메뉴'), '계정 메뉴');
export const drawer = (s) => one(s.all((n) => n.getAttribute('role') === 'dialog' && n.getAttribute('aria-label') === '파트너 메뉴'), '메뉴 서랍');
export async function openAccountMenu(s) {
  await s.click(accountButton(s));
  return accountMenu(s);
}
export async function openDrawer(s) {
  await s.click(s.button('메뉴 열기'));
  return drawer(s);
}
const isAvatar = (n) => (n.getAttribute('class') ?? '').split(' ').includes('avatar');
/** 화면 전체의 동그란 글자(위 바와 '내 계정' 프로필 카드) */
export const allAvatars = (s) => s.all(isAvatar).map((n) => textOf(n).trim());
/** 서버가 내려 준 첫 HTML부터 지금까지 보였던 그림마다의 글, 동그란 글자, 알림함 버튼의 이름과 배지 */
export function everyFrame(s) {
  s.tree();
  const html = s.serverHtml;
  const plain = (part) => part.replace(/<!--.*?-->/g, '').replace(/<[^>]*>/g, '').trim();
  const isBell = (b) => b.name.startsWith('알림함');
  const server = {
    bells: [...html.matchAll(/<button([^>]*)>(.*?)<\/button>/gs)].map((m) => ({ name: /aria-label="([^"]*)"/.exec(m[1])?.[1] ?? plain(m[2]), badge: plain(m[2]) })).filter(isBell),
    text: html.replace(/<!--.*?-->/g, '').replace(/<[^>]*>/g, ' ') + [...html.matchAll(/aria-label="([^"]*)"/g)].map((m) => m[1]).join(' '),
    avatars: [...html.matchAll(/class="avatar"[^>]*>([^<]*)</g)].map((m) => m[1].trim()),
  };
  return [server, ...s.frames.map((f) => ({ text: textOf(f) + flat(f).map((n) => n.getAttribute('aria-label') ?? '').join(' '), avatars: flat(f).filter(isAvatar).map((n) => textOf(n).trim()), bells: flat(f).filter((n) => n.tag === 'button').map((n) => ({ name: nameOf(n), badge: textOf(n).trim() })).filter(isBell) }))];
}
/** 위 바의 동그란 글자(넓은 화면·휴대폰 두 버튼 모두) */
export const avatars = (s) => {
  const bar = topBar(s);
  return s.all((n) => isAvatar(n) && bar.contains(n)).map((n) => textOf(n).trim());
};
/** '내 계정' 프로필 표: 이름표 → 값 */
export function profile(s) {
  const dl = one(s.all((n) => n.tag === 'dl' && textOf(n).includes('업무용 이메일')), '프로필 표');
  const cells = s.all((n) => (n.tag === 'dt' || n.tag === 'dd') && dl.contains(n)).map((n) => textOf(n).trim());
  return Object.fromEntries(cells.flatMap((c, i) => (i % 2 === 0 ? [[c, cells[i + 1]]] : [])));
}
/** 위 바의 알림함 버튼 */
export const inboxButton = (s) => one(s.buttons(/^알림함/).filter((b) => topBar(s).contains(b)), '알림함 버튼');
/** 버튼에 붙은 배지 글. 배지가 없으면 빈 글이다 */
export const inboxBadge = (s) => textOf(inboxButton(s)).trim();
export const inboxPanel = (s) => one(s.all((n) => n.getAttribute('role') === 'dialog' && n.getAttribute('aria-label') === '알림함'), '알림함');
export async function openInbox(s) {
  await s.click(inboxButton(s));
  return inboxPanel(s);
}
/** 읽지 않은 수를 모르는 동안의 모든 그림(첫 HTML부터): 배지가 없고, 버튼 이름이 수도 '없음'도 말하지 않는다 */
export function bellKnowsNothing(s) {
  for (const [i, frame] of everyFrame(s).entries()) {
    for (const { name, badge } of frame.bells) {
      const where = i === 0 ? '서버가 내려 준 첫 HTML' : `${i}번째 그림`;
      assert.equal(badge, '', `${where}에 배지가 있다`);
      assert.doesNotMatch(name, /\d|없|모두/, `${where}의 버튼 이름`);
    }
  }
}
export const logoutButtons = (s) => s.buttons(/^로그아웃/);
export const teamLinks = (s) => s.all((n) => n.tag === 'a' && nameOf(n) === '팀 계정');
/** 버튼이 정말 눌리지 않는 상태인가(바깥 fieldset이 꺼진 것도 본다) */
export const blocked = isOff;
