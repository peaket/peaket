'use client';
// SCR-021 등록 정보(수정) 실제 화면 — openapi GET /v1/partner/productions/{productionId}(d5 §6.4).
// 소문자 UUID 실제 공연은 서버의 등록 값·회차·판매 승인 상태를 그리고, 목업 공연은 ?state= 미리보기(EventWizardPage)에만 쓴다.
// 저장은 이 화면에서 보내지 않는다: 계약 PATCH /v1/partner/productions/{productionId}와 생성 호출은 있으나 core-svc 처리기가 아직 없다(보고서 참고).
// 그래서 입력 칸을 흉내 내지 않고 실제 값을 읽기 전용으로 보여 준다. 회차·이미지·좌석맵·판매 정책은 각자 화면이 맡는다(ADR-0198 결정 1).
import Link from 'next/link';
import { Fragment, useCallback, useEffect, useState } from 'react';
import { getPartnerProduction, type PartnerProductionOverview } from '@/shared/api/partner-live';
import { routes } from '@/shared/config/routes';
import { SALE_REVIEW_BADGE, SALE_REVIEW_LABEL } from '@/shared/lib/sale-review';
import { EventTabs } from '@/widgets/event-context';
import {
  headerOf,
  infoRowsOf,
  pendingFieldsText,
  problemOf,
  roundRowsOf,
  suspensionText,
  type EditProblem,
} from '../model/edit-live';

type Load = { kind: 'loading' } | { kind: 'ready'; detail: PartnerProductionOverview } | { kind: 'problem'; problem: EditProblem };

export function LiveEditProduction({ productionId }: { productionId: string }) {
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [reloadKey, setReloadKey] = useState(0);
  const retry = useCallback(() => setReloadKey((n) => n + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    setLoad({ kind: 'loading' });
    getPartnerProduction(productionId, controller.signal)
      .then((detail) => {
        if (!controller.signal.aborted) setLoad({ kind: 'ready', detail });
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted) setLoad({ kind: 'problem', problem: problemOf(e) });
      });
    return () => controller.abort();
  }, [productionId, reloadKey]);

  if (load.kind === 'loading') {
    return (
      <section className="card pad-lg col" style={{ gap: 10 }} role="status">
        <h1 className="t-lg">등록 정보</h1>
        <p className="t-sm muted">공연 등록 정보를 불러오는 중…</p>
      </section>
    );
  }

  if (load.kind === 'problem') {
    const p = load.problem;
    if (p.kind === 'notfound') {
      return (
        <section className="card pad-lg col" style={{ gap: 10 }} role="alert">
          <h1 className="t-lg">공연을 찾을 수 없습니다</h1>
          <p className="t-sm">{p.text}</p>
          <Link className="btn btn-outline" href={routes.events()}>
            공연 목록으로
          </Link>
        </section>
      );
    }
    if (p.kind === 'login') {
      return (
        <section className="card pad-lg col" style={{ gap: 10 }} role="alert">
          <h1 className="t-lg">로그인이 필요합니다</h1>
          <p className="t-sm">{p.text}</p>
          <Link className="btn btn-primary" href={`/login?next=${encodeURIComponent(routes.eventTab(productionId, 'edit'))}`}>
            로그인하기
          </Link>
        </section>
      );
    }
    return (
      <section className="card pad-lg col" style={{ gap: 10 }} role="alert">
        <h1 className="t-lg">{p.kind === 'forbidden' ? '공연을 볼 권한이 없습니다' : p.kind === 'locked' ? '지금은 고칠 수 없습니다' : '공연 정보를 불러오지 못했습니다'}</h1>
        <p className="t-sm">{p.text}</p>
        {p.traceId ? <p className="t-xs muted">문의 번호 {p.traceId}</p> : null}
        <div className="row" style={{ gap: 8 }}>
          <button className="btn btn-outline" type="button" onClick={retry}>
            다시 시도
          </button>
          <Link className="btn btn-ghost" href={routes.events()}>
            공연 목록으로
          </Link>
        </div>
      </section>
    );
  }

  const detail = load.detail;
  const head = headerOf(detail);
  const review = head.review;
  const rows = infoRowsOf(detail);
  const rounds = roundRowsOf(detail);
  const pendingFields = pendingFieldsText(detail);

  return (
    <>
      <div className="col" style={{ gap: 8 }}>
        <nav className="breadcrumb max-lg:hidden" aria-label="위치">
          <Link href={routes.events()}>공연 관리</Link>
          <i className="ic ic-chevron-right" aria-hidden="true" />
          <span>{head.name}</span>
        </nav>
        <Link className="link-more lg:hidden" href={routes.events()} style={{ alignSelf: 'flex-start' }}>
          <i className="ic ic-chevron-left ic-16" aria-hidden="true" />
          공연 관리
        </Link>
        <div className="page-head max-md:gap-2">
          <h1>{head.name}</h1>
          <div className="row wrap" style={{ gap: 6 }}>
            <span className={SALE_REVIEW_BADGE[review]}>{SALE_REVIEW_LABEL[review]}</span>
            {detail.hasPendingRevision ? <span className="badge badge-warning">재승인 대기</span> : null}
          </div>
        </div>
        <p className="t-sm muted">{[detail.genre, head.firstOpenAt ? `첫 오픈 ${head.firstOpenAt}` : '오픈 일시 미정', `회차 ${detail.events.length}개`].join(' · ')}</p>
      </div>
      <EventTabs eventId={productionId} current="edit" />

      {review === 'REJECTED' || review === 'CHANGE_REJECTED' ? (
        <div className="banner banner-danger" role="alert" style={{ marginBottom: 16 }}>
          <i className="ic ic-x-circle" aria-hidden="true" />
          <div className="banner-body">
            <span className="banner-title">판매 승인이 반려되었습니다</span>
            사유: {detail.rejectionReason ?? '확인 필요'}
          </div>
        </div>
      ) : null}

      {review === 'SUSPENDED' ? (
        <div className="banner banner-danger" role="alert" style={{ marginBottom: 16 }}>
          <i className="ic ic-ban" aria-hidden="true" />
          <div className="banner-body">
            <span className="banner-title">판매가 중지된 공연입니다</span>
            사유: {suspensionText(detail.suspensionReasonCode)}
          </div>
        </div>
      ) : null}

      {detail.hasPendingRevision ? (
        <div className="banner banner-warning" role="status" style={{ marginBottom: 16 }}>
          <i className="ic ic-clock" aria-hidden="true" />
          <div className="banner-body">
            <span className="banner-title">재승인을 기다리는 변경이 있습니다</span>
            {pendingFields ? `바뀐 항목: ${pendingFields}. ` : ''}승인될 때까지 공개 중인 내용과 판매는 마지막 승인 내용 그대로입니다.
          </div>
        </div>
      ) : null}

      <div className="grid-12 max-lg:flex max-lg:flex-col max-lg:gap-5" style={{ rowGap: 20, alignItems: 'start' }}>
        <section className="span-7 card pad-lg col" style={{ gap: 14 }} aria-labelledby="h-info">
          <div className="section-title">
            <h2 id="h-info">등록 정보</h2>
            <span className="t-xs muted">읽기 전용 · 실제 등록 값</span>
          </div>
          <dl className="kv">
            {rows.map((r) => (
              <Fragment key={r.label}>
                <dt>{r.label}</dt>
                <dd>{r.value}</dd>
              </Fragment>
            ))}
          </dl>
          <p className="t-sm muted">등록 정보 저장은 서버의 공연 수정 경로가 열린 뒤에 이 화면에서 이어집니다. 지금은 실제 등록 값만 보여 줍니다.</p>
        </section>

        <aside className="span-5 col" style={{ gap: 10 }} aria-labelledby="h-next">
          <div className="section-title">
            <h2 id="h-next">이어서</h2>
          </div>
          <Jump href={routes.eventTab(productionId, 'policy')} title="판매 정책" desc="가격·한도·자격 규칙" />
          <Jump href={routes.eventTab(productionId, 'seatmap')} title="좌석맵" desc="구역·좌석·가격 등급" />
          <Jump href={routes.eventSaleReview(productionId)} title="판매 승인" desc="판매자 정보·승인 요청" />
          <Jump href={routes.event(productionId)} title="공연 개요" desc="진행 단계와 회차 허브" />
        </aside>
      </div>

      <section className="card pad-lg col" style={{ gap: 12, marginTop: 20 }} aria-labelledby="h-rounds">
        <div className="section-title">
          <h2 id="h-rounds">회차</h2>
          <span className="t-xs muted">{rounds.length}개 · 회차 수정은 각 회차 경로가 맡습니다</span>
        </div>
        {rounds.length === 0 ? (
          <p className="t-sm muted">등록된 회차가 없습니다.</p>
        ) : (
          <div className="table-wrap table-scroll" role="region" aria-label="회차 표" tabIndex={0}>
            <table className="table dense" style={{ minWidth: 760 }}>
              <caption className="sr-only">회차 {rounds.length}개의 오픈 시각, 공연 시작, 입장 시작, 종료 예정, 판매 상태, 판</caption>
              <thead>
                <tr>
                  <th scope="col">오픈 시각</th>
                  <th scope="col">공연 시작</th>
                  <th scope="col">입장 시작</th>
                  <th scope="col">종료 예정</th>
                  <th scope="col">1인 한도</th>
                  <th scope="col">판매 상태</th>
                  <th scope="col">판</th>
                </tr>
              </thead>
              <tbody>
                {rounds.map((r) => (
                  <tr key={r.eventId}>
                    <td className="nowrap">
                      {r.openText}
                      {r.lobbyText !== '—' ? <span className="t-xs muted"> · 로비 {r.lobbyText}</span> : null}
                    </td>
                    <td className="fw-b nowrap">{r.startsText}</td>
                    <td className="num nowrap">{r.doorsText}</td>
                    <td className="num nowrap">{r.endsText}</td>
                    <td>{r.limitText}</td>
                    <td>
                      <span className="row wrap" style={{ gap: 4 }}>
                        {r.pending ? <span className="badge badge-warning">재승인 대기</span> : null}
                        <span className="badge">{r.statusText}</span>
                        <span className="badge">{r.saleText}</span>
                        <span className="t-xs muted">{r.rateText}</span>
                      </span>
                    </td>
                    <td className="num">{r.version}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

function Jump({ href, title, desc }: { href: string; title: string; desc: string }) {
  return (
    <Link className="card row px-3.5 py-3 lg:py-2.5" href={href} style={{ gap: 12, color: 'inherit' }}>
      <span className="state-icon is-primary" style={{ width: 36, height: 36 }}>
        <i className="ic ic-chevron-right" aria-hidden="true" style={{ width: 18, height: 18 }} />
      </span>
      <span className="col grow" style={{ gap: 2 }}>
        <span className="t-md fw-b">{title}</span>
        <span className="t-xs muted">{desc}</span>
      </span>
      <i className="ic ic-chevron-right" aria-hidden="true" />
    </Link>
  );
}
