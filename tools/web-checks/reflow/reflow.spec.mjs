// FE-T31 재배치·확대·글자 간격 시험(docs/frontend.md §5.11·§5.17 FE-T31 행·'화면 매트릭스와 FE-T31·FE-T18 자동 몫의 세부', WCAG 1.4.10·1.4.4·1.4.12,
// docs/design/d4-handoff-checklist.md #18~#20). 운영 빌드의 주요 흐름을 연다.
// - 320×256(400% 확대): 예외 상자 밖 문서 가로 스크롤(scrollWidth > clientWidth + 1)과 닿기(모든 조작 요소에 닿는다)
// - 640×400(200% 확대): 글자 간격 없이 한 번, 글자 간격을 CSSOM으로 덮어쓴 뒤 한 번 잘림·겹침을 센다(CSP를 끄지 않는다)
// - 빈 결과(도착 경로가 다름·잰 글자 상자 0·조작 요소 0, 좌석 화면은 좌석맵 예외 상자 없음)는 실패다
// - 로그인·입장이 있어야 그리는 화면은 ?state= 미리보기 대신 항목의 탭 저장소 값을 먼저 넣고 연다(계획 §11 2)
// BAT-170 웨이브 7: 시험 담당(l2w7-BAT170-test)이 판정 구현 전에 고쳐 썼다(ADR-0270 결정 3). 실행은 웨이브 끝 무거운 게이트(계획 §7).
import { test, expect } from '@playwright/test';
import { stubFanApi } from '../csp/pages.mjs';
import { BASE, openReflowPage as open } from './open.mjs';
import { EXCEPTION_SELECTORS, REFLOW_PAGES, TEXT_SPACING_CSS, ancestorClipFindings, clippedTextFindings, emptyMeasurement, hasPageOverflow, overlapFindings, unreachableFindings } from './rules.mjs';

/** 화면 읽기용 숨김 글·장식은 재지 않는다 */
const IGNORE = '.sr-only,[aria-hidden="true"],[inert],svg,canvas';
/** 조작 요소(링크·버튼·입력 칸·선택 상자·tabindex 0 이상) */
const CONTROLS = 'a[href],button,input:not([type="hidden"]),select,textarea,[tabindex]';

/** GAT-340: CS 처리함·회차 취소 판정의 실제 화면(ConnectedPage)이 표·카드·2열 상자를 그리도록 최소 응답을 준다. 쓰기 동작은 부르지 않는다 */
const OPS_CASE_ID = '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01';
const OPS_CANCEL_ID = '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e02';
async function stubOpsApi(page) {
  const cors = {
    'access-control-allow-origin': 'http://127.0.0.1:4103',
    'access-control-allow-credentials': 'true',
    'access-control-allow-methods': 'GET, PATCH, POST, OPTIONS',
    'access-control-allow-headers': 'accept, content-type, if-match, idempotency-key, x-reauth-token',
  };
  await page.route('**/v1/ops/**', (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const p = new URL(req.url()).pathname;
    const json = (body) => route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', headers: { ...cors, 'cache-control': 'no-store' }, body: JSON.stringify(body) });
    if (p === '/v1/ops/auth/sessions/me') return json({ adminAccountId: OPS_CASE_ID, role: 'commander', designations: [] });
    if (p === '/v1/ops/cases') return json({ items: [caseOf(OPS_CASE_ID)], nextCursor: null });
    if (p === `/v1/ops/cases/${OPS_CASE_ID}`) return json(caseOf(OPS_CASE_ID));
    if (p === '/v1/ops/event-cancellations') return json({ items: [{ requestId: OPS_CANCEL_ID, title: 'LUMEN 콘서트 2026 서울', status: 'REQUESTED', requestedAt: '2026-11-20T11:00:00.000Z' }] });
    if (p === `/v1/ops/event-cancellations/${OPS_CANCEL_ID}`) {
      return json({
        requestId: OPS_CANCEL_ID,
        eventId: OPS_CASE_ID,
        title: 'LUMEN 콘서트 2026 서울',
        kind: 'CANCEL',
        status: 'REQUESTED',
        fault: null,
        fanNoticeReason: null,
        partnerReason: '공연장 사정으로 취소합니다.',
        faultOpinion: 'ORGANIZER',
        evidenceRef: null,
        newStartsAt: null,
        requestedAt: '2026-11-20T11:00:00.000Z',
        judgedBy: null,
        judgedById: null,
        dryRun: null,
        progress: null,
      });
    }
    return route.fulfill({ status: 404, contentType: 'application/problem+json', headers: cors, body: JSON.stringify({ type: 'about:blank', title: 'Not Found', status: 404 }) });
  });
}

const caseOf = (caseId) => ({
  caseId,
  kind: 'INQUIRY',
  targetRef: 'INQ-2026-11-0001',
  category: '일반 문의',
  status: 'OPEN',
  progressDueAt: '2026-11-24T09:00:00.000Z',
  resultDueAt: '2026-11-26T09:00:00.000Z',
  dueState: 'DUE_SOON',
  assignee: null,
  version: 1,
  createdAt: '2026-11-20T11:00:00.000Z',
  resolvedAt: null,
  resultNote: null,
});


test.beforeEach(async ({ page }) => {
  await stubFanApi(page);
  await stubOpsApi(page);
});

/**
 * CIFIXWEB ①(계획 docs/review/plans/CIFIX-web-2026-12-07.md 3절 A): 승인 업무 실제 화면(/cs/approvals, ConnectedPage)이 요청 카드를 그리도록
 * 그 단계에서만 거는 관제 API 대역. 세션(AdminSessionSelf)과 요청 목록(ApprovalRequestPage, 카드 셋)은 생성 모델(packages/api-client gen/model)의
 * 모양이고, 그 밖의 관제 API는 503 문제 응답이다(쓰기·상세는 부르지 않는다). 나중에 단 page.route가 먼저 걸리므로 beforeEach의 stubOpsApi를 덮고,
 * 돌려준 함수로 풀면 다음 화면은 stubOpsApi로 돌아간다
 */
const APPROVAL_IDS = ['7c1e2a40-5b6d-4e8f-9a01-2b3c4d5e6f01', '7c1e2a40-5b6d-4e8f-9a01-2b3c4d5e6f02', '7c1e2a40-5b6d-4e8f-9a01-2b3c4d5e6f03'];
const approvalOf = (approvalId, kind, targetRef, amount, reasonText) => ({
  approvalId,
  kind,
  targetRef,
  requestedRole: null,
  amount,
  reasonCode: null,
  reasonText,
  evidenceChecked: 'PHONE_VERIFICATION',
  requiredApprovals: 2,
  approvals: [],
  status: 'PENDING_APPROVAL',
  dueAt: '2026-12-10T09:00:00.000Z',
  fraudAction: null,
  summaryViewedAt: null,
  fraudCaseSummary: null,
  requestedBy: { adminAccountId: '5d4c3b2a-1f0e-4d9c-8b7a-6f5e4d3c2b01', displayName: '김상담', role: 'cs_agent' },
  requestedAt: '2026-12-07T01:00:00.000Z',
  closeReason: null,
  canApprove: false,
  payeeDigest: null,
  contractTerms: null,
});
async function routeApprovalsApi(page) {
  const cors = {
    'access-control-allow-origin': BASE.console,
    'access-control-allow-credentials': 'true',
    'access-control-allow-methods': 'GET, PATCH, POST, OPTIONS',
    'access-control-allow-headers': 'accept, content-type, if-match, idempotency-key, x-reauth-token',
  };
  const handler = (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const p = new URL(req.url()).pathname;
    const json = (body) => route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', headers: { ...cors, 'cache-control': 'no-store' }, body: JSON.stringify(body) });
    // 보는 사람은 요청자가 아닌 cs_agent다(승인 권한 없음, 정산 조정 요청 양식도 그리지 않는다)
    if (req.method() === 'GET' && p === '/v1/ops/auth/sessions/me') {
      return json({ adminAccountId: '5d4c3b2a-1f0e-4d9c-8b7a-6f5e4d3c2b02', role: 'cs_agent', displayName: '이상담', designations: [] });
    }
    if (req.method() === 'GET' && p === '/v1/ops/approval-requests') {
      return json({
        items: [
          approvalOf(APPROVAL_IDS[0], 'SYSTEM_FAULT_REFUND', 'ord-2026-12-0001', 132000, '결제 직후 좌석 배정 오류'),
          approvalOf(APPROVAL_IDS[1], 'DISCRETIONARY_WAIVER', 'ord-2026-12-0002', 15000, '공연장 안내 착오로 취소 수수료 면제'),
          approvalOf(APPROVAL_IDS[2], 'TRANSFER_RECLAIM', 'tkt-2026-12-0003', 88000, '양도 약관 위반 확인'),
        ],
        nextCursor: null,
      });
    }
    // Retry-After는 싣지 않는다: 실으면 생성 클라이언트가 GET을 그 시각 뒤에 다시 보내 잰 뒤에도 요청이 남는다(csp/pages.mjs stubFanApi와 같은 꼴)
    return route.fulfill({
      status: 503,
      contentType: 'application/problem+json',
      headers: cors,
      body: JSON.stringify({ type: 'about:blank', title: 'Service Unavailable', status: 503 }),
    });
  };
  await page.route('**/v1/ops/**', handler);
  return () => page.unroute('**/v1/ops/**', handler);
}

/**
 * CIFIXWEB ①-2(계획 3절 A-2): 팬 조회 실제 화면(/customers/{accountId}, ConnectedPage)이 계정 상세('계정 요약' 위젯)를 그리도록 그 단계에서만
 * 거는 대역. `GET /v1/ops/fans/{accountId}`는 생성 모델 OpsFanDetail 모양 고정 자료, 탭 목록(주문·티켓·양도·대기 참여·문의·건)은 빈 쪽
 * (OpsFan*Page: items 빈 배열, nextCursor null)이다. 그 밖의 요청(세션 등)은 beforeEach의 stubOpsApi로 넘긴다(route.fallback)
 */
const FAN_ACCOUNT_ID = '3a9e5c71-8d24-4b6f-a0c3-5e7f9b1d2a04';
const FAN_NICKNAME = '하늘별';
async function routeFanApi(page) {
  const cors = {
    'access-control-allow-origin': BASE.console,
    'access-control-allow-credentials': 'true',
    'access-control-allow-methods': 'GET, PATCH, POST, OPTIONS',
    'access-control-allow-headers': 'accept, content-type, if-match, idempotency-key, x-reauth-token',
  };
  const base = `/v1/ops/fans/${FAN_ACCOUNT_ID}`;
  const handler = (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    if (p !== base && !p.startsWith(`${base}/`)) return route.fallback();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const json = (body) => route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', headers: { ...cors, 'cache-control': 'no-store' }, body: JSON.stringify(body) });
    if (req.method() === 'GET' && p === base) {
      return json({
        accountId: FAN_ACCOUNT_ID,
        memberCode: 'PK7-42Q9',
        nickname: FAN_NICKNAME,
        status: 'ACTIVE',
        nameMasked: '김*별',
        phoneMasked: '010-****-5678',
        emailMasked: 'ha***@example.com',
        identityVerifiedAt: '2026-11-02T03:00:00.000Z',
        loginProviders: ['KAKAO'],
        mergeHistory: [],
        bookingRestriction: null,
        selfRequestCaseIds: [],
      });
    }
    if (req.method() === 'GET' && /^\/(orders|tickets|transfers|queue-entries|cases)$/.test(p.slice(base.length))) return json({ items: [], nextCursor: null });
    return route.fallback();
  };
  await page.route('**/v1/ops/**', handler);
  return () => page.unroute('**/v1/ops/**', handler);
}

// 화면 열기(탭 저장소 값, 좌석 화면의 응답 대역과 좌석맵 예외 상자 확인)는 open.mjs가 한다(BAT-171 시험 이의 1: 좌석 화면이 '불러오지 못함'에 머물렀다)

/** 글자를 바로 담은 상자의 방향별 overflow·크기와 조작 요소 수(예외 상자 밖) */
const measureText = (page) =>
  page.evaluate(
    ({ exceptions, ignore, controls }) => {
      // 화면에서만 숨긴 글(docs/frontend.md §5.17 '판정'): 클래스 이름(.sr-only)만이 아니라 계산된 모양으로 본다. 반응형 숨김(max-lg:sr-only 등)도
      // 같은 모양이다(절대·고정 위치의 1×1 이하 상자이고 넘침을 숨기거나 잘라 낸다). BAT-171 시험 이의 4
      const screenOnly = (el) => {
        for (let a = el; a && a !== document.body; a = a.parentElement) {
          const cs = getComputedStyle(a);
          if (cs.position !== 'absolute' && cs.position !== 'fixed') continue;
          const r = a.getBoundingClientRect();
          const cut = cs.overflowX === 'hidden' || cs.overflowX === 'clip' || cs.overflowY === 'hidden' || cs.overflowY === 'clip' || cs.clipPath !== 'none' || (!!cs.clip && cs.clip !== 'auto');
          if (r.width <= 1 && r.height <= 1 && cut) return true;
        }
        return false;
      };
      const outside = (el) => !exceptions.some((sel) => el.closest(sel)) && !el.closest(ignore) && !screenOnly(el);
      const items = [];
      const clipped = [];
      for (const el of document.querySelectorAll('body *')) {
        if (!outside(el)) continue;
        const hasText = [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim().length > 0);
        if (!hasText) continue;
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden') continue;
        items.push({
          tag: el.tagName,
          cls: typeof el.className === 'string' ? el.className : '',
          text: true,
          overflowX: cs.overflowX,
          overflowY: cs.overflowY,
          textOverflow: cs.textOverflow,
          scrollWidth: el.scrollWidth,
          clientWidth: el.clientWidth,
          scrollHeight: el.scrollHeight,
          clientHeight: el.clientHeight,
        });
        // 넘침을 숨긴 조상이 자른 글(BAT-171 검증 V171-09e): 이 상자가 바로 담은 글 줄의 사각형과, 넘침을 숨긴 조상들의 안쪽(패딩) 상자
        const range = document.createRange();
        let text;
        for (const n of el.childNodes) {
          if (n.nodeType !== Node.TEXT_NODE || !(n.textContent ?? '').trim()) continue;
          range.selectNodeContents(n);
          for (const r of range.getClientRects()) {
            if (!(r.width > 0 && r.height > 0)) continue;
            text = text ? { left: Math.min(text.left, r.left), top: Math.min(text.top, r.top), right: Math.max(text.right, r.right), bottom: Math.max(text.bottom, r.bottom) } : { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
          }
        }
        const clips = [];
        for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
          if (exceptions.some((sel) => a.matches(sel))) break;
          const acs = getComputedStyle(a);
          const cut = (v) => v === 'hidden' || v === 'clip';
          if (!cut(acs.overflowX) && !cut(acs.overflowY)) continue;
          const ar = a.getBoundingClientRect();
          const left = ar.left + a.clientLeft;
          const top = ar.top + a.clientTop;
          clips.push({
            id: `${a.tagName.toLowerCase()}${typeof a.className === 'string' && a.className ? `.${a.className.split(/\s+/).slice(0, 3).join('.')}` : ''}`,
            overflowX: acs.overflowX,
            overflowY: acs.overflowY,
            textOverflow: acs.textOverflow,
            lineClamp: acs.webkitLineClamp || acs.getPropertyValue('-webkit-line-clamp') || 'none',
            left,
            top,
            right: left + a.clientWidth,
            bottom: top + a.clientHeight,
          });
        }
        if (text && clips.length > 0) clipped.push({ id: `${el.tagName.toLowerCase()} ${(el.textContent ?? '').trim().slice(0, 40)}`, text, clips });
      }
      const controlCount = [...document.querySelectorAll(controls)].filter(outside).length;
      return { scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth, items, clipped, controlCount };
    },
    { exceptions: EXCEPTION_SELECTORS, ignore: IGNORE, controls: CONTROLS },
  );

/** 닿기: 예외 상자 밖에서 보이는 조작 요소마다 가운데로 굴린 뒤 상자와 가운데 점의 맨 위 요소를 잰다 */
const measureReach = (page) =>
  page.evaluate(
    async ({ exceptions, ignore, controls }) => {
      // 화면에서만 숨긴 글(docs/frontend.md §5.17 '판정'): 클래스 이름(.sr-only)만이 아니라 계산된 모양으로 본다. 반응형 숨김(max-lg:sr-only 등)도
      // 같은 모양이다(절대·고정 위치의 1×1 이하 상자이고 넘침을 숨기거나 잘라 낸다). BAT-171 시험 이의 4
      const screenOnly = (el) => {
        for (let a = el; a && a !== document.body; a = a.parentElement) {
          const cs = getComputedStyle(a);
          if (cs.position !== 'absolute' && cs.position !== 'fixed') continue;
          const r = a.getBoundingClientRect();
          const cut = cs.overflowX === 'hidden' || cs.overflowX === 'clip' || cs.overflowY === 'hidden' || cs.overflowY === 'clip' || cs.clipPath !== 'none' || (!!cs.clip && cs.clip !== 'auto');
          if (r.width <= 1 && r.height <= 1 && cut) return true;
        }
        return false;
      };
      const outside = (el) => !exceptions.some((sel) => el.closest(sel)) && !el.closest(ignore) && !screenOnly(el);
      const visible = (el) => {
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden') return false;
        return typeof el.checkVisibility === 'function' ? el.checkVisibility() : el.getClientRects().length > 0;
      };
      const tabbable = (el) => !el.hasAttribute('tabindex') || Number(el.getAttribute('tabindex')) >= 0;
      const out = [];
      const all = [...document.querySelectorAll(controls)].filter((el) => outside(el) && tabbable(el) && visible(el));
      for (const [i, el] of all.entries()) {
        el.scrollIntoView({ block: 'center', inline: 'nearest' });
        await new Promise((r) => requestAnimationFrame(() => r(undefined)));
        const r = el.getBoundingClientRect();
        // 글 사이의 링크가 줄을 바꾸면 상자는 하나로 합쳐져 가운데가 링크 밖일 수 있다. 줄마다의 사각형 가운데를 모두 본다
        const lines = [...el.getClientRects()].filter((x) => x.width > 0 && x.height > 0);
        const reached = (x) => {
          const top = document.elementFromPoint(x.left + x.width / 2, x.top + x.height / 2);
          return !!top && (top === el || el.contains(top));
        };
        out.push({
          id: `${i}:${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''} ${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 40)}`,
          left: r.left + window.scrollX,
          right: r.right + window.scrollX,
          width: r.width,
          height: r.height,
          hit: lines.length > 0 && lines.every(reached),
        });
      }
      return { items: out, clientWidth: document.documentElement.clientWidth };
    },
    { exceptions: EXCEPTION_SELECTORS, ignore: IGNORE, controls: CONTROLS },
  );

/**
 * 겹침 재기(계획 §13 V13-2, docs/frontend.md §5.17 '판정'): 예외 상자 밖에서 보이는 글자 노드마다 줄 사각형(Range.getClientRects, 문서 좌표).
 * 맨 위 스크롤에서 잰다(고정·sticky 글이 스크롤하며 포개지는 것은 초점 가림이 본다)
 */
const measureTextRects = (page) =>
  page.evaluate(
    ({ exceptions, ignore }) => {
      window.scrollTo(0, 0);
      // 화면에서만 숨긴 글(docs/frontend.md §5.17 '판정'): 클래스 이름(.sr-only)만이 아니라 계산된 모양으로 본다. 반응형 숨김(max-lg:sr-only 등)도
      // 같은 모양이다(절대·고정 위치의 1×1 이하 상자이고 넘침을 숨기거나 잘라 낸다). BAT-171 시험 이의 4
      const screenOnly = (el) => {
        for (let a = el; a && a !== document.body; a = a.parentElement) {
          const cs = getComputedStyle(a);
          if (cs.position !== 'absolute' && cs.position !== 'fixed') continue;
          const r = a.getBoundingClientRect();
          const cut = cs.overflowX === 'hidden' || cs.overflowX === 'clip' || cs.overflowY === 'hidden' || cs.overflowY === 'clip' || cs.clipPath !== 'none' || (!!cs.clip && cs.clip !== 'auto');
          if (r.width <= 1 && r.height <= 1 && cut) return true;
        }
        return false;
      };
      // 고정·sticky 띠 안의 글은 본문 글 겹침에서 뺀다. 띠가 본문·초점을 덮는지는 초점 가림·스크롤 여백 시험이 따로 본다(계획 §2.1)
      const inBand = (el) => {
        for (let a = el; a && a !== document.documentElement; a = a.parentElement) {
          const cs = getComputedStyle(a);
          if (cs.position === 'fixed' || cs.position === 'sticky') return true;
        }
        return false;
      };
      const out = [];
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let i = 0;
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const el = n.parentElement;
        if (!el || !(n.textContent ?? '').trim()) continue;
        if (exceptions.some((sel) => el.closest(sel)) || el.closest(ignore) || screenOnly(el) || inBand(el)) continue;
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || (typeof el.checkVisibility === 'function' && !el.checkVisibility())) continue;
        const range = document.createRange();
        range.selectNodeContents(n);
        const node = i++;
        for (const r of range.getClientRects()) {
          if (r.width > 0 && r.height > 0) out.push({ node, left: r.left + window.scrollX, top: r.top + window.scrollY, width: r.width, height: r.height });
        }
      }
      return out;
    },
    { exceptions: EXCEPTION_SELECTORS, ignore: IGNORE },
  );

/** WCAG 1.4.12 글자 간격을 CSSOM으로 더한다(CSP를 끄지 않는다) */
const applyTextSpacing = (page) =>
  page.evaluate((css) => {
    const sheet = new CSSStyleSheet();
    for (const rule of css.split('}').map((r) => r.trim()).filter(Boolean)) sheet.insertRule(`${rule}}`);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  }, TEXT_SPACING_CSS);

test('FE-T31 화면 목록 320: 소비자 웹·파트너·관제마다 한 화면 이상', () => {
  for (const app of ['web', 'partner', 'console']) expect(REFLOW_PAGES.filter((p) => p.app === app).length, app).toBeGreaterThan(0);
});

/**
 * GAT-340(F-05-8) CS 화면 넷: 태블릿 768에서 2열이고 문서 가로 스크롤이 없다(휴대폰 1열은 320 시험이 본다).
 * CIFIXWEB ①: 승인 업무(/cs/approvals)는 실제 화면(ConnectedPage)이 요청 카드 셋을 그리게 대역을 걸고, 카드가 그 2열 상자의 칸이며
 * 실제로 두 열(서로 다른 왼쪽 끝 둘)에 나뉘고 앞 두 장이 한 줄에 나란한지 본다(빈 상자나 1열 목록은 실패, d5 §7.7 SCR-046, OD-01 H-6)
 * CIFIXWEB ①-2: 팬 조회는 계정 없는 찾기 화면(2열로 나눌 것이 없다) 대신 계정 상세(/customers/{accountId})를 대역과 함께 열고,
 * '계정 요약' 위젯의 요약 항목이 2열 상자 안에서 두 열에 나뉘는지 본다(GAT-340, docs/review/plans/F-05-8.md SCR-066 태블릿 행)
 */
test('FE-T31 console CS 768: CS 처리함·승인 업무·회차 취소 판정·팬 조회가 2열이고 문서 가로 스크롤 0, 승인 업무 요청 카드와 팬 계정 요약은 두 열에 나뉜다(CIFIXWEB ①·①-2)', async ({ page }) => {
  const customers = `/customers/${FAN_ACCOUNT_ID}`;
  const paths = ['/cs/inbox', '/cs/approvals', '/cancellations/0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e02', customers];
  for (const path of paths) {
    const approvals = path === '/cs/approvals';
    const fan = path === customers;
    const unroute = approvals ? await routeApprovalsApi(page) : fan ? await routeFanApi(page) : null;
    const finalPath = await open(page, { app: 'console', locale: 'ko', path });
    expect(finalPath, `${path} 도착 경로`).toBe(path);
    // 요청 카드(승인 ID 링크를 담은 목록 칸)가 다 그려진 뒤에 잰다
    if (approvals) for (const id of APPROVAL_IDS) await expect(page.getByRole('link', { name: id, exact: true }), `${path} 요청 카드 ${id}가 그려지지 않았다(빈 결과)`).toBeVisible();
    // CIFIXWEB ①-2: '계정 요약' 위젯에 대역의 닉네임이 그려진 뒤에 잰다(찾기 칸만 있는 화면은 빈 결과)
    if (fan) await expect(page.getByRole('region', { name: '계정 요약' }).getByText(FAN_NICKNAME, { exact: true }), `${path} 계정 요약의 닉네임이 그려지지 않았다(빈 결과)`).toBeVisible();
    const text = await measureText(page);
    expect(hasPageOverflow(text), `${path} 문서 가로 스크롤 ${text.scrollWidth} > ${text.clientWidth}`).toBe(false);
    const cols = await page.evaluate(() => {
      for (const el of document.querySelectorAll('[data-cs-two-col]')) {
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        if (!(r.width > 0 && r.height > 0) || cs.display === 'none' || cs.visibility === 'hidden') continue;
        const tracks = cs.gridTemplateColumns.split(' ').filter(Boolean).length;
        return { tracks, value: cs.gridTemplateColumns };
      }
      return null;
    });
    expect(cols, `${path} 2열 상자가 보이지 않는다`).not.toBeNull();
    expect(cols.tracks, `${path} 열 수: ${cols.value}`).toBe(2);
    if (fan) {
      // CIFIXWEB ①-2(계획 3절 A-2, GAT-340 SCR-066 태블릿 '계정 요약 2열'): 2열 상자는 '계정 요약' 위젯(h-acct) 안에 있어야 하고(다른 위젯의 상자로
      // 통과하지 않는다), 요약 항목(dt를 담은 칸)이 모두 그 상자의 칸이며 왼쪽 끝 둘로 나뉘고, 앞 두 항목이 한 줄에 나란하다
      const summary = await page.evaluate(() => {
        const shown = (el) => {
          const r = el.getBoundingClientRect();
          const cs = getComputedStyle(el);
          return r.width > 0 && r.height > 0 && cs.display !== 'none' && cs.visibility !== 'hidden';
        };
        const section = document.querySelector('section[aria-labelledby="h-acct"]');
        if (!section) return { section: false };
        const box = [...section.querySelectorAll('[data-cs-two-col]')].find(shown) ?? null;
        const dts = [...section.querySelectorAll('dt')];
        if (!box) return { section: true, box: false, dts: dts.length };
        const cells = [...box.children].filter((c) => c.querySelector('dt'));
        return {
          section: true,
          box: true,
          tracks: getComputedStyle(box).gridTemplateColumns.split(' ').filter(Boolean).length,
          dts: dts.length,
          dtsOutside: dts.filter((dt) => !cells.some((c) => c.contains(dt))).map((dt) => (dt.textContent ?? '').trim()),
          cells: cells.map((c) => {
            const r = c.getBoundingClientRect();
            return { label: (c.querySelector('dt')?.textContent ?? '').trim(), left: Math.round(r.left), top: Math.round(r.top) };
          }),
        };
      });
      expect(summary.section, `${path} '계정 요약' 위젯(h-acct)이 없다(빈 결과)`).toBe(true);
      expect(summary.box, `${path} '계정 요약' 위젯 안에 보이는 2열 상자가 없다(항목 ${summary.dts}개)`).toBe(true);
      expect(summary.tracks, `${path} '계정 요약' 2열 상자의 열 수`).toBe(2);
      expect(summary.cells.length, `${path} '계정 요약' 항목이 없다(빈 결과)`).toBeGreaterThan(2);
      expect(summary.dtsOutside, `${path} 2열 상자 밖의 요약 항목`).toEqual([]);
      const lefts = [...new Set(summary.cells.map((c) => c.left))];
      expect(lefts.length, `${path} 요약 항목의 열(왼쪽 끝) 수: ${JSON.stringify(summary.cells)}`).toBe(2);
      expect(summary.cells[0].top, `${path} 앞 두 요약 항목이 한 줄에 나란하지 않다: ${JSON.stringify(summary.cells)}`).toBe(summary.cells[1].top);
      expect(summary.cells[0].left, `${path} 첫 요약 항목이 왼쪽 열이 아니다: ${JSON.stringify(summary.cells)}`).toBeLessThan(summary.cells[1].left);
      await unroute();
      continue;
    }
    if (!approvals) continue;

    // 카드마다: 보이는 2열 상자의 바로 아래 칸인지, 그 칸의 왼쪽·위 끝(뷰포트 좌표, 반올림)
    const cards = await page.evaluate((ids) => {
      const shown = (el) => {
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && cs.display !== 'none' && cs.visibility !== 'hidden';
      };
      const boxes = [...document.querySelectorAll('[data-cs-two-col]')].filter(shown);
      return ids.map((id) => {
        const link = [...document.querySelectorAll('a[href]')].find((a) => (a.textContent ?? '').trim() === id);
        const box = link ? boxes.find((b) => b.contains(link)) : undefined;
        const cell = box ? [...box.children].find((c) => c.contains(link)) : undefined;
        if (!cell) return { id, inTwoCol: false };
        const r = cell.getBoundingClientRect();
        return { id, inTwoCol: true, left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width) };
      });
    }, APPROVAL_IDS);
    expect(cards.map((c) => [c.id, c.inTwoCol]), `${path} 요청 카드가 2열 상자의 칸이 아니다`).toEqual(APPROVAL_IDS.map((id) => [id, true]));
    const lefts = [...new Set(cards.map((c) => c.left))].sort((a, b) => a - b);
    expect(lefts.length, `${path} 요청 카드의 열(왼쪽 끝) 수: ${JSON.stringify(cards)}`).toBe(2);
    expect(cards[0].top, `${path} 첫 두 카드가 한 줄에 나란하지 않다: ${JSON.stringify(cards)}`).toBe(cards[1].top);
    expect(cards[0].left, `${path} 첫 카드가 왼쪽 열이 아니다: ${JSON.stringify(cards)}`).toBeLessThan(cards[1].left);
    expect(cards[2].top, `${path} 셋째 카드가 다음 줄이 아니다: ${JSON.stringify(cards)}`).toBeGreaterThan(cards[0].top);
    await unroute();
  }
});

/**
 * FIX045 ①(계획 docs/review/plans/FIX-scr045-768-2026-12-08.md 4.1, 브라우저 확인 F-06-9-queue 결함 1): SCR-045 '알림 미도달 건' 표가
 * 대기열 배지("CS 건을 열지 못했습니다")로 넓어져도 '동작' 칸이 잘리지 않는지 보려고 그 시험에서만 거는 관제 API 대역. 세션(AdminSessionSelf, cs_agent)과
 * 배송 목록(OpsNotificationDelivery 일곱 줄, docs/api/openapi.yaml의 필수 칸 모두)만 답하고, 그 밖의 요청은 beforeEach의 stubOpsApi로 넘긴다
 * (route.fallback). 쓰기(다시 보내기·CS 건 다시 열기)는 부르지 않는다: 불리면 503을 돌리고 writes에 남겨 시험 끝에 0인지 본다
 */
const DELIVERY_ROWS = [
  // 대기열 DEAD 셋(하나는 반송), RETRYING·PENDING·DONE·행 없음 하나씩(브라우저 확인 F-06-9-queue와 같은 섞임)
  ['4e2d8b10-6a3c-4f5e-8d71-0c9b2a3f4e01', 'DEAD', 'EMAIL', 'BOUNCED', 'DEAD', 'h***@example.com', '****1234'],
  ['4e2d8b10-6a3c-4f5e-8d71-0c9b2a3f4e02', 'FAILED', 'SMS', 'FAILED', 'DEAD', '****5678', '****2345'],
  ['4e2d8b10-6a3c-4f5e-8d71-0c9b2a3f4e03', 'EXPIRED', 'ALIMTALK', 'UNKNOWN', 'DEAD', '****9012', '****3456'],
  ['4e2d8b10-6a3c-4f5e-8d71-0c9b2a3f4e04', 'DEAD', 'EMAIL', 'REJECTED', 'RETRYING', 'k***@example.com', '****4567'],
  ['4e2d8b10-6a3c-4f5e-8d71-0c9b2a3f4e05', 'FAILED', 'SMS', 'FAILED', 'PENDING', '****3344', '****5670'],
  ['4e2d8b10-6a3c-4f5e-8d71-0c9b2a3f4e06', 'DEAD', 'EMAIL', 'BOUNCED', 'DONE', 's***@example.com', '****6781'],
  ['4e2d8b10-6a3c-4f5e-8d71-0c9b2a3f4e07', 'EXPIRED', 'WEB_PUSH', null, null, null, '****7892'],
].map(([deliveryId, status, channel, providerStatus, csCaseQueue, recipientMasked, orderIdMasked], i) => ({
  deliveryId,
  kind: 'BOOKING_CONFIRMED',
  channel,
  requestedChannel: channel === 'SMS' ? 'ALIMTALK' : channel,
  status,
  providerStatus,
  providerResultCode: providerStatus === 'BOUNCED' ? '550' : null,
  recipientMasked,
  attempts: status === 'DEAD' ? 6 : 1,
  lastAttemptAt: `2026-12-07T0${i}:15:00.000Z`,
  resendNo: i % 3,
  orderIdMasked,
  csCaseQueue,
}));
const DEAD_QUEUE_ROWS = DELIVERY_ROWS.filter((d) => d.csCaseQueue === 'DEAD').length;
async function routeDeliveriesApi(page) {
  const cors = {
    'access-control-allow-origin': BASE.console,
    'access-control-allow-credentials': 'true',
    'access-control-allow-methods': 'GET, PATCH, POST, OPTIONS',
    'access-control-allow-headers': 'accept, content-type, if-match, idempotency-key, x-reauth-token, x-requested-with',
  };
  const writes = [];
  const handler = (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    const deliveries = p === '/v1/ops/notification-deliveries' || p.startsWith('/v1/ops/notification-deliveries/');
    if (p !== '/v1/ops/auth/sessions/me' && !deliveries) return route.fallback();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const json = (body) => route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', headers: { ...cors, 'cache-control': 'no-store' }, body: JSON.stringify(body) });
    // 보는 사람은 cs_agent다: [CS 건 다시 열기]가 활성이고 [다시 보내기]는 cs_lead만이라 이유 글이 붙는다(d5 §7.6)
    if (req.method() === 'GET' && p === '/v1/ops/auth/sessions/me') return json({ adminAccountId: '5d4c3b2a-1f0e-4d9c-8b7a-6f5e4d3c2b03', role: 'cs_agent', displayName: '박상담', designations: [] });
    // 질의(status·limit·cursor)와 상관없이 같은 일곱 줄
    if (req.method() === 'GET' && p === '/v1/ops/notification-deliveries') return json({ items: DELIVERY_ROWS, nextCursor: null });
    // 쓰기와 그 밖의 배송 경로: 불리면 안 된다. Retry-After는 싣지 않는다(routeApprovalsApi와 같은 까닭)
    writes.push(`${req.method()} ${p}`);
    return route.fulfill({ status: 503, contentType: 'application/problem+json', headers: cors, body: JSON.stringify({ type: 'about:blank', title: 'Service Unavailable', status: 503 }) });
  };
  await page.route('**/v1/ops/**', handler);
  return { writes, unroute: () => page.unroute('**/v1/ops/**', handler) };
}

/**
 * FIX045 ①(FE-T31 재배치, N-T30 SCR-045 알림 미도달): 태블릿 768(d5 §3.3 `md 768` 관제 셸 '표는 가로 스크롤 상자', §3.9)에서 표 상자가 넘침을
 * 숨기면(overflow-x hidden·clip) 넘침이 없어야 하고(docs/frontend.md FE-T31 '잘림'), '동작' 칸의 단추·이유 글은 상자 안쪽 오른쪽 안이거나 상자 안에서
 * 밀어 닿아야 한다. 스크립트 스크롤(scrollIntoView)이나 자동 스크롤 뒤 화면 안 판정은 넘침을 숨긴 상자도 밀어 버려 쓰지 않는다(계획 4.1 '쓰지 말 것')
 */
test("FE-T31 console CS 768: SCR-045 알림 미도달 표는 대기열 배지가 있어도 '동작' 칸이 상자 안에 보이거나 상자 안에서 밀어 볼 수 있다(FIX045 ①, N-T30)", async ({ page }) => {
  const stub = await routeDeliveriesApi(page);
  const finalPath = await open(page, { app: 'console', locale: 'ko', path: '/cs/inbox' });
  expect(finalPath, '/cs/inbox 도착 경로').toBe('/cs/inbox');

  // 빈 결과 막기: 대역의 줄이 다 그려진 뒤에 잰다(배지 셋, [CS 건 다시 열기] 셋, [다시 보내기]는 줄마다)
  const panel = page.getByRole('region', { name: '알림 미도달 건' });
  const badges = panel.getByText('CS 건을 열지 못했습니다', { exact: true });
  await expect(badges, '대기열 DEAD 배지 수(빈 결과)').toHaveCount(DEAD_QUEUE_ROWS);
  for (const badge of await badges.all()) await expect(badge, '대기열 DEAD 배지가 보이지 않는다(빈 결과)').toBeVisible();
  await expect(panel.getByRole('button', { name: 'CS 건 다시 열기', exact: true }), '[CS 건 다시 열기] 수(빈 결과)').toHaveCount(DEAD_QUEUE_ROWS);
  await expect(panel.getByRole('button', { name: '다시 보내기', exact: true }), '[다시 보내기] 수(빈 결과)').toHaveCount(DELIVERY_ROWS.length);

  const m = await page.evaluate(() => {
    const boxes = document.querySelectorAll('section[aria-labelledby="h-deliveries"] .table-wrap');
    const pageBox = { scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth };
    if (boxes.length !== 1) return { boxCount: boxes.length, page: pageBox };
    const box = boxes[0];
    box.scrollLeft = 0;
    const cs = getComputedStyle(box);
    const r = box.getBoundingClientRect();
    const innerRight = r.left + box.clientLeft + box.clientWidth;
    const targets = [...box.querySelectorAll('tbody button, tbody [id^="resend-reason-"], tbody [id^="cs-case-retry-reason-"]')];
    return {
      boxCount: 1,
      page: pageBox,
      overflowX: cs.overflowX,
      scrollWidth: box.scrollWidth,
      clientWidth: box.clientWidth,
      innerRight,
      buttons: box.querySelectorAll('tbody button').length,
      items: targets.map((el) => ({ text: `${el.tagName.toLowerCase()} ${(el.textContent ?? '').trim().slice(0, 40)}`, right: el.getBoundingClientRect().right })),
    };
  });

  // 1. 문서 가로 스크롤 0
  expect(hasPageOverflow(m.page), `/cs/inbox 문서 가로 스크롤 ${m.page.scrollWidth} > ${m.page.clientWidth}`).toBe(false);
  // 2. 표 상자가 정확히 하나
  expect(m.boxCount, "'알림 미도달 건' 표 상자(.table-wrap) 수").toBe(1);
  expect(m.buttons, '표 상자 안 단추 수([다시 보내기] 줄마다 + [CS 건 다시 열기])').toBe(DELIVERY_ROWS.length + DEAD_QUEUE_ROWS);
  const box = `상자 overflow-x ${m.overflowX}, scrollWidth ${m.scrollWidth}, clientWidth ${m.clientWidth}, 안쪽 오른쪽 ${m.innerRight.toFixed(1)}`;
  // 3. 넘침을 숨긴 상자에서 넘침이 있으면 잘림이다
  const hidden = m.overflowX === 'hidden' || m.overflowX === 'clip';
  expect(hidden && m.scrollWidth > m.clientWidth + 1, `넘침을 숨긴 표 상자가 넘친다(잘림): ${box}`).toBe(false);
  // 4. '동작' 칸의 단추·이유 글마다 상자 안쪽 오른쪽 안이거나, 상자가 밀리고(auto·scroll) 그 넘친 몫까지 밀 수 있다
  const scrollable = m.overflowX === 'auto' || m.overflowX === 'scroll';
  const cut = m.items
    .filter((it) => it.right > m.innerRight + 1 && !(scrollable && m.scrollWidth - m.clientWidth >= it.right - m.innerRight - 1))
    .map((it) => `${it.text} 오른쪽 ${it.right.toFixed(1)}`);
  expect(cut, `상자 밖으로 잘린 '동작' 칸 요소(${box})`).toEqual([]);

  expect(stub.writes, '쓰기 요청은 부르지 않는다').toEqual([]);
  await stub.unroute();
});

for (const p of REFLOW_PAGES) {
  const name = `${p.app} ${p.locale} ${p.path}`;

  test(`FE-T31 ${name} 320: 예외 밖 문서 가로 스크롤 0, 모든 조작 요소에 닿는다`, async ({ page }) => {
    const finalPath = await open(page, p);
    const text = await measureText(page);
    const empty = emptyMeasurement({ requestedPath: p.path, finalPath, textCount: text.items.length, controlCount: text.controlCount });
    expect(empty, `${name} 빈 결과`).toBeNull();
    expect(hasPageOverflow(text), `${name} 문서 가로 스크롤 ${text.scrollWidth} > ${text.clientWidth}`).toBe(false);
    const reach = await measureReach(page);
    expect(reach.items.length, `${name} 잰 조작 요소`).toBeGreaterThan(0);
    expect(unreachableFindings(reach.items, reach.clientWidth), `${name} 닿지 않는 조작 요소`).toEqual([]);
  });

  test(`FE-T31 ${name} 640: 글자 잘림·겹침 0`, async ({ page }) => {
    const finalPath = await open(page, p);
    const text = await measureText(page);
    expect(emptyMeasurement({ requestedPath: p.path, finalPath, textCount: text.items.length, controlCount: text.controlCount }), `${name} 빈 결과`).toBeNull();
    expect(clippedTextFindings(text.items), `${name} 글자 잘림`).toEqual([]);
    expect(ancestorClipFindings(text.clipped), `${name} 넘침을 숨긴 조상이 자른 글`).toEqual([]);
    const rects = await measureTextRects(page);
    expect(rects.length, `${name} 잰 글자 노드가 없다(빈 결과)`).toBeGreaterThan(0);
    expect(overlapFindings(rects), `${name} 글자 겹침`).toEqual([]);
  });

  test(`FE-T31 ${name} 640 글자 간격: 글자 잘림·겹침 0`, async ({ page }) => {
    const finalPath = await open(page, p);
    await applyTextSpacing(page);
    // 덮어쓴 규칙이 실제로 걸렸는지(걸리지 않으면 간격 없는 화면을 두 번 잰 것이 된다)
    expect(await page.evaluate(() => getComputedStyle(document.body).letterSpacing), `${name} 글자 간격이 걸리지 않았다`).not.toBe('normal');
    const text = await measureText(page);
    expect(emptyMeasurement({ requestedPath: p.path, finalPath, textCount: text.items.length, controlCount: text.controlCount }), `${name} 빈 결과`).toBeNull();
    expect(clippedTextFindings(text.items), `${name} 글자 잘림(글자 간격)`).toEqual([]);
    expect(ancestorClipFindings(text.clipped), `${name} 넘침을 숨긴 조상이 자른 글(글자 간격)`).toEqual([]);
    const rects = await measureTextRects(page);
    expect(rects.length, `${name} 잰 글자 노드가 없다(빈 결과)`).toBeGreaterThan(0);
    expect(overlapFindings(rects), `${name} 글자 겹침(글자 간격)`).toEqual([]);
  });
}
