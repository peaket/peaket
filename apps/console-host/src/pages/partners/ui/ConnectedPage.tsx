// SCR-065 실제 경로: ops-svc 파트너사·계약 API에 연결한 화면(BAT-615 LCH-070).
// 계약 탭(지금 조건·변경 이력·변경 요청·승인 대기), 판매자 정보 탭(있는 칸만), 결제사 등록 탭은 지급대행 연동 전 자리다.
// viewer는 메뉴에서 숨기고(들어와도 안내), CS는 읽기만 한다. 승인은 SCR-046(다음 묶음)에서 한다.
// 이 파일은 목록과 고른 파트너를 잇기만 한다. 파트너 하나의 처리는 PromoterWorkspace와 그 탭들이 갖는다.
import { useState } from 'react';
import type { ConsoleRole } from '@peaket/ds/ConsoleShell';
import { useChosenRole } from '@/features/preview-host';
import { NoAccess } from '@/features/screen-access';
import { opsApiAvailable } from '@/shared/api';
import { promotersChanged } from '@/shared/api/promoters-query';
import { useLayout } from '@/shared/lib/layout';
import { promoterChanged } from '../model/promoter-queries';
import { canDecideSellerChange } from '../model/seller-review';
import { usePromoterDesk } from '../model/use-promoter-desk';
import { usePromoterList } from '../model/use-promoter-list';
import { ContractBasis } from './ContractBasis';
import { PromoterCreatePanel } from './PromoterCreatePanel';
import { PromoterListPanel } from './PromoterListPanel';
import { PromoterWorkspace, type PromoterTab } from './PromoterWorkspace';

const ACCESS: Record<ConsoleRole, boolean> = { viewer: false, operator: true, commander: true, cs_agent: true, cs_lead: true };
const TITLE = '파트너사·계약';

export function ConnectedPage() {
  const role: ConsoleRole = useChosenRole() ?? 'operator';
  const canWrite = role === 'operator' || role === 'commander';
  const layout = useLayout();
  const listSpan = layout === 'phone' ? 'span-12' : 'span-5';
  const detailSpan = layout === 'phone' ? 'span-12' : 'span-7';
  const list = usePromoterList(ACCESS[role] && opsApiAvailable());
  const { selectedId } = list;
  const items = list.read.data;
  const desk = usePromoterDesk(selectedId);
  const { client, notice, isBusy } = desk;
  const [tab, setTab] = useState<PromoterTab>('contract');
  const [isCreateOpen, setCreateOpen] = useState(false);

  if (!ACCESS[role]) return <NoAccess title={TITLE} role={role} who="operator·commander·CS 담당" />;
  if (!opsApiAvailable()) {
    return (
      <section className="widget" role="alert">
        <h1 className="t-xl">{TITLE}</h1>
        <p className="t-sm muted">관제 API 주소가 설정되지 않아 파트너사 목록을 부를 수 없습니다. 빌드의 `PEAKET_OPS_API_ORIGIN`을 확인해 주세요.</p>
      </section>
    );
  }

  const refresh = () => (selectedId ? promoterChanged(client, selectedId) : promotersChanged(client));

  return (
    <>
      <div className="row between" style={{ alignItems: 'flex-end', gap: 16, flexWrap: 'wrap' }}>
        <div className="col" style={{ gap: 4 }}>
          <h1 className="t-xl">{TITLE}</h1>
          <p className="t-sm muted">파트너의 계약 수수료율·보증, 판매자 정보, 결제사 등록을 봅니다. 수수료율·보증 변경은 operator가 요청하고 요청자가 아닌 commander가 승인합니다(2인).</p>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <button className="btn btn-outline" type="button" onClick={() => void refresh()} disabled={isBusy || list.read.isFetching}>
            <i className="ic ic-refresh" aria-hidden="true" /> 새로 고침
          </button>
          {canWrite ? (
            <button className="btn btn-primary" type="button" onClick={() => setCreateOpen((v) => !v)}>
              파트너사 등록
            </button>
          ) : null}
        </div>
      </div>

      {notice ? (
        <div className={`banner ${notice.tone === 'ok' ? 'banner-info' : 'banner-warning'}`} role="status">
          <div className="banner-body">{notice.text}</div>
        </div>
      ) : null}

      <PromoterCreatePanel isOpen={isCreateOpen && canWrite} desk={desk} onClose={() => setCreateOpen(false)} onCreated={list.select} />

      <div className="grid-12" style={{ rowGap: 16, alignItems: 'start' }}>
        <div className={`${listSpan} col`} style={{ gap: 16 }}>
          <PromoterListPanel list={list} />
          <ContractBasis />
        </div>

        <div className={`${detailSpan} col`} style={{ gap: 16 }}>
          {!selectedId && items ? (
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
              canWrite={canWrite}
              canDecide={canDecideSellerChange(role)}
              desk={desk}
            />
          ) : null}
        </div>
      </div>
    </>
  );
}
