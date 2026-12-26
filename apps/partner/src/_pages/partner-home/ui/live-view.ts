// SCR-062 라이브 화면의 순수 렌더(TR-03). 훅·fetch 없이 상태를 받아 글자·요소만 그린다.
// `LivePartnerHome.tsx`가 API 결과를 이 뷰에 넘긴다. 값은 React 글자 노드로만 넣는다.
import { createElement, Fragment, type FormEvent, type ReactNode } from 'react';
import { HOME_FILTER_OPTIONS, homeFiltersOf, todoCardsOf, type HomeFilterValues, type HomeRow, type TodoCard } from '../model/live';
import { InfoTip } from '@/shared/ui/info-tip';

export type HomeViewMode = 'loading' | 'error' | 'empty' | 'ready';

export interface HomeLiveViewProps {
  mode: HomeViewMode;
  rows?: HomeRow[];
  /** null이면 할 일 API만 실패한 부분 성공이고, 없으면 읽는 중이다. */
  todo?: TodoCard[] | null;
  message?: string | null;
  onRetry?: () => void;
  onRetryTodo?: () => void;
  /** 지금 주소의 조건. 거르기 칸이 이 값으로 열린다 */
  filters?: HomeFilterValues;
  /** 목록을 거르는 조건이 하나라도 있는가 */
  hasConditions?: boolean;
  onSearch?: (filters: HomeFilterValues) => void;
  /** 다음 쪽의 상태. 다음 쪽이 없으면 null */
  more?: 'idle' | 'loading' | 'failed' | null;
  onMore?: () => void;
  /** 내 계정의 '작성 중' 목록. 없으면 자리도 없다 */
  drafts?: ReactNode;
}

const NO_FILTERS = homeFiltersOf(new URLSearchParams());

const h = createElement;

export function HomeLiveView({
  mode,
  rows = [],
  todo,
  message = null,
  onRetry,
  onRetryTodo,
  filters = NO_FILTERS,
  hasConditions = false,
  onSearch,
  more = null,
  onMore,
  drafts = null,
}: HomeLiveViewProps): ReactNode {
  return h(
    'div',
    { className: 'col gap-6' },
    h(
      'div',
      { className: 'page-head' },
      h(
        'div',
        { className: 'row', style: { gap: 8, alignItems: 'center' } },
        h('h1', null, '공연 관리'),
        h(InfoTip, {
          label: '공연 관리',
          description: '등록한 공연의 판매 승인 상태와 판매 상태를 봅니다. 시각은 모두 KST입니다.',
        }),
      ),
    ),
    Todo({ cards: todo, onRetry: onRetryTodo }),
    drafts,
    h(
      'section',
      { className: 'col gap-3', 'aria-labelledby': 'h-list' },
      h(
        'div',
        { className: 'section-title' },
        h('h2', { id: 'h-list' }, '공연 목록'),
        // 공연이 하나도 없으면 아래 안내가 같은 버튼을 보인다
        mode === 'empty' && !hasConditions ? null : h('a', { className: 'btn btn-primary', href: '/events/new' }, '새 공연 등록'),
      ),
      Filters({ filters, onSearch }),
      mode === 'loading' ? h('p', { role: 'status' }, '공연 목록을 불러오고 있습니다') : null,
      mode === 'error' ? ListError({ message, onRetry }) : null,
      mode === 'empty' ? (hasConditions ? NoMatch() : NoProductions()) : null,
      mode === 'ready' ? List({ rows, hasMore: more !== null }) : null,
      mode === 'ready' && more !== null ? More({ more, onMore }) : null,
    ),
  );
}

function ListError({ message, onRetry }: { message: string | null; onRetry?: () => void }): ReactNode {
  return h(
    'section',
    { className: 'card state', role: 'alert' },
    h('h3', { className: 't-lg' }, '공연 목록을 불러오지 못했습니다'),
    message ? h('p', { className: 't-sm' }, message) : null,
    h('button', { className: 'btn btn-outline', type: 'button', onClick: onRetry }, '다시 시도'),
  );
}

function NoProductions(): ReactNode {
  return h(
    'section',
    { className: 'card state' },
    h('h3', { className: 't-lg' }, '등록한 공연이 없습니다'),
    h('p', { className: 't-sm muted' }, '공연을 등록하고 판매 승인을 요청하면 이곳에서 승인 상태와 판매 상태를 봅니다.'),
    h('a', { className: 'btn btn-primary', href: '/events/new' }, '새 공연 등록'),
  );
}

function NoMatch(): ReactNode {
  return h(
    'section',
    { className: 'card state' },
    h('h3', { className: 't-lg' }, '조건에 맞는 공연이 없습니다'),
    h('p', { className: 't-sm muted' }, '조건을 바꾸거나 지우고 다시 찾아 보세요.'),
    h('a', { className: 'btn btn-outline', href: '/events' }, '조건 지우기'),
  );
}

function More({ more, onMore }: { more: 'idle' | 'loading' | 'failed'; onMore?: () => void }): ReactNode {
  const isLoading = more === 'loading';
  return h(
    'div',
    { className: 'col', style: { gap: 8, alignItems: 'center' } },
    more === 'failed'
      ? h('span', { className: 'error-msg', role: 'alert' }, h('i', { className: 'ic ic-alert-circle', 'aria-hidden': true }), '다음 공연을 불러오지 못했습니다. 다시 눌러 주세요')
      : null,
    h('button', { className: 'btn btn-outline', type: 'button', disabled: isLoading, onClick: onMore }, isLoading ? h('span', { className: 'spinner', 'aria-hidden': true }) : null, '더 보기'),
  );
}

function Todo({ cards, onRetry }: { cards: TodoCard[] | null | undefined; onRetry?: () => void }): ReactNode {
  if (cards === undefined) return TodoCards({ cards: LOADING_CARDS, isLoading: true });
  if (cards === null) {
    return h(
      'div',
      { className: 'banner banner-warning', role: 'status' },
      h('div', { className: 'banner-body' }, '할 일을 불러오지 못했습니다. 공연 목록은 그대로 봅니다.'),
      h('button', { className: 'btn btn-outline btn-sm', type: 'button', onClick: onRetry }, '다시 불러오기'),
    );
  }
  return TodoCards({ cards });
}

/** 이름과 안내가 든 빈 카드 넷. 읽는 동안에도 같은 자리를 차지해, 수가 온 뒤 아래 목록이 밀리지 않는다(판매 현황 CLS 0.281, 한도 0.1, 2026-12-25) */
const LOADING_CARDS = todoCardsOf({ asOf: '', rejectedSaleReviewCount: null, settlementDisputeDueCount: null, settlementDisputeEarliestDueAt: null, openGateFlagCount: null, pendingStaffInvitationCount: null });

function TodoCards({ cards, isLoading = false }: { cards: TodoCard[]; isLoading?: boolean }): ReactNode {
  return h(
    'section',
    { className: 'col gap-3', 'aria-labelledby': 'h-todo', 'aria-busy': isLoading || undefined },
    h('h2', { className: 't-md fw-b', id: 'h-todo' }, '할 일'),
    isLoading ? h('p', { className: 'sr-only', role: 'status' }, '할 일을 불러오고 있습니다') : null,
    h(
      'div',
      { className: 'grid grid-cols-2 gap-3 lg:grid-cols-4' },
      cards.map((c) =>
        h(
          'div',
          { className: 'stat', key: c.label },
          h('span', { className: 'stat-label' }, c.label),
          isLoading ? h('span', { className: 'stat-value', 'aria-hidden': true }, h('span', { className: 'skel', style: { width: 56, height: 34 } })) : h('span', { className: 'stat-value' }, c.value),
          c.meta ? h('span', { className: 'stat-meta' }, c.meta) : null,
          c.href ? h('a', { className: 'link-more', href: c.href }, '반려된 공연 보기') : null,
        ),
      ),
    ),
  );
}

function List({ rows, hasMore }: { rows: HomeRow[]; hasMore: boolean }): ReactNode {
  // 다음 쪽이 있으면 지금까지 읽은 수를 전체 수로 듣지 않게 한다
  const count = hasMore ? `${rows.length}건(더 있음)` : `${rows.length}건`;
  return h(
    Fragment,
    null,
    h(
      'div',
      { className: 'table-wrap table-scroll max-md:hidden', role: 'region', 'aria-label': '공연 목록 표', tabIndex: 0 },
      h(
        'table',
        { className: 'table' },
        h('caption', { className: 'sr-only' }, `공연 목록 ${count}, 첫 오픈 늦은 순. 판매 승인 상태와 다음 할 일`),
        h(
          'thead',
          null,
          h('tr', null, ...['공연', '회차 수', '판매 승인', '첫 오픈', '판매 상태', '다음 할 일'].map((x) => h('th', { key: x, scope: 'col' }, x))),
        ),
        h(
          'tbody',
          null,
          rows.map((r) =>
            h(
              'tr',
              { key: r.productionId },
              h('td', null, h('a', { className: 'fw-b', href: `/events/${r.productionId}` }, r.name), r.reviewNote ? h('span', { className: 't-xs muted', style: { display: 'block' } }, r.reviewNote) : null),
              h('td', { className: 'r' }, r.eventCount),
              h('td', null, h('span', { className: r.reviewBadge }, r.reviewLabel)),
              h('td', { className: 'num nowrap' }, r.firstOpenText),
              h('td', null, h('span', { className: r.saleStatusBadge }, r.saleStatusText)),
              h('td', null, h('div', { className: 'row', style: { gap: 8 } }, r.nextActions.map((a) => h('a', { key: a.label, className: 'link-more', href: a.href }, a.label)))),
            ),
          ),
        ),
      ),
    ),
    h(
      'ul',
      { className: 'col md:hidden', 'aria-label': `공연 목록 ${count}`, style: { gap: 12 } },
      rows.map((r) =>
        h(
          'li',
          { key: r.productionId, className: 'card col', style: { padding: 16, gap: 8 } },
          h('a', { className: 'fw-b', href: `/events/${r.productionId}` }, r.name),
          h('span', { className: r.reviewBadge, style: { alignSelf: 'flex-start' } }, r.reviewLabel),
          r.reviewNote ? h('span', { className: 't-xs muted' }, r.reviewNote) : null,
          h('span', { className: 't-sm' }, `회차 ${r.eventCount}개 · 첫 오픈 ${r.firstOpenText} · ${r.saleStatusText}`),
          h('div', { className: 'row wrap' }, r.nextActions.map((a) => h('a', { key: a.label, className: 'link-more', href: a.href }, a.label))),
        ),
      ),
    ),
  );
}

function Filters({ filters, onSearch }: { filters: HomeFilterValues; onSearch?: (filters: HomeFilterValues) => void }): ReactNode {
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const typed = (name: string) => String(form.get(name) ?? '');
    onSearch?.({ saleReview: typed('saleReview'), saleStatus: typed('saleStatus'), period: typed('period'), q: typed('q') });
  };
  return h(
    'form',
    // 주소의 조건이 바뀌면 칸도 그 값으로 새로 연다(고르기 칸은 defaultValue만 바꾸면 고른 것이 남는다)
    {
      key: JSON.stringify(filters),
      className: 'toolbar max-md:grid max-md:grid-cols-2 max-md:gap-2.5',
      role: 'search',
      'aria-label': '공연 거르기',
      action: '/events',
      style: { alignItems: 'flex-end', gap: 12 },
      onSubmit: submit,
    },
    Filter({ id: 'f-review', name: 'saleReview', label: '판매 승인', value: filters.saleReview }),
    Filter({ id: 'f-sale', name: 'saleStatus', label: '판매 상태', value: filters.saleStatus }),
    Filter({ id: 'f-period', name: 'period', label: '기간', value: filters.period, className: 'max-md:col-span-2' }),
    h(
      'div',
      { className: 'field grow' },
      h('label', { className: 'label', htmlFor: 'f-q' }, '공연명'),
      h('div', { className: 'input-group input-group-sm' }, h('input', { id: 'f-q', name: 'q', type: 'search', placeholder: '공연명으로 찾기', defaultValue: filters.q })),
    ),
    h('button', { className: 'btn btn-outline', type: 'submit' }, '찾기'),
  );
}

function Filter({ id, name, label, value, className = '' }: { id: string; name: keyof typeof HOME_FILTER_OPTIONS; label: string; value: string; className?: string }): ReactNode {
  return h(
    'div',
    { className: `field ${className}` },
    h('label', { className: 'label', htmlFor: id }, label),
    h(
      'div',
      { className: 'input-group input-group-sm' },
      h('select', { id, name, defaultValue: value }, HOME_FILTER_OPTIONS[name].map((x) => h('option', { key: x, value: x }, x))),
      h('i', { className: 'ic ic-chevron-down ic-16', 'aria-hidden': true }),
    ),
  );
}
