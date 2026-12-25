'use client';
// SCR-021 5단계 판매 승인 요청 실제 화면(BAT-617, LCH-080, d5 §6.4, ADR-0327).
// 실제 공연(UUID)은 GET /v1/partner/productions/{productionId}/sale-review로 상태·제목·판매자 정보·회차를 읽고,
// partner_admin이 POST로 요청하거나 DELETE로 변경을 취소한다. 계좌는 요청 본문에만 쓰고 저장하지 않는다.
// partner_member에게는 요청·취소 단추를 이유 글과 함께 꺼 두고, 역할을 모를 때 서버가 403으로 거절하면 이 방문 동안 끈다(ADR-0508).
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { adminButtonProps, useAdminGate } from '@/features/admin-only';
import { isProblem, problemMessage, problemType } from '@/shared/api/problem';
import { productionChanged } from '@/shared/api/queries/productions';
import { routes } from '@/shared/config/routes';
import { Modal } from '@/shared/ui/Modal';
import { InfoTip } from '@/shared/ui/info-tip';
import { performanceSellerNotice } from '@/shared/lib/seller-notice';
import { saleReviewQuery } from '../model/sale-review-query';
import {
  emptySaleReviewForm,
  formFromStatus,
  formatKst,
  gateZoneGapLine,
  problemOf,
  saleReviewView,
  toSaleReviewBody,
  validateSaleReview,
  type SaleReviewForm,
  type SaleReviewIssue,
  type SaleReviewStatusLike,
  type ShortfallReason,
} from '../model/sale-review-live';

type Load = { kind: 'loading' } | { kind: 'ready'; status: SaleReviewStatusLike } | { kind: 'notfound' } | { kind: 'error'; message: string };

const EMPTY_FORM = emptySaleReviewForm();

const SCALE_LABEL = { LARGE: '대형', MEDIUM: '중형', SMALL: '소형' } as const;
const SHORTFALL = [
  { value: 'RELAXED_STANDARD', label: '공연장이 완화된 기준을 승인받았습니다' },
  { value: 'RECOMMENDED_FACILITY', label: '공연장이 휠체어석 설치 권장 시설입니다' },
  { value: 'NOT_USED_THIS_SHOW', label: '무대 설치 등으로 이 공연에서 쓸 수 없는 휠체어석이 있습니다' },
  { value: 'OTHER', label: '기타(직접 입력)' },
] as const;

const MEMBER_WHY = 'sr-role';

const fieldId = (field: string) => `f-${field.replaceAll('.', '-')}`;

/** 요청·변경 취소의 결과 */
interface Notice {
  tone: 'ok' | 'bad';
  text: string;
  /** 등록 정보 고치기로 가는 링크를 단다 */
  fixInEdit?: true | undefined;
}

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
  const queryClient = useQueryClient();
  const review = useQuery(saleReviewQuery(productionId));
  const screen = loadOf(review);
  const served = review.data;
  const initialForm = useMemo(() => (served ? formFromStatus(served) : EMPTY_FORM), [served]);
  /** 사람이 적은 값. 적기 전에는 서버 값을 보이고, 현황을 새로 읽으면 버린다 */
  const [edited, setEdited] = useState<SaleReviewForm | null>(null);
  const form = edited ?? initialForm;
  const setForm = (change: (now: SaleReviewForm) => SaleReviewForm) => setEdited((now) => change(now ?? initialForm));
  const [issues, setIssues] = useState<SaleReviewIssue[]>([]);
  const [busy, setBusy] = useState(false);
  const { isMember, noteRefusal } = useAdminGate();
  const [confirm, setConfirm] = useState<'request' | 'cancel' | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  /** 이미 초점을 옮긴 알림. 새로 고칠 때마다 다시 옮기지 않는다 */
  const announced = useRef<Notice | null>(null);

  const status = screen.kind === 'ready' ? screen.status : null;
  const view = useMemo(() => (status ? saleReviewView(status) : null), [status]);
  const setConfirmOpen = (open: boolean) => setConfirm(open ? 'request' : null);

  useEffect(() => {
    if (issues.length === 0) return;
    document.getElementById(fieldId(issues[0]!.field))?.focus();
  }, [issues]);

  // 버튼은 화면 아래에 있고 알림은 위에 있다. 결과가 나오면 알림으로 초점을 옮긴다. 브라우저가 초점을 받은 알림을 보이는 자리로 스크롤한다.
  // 확인 창은 닫히며 초점을 버튼으로 돌려놓지만, 그 정리는 이 효과보다 먼저 돈다. 현황을 다시 불러오는 동안에는 알림이 없어 다 불러온 뒤에 옮긴다
  useEffect(() => {
    const el = noticeRef.current;
    if (!notice || !el || announced.current === notice) return;
    announced.current = notice;
    el.focus();
  }, [notice, screen.kind]);

  /** 새 현황을 받으면 적던 값을 버리고 그 값에서 다시 시작한다 */
  const reread = async () => {
    await review.refetch();
    setEdited(null);
  };
  /** 요청이나 취소로 공연이 바뀌었다. 이 현황과 함께 다른 화면의 공연도 다시 받는다 */
  const rereadChanged = async () => {
    await productionChanged(queryClient, productionId);
    setEdited(null);
  };

  const updateSeller = (key: keyof SaleReviewForm['seller'], value: string) => setForm((f) => ({ ...f, seller: { ...f.seller, [key]: value } }));
  const updatePayout = (key: keyof SaleReviewForm['payout'], value: string) => setForm((f) => ({ ...f, payout: { ...f.payout, [key]: value } }));

  const openRequest = () => {
    const found = validateSaleReview(form);
    setIssues(found);
    setNotice(null);
    if (found.length > 0) return;
    setConfirm('request');
  };

  const sendRequest = async () => {
    if (busy) return;
    const found = validateSaleReview(form);
    setIssues(found);
    if (found.length > 0) {
      setConfirmOpen(false);
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const { partnerApi, OPERATIONS } = await import('@/shared/api');
      await partnerApi().request(OPERATIONS.createPartnerProductionSaleReview, { params: { productionId }, body: toSaleReviewBody(form) });
      setConfirmOpen(false);
      setNotice({ tone: 'ok', text: '판매 승인을 요청했습니다. 운영자가 확인하면 상태가 바뀝니다.' });
      await rereadChanged();
    } catch (e) {
      const p = problemOf(e);
      noteRefusal(e);
      setConfirmOpen(false);
      setNotice({ tone: 'bad', text: p.message, fixInEdit: p.fixInEdit });
      if (p.reload) await rereadChanged();
    } finally {
      setBusy(false);
    }
  };

  const cancelChange = async () => {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const { partnerApi, OPERATIONS } = await import('@/shared/api');
      await partnerApi().request(OPERATIONS.deletePartnerProductionSaleReview, { params: { productionId } });
      setConfirmOpen(false);
      setNotice({ tone: 'ok', text: '변경 요청을 취소했습니다. 마지막 승인 내용으로 돌아갔습니다.' });
      await rereadChanged();
    } catch (e) {
      const p = problemOf(e);
      noteRefusal(e);
      setConfirmOpen(false);
      setNotice({ tone: 'bad', text: p.message, fixInEdit: p.fixInEdit });
      if (p.reload) await rereadChanged();
    } finally {
      setBusy(false);
    }
  };

  const noticeBanner = notice ? (
    <div
      ref={noticeRef}
      tabIndex={-1}
      className={`banner ${notice.tone === 'ok' ? 'banner-info' : 'banner-danger'}`}
      role={notice.tone === 'ok' ? 'status' : 'alert'}
      style={{ marginBottom: 12 }}
    >
      <div className="banner-body">
        {notice.text}
        {notice.fixInEdit ? (
          <div className="row" style={{ marginTop: 8 }}>
            {/* 등록 정보 화면은 주소 검색 권한이 있는 문서로 새로 연다(ADR-0507 결정 5) */}
            <a className="btn btn-outline btn-sm" href={routes.eventTab(productionId, 'edit')}>
              등록 정보 고치기
            </a>
          </div>
        ) : null}
      </div>
    </div>
  ) : null;

  if (screen.kind === 'loading' && !status) {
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
        {noticeBanner}
        <section className="card pad-lg col" style={{ gap: 10 }} role="alert">
          <h1 className="t-lg">판매 승인 현황을 불러오지 못했습니다</h1>
          <p className="t-sm">{screen.message}</p>
          <button className="btn btn-outline" type="button" onClick={() => void reread()}>
            다시 시도
          </button>
        </section>
      </>
    );
  }

  if (!status || !view) return null;

  return (
    <>
      <div className="page-head">
        <div className="col" style={{ gap: 4 }}>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <span className={`badge${view.tone === 'danger' ? ' badge-danger' : view.tone === 'success' ? ' badge-success' : view.tone === 'warning' ? ' badge-warning' : view.tone === 'primary' ? ' badge-primary' : ''}`}>{view.label}</span>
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
          <button className="btn btn-outline" type="button" onClick={() => void reread()} disabled={busy || review.isFetching} aria-busy={review.isFetching}>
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

      {noticeBanner}

      {view.canRequest && (status.gateZoneGaps?.length ?? 0) > 0 ? (
        <div className="banner banner-warning" role="status" style={{ marginBottom: 12 }}>
          <i className="ic ic-alert-circle" aria-hidden="true" />
          <div className="banner-body">
            <span className="banner-title">입장 게이트를 채워야 승인을 요청할 수 있습니다</span>
            게이트가 하나뿐인 공연장도 이름을 하나 정해 주세요. 구역에 적으면 그 구역의 모든 좌석에 적용됩니다.
            <ul style={{ margin: '8px 0 0', paddingLeft: 18 }}>
              {status.gateZoneGaps!.slice(0, 10).map((g, i) => (
                <li key={`${g.name}-${i}`}>{gateZoneGapLine(g)}</li>
              ))}
            </ul>
            {status.gateZoneGaps!.length > 10 ? <span className="t-xs muted">{`외 ${status.gateZoneGaps!.length - 10}개 구역`}</span> : null}
            <div className="row" style={{ marginTop: 8 }}>
              <a className="btn btn-outline btn-sm" href={routes.eventTab(productionId, 'seatmap')}>
                좌석맵 고치기
              </a>
            </div>
          </div>
        </div>
      ) : null}

      <section className="card pad-lg col" style={{ gap: 12, marginBottom: 16 }} aria-labelledby="sr-rounds">
        <div className="section-title">
          <h2 id="sr-rounds">회차</h2>
          <span className="t-xs muted">{status.events.length}개 회차</span>
        </div>
        {status.events.length === 0 ? (
          <p className="t-sm muted">등록된 회차가 없습니다. 등록 정보에서 회차를 먼저 더해 주세요.</p>
        ) : (
          <ul className="col" style={{ gap: 6 }}>
            {status.events.map((e) => (
              <li key={e.eventId} className="row between wrap" style={{ gap: 8 }}>
                <span className="t-sm">오픈 {formatKst(e.openAt)} · 시작 {formatKst(e.startsAt)}</span>
                <span className="badge">{e.scale ? SCALE_LABEL[e.scale] : '규모 미정'}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {issues.length > 0 ? (
        <div className="error-summary" role="alert" aria-labelledby="sr-err" style={{ marginBottom: 16 }}>
          <strong className="row" id="sr-err" style={{ gap: 6 }}>
            <i className="ic ic-alert-circle tx-danger" aria-hidden="true" />
            판매 승인 요청을 보내지 못했습니다 · 고칠 항목 {issues.length}건
          </strong>
          {issues.map((i) => (
            <a key={`${i.field}-${i.message}`} href={`#${fieldId(i.field)}`}>
              {i.message}
            </a>
          ))}
        </div>
      ) : null}

      {view.editable ? (
        <div className="col" style={{ gap: 16 }}>
          <div className="banner banner-legal" role="note">
            <i className="ic ic-scale" aria-hidden="true" />
            <div className="banner-body">
              <span className="legal-tag">법정 고지</span>
              {performanceSellerNotice(form.seller.legalName)}
            </div>
          </div>
          <section className="card pad-lg col" style={{ gap: 14 }} aria-labelledby="sr-seller">
            <div className="section-title">
              <h2 id="sr-seller">판매자 정보 7항목</h2>
              <span className="t-xs muted">전자상거래법 §20②</span>
            </div>
            <div className="grid grid-cols-2 gap-x-4 gap-y-[14px]">
              {(
                [
                  ['legalName', '상호', 'text', 100],
                  ['representative', '대표자', 'text', 100],
                  ['businessRegNo', '사업자등록번호', 'text', 20],
                  ['phone', '전화', 'tel', 30],
                  ['email', '전자우편', 'email', 200],
                ] as const
              ).map(([key, label, type, max]) => (
                <div className="field" key={key}>
                  <label className="label" htmlFor={fieldId(`seller.${key}`)}>
                    {label} <span className="opt">(필수)</span>
                  </label>
                  <input
                    className={`input input-sm${issues.some((i) => i.field === `seller.${key}`) ? ' is-error' : ''}`}
                    id={fieldId(`seller.${key}`)}
                    type={type}
                    maxLength={max}
                    autoComplete={key === 'phone' ? 'tel' : key === 'email' ? 'email' : 'off'}
                    value={form.seller[key]}
                    disabled={busy}
                    aria-invalid={issues.some((i) => i.field === `seller.${key}`) || undefined}
                    onChange={(e) => updateSeller(key, e.target.value)}
                  />
                </div>
              ))}
              <div className="field col-span-2">
                <label className="label" htmlFor={fieldId('seller.address')}>
                  주소 <span className="opt">(필수)</span>
                </label>
                <input
                  className={`input input-sm${issues.some((i) => i.field === 'seller.address') ? ' is-error' : ''}`}
                  id={fieldId('seller.address')}
                  type="text"
                  maxLength={300}
                  value={form.seller.address}
                  disabled={busy}
                  aria-invalid={issues.some((i) => i.field === 'seller.address') || undefined}
                  onChange={(e) => updateSeller('address', e.target.value)}
                />
              </div>
              <fieldset className="field col-span-2" style={{ border: 0, padding: 0, margin: 0 }}>
                <legend className="label">통신판매업 신고 (필수)</legend>
                <div className="row" style={{ gap: 16 }}>
                  {(['NUMBER', 'EXEMPTION'] as const).map((kind) => (
                    <label className="check-row" key={kind} htmlFor={`sr-report-${kind}`}>
                      <input
                        className="rd"
                        type="radio"
                        id={`sr-report-${kind}`}
                        name="sr-report"
                        checked={form.report.kind === kind}
                        disabled={busy}
                        onChange={() => setForm((f) => ({ ...f, report: { ...f.report, kind } }))}
                      />
                      {kind === 'NUMBER' ? '신고번호 있음' : '면제 대상'}
                    </label>
                  ))}
                </div>
              </fieldset>
              <div className="field col-span-2">
                <label className="label" htmlFor={fieldId('report.value')}>
                  {form.report.kind === 'NUMBER' ? '통신판매업 신고번호' : '면제 근거'} <span className="opt">(필수)</span>
                </label>
                <input
                  className={`input input-sm${issues.some((i) => i.field === 'report.value') ? ' is-error' : ''}`}
                  id={fieldId('report.value')}
                  type="text"
                  maxLength={form.report.kind === 'NUMBER' ? 100 : 500}
                  value={form.report.value}
                  disabled={busy}
                  aria-invalid={issues.some((i) => i.field === 'report.value') || undefined}
                  onChange={(e) => setForm((f) => ({ ...f, report: { ...f.report, value: e.target.value } }))}
                />
              </div>
            </div>
          </section>

          <section className="card pad-lg col" style={{ gap: 14 }} aria-labelledby="sr-payout">
            <div className="section-title">
              <h2 id="sr-payout">정산 계좌</h2>
              <span className="t-xs muted">지급대행 연동 전</span>
            </div>
            <p className="t-sm muted">계좌번호는 저장하지 않습니다. 지급대행 연동 전이라 예금주 확인은 하지 않으며, 판매 승인을 막지 않습니다(LCH-110).</p>
            <div className="grid grid-cols-3 gap-x-4 gap-y-[14px]">
              {(
                [
                  ['bankCode', '은행 코드', 'text', 10],
                  ['accountNumber', '계좌번호', 'text', 30],
                  ['holderName', '예금주', 'text', 60],
                ] as const
              ).map(([key, label, type, max]) => (
                <div className="field" key={key}>
                  <label className="label" htmlFor={fieldId(`payout.${key}`)}>
                    {label} <span className="opt">(필수)</span>
                  </label>
                  <input
                    className={`input input-sm${issues.some((i) => i.field === `payout.${key}`) ? ' is-error' : ''}`}
                    id={fieldId(`payout.${key}`)}
                    type={type}
                    inputMode={key === 'accountNumber' || key === 'bankCode' ? 'numeric' : undefined}
                    maxLength={max}
                    autoComplete="off"
                    value={form.payout[key]}
                    disabled={busy}
                    aria-invalid={issues.some((i) => i.field === `payout.${key}`) || undefined}
                    onChange={(e) => updatePayout(key, e.target.value)}
                  />
                </div>
              ))}
            </div>
          </section>

          <section className="card pad-lg col" style={{ gap: 14 }} aria-labelledby="sr-wheelchair">
            <div className="section-title">
              <h2 id="sr-wheelchair">휠체어석 확인</h2>
            </div>
            <label className="check-row" htmlFor={fieldId('wheelchair.confirmed')}>
              <input
                type="checkbox"
                id={fieldId('wheelchair.confirmed')}
                checked={form.wheelchair.confirmed}
                disabled={busy}
                aria-invalid={issues.some((i) => i.field === 'wheelchair.confirmed') || undefined}
                onChange={(e) => setForm((f) => ({ ...f, wheelchair: { ...f.wheelchair, confirmed: e.target.checked } }))}
              />
              <span className="t-sm">휠체어석의 수와 위치를 공연장 좌석 배치도와 대조해 확인했습니다</span>
            </label>
            <div className="field">
              <label className="label" htmlFor={fieldId('wheelchair.shortfallReason')}>
                기준보다 적은 이유 <span className="opt">(해당할 때)</span>
              </label>
              <select
                className="input input-sm"
                id={fieldId('wheelchair.shortfallReason')}
                value={form.wheelchair.shortfallReason}
                disabled={busy}
                onChange={(e) => setForm((f) => ({ ...f, wheelchair: { ...f.wheelchair, shortfallReason: e.target.value as ShortfallReason | '' } }))}
              >
                <option value="">해당 없음</option>
                {SHORTFALL.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
            {form.wheelchair.shortfallReason === 'OTHER' ? (
              <div className="field">
                <label className="label" htmlFor={fieldId('wheelchair.note')}>
                  이유 <span className="opt">(필수)</span>
                </label>
                <textarea
                  className={`input${issues.some((i) => i.field === 'wheelchair.note') ? ' is-error' : ''}`}
                  id={fieldId('wheelchair.note')}
                  maxLength={500}
                  value={form.wheelchair.note}
                  disabled={busy}
                  onChange={(e) => setForm((f) => ({ ...f, wheelchair: { ...f.wheelchair, note: e.target.value } }))}
                />
              </div>
            ) : null}
          </section>

          <div className="card row between wrap" style={{ padding: '12px 16px', gap: 8 }}>
            {/* 등록 정보 화면은 주소 검색 권한이 있는 문서로 새로 연다(ADR-0507 결정 5) */}
            <a className="btn btn-outline" href={routes.eventTab(productionId, 'edit')}>
              <i className="ic ic-chevron-left" aria-hidden="true" /> 이전(4단계 등록 정보)
            </a>
            <div className="row" style={{ gap: 8 }}>
              {view.canCancel ? (
                <button className="btn btn-outline" type="button" {...adminButtonProps(isMember, MEMBER_WHY, { onClick: () => setConfirm('cancel'), disabled: busy })}>
                  변경 취소
                </button>
              ) : null}
              {view.canRequest ? (
                <button className="btn btn-primary" type="button" {...adminButtonProps(isMember, MEMBER_WHY, { onClick: openRequest, disabled: busy })}>
                  <i className="ic ic-upload" aria-hidden="true" /> 판매 승인 요청
                </button>
              ) : null}
            </div>
          </div>
        </div>
      ) : (
        <section className="card pad-lg col" style={{ gap: 12 }} aria-labelledby="sr-state">
          <h2 className="t-md fw-b" id="sr-state">
            {view.label}
          </h2>
          {status.saleReview === 'SUBMITTED' ? <p className="t-sm">운영자가 판매자 정보·회차·규모·판매 정책을 확인하고 있습니다. 승인되면 공개와 판매가 열립니다.</p> : null}
          {status.saleReview === 'APPROVED' ? <p className="t-sm">판매 승인이 끝났습니다. 등록 정보나 판매 정책을 바꾸면 다시 승인을 받아야 합니다.</p> : null}
          {status.saleReview === 'SUSPENDED' ? <p className="t-sm">판매가 중지된 공연입니다. 문의는 파트너 지원으로 해 주세요.</p> : null}
          <div className="row" style={{ gap: 8 }}>
            <a className="btn btn-outline" href={routes.eventTab(productionId, 'edit')}>
              등록 정보로
            </a>
            <button className="btn btn-outline" type="button" onClick={() => void reread()} disabled={busy || review.isFetching} aria-busy={review.isFetching}>
              새로 고침
            </button>
          </div>
        </section>
      )}

      {/* 보내는 동안에는 닫히지 않는다. 이미 나간 요청이라 닫아도 물릴 수 없다 */}
      {confirm === 'request' ? (
        <Modal key="request" id="sr-request" defaultOpen role="alertdialog" labelledBy="sr-request-t" describedBy="sr-request-d" persistent={busy} onClose={() => setConfirmOpen(false)}>
          <h2 className="dialog-title" id="sr-request-t">
            판매 승인을 요청합니다
          </h2>
          <p className="t-sm" id="sr-request-d">
            판매자 정보·정산 계좌 모양·휠체어석 확인을 보냅니다. 운영자가 확인하면 공개와 판매가 열립니다.
          </p>
          <p className="t-xs muted">계좌번호는 저장하지 않고 응답에도 남지 않습니다. 예금주 확인과 KYC는 지급대행 연동(LCH-110) 뒤에 합니다.</p>
          <div className="dialog-actions">
            <button className="btn btn-ghost" type="button" data-modal-close disabled={busy}>
              돌아가서 고치기
            </button>
            <button className="btn btn-primary" type="button" disabled={busy} onClick={() => void sendRequest()}>
              {busy ? '보내는 중…' : '판매 승인 요청 보내기'}
            </button>
          </div>
        </Modal>
      ) : null}

      {confirm === 'cancel' ? (
        <Modal key="cancel" id="sr-cancel" defaultOpen role="alertdialog" labelledBy="sr-cancel-t" describedBy="sr-cancel-d" persistent={busy} onClose={() => setConfirmOpen(false)}>
          <h2 className="dialog-title" id="sr-cancel-t">
            변경 요청을 취소합니다
          </h2>
          <p className="t-sm" id="sr-cancel-d">
            마지막 승인 내용으로 돌아갑니다. 공개 중인 내용과 판매는 그대로입니다.
          </p>
          <div className="dialog-actions">
            <button className="btn btn-ghost" type="button" data-modal-close disabled={busy}>
              닫기
            </button>
            <button className="btn btn-danger" type="button" disabled={busy} onClick={() => void cancelChange()}>
              {busy ? '취소하는 중…' : '변경 취소'}
            </button>
          </div>
        </Modal>
      ) : null}
    </>
  );
}
