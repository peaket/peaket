// SCR-048 ⑧ 공연 그림(/production-images, /production-images/:productionId, ADR-0582 결정 6, d5 §7.9). 공연을 찾아 그림을 보고, 문제 있는 한 장을 내리거나 되돌린다.
// 판매 승인 화면은 공연 ID로, CS 처리함의 신고된 후기는 회차 ID(?q=)로 넘어온다.
import { type FormEvent, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams, useSearchParams } from 'react-router';
import type { ConsoleRole } from '@peaket/ds/ConsoleShell';
import { useChosenRole } from '@/features/preview-host';
import { NoAccess } from '@/features/screen-access';
import { opsApiAvailable } from '@/shared/api';
import { useLayout } from '@/shared/lib/layout';
import { productionsQuery } from '../model/image-queries';
import { canModerateImages, canReadImages, imageProblemText, statusLabel } from '../model/labels';
import { ImagesPanel } from './ImagesPanel';

const TITLE = '공연 그림';

export function ConnectedPage() {
  const role: ConsoleRole = useChosenRole() ?? 'operator';
  const phone = useLayout() === 'phone';
  const { productionId } = useParams();
  const [sp, setSp] = useSearchParams();
  const q = (sp.get('q') ?? '').trim();
  const [text, setText] = useState(q);
  const found = useQuery({ ...productionsQuery(q), enabled: q !== '' && opsApiAvailable() && canReadImages(role) });
  if (!canReadImages(role)) return <NoAccess title={TITLE} role={role} who="CS 담당자와 operator 이상" />;
  const search = (e: FormEvent) => {
    e.preventDefault();
    setSp(text.trim() === '' ? {} : { q: text.trim() });
  };
  const writable = canModerateImages(role, phone);
  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="page-head">
        <div className="col" style={{ gap: 4 }}>
          <h1>{TITLE}</h1>
          <p className="t-sm muted">공개된 포스터와 상세 이미지를 보고, 법을 어기거나 남의 권리를 침해한 그림 한 장만 내리거나 되돌립니다. 내리기와 되돌리기는 CS 담당자가 합니다.</p>
        </div>
      </div>
      <div className="grid-12" style={{ rowGap: 16, alignItems: 'start' }}>
        <section className={`widget ${phone ? 'span-12' : 'span-4'}`} aria-labelledby="pi-find">
          <div className="widget-head">
            <h2 className="t-sm fw-b" id="pi-find">
              공연 찾기
            </h2>
          </div>
          <div className="widget-body col" style={{ padding: 16, gap: 12 }}>
            <form className="col" style={{ gap: 8 }} role="search" onSubmit={search}>
              <label className="field">
                <span className="field-label">공연 이름, 또는 공연·회차·그림의 주소나 ID</span>
                <input className="input" type="search" value={text} maxLength={200} onChange={(e) => setText(e.target.value)} />
              </label>
              <button className="btn btn-primary" type="submit">
                찾기
              </button>
            </form>
            {!opsApiAvailable() ? <p className="t-sm">관제 서버 주소가 설정되지 않아 찾을 수 없습니다.</p> : null}
            {found.isLoading ? (
              <p className="t-sm muted" role="status">
                찾는 중…
              </p>
            ) : null}
            {found.isLoadingError ? (
              <p className="t-sm" role="alert">
                공연을 찾지 못했습니다. {imageProblemText(found.error)}{' '}
                <button className="btn btn-outline btn-sm" type="button" onClick={() => void found.refetch()}>
                  다시 시도
                </button>
              </p>
            ) : null}
            {found.data?.items.length === 0 ? <p className="t-sm">맞는 공연이 없습니다. 이름의 일부만 적어 보세요.</p> : null}
            {found.data && found.data.items.length > 0 ? (
              <ul className="col" style={{ gap: 8, listStyle: 'none', padding: 0, margin: 0 }} aria-label="찾은 공연">
                {found.data.items.map((p) => (
                  <li key={p.productionId}>
                    <Link className="card-flat pad col" style={{ gap: 4 }} to={`/production-images/${p.productionId}?${sp.toString()}`} aria-current={p.productionId === productionId ? 'true' : undefined}>
                      <strong className="t-sm">{p.title}</strong>
                      <span className="t-xs muted">
                        {p.promoterName} · {statusLabel(p.saleReview)}
                        {p.takenDownCount > 0 ? ` · 내린 그림 ${p.takenDownCount}장` : ''}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : null}
            {found.data?.hasMore ? <p className="t-xs muted">20개까지만 보입니다. 이름을 더 적어 주세요.</p> : null}
          </div>
        </section>
        <section className={`widget ${phone ? 'span-12' : 'span-8'}`} aria-labelledby="pi-images">
          <div className="widget-head">
            <h2 className="t-sm fw-b" id="pi-images">
              그림
            </h2>
            {productionId && !writable ? <span className="badge">{phone ? '휴대폰은 보기만' : '읽기 전용'}</span> : null}
          </div>
          <div className="widget-body" style={{ padding: 16 }}>
            {productionId && opsApiAvailable() ? <ImagesPanel key={productionId} productionId={productionId} writable={writable} /> : <p className="state t-sm muted">왼쪽에서 공연을 찾아 고르세요.</p>}
          </div>
        </section>
      </div>
    </div>
  );
}
