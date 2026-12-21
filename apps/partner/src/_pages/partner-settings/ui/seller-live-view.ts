// F-07-9 T1 SCR-020 판매자 정보 실제 판의 순수 렌더(LCH-170, d5 §6.1 ⑧, §3.9).
// 훅·fetch 없이 API 결과를 받아 글자·요소만 그린다. SellerLive.tsx가 부르고, 시험은 renderToStaticMarkup으로 읽는다.
// 판매자 이름·고지·7항목·정산 주체는 React 글자 노드로만 넣는다(dangerouslySetInnerHTML 없음).
// 360에서는 정보 카드와 '중개자 지위와 정산' 카드가 1열, 768(md)부터 2열이다.
import { createElement, Fragment, type ReactNode } from 'react';
import type { PartnerPayoutAccount, PartnerSellerProfile } from '@/shared/api/partner-live';
import { problemMessage } from '@/shared/api/problem';
import { performanceSellerNotice, settlementDisclosure } from '@/shared/lib/seller-notice';
import { InfoTip } from '@/shared/ui/info-tip';
import {
  lastDecisionView,
  payoutAccountText,
  pendingChangeView,
  sellerNameOf,
  sellerProfileRows,
  sellerRejectionRetryable,
  verifiedAtText,
} from '../model/seller-live';

const h = createElement;

export interface SellerLiveMessage {
  kind: 'success' | 'error';
  text: string;
}

export interface SellerLiveViewProps {
  mode: 'loading' | 'error' | 'ready';
  isMember: boolean;
  profile?: PartnerSellerProfile | null;
  payout?: PartnerPayoutAccount | null;
  message?: SellerLiveMessage | null;
  error?: unknown;
  bankNames?: Readonly<Record<string, string>>;
  /** 휴대폰 안내 카드(링크 복사 버튼이 있는 BigScreenNotice). 없으면 같은 글의 정적 카드를 그린다 */
  mobileNotice?: ReactNode;
  onRetry?: () => void;
  onChangeRequest?: () => void;
}

const icon = (name: string) => h('i', { className: `ic ${name}`, 'aria-hidden': 'true' });

function PendingBanner({ profile }: { profile: PartnerSellerProfile }): ReactNode {
  const pending = profile.pendingChange;
  if (!pending) return null;
  const pv = pendingChangeView(pending);
  return h(
    'div',
    { className: 'banner banner-warning', role: 'status' },
    icon('ic-clock'),
    h(
      'div',
      { className: 'banner-body' },
      h('span', { className: 'banner-title' }, `검토 중 · ${pv.requestedAtText} 요청`),
      `바꿀 항목: ${pv.fieldsText}. 확인이 끝날 때까지 지금 정보가 공연 상세와 결제 화면에 보입니다.`,
      pv.identityReviewRequired ? ' 상호나 대표자를 바꾸면 PEAKET 운영자가 판매자 정보를 다시 확인합니다(POL-039).' : '',
    ),
  );
}

/** 다시 요청 안내. 관리자에게는 [변경 요청] 버튼이 보이는 폭과 숨는 폭의 글을 하나씩만 보인다(d5 §6.1, §3.9) */
function RetryGuide({ isMember }: { isMember: boolean }): ReactNode {
  if (isMember) return ' 다시 요청은 파트너 관리자가 할 수 있습니다.';
  return h(
    Fragment,
    null,
    h('span', { className: 'max-md:hidden' }, ' 내용을 고쳐 다시 요청할 수 있습니다.'),
    h('span', { className: 'md:hidden' }, ' 내용을 고쳐 태블릿이나 데스크톱에서 다시 요청할 수 있습니다.'),
  );
}

/** 가장 최근 요청이 반려됐을 때의 배너. 버튼은 두지 않고 화면 머리의 [변경 요청] 하나를 쓴다(d5 §6.1) */
function RejectedBanner({ profile, isMember }: { profile: PartnerSellerProfile; isMember: boolean }): ReactNode {
  const decided = lastDecisionView(profile);
  if (decided?.kind !== 'rejected') return null;
  const retryable = sellerRejectionRetryable(profile.lastDecision?.reasonCategory ?? null);
  return h(
    'div',
    { className: 'banner banner-danger', role: 'status' },
    icon('ic-alert-circle'),
    h(
      'div',
      { className: 'banner-body' },
      h('span', { className: 'banner-title' }, `변경 요청이 반려되었습니다 · ${decided.decidedAtText}`),
      h('p', null, `바꾸려던 항목: ${decided.fieldsText}`),
      h('p', null, decided.reasonText),
      h('p', null, '지금 정보는 바뀌지 않았습니다.', retryable ? h(RetryGuide, { isMember }) : null),
    ),
  );
}

function MessageBanner({ message }: { message: SellerLiveMessage }): ReactNode {
  const success = message.kind === 'success';
  return h(
    'div',
    { className: `banner ${success ? 'banner-success' : 'banner-danger'}`, role: success ? 'status' : 'alert' },
    icon(success ? 'ic-check-circle' : 'ic-alert-circle'),
    h('div', { className: 'banner-body' }, message.text),
  );
}

function FieldRows({ rows }: { rows: readonly { label: string; value: string }[] }): ReactNode {
  return h(
    'dl',
    { className: 'kv md:grid-cols-[160px_minmax(0,1fr)] md:[&_dd]:text-left' },
    rows.map((row) => h('div', { key: row.label, className: 'contents' }, h('dt', null, row.label), h('dd', null, row.value))),
  );
}

function InfoCard({ profile }: { profile: PartnerSellerProfile }): ReactNode {
  const rows = sellerProfileRows(profile.seller);
  const decided = lastDecisionView(profile);
  return h(
    'section',
    { className: 'card pad-lg col gap-4 max-md:gap-3 max-md:p-4', 'aria-labelledby': 'h-seller' },
    h(
      'div',
      { className: 'banner banner-info' },
      icon('ic-info'),
      h('div', { className: 'banner-body' }, '이 정보는 공연 상세·결제 직전·예매 확인서에 판매자 정보로 보입니다(전자상거래법 §20②).'),
    ),
    h(
      'div',
      { className: 'banner banner-legal' },
      icon('ic-scale'),
      h('div', { className: 'banner-body' }, h('span', { className: 'legal-tag' }, '법정 고지'), performanceSellerNotice(sellerNameOf(profile))),
    ),
    h('h2', { className: 't-lg', id: 'h-seller' }, '판매자 신원정보 7항목'),
    h(FieldRows, { rows }),
    h(
      'div',
      { className: 'col', style: { gap: 4 } },
      h('p', { className: 't-xs muted' }, `마지막 확인 ${verifiedAtText(profile.verifiedAt)} · PEAKET 판매 승인에 쓰인 값`),
      decided?.kind === 'applied' ? h('p', { className: 't-xs muted' }, `최근 변경 요청 ${decided.decidedAtText} 반영: ${decided.fieldsText}`) : null,
      h('p', { className: 't-xs muted' }, '통신판매업 신고번호가 없으면 면제 근거를 적습니다.'),
    ),
  );
}

function DisclosureCard({ profile, payout, bankNames }: { profile: PartnerSellerProfile; payout?: PartnerPayoutAccount | null; bankNames: Readonly<Record<string, string>> }): ReactNode {
  // 예금주 이름·중개수수료율은 파트너 API가 싣지 않는다(openapi SellerProfile·PartnerPayoutAccount). 빈 값은 settlementDisclosure가 '확인 필요'로 채운다.
  const rows = settlementDisclosure({ sellerName: sellerNameOf(profile), payoutHolder: '', commissionRate: '' });
  return h(
    'section',
    { className: 'card pad-lg col gap-4 max-md:gap-3 max-md:p-4', 'aria-labelledby': 'h-disclosure' },
    h(
      'div',
      { className: 'row between wrap', style: { gap: '4px 8px' } },
      h('h2', { className: 't-lg', id: 'h-disclosure' }, '중개자 지위와 정산'),
      h('a', { className: 'link-more', href: '/settings/payout' }, '정산 계좌', icon('ic-chevron-right')),
    ),
    h(
      'p',
      { className: 't-sm muted' },
      'PEAKET은 통신판매중개자이며 공연 거래의 당사자가 아닙니다. 예매 취소·환불은 PEAKET이 처리하고, 정산은 판매자와 같은 예금주 계좌로 갑니다.',
    ),
    h(FieldRows, { rows }),
    h('p', { className: 't-sm' }, '정산 계좌: ', payoutAccountText(payout, bankNames)),
    h('p', { className: 't-xs muted' }, '중개수수료율은 판매 승인 때 공연·상품마다 정해집니다.'),
  );
}

function Head({ isMember, profile, onChangeRequest }: { isMember: boolean; profile?: PartnerSellerProfile | null; onChangeRequest?: () => void }): ReactNode {
  const pending = profile?.pendingChange;
  const decidedBadge = profile ? (lastDecisionView(profile)?.badgeText ?? null) : null;
  return h(
    'div',
    { className: 'page-head' },
    h(
      'div',
      { className: 'row', style: { gap: 8, alignItems: 'center', flex: '1 1 320px', minWidth: 0 } },
      h('h1', null, '판매자 정보'),
      h(InfoTip, {
        id: 'sl-req-h',
        label: '판매자 정보',
        description: '상호·대표자 변경은 변경 요청 뒤 PEAKET 운영자가 판매자 정보를 다시 확인합니다.',
      }),
    ),
    h(
      'div',
      { className: 'row', style: { gap: 8 } },
      pending ? h('span', { className: 'badge badge-warning badge-lg' }, icon('ic-clock'), `검토 중 · ${pendingChangeView(pending).requestedAtText} 요청`) : null,
      decidedBadge ? h('span', { className: 'badge badge-danger badge-lg' }, icon('ic-alert-circle'), decidedBadge) : null,
      isMember
        ? h('button', { className: 'btn btn-outline max-md:hidden', type: 'button', 'aria-disabled': 'true', 'aria-describedby': 'sl-role-h' }, '변경 요청')
        : h(
            'button',
            {
              className: 'btn btn-outline max-md:hidden',
              type: 'button',
              'aria-haspopup': 'dialog',
              'aria-describedby': 'sl-req-h',
              ...(onChangeRequest ? { onClick: onChangeRequest } : {}),
            },
            '변경 요청',
          ),
    ),
  );
}

function MemberReason(): ReactNode {
  return h(
    Fragment,
    null,
    h(
      'p',
      { className: 'row t-sm tx-warning max-md:hidden', id: 'sl-role-h', style: { gap: 6 } },
      icon('ic-lock ic-16'),
      '변경 요청은 파트너 관리자만 할 수 있습니다',
    ),
    h(
      'div',
      { className: 'banner banner-warning md:hidden', role: 'note' },
      icon('ic-lock'),
      h(
        'div',
        { className: 'banner-body' },
        h('span', { className: 'banner-title' }, '판매자 정보 변경 요청'),
        '변경 요청은 파트너 관리자만 할 수 있습니다',
      ),
    ),
  );
}

function MobileNotice(): ReactNode {
  return h(
    'div',
    { className: 'banner banner-info bigscreen md:hidden', role: 'note', style: { alignItems: 'flex-start' } },
    icon('ic-monitor'),
    h(
      'div',
      { className: 'banner-body' },
      h('span', { className: 'banner-title' }, '판매자 정보 변경 요청은 태블릿이나 데스크톱에서 합니다'),
      '휴대폰에서는 볼 수만 있습니다',
    ),
  );
}

function LoadingState(): ReactNode {
  return h(
    'div',
    { className: 'card-flat pad col', style: { gap: 8 }, role: 'status' },
    h('p', { className: 'row t-sm', style: { gap: 8 } }, h('span', { className: 'spinner', 'aria-hidden': 'true', style: { color: 'var(--link)' } }), '판매자 정보를 불러오는 중입니다'),
    h('div', { className: 'progress', 'aria-hidden': 'true' }, h('span', { style: { width: '38%' } })),
  );
}

function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }): ReactNode {
  return h(
    'div',
    { className: 'banner banner-danger', role: 'alert' },
    icon('ic-alert-circle'),
    h(
      'div',
      { className: 'banner-body col', style: { gap: 8 } },
      h('span', { className: 'banner-title' }, problemMessage(error, '판매자 정보를 불러오지 못했습니다')),
      onRetry
        ? h('button', { className: 'btn btn-outline btn-sm', type: 'button', onClick: onRetry, style: { alignSelf: 'flex-start' } }, '다시 불러오기')
        : null,
    ),
  );
}

export function SellerLiveView({
  mode,
  isMember,
  profile = null,
  payout = null,
  message = null,
  error = null,
  bankNames = {},
  mobileNotice,
  onRetry,
  onChangeRequest,
}: SellerLiveViewProps): ReactNode {
  return h(
    'div',
    { className: 'col gap-5 max-lg:gap-4' },
    h(Head, { isMember, profile, onChangeRequest }),
    isMember ? h(MemberReason) : mobileNotice ?? h(MobileNotice),
    message ? h(MessageBanner, { message }) : null,
    mode === 'loading' ? h(LoadingState) : null,
    mode === 'error' ? h(ErrorState, { error, ...(onRetry ? { onRetry } : {}) }) : null,
    mode === 'ready' && profile
      ? h(
          Fragment,
          null,
          profile.pendingChange ? h(PendingBanner, { profile }) : null,
          h(RejectedBanner, { profile, isMember }),
          h('div', { className: 'grid gap-4 md:grid-cols-2 md:gap-5 max-md:gap-3', style: { alignItems: 'start' } }, h(InfoCard, { profile }), h(DisclosureCard, { profile, payout, bankNames })),
        )
      : null,
    mode === 'ready' && !profile ? h(
      'div',
      { className: 'banner banner-danger', role: 'alert' },
      icon('ic-alert-circle'),
      h('div', { className: 'banner-body' }, '판매자 정보를 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요.'),
    ) : null,
  );
}
