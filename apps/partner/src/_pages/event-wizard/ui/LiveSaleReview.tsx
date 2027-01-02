'use client';
// SCR-021 5단계 판매 승인 요청 실제 화면(BAT-617, LCH-080, d5 §6.4, ADR-0327).
// 실제 공연(UUID)은 GET /v1/partner/productions/{productionId}/sale-review로 상태·제목·판매자 정보·회차를 읽고,
// partner_admin이 POST로 요청하거나 DELETE로 변경을 취소한다. 계좌는 요청 본문에만 쓰고 저장하지 않는다.
// partner_member에게는 요청·취소 단추를 이유 글과 함께 꺼 두고, 역할을 모를 때 서버가 403으로 거절하면 이 방문 동안 끈다(ADR-0508).
// 이 파일은 현황을 읽어 무엇을 보일지만 정한다. 입력은 use-sale-review-form, 전송은 use-sale-review-request가 갖는다.
import type { ReactNode } from 'react';
import Link from 'next/link';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { adminButtonProps, useAdminGate } from '@/features/admin-only';
import { payoutAccountQuery } from '@/shared/api/queries/account';
import { seatmapQuery } from '@/shared/api/queries/productions';
import { isProblem, problemMessage } from '@/shared/api/problem';
import { routes } from '@/shared/config/routes';
import { BigScreenNotice } from '@/shared/ui/BigScreenNotice';
import { InfoTip } from '@/shared/ui/info-tip';
import { formatKst, saleReviewView, type SaleReviewStatusLike, type SaleReviewView } from '../model/sale-review-live';
import { saleReviewQuery } from '../model/sale-review-query';
import { useNoticeFocus } from '../model/use-notice-focus';
import { useSaleReviewForm } from '../model/use-sale-review-form';
import { useSaleReviewRequest, type SaleReviewRequest } from '../model/use-sale-review-request';
import { isShort, wheelchairOf } from '../model/wheelchair';
import { PayoutSection } from './sale-review/PayoutSection';
import { SaleReviewConfirm } from './sale-review/SaleReviewConfirm';
import { SaleReviewResult } from './sale-review/SaleReviewResult';
import { CommissionRate, GateZoneGaps, SaleReviewIssues, SaleReviewRounds } from './sale-review/SaleReviewSummaries';
import { SellerSection } from './sale-review/SellerSection';
import { WheelchairSection } from './sale-review/WheelchairSection';

type Load = { kind: 'loading' } | { kind: 'ready'; status: SaleReviewStatusLike } | { kind: 'notfound' } | { kind: 'error'; message: string };

const TONE_BADGE: Record<SaleReviewView['tone'], string> = {
  default: 'badge',
  primary: 'badge badge-primary',
  warning: 'badge badge-warning',
  success: 'badge badge-success',
  danger: 'badge badge-danger',
};
const MEMBER_WHY = 'sr-role';

function loadOf(review: UseQueryResult<SaleReviewStatusLike>): Load {
  // 요청한 뒤 현황을 다시 읽지 못했으면, 요청하기 전의 현황을 지금 것처럼 보이지 않는다
  if (review.isPending || (review.isError && review.isFetching)) return { kind: 'loading' };
  if (review.isSuccess) return { kind: 'ready', status: review.data };
  const { error } = review;
  if (isProblem(error) && error.status === 404) return { kind: 'notfound' };
  if (isProblem(error) && error.status === 403) return { kind: 'error', message: '이 공연의 판매 승인 현황을 볼 권한이 없습니다.' };
  return { kind: 'error', message: problemMessage(error, '판매 승인 현황을 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요.') };
}

export function LiveSaleReview({ productionId }: { productionId: string }) {
  const review = useQuery(saleReviewQuery(productionId));
  const payout = useQuery({ ...payoutAccountQuery, enabled: review.data !== undefined && saleReviewView(review.data).editable });
  // 계좌를 읽지 못했으면 칸을 보인다. 등록한 계좌와 다른 계좌를 적으면 서버가 거절한다
  const registeredPayout = payout.data?.payoutAccountLast4 ? payout.data : undefined;
  const screen = payout.isLoading ? { kind: 'loading' as const } : loadOf(review);
  const { isMember, noteRefusal } = useAdminGate();
  // 세지 못해도 확인과 요청은 된다. 서버가 저장된 좌석맵으로 다시 센다
  const { data: wheelchair = null } = useQuery({ ...seatmapQuery(productionId), select: wheelchairOf });
  const editor = useSaleReviewForm(review.data, { hasRegisteredPayout: registeredPayout !== undefined, isWheelchairShort: wheelchair !== null && isShort(wheelchair) });
  const request = useSaleReviewRequest({ productionId, editor, onRefused: noteRefusal });
  const { busy, notice } = request;
  const noticeRef = useNoticeFocus(notice, screen.kind);

  /** 현황을 다시 읽는다. 읽지 못하면 적던 값을 버리지 않는다 */
  const reread = async (o: { keepsTyped: boolean }) => {
    const { isSuccess, data } = await review.refetch();
    editor.settle(isSuccess ? data : undefined, o);
  };

  const result = notice ? <SaleReviewResult ref={noticeRef} productionId={productionId} notice={notice} /> : null;

  if (screen.kind === 'loading') {
    return (
      <section className="card pad-lg col" style={{ gap: 10 }} role="status">
        <h1 className="t-lg">5단계 · 판매자 정보·승인 요청</h1>
        <p className="t-sm muted">판매 승인 현황을 불러오는 중…</p>
      </section>
    );
  }

  if (screen.kind === 'notfound') {
    return (
      <section className="card pad-lg col" style={{ gap: 10 }} role="alert">
        <h1 className="t-lg">공연을 찾을 수 없습니다</h1>
        <p className="t-sm">없는 공연이거나 다른 파트너의 공연입니다.</p>
        <Link className="btn btn-outline" href={routes.events()}>
          공연 목록으로
        </Link>
      </section>
    );
  }

  if (screen.kind === 'error') {
    return (
      <>
        {/* 요청은 끝났는데 현황만 다시 못 읽었을 수 있다. 요청의 결과를 잃지 않는다 */}
        {result}
        <section className="card pad-lg col" style={{ gap: 10 }} role="alert">
          <h1 className="t-lg">판매 승인 현황을 불러오지 못했습니다</h1>
          <p className="t-sm">{screen.message}</p>
          {/* 폼이 가려진 채라 적던 값이 있는지 보이지 않는다. 읽은 뒤에도 고칠 수 있으면 남긴다 */}
          <button className="btn btn-outline" type="button" onClick={() => void reread({ keepsTyped: true })}>
            다시 시도
          </button>
        </section>
      </>
    );
  }

  const { status } = screen;
  const view = saleReviewView(status);

  return (
    <>
      <div className="page-head">
        <div className="col" style={{ gap: 4 }}>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <span className={TONE_BADGE[view.tone]}>{view.label}</span>
            {status.hasApprovalHistory ? <span className="badge badge-outline">재승인</span> : null}
          </div>
          <div className="row" style={{ gap: 8, alignItems: 'center' }}>
            <h1 className="t-lg">{status.title || '판매 승인 요청'}</h1>
            <InfoTip
              label={status.title || '판매 승인 요청'}
              description={`판매 승인은 공연 단위입니다. 5단계에서 판매자 정보·정산 계좌 모양·휠체어석 확인을 보내면 운영자가 확인합니다.${status.submittedAt ? ` · 제출 ${formatKst(status.submittedAt)}` : ''}`}
            />
          </div>
        </div>
        <div className="row" style={{ gap: 8, alignItems: 'center' }}>
          <button className="btn btn-outline" type="button" onClick={() => void reread({ keepsTyped: false })} disabled={busy || review.isFetching} aria-busy={review.isFetching}>
            <i className="ic ic-refresh" aria-hidden="true" /> 새로 고침
          </button>
        </div>
      </div>

      {isMember ? (
        <div className="banner banner-info" id={MEMBER_WHY} role="status" style={{ marginBottom: 12 }}>
          <i className="ic ic-lock" aria-hidden="true" />
          <div className="banner-body">
            <span className="banner-title">요청과 변경 취소는 파트너 관리자만 할 수 있습니다</span>
            요청 버튼을 잠갔습니다. 파트너 관리자에게 요청해 주세요.
          </div>
        </div>
      ) : null}

      {view.reason ? (
        <div className="banner banner-danger" role="alert" style={{ marginBottom: 12 }}>
          <i className="ic ic-alert-circle" aria-hidden="true" />
          <div className="banner-body">
            <span className="banner-title">반려 사유</span>
            {status.rejectionReason ?? view.reason}
          </div>
        </div>
      ) : null}

      {result}

      {view.canRequest ? <GateZoneGaps productionId={productionId} gaps={status.gateZoneGaps ?? []} /> : null}

      <SaleReviewRounds events={status.events} />

      <SaleReviewIssues issues={editor.issues} />

      {view.editable ? (
        <div className="col" style={{ gap: 16 }}>
          <SellerSection editor={editor} disabled={busy} />
          <PayoutSection editor={editor} registered={registeredPayout} disabled={busy} />
          {typeof status.commissionRateBp === 'number' ? <CommissionRate rateBp={status.commissionRateBp} /> : null}
          <WheelchairSection summary={wheelchair} editor={editor} disabled={busy} />
          <p className="t-xs muted">한 주에 1천만 원 이상을 처음 지급할 때는 결제사가 고객확인(KYC)을 요청해 지급이 늦어질 수 있습니다.</p>
          <BigScreenNotice title="판매 승인 요청과 변경 취소는 태블릿이나 데스크톱에서 합니다" />
          <Actions productionId={productionId} view={view} isMember={isMember} request={request} />
        </div>
      ) : (
        <ReadOnlyState productionId={productionId} saleReview={status.saleReview} label={view.label} isRereading={review.isFetching} busy={busy} onReread={() => void reread({ keepsTyped: false })}>
          {view.canCancel ? <CancelButton isMember={isMember} request={request} /> : null}
        </ReadOnlyState>
      )}

      <SaleReviewConfirm request={request} />
    </>
  );
}

function Actions({ productionId, view, isMember, request }: { productionId: string; view: SaleReviewView; isMember: boolean; request: SaleReviewRequest }) {
  const { busy, askRequest } = request;
  return (
    <div className="card row between wrap" style={{ padding: '12px 16px', gap: 8 }}>
      {/* 등록 정보 화면은 주소 검색 권한이 있는 문서로 새로 연다(ADR-0507 결정 5) */}
      <a className="btn btn-outline" href={routes.eventTab(productionId, 'edit')}>
        <i className="ic ic-chevron-left" aria-hidden="true" /> 이전(4단계 등록 정보)
      </a>
      <div className="row" style={{ gap: 8 }}>
        {view.canCancel ? <CancelButton isMember={isMember} request={request} /> : null}
        {view.canRequest ? (
          <button className="btn btn-primary max-md:hidden" type="button" {...adminButtonProps(isMember, MEMBER_WHY, { onClick: askRequest, disabled: busy })}>
            <i className="ic ic-upload" aria-hidden="true" /> 판매 승인 요청
          </button>
        ) : null}
      </div>
    </div>
  );
}

/** 재승인 대기·변경 반려를 마지막 승인 내용으로 되돌린다(d5 §6.4, docs/planning/03 §2.14) */
function CancelButton({ isMember, request }: { isMember: boolean; request: SaleReviewRequest }) {
  return (
    <button className="btn btn-outline max-md:hidden" type="button" {...adminButtonProps(isMember, MEMBER_WHY, { onClick: request.askCancel, disabled: request.busy })}>
      변경 취소
    </button>
  );
}

const STATE_TEXT: Partial<Record<SaleReviewStatusLike['saleReview'], string>> = {
  SUBMITTED: '운영자가 판매자 정보·회차·규모·판매 정책을 확인하고 있습니다. 승인되면 공개와 판매가 열립니다.',
  APPROVED: '판매 승인이 끝났습니다. 등록 정보나 판매 정책을 바꾸면 다시 승인을 받아야 합니다.',
  SUSPENDED: '판매가 중지된 공연입니다. 이미 판 티켓은 그대로 쓸 수 있고 정산 지급은 보류됩니다. 문의는 파트너 지원으로 해 주세요.',
};

interface ReadOnlyStateProps {
  productionId: string;
  saleReview: SaleReviewStatusLike['saleReview'];
  label: string;
  isRereading: boolean;
  busy: boolean;
  onReread: () => void;
  /** 이 상태에서 할 수 있는 일의 버튼 */
  children?: ReactNode;
}

/** 새로 요청할 수 없는 상태: 지금 무엇을 기다리는지 알린다 */
function ReadOnlyState({ productionId, saleReview, label, isRereading, busy, onReread, children }: ReadOnlyStateProps) {
  const text = STATE_TEXT[saleReview];
  return (
    <section className="card pad-lg col" style={{ gap: 12 }} aria-labelledby="sr-state">
      <h2 className="t-md fw-b" id="sr-state">
        {label}
      </h2>
      {text ? <p className="t-sm">{text}</p> : null}
      <div className="row" style={{ gap: 8 }}>
        <a className="btn btn-outline" href={routes.eventTab(productionId, 'edit')}>
          등록 정보로
        </a>
        <button className="btn btn-outline" type="button" onClick={onReread} disabled={busy || isRereading} aria-busy={isRereading}>
          새로 고침
        </button>
        {children}
      </div>
    </section>
  );
}
