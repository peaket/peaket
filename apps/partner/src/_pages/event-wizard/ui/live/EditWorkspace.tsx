'use client';
// SCR-021 등록 정보 고치기의 작업대. 등록 정보를 다시 불러오면 그 폼만 새로 시작하고, 따로 저장하는 이미지와 회차에 적던 값은 남는다.
// 이미지와 회차는 EditImages·EditRoundTimes가 따로 저장하고, 그 뒤 공연 상세만 새로 읽는다. 등록 정보에 적던 값과 그 판은 그대로 둔다(ADR-0507 결정 4).
import Link from 'next/link';
import type { PartnerProductionOverview, PartnerProductionWithEtag } from '@/shared/api/partner-live';
import { routes } from '@/shared/config/routes';
import { useEditForm } from '../../model/use-edit-form';
import { DeleteProduction } from './DeleteProduction';
import { EditHeader } from './EditHeader';
import { EditImages } from './EditImages';
import { EditProductionForm } from './EditProductionForm';
import { EditRoundTimes } from './EditRoundTimes';
import { EditSaveNotice } from './EditSaveNotice';

export interface EditWorkspaceProps {
  productionId: string;
  /** 폼을 시작할 서버 값과 그 판 */
  start: PartnerProductionWithEtag;
  /** 지금 서버의 공연. 이미지나 회차를 저장하면 start보다 새것이다 */
  detail: PartnerProductionOverview;
  /** 새 값을 받지 못해 앞서 받은 값을 보이는 중 */
  isShowingOld: boolean;
  /** 공연 상세를 새로 읽어 돌려준다. 읽지 못하면 null이다 */
  onReread: () => Promise<PartnerProductionWithEtag | null>;
  /** 적던 값은 두고 공연 상세만 새로 읽는다 */
  onRefresh: () => void;
}

export function EditWorkspace({ productionId, start, detail, isShowingOld, onReread, onRefresh }: EditWorkspaceProps) {
  const placeLocked = detail.hasApprovalHistory;
  const editor = useEditForm({ productionId, start, placeLocked, onReread });

  return (
    <>
      <EditHeader productionId={productionId} detail={detail} />

      {editor.notice ? <EditSaveNotice productionId={productionId} notice={editor.notice} isBusy={editor.busy} onReload={() => void editor.reload()} onRetry={() => void editor.save()} /> : null}

      {isShowingOld ? (
        <div className="banner banner-warning" role="alert" style={{ marginBottom: 16 }}>
          <i className="ic ic-alert" aria-hidden="true" />
          <div className="banner-body">
            새 내용을 불러오지 못했습니다. 적던 값은 그대로 있습니다
            <div className="row" style={{ marginTop: 8 }}>
              <button className="btn btn-outline btn-sm" type="button" onClick={onRefresh}>
                새 내용 불러오기
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <div className="grid-12 max-lg:flex max-lg:flex-col max-lg:gap-5" style={{ rowGap: 20, alignItems: 'start' }}>
        <div className="span-7">
          <EditProductionForm
            key={editor.refills}
            detail={detail}
            draft={editor.form}
            placeLocked={placeLocked}
            errors={editor.errors}
            changedCount={editor.changedCount}
            dirty={editor.changedCount > 0}
            busy={editor.busy}
            saved={editor.saved}
            onUpdate={editor.update}
            onSave={() => void editor.save()}
            onReset={editor.reset}
            onSearchError={editor.onSearchError}
          />
        </div>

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

      <div className="col" style={{ gap: 20, marginTop: 20 }}>
        <EditImages productionId={productionId} images={detail.images} onUploaded={onRefresh} />
        <EditRoundTimes detail={detail} onSaved={onRefresh} />
      </div>
      {detail.hasApprovalHistory ? null : <DeleteProduction productionId={productionId} title={detail.title} />}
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
