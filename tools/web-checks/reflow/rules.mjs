// FE-T31 재배치·확대·글자 간격 시험의 공용 값(docs/frontend.md §5.11·§5.17, WCAG 1.4.10·1.4.4·1.4.12).
// 브라우저 시험은 tools/web-checks/reflow/reflow.spec.mjs·keyboard.spec.mjs가 하고, 이 파일은 순수 값·판정만 둔다.
// 판정 기준은 docs/frontend.md §5.17 '화면 매트릭스와 FE-T31·FE-T18 자동 몫의 세부'(BAT-170 웨이브 7)다.
import { lighthousePages } from '../budgets/pages.mjs';

/** 1280×1024를 400% 확대한 것과 같은 320×256, 1280×800을 200% 확대한 것과 같은 640×400 [가정] */
export const REFLOW_VIEWPORTS = [
  { name: 'reflow-320', width: 320, height: 256 },
  { name: 'zoom-200', width: 640, height: 400 },
];

/** WCAG 1.4.12 글자 간격: 줄 높이 1.5배, 문단 뒤 2배, 글자 사이 0.12배, 단어 사이 0.16배 */
export const TEXT_SPACING = {
  lineHeight: 1.5,
  paragraphSpacing: 2,
  letterSpacing: 0.12,
  wordSpacing: 0.16,
};

/** 페이지에 넣는 글자 간격 규칙. CSP를 끄지 않도록 시험 스크립트가 CSSOM insertRule로 넣는다 */
export const TEXT_SPACING_CSS =
  '*{line-height:1.5 !important;letter-spacing:0.12em !important;word-spacing:0.16em !important}' +
  'p,li,dd,dt,figcaption,blockquote{margin-block-end:2em !important}';

/**
 * 두 방향 스크롤을 허용하는 상자: 표, 표를 감싼 .table-wrap, data-reflow-exception 속성을 단 상자(좌석맵·좌석맵 에디터·그래프 부품의 바깥 상자).
 * 예외는 이 셋뿐이다. pre·code나 클래스 이름으로 넓히면 그 안의 재배치 결함이 가려진다(docs/frontend.md §5.17 '예외 상자')
 */
export const EXCEPTION_SELECTORS = ['table', '.table-wrap', '[data-reflow-exception]'];

/** 문서 전체 가로 스크롤이 생겼는지. 예외 상자 밖에서만 본다 */
export function hasPageOverflow(metrics) {
  return Number(metrics?.scrollWidth ?? 0) > Number(metrics?.clientWidth ?? 0) + 1;
}

/** 그 방향을 잘라 보이지 않게 하는 overflow 값(auto·scroll은 밀어서 볼 수 있어 잘림이 아니다) */
const CLIPS = new Set(['hidden', 'clip']);

/**
 * 글자를 바로 담은 상자가 잘렸는지: overflow-x나 overflow-y가 hidden·clip인 방향에서 그 방향의 scroll 크기가 보이는 크기보다 1px 넘게 크다.
 * text-overflow: ellipsis로 줄인 상자는 세지 않는다(전체 글을 볼 수 있는지는 수동, docs/design/d4 #20)
 */
export function clippedTextFindings(items) {
  return (items ?? []).filter((x) => {
    if (!x || x.text !== true || x.textOverflow === 'ellipsis') return false;
    const ox = x.overflowX ?? x.overflow;
    const oy = x.overflowY ?? x.overflow;
    const clippedX = CLIPS.has(ox) && Number(x.scrollWidth) > Number(x.clientWidth) + 1;
    const clippedY = CLIPS.has(oy) && Number(x.scrollHeight) > Number(x.clientHeight) + 1;
    return clippedX || clippedY;
  });
}

/**
 * 넘침을 숨긴 조상이 자른 글(FE-T31 '잘림 0', docs/frontend.md §5.17 '판정'). 글을 바로 담은 상자가 아니라 그 바깥 상자(예: 글을 안쪽 span에 둔 버튼)가
 * overflow-x·y를 hidden·clip으로 두면, 글 줄 사각형이 그 상자의 안쪽(패딩 상자)을 그 방향으로 1px 넘게 벗어날 때 잘림이다.
 * text-overflow: ellipsis·여러 줄 줄임(-webkit-line-clamp)으로 줄인 상자와, 접혀 크기가 0인 상자(숨긴 내용)는 세지 않는다.
 * 항목은 { id, text: { left, top, right, bottom }, clips: [{ id, overflowX, overflowY, textOverflow?, lineClamp?, left, top, right, bottom }] }(clips는 조상 상자, 같은 좌표계).
 * 돌려주는 것은 [{ id, clip }](clip은 자른 조상의 id). BAT-171 검증 V171-09e(시험 담당 l2-bat171-test)
 */
export function ancestorClipFindings(items) {
  const out = [];
  for (const x of items ?? []) {
    const t = x?.text;
    if (!t) continue;
    for (const c of x.clips ?? []) {
      if (c.textOverflow === 'ellipsis' || (c.lineClamp !== undefined && c.lineClamp !== 'none')) continue;
      if (!(Number(c.right) - Number(c.left) > 0) || !(Number(c.bottom) - Number(c.top) > 0)) continue;
      const cutX = CLIPS.has(c.overflowX) && (Number(t.left) < Number(c.left) - 1 || Number(t.right) > Number(c.right) + 1);
      const cutY = CLIPS.has(c.overflowY) && (Number(t.top) < Number(c.top) - 1 || Number(t.bottom) > Number(c.bottom) + 1);
      if (cutX || cutY) {
        out.push({ id: x.id, clip: c.id });
        break;
      }
    }
  }
  return out;
}

/**
 * 닿기('모든 조작 요소에 닿는다', docs/frontend.md §5.17 화면 매트릭스 세부): 예외 상자 밖 조작 요소마다 scrollIntoView 뒤 잰 상자.
 * 항목은 { id, left, right, width, height, hit }(hit: 줄마다의 사각형 가운데 점의 맨 위 요소가 그 요소이거나 그 안쪽). 닿지 않는 항목을 돌려준다.
 * 시험 담당이 먼저 둔 빈 뼈대다(BAT-170 웨이브 7). 판정은 구현 담당이 쓴다.
 */
export function unreachableFindings(items, viewportWidth) {
  const vw = Number(viewportWidth);
  return (items ?? []).filter((x) => !(Number(x.left) >= 0 && Number(x.right) <= vw && Number(x.width) > 0 && Number(x.height) > 0 && x.hit === true));
}

/**
 * 초점 가림(FE-T18, WCAG 2.4.11): Tab 한 번마다 { target: { id, left, top, width, height }, fixed: [{ id, left, top, width, height }] }.
 * fixed는 position fixed·sticky인 다른 요소의 상자다. 초점 상자가 그 가운데 하나에 완전히 덮인 단계를 돌려준다.
 * 시험 담당이 먼저 둔 빈 뼈대다(BAT-170 웨이브 7). 판정은 구현 담당이 쓴다.
 */
export function obscuredFocusFindings(steps) {
  const covers = (f, t) => f.left <= t.left && f.top <= t.top && f.left + f.width >= t.left + t.width && f.top + f.height >= t.top + t.height;
  return (steps ?? []).filter((s) => s?.target && (s.fixed ?? []).some((f) => f.id !== s.target.id && covers(f, s.target)));
}

/**
 * 빈 결과: 요청한 경로와 도착 경로가 다르거나(로그인으로 넘어감 등) 잰 글자 상자·조작 요소가 0개면 실패 까닭 문자열, 아니면 null.
 * 시험 담당이 먼저 둔 빈 뼈대다(BAT-170 웨이브 7). 판정은 구현 담당이 쓴다.
 */
export function emptyMeasurement({ requestedPath, finalPath, textCount, controlCount }) {
  if (finalPath !== requestedPath) return `도착 경로가 다르다: ${requestedPath} → ${finalPath}`;
  if (!(Number(textCount) > 0)) return '잰 글자 상자가 0개다';
  if (!(Number(controlCount) > 0)) return '잰 조작 요소가 0개다';
  return null;
}

/**
 * 고정 띠의 스크롤 여백(FE-T18, WCAG 2.4.11, docs/frontend.md §5.11 '초점이 가려지지 않게'): 높이는 띠가 지금 그려진 실제 높이에
 * 화면 끝에서 띄운 값(offset, bottom-3 등)을 더한 것이고, 그 쪽 여백(문서의 계산된 scroll-padding-top·bottom)이 그보다 작으면 결함이다(같으면 통과).
 * 위아래 띠와 여백을 빼고도 남는 보이는 높이가 0보다 커야 한다.
 * bands는 화면 위·아래 끝에 붙은 sticky·fixed 띠 [{ id, edge: 'top'|'bottom', height, offset? }], padding은 { top, bottom }(px).
 * 돌려주는 것은 여백이 모자란 띠 [{ id, edge, height, offset?, padding }]와, 남는 높이가 0 이하면 { id: '남는 높이', remaining }.
 * 띠가 0개인 화면은 남는 높이만 본다(빈 결과 판정은 부르는 쪽이 한다). BAT-171 시험 담당(l2-bat171-test)이 구현 뒤에 썼다(계획 §3 T2)
 */
export function stickyInsetFindings({ bands, padding, viewportHeight }) {
  const pad = { top: Number(padding?.top ?? 0), bottom: Number(padding?.bottom ?? 0) };
  const list = bands ?? [];
  /** 띠가 덮는 높이: 그려진 높이 + 화면 끝에서 띄운 값 */
  const need = (b) => Number(b.height) + Number(b.offset ?? 0);
  const out = list
    .filter((b) => need(b) > pad[b.edge])
    .map((b) => ({
      id: b.id,
      edge: b.edge,
      height: Number(b.height),
      ...(Number(b.offset ?? 0) > 0 ? { offset: Number(b.offset) } : {}),
      padding: pad[b.edge],
    }));
  const tallest = (edge) => Math.max(pad[edge], ...list.filter((b) => b.edge === edge).map(need));
  const remaining = Number(viewportHeight) - tallest('top') - tallest('bottom');
  if (!(remaining > 0)) out.push({ id: '남는 높이', remaining });
  return out;
}

/**
 * 겹침(FE-T31, docs/frontend.md §5.17 '판정'): 예외 상자 밖에서 보이는 글자 노드 둘의 줄 사각형(문서 좌표)이 가로·세로 모두 1px 넘게 포개진 짝.
 * 항목은 { node, left, top, width, height, hidden?, exception? }(node: 글자 노드 번호). 같은 노드의 줄끼리, 숨긴 글, 예외 상자 안의 글은 세지 않는다.
 * 돌려주는 것은 [{ a, b }](a·b는 포개진 두 항목). 정확히 1px 포갬은 겹침이 아니다(BAT-170 계획 §13 V13-1).
 */
export function overlapFindings(rects) {
  /** 한 축에서 포개진 길이 */
  const span = (a0, a1, b0, b1) => Math.min(a1, b1) - Math.max(a0, b0);
  const shown = (rects ?? []).filter((r) => r && !r.hidden && !r.exception);
  const out = [];
  for (let i = 0; i < shown.length; i++) {
    for (let j = i + 1; j < shown.length; j++) {
      const a = shown[i];
      const b = shown[j];
      if (a.node === b.node) continue;
      const x = span(Number(a.left), Number(a.left) + Number(a.width), Number(b.left), Number(b.left) + Number(b.width));
      const y = span(Number(a.top), Number(a.top) + Number(a.height), Number(b.top), Number(b.top) + Number(b.height));
      if (x > 1 && y > 1) out.push({ a, b });
    }
  }
  return out;
}

/** 좌석 화면은 운영 빌드 그대로, 성능 예산 검사의 좌석 화면 데모와 같은 경로·입장 저장값으로 연다(docs/frontend.md §5.17 '빈 결과') */
const seatDemo = lighthousePages('127.0.0.1').find((x) => x.name === '좌석 화면 데모');
if (!seatDemo?.sessionStorage) throw new Error('budgets/pages.mjs에 좌석 화면 데모(입장 저장값)가 없다');

/**
 * 시험할 주요 흐름. 소비자 웹·파트너·관제의 대표 화면만 돈다(전 화면은 출시 후보). 항목은 { app, path, locale, sessionStorage? }.
 * - 소비자 웹 en은 주소 접두 /en으로 돈다(§5.12). en 접두 경로가 있는 화면만(지금은 공연 상세) en을 싣는다. 파트너·관제는 ko만이다.
 * - sessionStorage(키 → 문자열)는 reflow.spec이 페이지 스크립트보다 먼저 넣는다. 운영 빌드는 ?state=를 무시하므로 미리보기로 열지 않는다
 * - 경로는 앱이 다른 경로로 넘기지 않고 바로 그리는 도착 경로다. 관제 첫 화면 `/`는 라우터가 `/dashboard`로 넘기므로 `/dashboard`를 적는다
 *   (docs/frontend.md §5.17 '화면 목록의 경로', BAT-171 F3)
 */
export const REFLOW_PAGES = [
  { app: 'web', locale: 'ko', path: '/' },
  { app: 'web', locale: 'ko', path: '/events/0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01' },
  { app: 'web', locale: 'en', path: '/en/events/0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01' },
  { app: 'web', locale: 'ko', path: new URL(seatDemo.url).pathname, sessionStorage: { ...seatDemo.sessionStorage } },
  { app: 'web', locale: 'ko', path: '/my/tickets' },
  { app: 'web', locale: 'ko', path: '/search' },
  { app: 'partner', locale: 'ko', path: '/events' },
  // F-07-12(HOT-260): SCR-063 라이브 경로. 소문자 UUID+?state= 없음이라 실제 API를 부른다(TR-13).
  { app: 'partner', locale: 'ko', path: '/events/0190f3a1-7c2e-7a00-8000-000000000401' },
  // F-07-9(LCH-130): 파트너 콘솔 전 화면. 시안 공연 ID(evt-…)는 운영 빌드에서 404라(ET-19, ADR-0520 결정 7) 공연 화면은 실제 공연 ID로 연다.
  // 세션 쿠키와 답은 partner-api.mjs가 준다. 개요는 위의 한 줄이다
  { app: 'partner', locale: 'ko', path: '/events/new' },
  { app: 'partner', locale: 'ko', path: '/events/0190f3a1-7c2e-7a00-8000-000000000401/edit' },
  { app: 'partner', locale: 'ko', path: '/events/0190f3a1-7c2e-7a00-8000-000000000401/sale-review' },
  { app: 'partner', locale: 'ko', path: '/events/0190f3a1-7c2e-7a00-8000-000000000401/seatmap' },
  { app: 'partner', locale: 'ko', path: '/events/0190f3a1-7c2e-7a00-8000-000000000401/policy' },
  { app: 'partner', locale: 'ko', path: '/events/0190f3a1-7c2e-7a00-8000-000000000401/reserved-seats' },
  { app: 'partner', locale: 'ko', path: '/events/0190f3a1-7c2e-7a00-8000-000000000401/live' },
  { app: 'partner', locale: 'ko', path: '/events/0190f3a1-7c2e-7a00-8000-000000000401/staff' },
  { app: 'partner', locale: 'ko', path: '/events/0190f3a1-7c2e-7a00-8000-000000000401/settlement' },
  { app: 'partner', locale: 'ko', path: '/events/0190f3a1-7c2e-7a00-8000-000000000401/cancellation' },
  { app: 'partner', locale: 'ko', path: '/products' },
  // 한 경로의 탭이지만 표와 카드가 다른 화면이다(계획 FEAT-partner-merch-screens-2026-12-23 RV-12)
  { app: 'partner', locale: 'ko', path: '/products?tab=ship' },
  { app: 'partner', locale: 'ko', path: '/products?tab=settle' },
  { app: 'partner', locale: 'ko', path: '/products/new' },
  { app: 'partner', locale: 'ko', path: '/products/orders' },
  { app: 'partner', locale: 'ko', path: '/products/0190f3a1-7c2e-7a00-8000-000000000a01' },
  { app: 'partner', locale: 'ko', path: '/settings/account' },
  { app: 'partner', locale: 'ko', path: '/settings/seller' },
  { app: 'partner', locale: 'ko', path: '/settings/payout' },
  { app: 'partner', locale: 'ko', path: '/settings/team' },
  { app: 'partner', locale: 'ko', path: '/settings/webhooks' },
  { app: 'console', locale: 'ko', path: '/dashboard' },
  // 회차를 고르지 않은 대시보드에는 단계 탭과 위젯이 없다(ADR-0650). 고른 회차의 판매 중 탭과 명령 화면을 따로 본다
  { app: 'console', locale: 'ko', path: '/dashboard?tab=live&event=0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01' },
  { app: 'console', locale: 'ko', path: '/commands?event=0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01' },
  // GAT-340(F-05-8): CS 처리함·승인 업무·회차 취소 판정·팬 조회의 휴대폰 1열·태블릿 2열 배치.
  // 회차 취소는 목업 요청 ID(cr-lumen-r1)와 같은 실제 경로 꼴을 쓴다(운영은 없는 건이면 안내 화면).
  { app: 'console', locale: 'ko', path: '/cs/inbox' },
  { app: 'console', locale: 'ko', path: '/cs/approvals' },
  { app: 'console', locale: 'ko', path: '/cancellations/0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e02' },
  { app: 'console', locale: 'ko', path: '/customers' },
];
