// SCR-063 라이브 화면의 순수 렌더(TR-03). 훅·fetch 없이 상태를 받아 글자·요소만 그린다.
// `LiveEventOverview.tsx`가 API 결과를 이 뷰에 넘긴다. 값은 React 글자 노드로만 넣는다.
import { createElement, Fragment, type ReactNode } from 'react';
import { routes } from '@/shared/config/routes';
import type { EventRow, ProgressStep, ReviewNotice } from '../model/live';

export type OverviewViewMode = 'loading' | 'error' | 'notFound' | 'ready';

export interface OverviewProductionView {
  id: string;
  name: string;
  reviewLabel: string;
  reviewBadge: string;
  firstOpenText: string;
  meta: string;
  roundCount: number;
}

export interface OverviewLiveViewProps {
  mode: OverviewViewMode;
  production?: OverviewProductionView;
  progress?: { steps: ProgressStep[]; current: number };
  rounds?: EventRow[];
  /** null이면 읽지 못한 것이고 'loading'이면 읽는 중이다 */
  seller?: { notice: string; fields: { label: string; value: string }[] } | 'loading' | null;
  message?: string | null;
  /** 공연 이름과 탭을 바깥 틀(LiveEventFrame)이 그렸다. 이 화면은 제목을 다시 그리지 않는다 */
  hasOuterHead?: boolean;
  reviewNotice?: ReviewNotice | null;
  /** 승인 이력이 있어, 바꾸면 다시 승인을 받는 공연이다 */
  needsReapproval?: boolean;
  onRetry?: () => void;
  onRetrySeller?: () => void;
}

const h = createElement;

export function OverviewLiveView({
  mode,
  production,
  progress,
  rounds = [],
  seller = undefined,
  message = null,
  hasOuterHead = false,
  reviewNotice = null,
  needsReapproval = false,
  onRetry,
  onRetrySeller,
}: OverviewLiveViewProps): ReactNode {
  if (mode === 'loading') return h('div', { className: 'col gap-4' }, hasOuterHead ? null : h('h1', null, '공연 개요'), h('p', { role: 'status' }, '공연 개요를 불러오고 있습니다'));
  if (mode === 'notFound') {
    return h(
      'section',
      { className: 'card state' },
      h('h1', { className: 't-lg' }, '공연을 찾을 수 없습니다'),
      h('p', { className: 't-sm muted' }, '없는 공연이거나 다른 파트너의 공연입니다.'),
      h('a', { className: 'btn btn-outline', href: '/events' }, '공연 관리로 돌아가기'),
    );
  }
  if (mode === 'error') {
    return h(
      'section',
      { className: 'card state', role: 'alert' },
      h(hasOuterHead ? 'h2' : 'h1', { className: 't-lg' }, '공연 개요를 불러오지 못했습니다'),
      message ? h('p', { className: 't-sm' }, message) : null,
      h('button', { className: 'btn btn-outline', type: 'button', onClick: onRetry }, '다시 시도'),
    );
  }
  if (!production) return h('h1', null, '공연 개요');
  return h(
    'div',
    { className: 'col gap-5' },
    hasOuterHead
      ? null
      : h(
          'div',
          { className: 'page-head' },
          h('h1', null, production.name),
          h('span', { className: production.reviewBadge }, production.reviewLabel),
          h('p', { className: 't-sm muted' }, production.meta),
        ),
    Notice(reviewNotice),
    Progress(progress),
    Rounds(production, rounds),
    Shortcuts(production),
    needsReapproval
      ? h(
          'div',
          { className: 'banner banner-info' },
          h('i', { className: 'ic ic-info', 'aria-hidden': true }),
          h('div', { className: 'banner-body' }, '승인 뒤 가격·회차·좌석 등급·좌석맵·판매 정책을 바꾸면 다시 판매 승인을 받고, 오픈 전이면 오픈 예약이 멈춥니다'),
        )
      : null,
    Seller(seller, onRetrySeller),
  );
}

function Notice(notice: ReviewNotice | null): ReactNode {
  if (!notice) return null;
  return h(
    'div',
    { className: `banner banner-${notice.tone}` },
    h('i', { className: `ic ${notice.tone === 'info' ? 'ic-info' : 'ic-alert-circle'}`, 'aria-hidden': true }),
    h(
      'div',
      { className: 'banner-body col', style: { gap: 4, alignItems: 'flex-start' } },
      h('span', { className: 'banner-title' }, notice.title),
      h('span', null, notice.text),
      notice.link ? h('a', { className: 'link-more', href: notice.link.href }, notice.link.label) : null,
    ),
  );
}

function Progress(progress: OverviewLiveViewProps['progress']): ReactNode {
  if (!progress) return null;
  const last = progress.steps.length - 1;
  return h(
    'section',
    { className: 'card pad col gap-3', 'aria-labelledby': 'h-prog' },
    h('h2', { className: 't-md fw-b', id: 'h-prog' }, '진행 단계'),
    // 휴대폰 세로 · 태블릿 7칸 격자 · 데스크톱 가로(d5 §3.9, 목업 SCR-063과 같은 배치).
    // 공용 .stepper도 넘치면 줄을 바꾸지만, 이 일곱 단계는 화면이 폭에 맞는 배치를 고른다.
    h(
      'nav',
      {
        className:
          'stepper max-md:flex-col max-md:items-stretch max-md:gap-0.5 md:max-lg:grid md:max-lg:grid-cols-7 md:max-lg:items-start md:max-lg:gap-0 lg:items-start',
        'aria-label': '공연 진행 단계',
      },
      progress.steps.map((s, i) => {
        const done = i < progress.current;
        const current = i === progress.current;
        // 번호와 색으로만 보이는 진행 상태를 낭독기에도 글로 알린다
        const label = [s.label, h('span', { key: 'state', className: 'sr-only' }, done ? ' 완료' : current ? ' 지금 단계' : ' 예정')];
        return h(
          Fragment,
          { key: s.label },
          h(
            'span',
            {
              className: `step${done ? ' is-done' : ''}${current ? ' is-current' : ''} md:max-lg:flex-col md:max-lg:items-stretch md:max-lg:gap-2 md:max-lg:whitespace-normal lg:items-start`,
              'aria-current': current ? 'step' : undefined,
            },
            h(
              'span',
              { className: 'row', style: { gap: 6 } },
              h('span', { className: 'step-num' }, done ? '✓' : String(i + 1)),
              i < last ? h('span', { className: 'step-line hidden md:max-lg:block', 'aria-hidden': true }) : null,
            ),
            h(
              'span',
              { className: 'col max-md:hidden', style: { gap: 2 } },
              h('span', null, label),
              h('span', { className: 't-xs muted' }, s.meta),
            ),
            h('span', { className: 'grow md:hidden' }, label),
            h('span', { className: 'col md:hidden', style: { alignItems: 'flex-end', gap: 2 } }, h('span', { className: 't-xs muted' }, s.meta)),
          ),
          i < last
            ? h('span', {
                className: `step-line${done ? ' is-done' : ''} md:max-lg:hidden max-md:ml-[11px] max-md:h-2.5 max-md:w-0.5 max-md:min-w-0.5 max-md:flex-none lg:mt-[11px]`,
                'aria-hidden': true,
              })
            : null,
        );
      }),
    ),
  );
}

function Rounds(production: OverviewProductionView, rounds: EventRow[]): ReactNode {
  return h(
    'section',
    { className: 'card pad col gap-3', 'aria-labelledby': 'h-rounds' },
    h('div', { className: 'section-title' }, h('h2', { id: 'h-rounds' }, '회차'), h('span', { className: 't-sm muted' }, `${production.roundCount}개`)),
    rounds.length === 0
      ? h('p', { className: 't-sm muted' }, '등록된 회차가 없습니다')
      : h(
          'div',
          { className: 'table-wrap table-scroll', role: 'region', 'aria-label': '회차 표', tabIndex: 0 },
          h(
            'table',
            { className: 'table dense' },
            h('caption', { className: 'sr-only' }, `회차 ${rounds.length}개의 공연 시작, 입장 시작, 종료 예정, 판매 상태, 판매율, 바로가기`),
            h('thead', null, h('tr', null, ...['공연 시작', '입장 시작', '종료 예정', '판매 상태', '판매율', '바로가기'].map((x) => h('th', { key: x, scope: 'col' }, x)))),
            h(
              'tbody',
              null,
              rounds.map((r) =>
                h(
                  'tr',
                  { key: r.eventId },
                  h(
                    'td',
                    null,
                    h('span', { className: 'fw-b nowrap' }, r.startsAt),
                    r.pendingChanges.length > 0 ? h('span', { className: 't-xs muted', style: { display: 'block', marginTop: 4 } }, `승인 대기 중인 변경: ${r.pendingChanges.join(' · ')}`) : null,
                  ),
                  h('td', { className: 'num nowrap' }, r.doorsAt),
                  h('td', { className: 'num nowrap' }, r.endsAt),
                  h('td', null, r.isPending ? h('span', { className: 'badge badge-warning' }, '승인 전') : r.saleStatusText),
                  h('td', { className: 'r' }, r.saleRateText),
                  h('td', null, RoundLinks(production.id, r)),
                ),
              ),
            ),
          ),
        ),
  );
}

function RoundLinks(productionId: string, round: EventRow): ReactNode {
  const links = [
    { href: routes.eventRound(productionId, 'staff', round.eventId), label: '현장' },
    { href: routes.eventRound(productionId, 'cancellation', round.eventId), label: '회차 취소' },
  ];
  return h(
    'div',
    { className: 'row nowrap', style: { gap: 12 } },
    links.map((x) => h('a', { key: x.label, className: 'link-more', href: x.href, 'aria-label': `${round.startsAt} 회차 ${x.label}` }, x.label)),
  );
}

function Shortcuts(production: OverviewProductionView): ReactNode {
  const id = production.id;
  const items = [
    { href: `/events/${id}/live`, title: '판매 현황', desc: '오픈 뒤 약 1분 늦은 잠정 집계' },
    { href: `/events/${id}/staff`, title: '현장', desc: '스태프·기기 배치' },
    { href: `/events/${id}/settlement`, title: '정산·명단', desc: '정산서는 회차가 끝난 다음 영업일에 만듭니다' },
    { href: `/events/${id}/cancellation`, title: '회차 취소', desc: '취소·연기 요청과 판정 상태' },
  ];
  return h(
    'section',
    { className: 'card pad col gap-2', 'aria-labelledby': 'h-go' },
    h('h2', { className: 't-md fw-b', id: 'h-go' }, '바로가기'),
    items.map((x) => h('a', { key: x.title, className: 'link-more max-md:whitespace-normal', href: x.href }, `${x.title} — ${x.desc}`)),
  );
}

function Seller(seller: OverviewLiveViewProps['seller'], onRetry: (() => void) | undefined): ReactNode {
  if (seller === undefined) return null;
  if (seller === 'loading') return h('p', { className: 't-sm muted', role: 'status' }, '판매자 정보를 불러오는 중입니다');
  if (seller === null) {
    return h(
      'div',
      { className: 'banner banner-warning', role: 'status' },
      h('div', { className: 'banner-body' }, '판매자 정보를 불러오지 못했습니다.'),
      h('button', { className: 'btn btn-outline btn-sm', type: 'button', onClick: onRetry }, '다시 불러오기'),
    );
  }
  return h(
    'section',
    { className: 'card pad col gap-3', 'aria-labelledby': 'h-notice' },
    h('h2', { className: 't-md fw-b', id: 'h-notice' }, '판매자 고지 미리보기'),
    h('div', { className: 'banner banner-legal' }, h('span', { className: 'banner-body' }, seller.notice)),
    h(
      'dl',
      { className: 'kv' },
      seller.fields.map((f) => h(Fragment, { key: f.label }, h('dt', null, f.label), h('dd', null, f.value))),
    ),
  );
}
