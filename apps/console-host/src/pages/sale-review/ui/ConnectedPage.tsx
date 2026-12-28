// SCR-048 판매 승인 연결 화면(/sale-reviews, /sale-reviews/:productionId, BAT-617, LCH-080, d5 §7.9, ADR-0327).
// 목록은 GET /v1/ops/sale-reviews(기본 SUBMITTED, 상태 필터), 확인 패널은 GET /v1/ops/sale-reviews/{productionId}다.
// operator·commander만 승인·반려하고 viewer·CS는 읽기만 한다. 휴대폰에서는 누구나 보기만 한다(d5 §3.9).
// 이 파일은 목록·알림·확인 패널을 잇기만 한다. 공연 하나의 처리는 ReviewWorkspace와 그 부품들이, ?view=names는 SearchNamesPanel이 갖는다.
import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Link, useParams, useSearchParams } from 'react-router';
import { useChosenRole } from '@/features/preview-host';
import { NoAccess, ReadOnlyScope } from '@/features/screen-access';
import { opsApiAvailable } from '@/shared/api';
import { failureOf } from '@/shared/api/ops-read';
import { saleReviewPagesQuery } from '@/shared/api/sale-reviews-query';
import { useLayout } from '@/shared/lib/layout';
import { canAct, canRead, mapSaleReviewList, saleReviewFilterOf, saleReviewProblem, type SaleReviewFilter } from '../model/sale-review';
import { searchNamesHref } from '../model/search-names';
import { useReviewDesk } from '../model/use-review-desk';
import { useReviewRead } from '../model/use-review-read';
import { suspensionPendingOf, type SentSuspension } from '../model/use-suspension-request';
import { ReviewList } from './ReviewList';
import { ReviewWorkspace } from './ReviewWorkspace';
import { SearchNamesPanel } from './SearchNamesPanel';
import { SuspensionBanners } from './SuspensionBanners';

const TITLE = '판매 승인';
const READERS = 'viewer·operator·commander·CS 담당자';

export function ConnectedPage() {
  const chosen = useChosenRole();
  const isPhone = useLayout() === 'phone';
  const { productionId = '' } = useParams();
  const [sp, setSp] = useSearchParams();
  // 상태 탭은 주소(?status=)가 정한다. 목록에서 공연을 열어도 고른 탭이 남는다
  const filter = saleReviewFilterOf(sp.get('status'));
  const isNamesView = productionId === '' && sp.get('view') === 'names';
  const write = canAct(chosen) && !isPhone;
  const read = canRead(chosen);
  const canAsk = opsApiAvailable() && (!chosen || read);
  // 휴대폰은 공연을 고르면 확인 패널만 보인다
  const isListShown = !isPhone || productionId === '';
  const list = useInfiniteQuery({ ...saleReviewPagesQuery(filter), enabled: canAsk && isListShown && !isNamesView, select: ({ pages }) => pages.flatMap((page) => mapSaleReviewList(page).items) });
  const canSeeForecast = chosen !== 'cs_agent' && chosen !== 'cs_lead';
  // 고른 공연만 읽지 못해도(없는 공연·낡은 링크) 목록은 그대로 두고, 그 까닭을 확인 패널 자리에 보인다
  const { detail, detailError, isLoading, readAt, staleIssue, eventIds, forecasts } = useReviewRead({ productionId, canAsk, canSeeForecast });
  const desk = useReviewDesk({ productionId, eventIds, write });
  // 공연마다 기억한다: 다른 공연에 다녀와도 승인을 기다리는 같은 요청을 다시 보내지 않고, 보내지 않은 공연은 막지 않는다
  const [sentSuspensions, setSentSuspensions] = useState<Record<string, SentSuspension>>({});
  const suspendResult = sentSuspensions[productionId] ?? null;
  const suspensionPending = suspensionPendingOf(detail, suspendResult, Date.now());
  const { notice } = desk;

  const changeFilter = (next: SaleReviewFilter) => {
    desk.setNotice(null);
    const q = new URLSearchParams(sp);
    q.set('status', next);
    setSp(q, { replace: true });
  };

  if (chosen && !read) return <NoAccess title={TITLE} role={chosen} who={READERS} />;
  if (!opsApiAvailable()) {
    return (
      <section className="widget" role="alert">
        <div className="widget-body t-sm">관제 서버 주소가 설정되지 않아 판매 승인을 불러올 수 없습니다.</div>
      </section>
    );
  }
  if (desk.isWriteForbidden || failureOf(list.error).status === 403) return <NoAccess title={TITLE} role={chosen ?? 'viewer'} who={READERS} />;

  return (
    <ReadOnlyScope on={!!chosen && !canAct(chosen)} role={chosen ?? 'viewer'} who="operator·commander">
      <div className="col" style={{ gap: 16 }}>
        <div className="page-head">
          <div className="col" style={{ gap: 4 }}>
            <h1>{isNamesView ? '검색 이름 관리' : TITLE}</h1>
            <p className="t-sm muted">
              {isNamesView
                ? '팬이 다르게 부르는 이름으로도 찾히게, 아티스트·공연장의 다른 이름을 고칩니다. 화면에 보이는 이름은 바뀌지 않습니다.'
                : '파트너가 등록한 공연을 확인 항목 6가지로 점검해 공개를 허락합니다. 판매 조건은 파트너가 정하고, 운영자는 확인과 승인·반려만 합니다.'}
            </p>
          </div>
          <div className="row wrap" style={{ gap: 8 }}>
            {isNamesView ? (
              <Link className="btn btn-outline" to="/sale-reviews">
                <i className="ic ic-chevron-left" aria-hidden="true" /> 판매 승인으로
              </Link>
            ) : (
              <>
                <Link className="btn btn-outline" to={searchNamesHref()}>검색 이름 관리</Link>
                <button className="btn btn-outline" type="button" onClick={() => void desk.load()} disabled={desk.busy || list.isFetching}>
                  <i className="ic ic-refresh" aria-hidden="true" /> 새로 고침
                </button>
              </>
            )}
          </div>
        </div>

        {notice ? (
          <div className={`banner ${notice.tone === 'ok' ? 'banner-info' : 'banner-danger'} sr-notice`}>
            <div className="banner-body" role={notice.tone === 'ok' ? 'status' : 'alert'}>{notice.text}</div>
            <button className="btn btn-ghost btn-sm" type="button" onClick={() => desk.setNotice(null)}>알림 닫기</button>
          </div>
        ) : null}

        {isNamesView ? (
          <SearchNamesPanel canEdit={write} isPhone={isPhone} canSeeZeroResults={canSeeForecast} />
        ) : (
          <div className="sr-desk" data-cs-two-col>
            {isListShown ? (
              <ReviewList
                filter={filter}
                onFilter={changeFilter}
                items={list.data}
                isLoading={list.isPending}
                errorText={list.isLoadingError ? saleReviewProblem(list.error).message : null}
                onRetry={() => void list.refetch()}
                hasMore={list.hasNextPage}
                isLoadingMore={list.isFetchingNextPage}
                onMore={() => void list.fetchNextPage()}
                selectedId={detail?.productionId ?? null}
              />
            ) : null}
            {isPhone && productionId === '' ? null : (
              <div className="col" style={{ gap: 12, minWidth: 0 }}>
                {isListShown ? null : (
                  <Link className="btn btn-ghost btn-sm" to={`/sale-reviews?status=${filter}`} style={{ alignSelf: 'flex-start' }}>
                    <i className="ic ic-chevron-left" aria-hidden="true" /> 승인 목록으로
                  </Link>
                )}
                {detail ? <SuspensionBanners suspendResult={suspendResult} pending={suspensionPending} detail={detail} /> : null}
                <section className="widget" aria-labelledby="sr-panel">
                  <div className="widget-head">
                    <h2 className="t-sm fw-b" id="sr-panel">확인 패널</h2>
                    {chosen && !write ? <span className="badge">{isPhone && canAct(chosen) ? '휴대폰은 보기만' : '읽기 전용'}</span> : null}
                  </div>
                  <div className="widget-body" style={{ padding: 16, gap: 16 }}>
                    {isLoading ? <p className="t-sm muted" role="status">확인 패널을 불러오는 중…</p> : null}
                    {detailError ? (
                      <div className="col" style={{ gap: 8, alignItems: 'flex-start' }}>
                        <p className="t-sm" role="alert">{detailError}</p>
                        <button className="btn btn-outline btn-sm" type="button" onClick={() => void desk.load()}>다시 시도</button>
                      </div>
                    ) : null}
                    {productionId === '' ? <p className="state t-sm muted">왼쪽 목록에서 공연을 고르세요. 확인할 자료와 회차별 수요 예측이 여기에 보입니다.</p> : null}
                    {detail ? (
                      <ReviewWorkspace
                        key={productionId}
                        detail={detail}
                        readAt={readAt}
                        staleIssue={staleIssue}
                        forecasts={forecasts}
                        canSeeForecast={canSeeForecast}
                        isPhone={isPhone}
                        desk={desk}
                        suspensionPending={suspensionPending}
                        onSuspensionSent={(sent) => setSentSuspensions((prev) => ({ ...prev, [sent.productionId]: sent }))}
                        onSuspensionReopen={() => setSentSuspensions(({ [productionId]: _reopened, ...rest }) => rest)}
                      />
                    ) : null}
                  </div>
                </section>
              </div>
            )}
          </div>
        )}
      </div>
    </ReadOnlyScope>
  );
}
