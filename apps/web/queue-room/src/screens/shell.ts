// 셸(CMP-065). 소비자 웹과 같은 머리(web-default)와 예매 줄을 React 없이 그린다(docs/frontend.md §2.7, d5 §3.1, ADR-0635).
// 로비·대기열·매진·굿즈 대기가 이 머리 하나를 함께 쓴다. 용량 예산을 지키려고 자동완성·장르 창·알림 창·수 배지는 두지 않고 그 화면으로 가는 링크로 둔다.
// 이름과 차례는 packages/ds의 WebShell과 같게 둔다(test/site-header.test.mjs가 견준다).
import { links, WEB } from '../config';
import type { BaseCtx, HeaderEvent } from '../ctx';
import { type Child, h, ic } from '../dom';
import type { AccountDisplay } from '../live/account.ts';
import { ACCOUNT } from '../fixtures';

const SEARCH_LABEL = '공연, 아티스트, 공연장 검색';

/** 주 메뉴. 머리와 메뉴 시트가 같은 목록을 쓴다 */
export const mainNav = (): readonly (readonly [label: string, href: string])[] => [
  ['홈', links.home()],
  ['공연', links.search()],
  ['오픈 예정', links.upcoming()],
  ['굿즈 스토어', links.shop()],
];

/** 로그인한 팬의 화면들. 계정 메뉴와 메뉴 시트가 같은 목록을 쓴다 */
export const myPages = (): readonly (readonly [label: string, href: string])[] => [
  ['마이 티켓', links.tickets()],
  ['예매·주문 내역', links.orders()],
  ['관심 공연·알림', links.likes()],
  ['알림함', links.notifications()],
  ['계정 설정', links.settings()],
  ['고객센터', links.help()],
];

type HeaderCtx = BaseCtx & { account?: AccountDisplay | null };

function logo(): HTMLElement {
  return h('a', { class: 'logo', href: links.home(), 'aria-label': 'PEAKET 홈' }, h('i', { class: 'logo-mark', 'aria-hidden': 'true' }), 'PEAKET');
}

function iconLink(name: string, label: string, href: string, extra = ''): HTMLElement {
  return h('a', { class: `icon-btn${extra}`, href, 'aria-label': label }, ic(name));
}

/** 계정 버튼과 아바타를 계정 요약 값(또는 이름 없는 기본값)으로 칠한다 */
function paintAccount(avatar: HTMLElement, name: HTMLElement, acct: AccountDisplay | null): void {
  avatar.replaceChildren(acct ? acct.initial : ic('user'));
  name.textContent = acct ? acct.name : '계정';
}

/** 계정 요약이 늦게 왔을 때 머리만 그 자리에서 바꾼다(화면 전체를 다시 그리면 초점이 흔들린다) */
export function updateAccount(root: HTMLElement, acct: AccountDisplay | null): void {
  const site = root.querySelector<HTMLElement>('[data-q="site-header"]');
  const avatar = site?.querySelector<HTMLElement>('[data-q="account-avatar"]');
  const name = site?.querySelector<HTMLElement>('[data-q="account-name"]');
  if (!site || !avatar || !name) return;
  site.classList.toggle('q-guest', !acct);
  paintAccount(avatar, name, acct);
}

/** 데스크톱 계정 메뉴 */
function accountMenu(c: BaseCtx, acct: AccountDisplay | null): HTMLElement {
  const menu = h('div', { class: 'menu q-acct-menu', role: 'menu', 'aria-label': '계정 메뉴', hidden: true });
  // 버튼의 접근 이름은 보이는 이름과 숨긴 글이다. 보이는 이름으로 시작해야 음성 명령으로 누를 수 있다(WCAG 2.5.3)
  const avatar = h('span', { class: 'avatar', 'data-q': 'account-avatar', 'aria-hidden': 'true' });
  const name = h('span', { 'data-q': 'account-name' });
  const toggle = h('button', {
    class: 'acct',
    type: 'button',
    'aria-haspopup': 'menu',
    'aria-expanded': 'false',
    'data-q': 'account-toggle',
  }, avatar, name, h('span', { class: 'sr-only' }, ' 메뉴'), ic('chevron-down'));
  paintAccount(avatar, name, acct);
  const hide = (focusToggle: boolean): void => {
    menu.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
    document.removeEventListener('click', outside, true);
    if (focusToggle) toggle.focus();
  };
  const outside = (e: Event): void => {
    if (!wrap.contains(e.target as Node)) hide(false);
  };
  const items: HTMLElement[] = [
    ...myPages().map(([label, href]) => h('a', { class: 'menu-item', role: 'menuitem', href }, label)),
    h('button', {
      class: 'menu-item',
      type: 'button',
      role: 'menuitem',
      'aria-haspopup': 'dialog',
      onclick: () => {
        hide(false);
        c.open('logout', toggle);
      },
    }, '로그아웃'),
  ];
  menu.append(...items);
  toggle.addEventListener('click', () => {
    if (!menu.hidden) return hide(false);
    menu.hidden = false;
    toggle.setAttribute('aria-expanded', 'true');
    document.addEventListener('click', outside, true);
    items[0]?.focus();
  });
  menu.addEventListener('keydown', (e) => {
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'Escape') {
      e.stopPropagation();
      hide(true);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      items[(at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
    } else if (e.key === 'Tab') hide(false);
  });
  const wrap = h('span', { class: 'q-acct' }, toggle, menu);
  c.onCleanup(() => document.removeEventListener('click', outside, true));
  return wrap;
}

/** 소비자 웹과 같은 머리. 휴대폰·태블릿 한 줄과 데스크톱 두 줄 가운데 폭에 맞는 하나만 보인다. 알림·찜·마이 티켓은 로그인을 안 뒤에 보인다 */
export function siteHeader(c: HeaderCtx): HTMLElement {
  // 퍼블리싱 화면(?state=)은 목업 이름을, 데이터 연결 화면은 계정 요약의 닉네임을 보인다(받기 전·실패면 '계정', ADR-0481)
  const acct = 'state' in c ? ACCOUNT : (c.account ?? null);
  const menuBtn = h('button', {
    class: 'icon-btn',
    type: 'button',
    'aria-label': '메뉴 열기(찜·전체 장르·주 메뉴·계정)',
    'aria-haspopup': 'dialog',
    onclick: () => c.open('menu', menuBtn),
  }, ic('menu'));
  const textLink = (icon: string, label: string, href: string, cls: string): HTMLElement => h('a', { class: `btn btn-ghost ${cls}`, href }, ic(icon), label);
  return h('div', { class: acct ? 'q-site' : 'q-site q-guest', 'data-q': 'site-header' },
    h('header', { class: 'wh q-lt-lg' },
      logo(),
      iconLink('search', '검색', links.search()),
      iconLink('cart', '장바구니', links.cart()),
      iconLink('bell', '알림', links.notifications(), ' q-member'),
      iconLink('ticket', '마이 티켓', links.tickets(), ' q-member q-narrow-off'),
      menuBtn,
    ),
    h('header', { class: 'wh wh-lg q-lg' },
      h('div', { class: 'wh-inner q-site-top' },
        logo(),
        h('a', { class: 'input-group input-group-sm q-site-search', href: links.search() }, ic('search'), h('span', { class: 'muted' }, SEARCH_LABEL)),
        h('div', { class: 'wh-actions' },
          iconLink('cart', '장바구니', links.cart()),
          iconLink('bell', '알림', links.notifications(), ' q-member'),
          textLink('heart', '찜', links.likes(), 'q-member'),
          textLink('ticket', '마이 티켓', links.tickets(), 'q-member'),
          accountMenu(c, acct),
        ),
      ),
      h('div', { class: 'wh-inner q-site-nav' },
        textLink('menu', '전체 장르', links.search(), 'btn-sm q-site-genres'),
        h('span', { class: 'vdivider', 'aria-hidden': 'true' }),
        h('nav', { class: 'wh-nav', 'aria-label': '주 메뉴' }, mainNav().map(([label, href]): Child => h('a', { href }, label))),
      ),
    ),
  );
}

/** 예매 흐름의 머리: 소비자 웹과 같은 머리와 그 아래 예매 줄(공연명 · 회차 · 닫기). 닫아도 대기는 취소하지 않는다(POL-007) */
export function bookingHeader(c: HeaderCtx & { ev: HeaderEvent }, closeLabel = '닫고 공연 상세로 가기(대기는 유지됩니다)'): HTMLElement[] {
  return [
    siteHeader(c),
    h('section', { class: 'booking-bar', 'aria-label': '예매 정보' },
      h('div', { class: 'booking-bar-in' },
        h('div', { class: 'booking-bar-title' }, h('strong', null, c.ev.title), h('span', null, c.ev.when)),
        iconLink('close', closeLabel, links.event(c.ev.id)),
      ),
    ),
  ];
}

/** 오프라인 띠 배너(CMP-017 offline). 머리 위에 붙는다 */
export function offlineStrip(text: string): HTMLElement {
  return h('div', { class: 'banner banner-offline banner-strip', role: 'status' }, ic('wifi-off'), h('div', { class: 'banner-body' }, text));
}

/** 일반 셸 바닥글(CMP-058 footer). 중개자 고지와 구매안전서비스 줄은 d5 §3.1 문구 그대로 */
export function defaultFooter(): HTMLElement {
  return h('footer', { class: 'wf' },
    h('span', { class: 'logo logo-sm' }, h('i', { class: 'logo-mark', 'aria-hidden': 'true' }), 'PEAKET'),
    h('section', { 'aria-label': '통신판매중개자 고지' },
      h('p', { class: 'wf-notice' }, 'PEAKET은 통신판매중개자로서 공연과 상품 거래의 당사자가 아닙니다. 공연의 개최·변경·취소와 상품의 제공·품질에 따른 책임은 각 판매자에게 있고, 예매·주문 취소와 환불은 PEAKET이 처리합니다. 판매자 정보는 각 공연·상품 상세에 있습니다.'),
    ),
    h('p', null, 'PEAKET(피켓) · 대표 [대표자] · 사업자등록번호 [000-00-00000] · 통신판매업 신고 [제0000-서울○○-0000호] · 주소 [사업장 주소] · 고객센터 [0000-0000]'),
    h('p', null, '구매안전서비스: 굿즈 택배 주문은 토스페이먼츠 결제대금예치를 이용할 수 있습니다 ', h('a', { href: links.policy('escrow') }, '서비스 가입 사실 확인 ›')),
    h('nav', { class: 'wf-links', 'aria-label': '약관과 정책' },
      h('a', { href: links.policy('dispute') }, '분쟁 해결 기준'),
      h('a', { href: links.policy('terms') }, '이용약관'),
      h('a', { href: links.policy('privacy') }, '개인정보 처리방침'),
      h('a', { href: links.help() }, '고객센터'),
    ),
    h('div', { class: 'row wrap q-langs' },
      ic('globe', 'ic-16'),
      h('a', { href: links.home(), 'aria-current': 'true' }, '한국어'),
      h('a', { href: `${WEB}/en`, lang: 'en' }, 'English'),
      h('a', { href: `${WEB}/ja`, lang: 'ja' }, '日本語'),
      h('a', { href: `${WEB}/zh`, lang: 'zh' }, '中文'),
    ),
  );
}
