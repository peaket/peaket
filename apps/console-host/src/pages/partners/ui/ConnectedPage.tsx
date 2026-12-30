// SCR-065 실제 경로: ops-svc 파트너사·계약 API에 연결한 화면(BAT-615 LCH-070).
// 계약 탭(지금 조건·변경 이력·변경 요청·승인 대기), 판매자 정보 탭(있는 칸만), 결제사 등록 탭(지급대행 등록과 정산 계좌)이 있다.
// viewer는 메뉴에서 숨기고(들어와도 안내), CS는 읽기만 한다. 승인은 SCR-046에서 한다. 휴대폰은 목록이나 상세 하나를 보기만 한다(d5 §3.9).
// 이 파일은 목록과 고른 파트너를 잇기만 한다. 파트너 하나의 처리는 PromoterWorkspace와 그 탭들이 갖는다.
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import type { ConsoleRole } from '@peaket/ds/ConsoleShell';
import { useChosenRole } from '@/features/preview-host';
import { BigScreenNote, NoAccess } from '@/features/screen-access';
import { opsApiAvailable } from '@/shared/api';
import { promotersChanged } from '@/shared/api/promoters-query';
import { useLayout } from '@/shared/lib/layout';
import { promoterChanged } from '../model/promoter-queries';
import { canDecideSellerChange } from '../model/seller-review';
import { usePromoterDesk } from '../model/use-promoter-desk';
import { PROMOTERS_PATH, usePromoterList } from '../model/use-promoter-list';
import { ContractBasis } from './ContractBasis';
import { PromoterCreatePanel } from './PromoterCreatePanel';
import { PromoterListPanel } from './PromoterListPanel';
import { PromoterWorkspace, type PromoterTab } from './PromoterWorkspace';

const ACCESS: Record<ConsoleRole, boolean> = { viewer: false, operator: true, commander: true, cs_agent: true, cs_lead: true };
const TITLE = '파트너사·계약';

export function ConnectedPage() {
  const role: ConsoleRole = useChosenRole() ?? 'operator';
  const canWrite = role === 'operator' || role === 'commander';
  const isCs = role === 'cs_agent' || role === 'cs_lead';
  const layout = useLayout();
  const isPhone = layout === 'phone';
  const listSpan = layout === 'phone' ? 'span-12' : 'span-5';
  const detailSpan = layout === 'phone' ? 'span-12' : 'span-7';
  const list = usePromoterList({ isEnabled: ACCESS[role] && opsApiAvailable(), isDetailBeside: !isPhone });
  const { selectedId, items } = list;
  const desk = usePromoterDesk(selectedId);
  const { client, notice, isBusy } = desk;
  const [params] = useSearchParams();
  // 판매 승인 화면의 '변경 내용 보기'는 판매자 정보 탭으로 바로 연다
  const [tab, setTab] = useState<PromoterTab>(params.get('tab') === 'seller' ? 'seller' : 'contract');
  const [isCreateOpen, setCreateOpen] = useState(false);

  if (!ACCESS[role]) return <NoAccess title={TITLE} role={role} who="운영자·총괄 책임자·CS 담당" />;
  if (!opsApiAvailable()) {
    return (
      <section className="widget" role="alert">
        <h1 className="t-xl">{TITLE}</h1>
        <p className="t-sm muted">관제 서버 주소가 설정되지 않아 파트너사 목록을 불러올 수 없습니다.</p>
      </section>
    );
  }

  const refresh = () => (selectedId ? promoterChanged(client, selectedId) : promotersChanged(client));

  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="page-head">
        <div className="col page-head-text" style={{ gap: 4 }}>
          <h1 className="t-xl">{TITLE}</h1>
          <p className="t-sm muted">파트너의 계약 수수료율·보증, 판매자 정보, 결제사 등록을 봅니다. 수수료율·보증 변경은 운영자가 요청하고 요청자가 아닌 총괄 책임자가 승인합니다(2인).</p>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <button className="btn btn-outline" type="button" onClick={() => void refresh()} disabled={isBusy || list.read.isFetching}>
            <i className="ic ic-refresh" aria-hidden="true" /> 새로 고침
          </button>
          {canWrite && !isPhone ? (
            <button className="btn btn-primary" type="button" onClick={() => setCreateOpen((v) => !v)}>
              파트너사 등록
            </button>
          ) : null}
        </div>
      </div>

      {isPhone && canWrite ? <BigScreenNote what="파트너사 등록, 계약 변경 요청, 판매자 정보 검토" /> : null}

      {notice ? (
        <div className={`banner desk-notice ${notice.tone === 'ok' ? 'banner-info' : 'banner-warning'}`} role="status">
          <div className="banner-body">{notice.text}</div>
        </div>
      ) : null}

      <PromoterCreatePanel isOpen={isCreateOpen && canWrite} desk={desk} onClose={() => setCreateOpen(false)} onCreated={list.select} />

      <div className="grid-12" style={{ rowGap: 16, alignItems: 'start' }}>
        {isPhone && list.chosenId ? null : (
          <div className={`${listSpan} col`} style={{ gap: 16 }}>
            <PromoterListPanel list={list} />
            <ContractBasis />
          </div>
        )}

        <div className={`${detailSpan} col`} style={{ gap: 16 }}>
          {isPhone && list.chosenId ? (
            <Link className="btn btn-ghost btn-sm" to={PROMOTERS_PATH} style={{ alignSelf: 'flex-start' }}>
              <i className="ic ic-chevron-left" aria-hidden="true" /> 파트너 목록으로
            </Link>
          ) : null}
          {!selectedId && items && !isPhone ? (
            <section className="widget">
              <p className="t-sm muted" style={{ padding: 16 }}>
                왼쪽에서 파트너사를 골라 주세요.
              </p>
            </section>
          ) : null}
          {selectedId ? (
            <PromoterWorkspace
              key={selectedId}
              promoterId={selectedId}
              listedName={items?.find((p) => p.promoterId === selectedId)?.legalName}
              tab={tab}
              onTab={setTab}
              canWrite={canWrite && !isPhone}
              canDecide={canDecideSellerChange(role) && !isPhone}
              isCs={isCs}
              desk={desk}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}
