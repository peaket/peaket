'use client';
// SCR-023 [배송·반품 처리] 실제 API 판(openapi listPartnerMerchOrderItems). 목록과 거르기를 들고, 처리는 shipping/의 부품이 한다.
// 받는 분은 가린 값만 보이고, 원문은 [배송지 보기]로 주문마다 연다. 휴대폰은 주문·배송지 보기와 반품 도착 확인만 하고 나머지는 안내 카드다(d5 §3.9).
import { useState } from 'react';
import { useAdminGate } from '@/features/admin-only';
import { listMerchOrderItems, type Fulfillment, type MerchOrderItem, type MerchOrderItemPage } from '@/shared/api/partner-live';
import { useAttemptKeys } from '@/shared/lib/use-attempt-keys';
import { apiKey } from '@peaket/api-client/query/key';
import { useQueryClient } from '@tanstack/react-query';
import { merchOrdersChanged } from '@/shared/api/queries/merch';
import { usePagedList } from '@/shared/lib/use-paged-list';
import { EmptyCard, ErrorCard, LoadingCard } from '@/shared/ui/Async';
import { BigScreenNotice } from '@/shared/ui/BigScreenNotice';
import { ListRefreshError, ListRest } from '@/shared/ui/ListRest';
import { NoticeBanner, type Notice } from './NoticeBanner';
import { SelectField } from './SelectField';
import { DeliveryAddressDialog } from './shipping/DeliveryAddressDialog';
import { DeliveryExport } from './shipping/DeliveryExport';
import { InvoiceForm } from './shipping/InvoiceForm';
import { OrderCards } from './shipping/OrderCards';
import { OrderTable } from './shipping/OrderTable';
import { PickupDesk } from './shipping/PickupDesk';
import { ArrivalDialog, RejectionDialog } from './shipping/ReturnDialogs';
import { ReturnInvoiceDialog } from './shipping/ReturnInvoiceDialog';
import { ScanDesk } from './shipping/ScanDesk';
import { ShipmentFile } from './shipping/ShipmentFile';
import { UnavailableDialog } from './shipping/UnavailableDialog';
import { useDeliveryAddress } from './shipping/use-delivery-address';
import { useInvoice } from './shipping/use-invoice';

const STATUS_FILTERS = [
  { value: '', label: '전체 상태' },
  { value: 'READY', label: '배송 준비' },
  { value: 'SHIPPED', label: '배송 중' },
  { value: 'DELIVERED', label: '배송 완료' },
  { value: 'RETURN_REQUESTED', label: '반품 요청' },
  { value: 'RETURN_RECEIVED', label: '반품 도착 확인' },
  { value: 'DISPUTED', label: '반품 확인 중(분쟁)' },
] as const;

const FULFILLMENT_FILTERS = [
  { value: '', label: '전체 수령 방식' },
  { value: 'DELIVERY', label: '택배' },
  { value: 'PICKUP', label: '현장 수령' },
  { value: 'WALLET', label: '월렛' },
] as const;

const EXPORT_ROLE_ID = 's-dl-role';

export function LiveShippingSection() {
  const { isMember } = useAdminGate();
  const [status, setStatus] = useState('');
  const [fulfillment, setFulfillment] = useState<'' | Fulfillment>('');
  const orders = usePagedList<MerchOrderItem, MerchOrderItemPage>({
    queryKey: apiKey('/v1/partner/merch-order-items', { query: { status, fulfillment } }),
    start: () => (cursor, signal) =>
      listMerchOrderItems({ ...(status ? { status: [status] } : {}), ...(fulfillment ? { fulfillment } : {}), ...(cursor ? { cursor } : {}), limit: 100 }, signal),
    idOf: (item) => item.itemId,
    // 반품 기한과 판을 보고 처리하고, 받는 분의 가린 값이 든 목록이다
    freshness: 'decision',
  });
  const queryClient = useQueryClient();
  const { list } = orders;
  /** 처리한 뒤 목록을 다시 읽고, 다른 화면의 집계도 다시 받게 한다 */
  const refresh = () => {
    merchOrdersChanged(queryClient);
    return orders.refresh();
  };
  const items = list.status === 'ready' ? list.items : [];

  /** 결과는 한 번에 하나만, 그 일을 한 자리에 보인다 */
  const [notice, setNotice] = useState<(Notice & { at: 'list' | 'invoice' }) | null>(null);
  const noticeAt = (at: 'list' | 'invoice') => (notice?.at === at ? notice : null);
  const sayAtList = (next: Notice | null) => setNotice(next && { ...next, at: 'list' });

  const invoice = useInvoice({ items, refresh, say: (next) => setNotice(next && { ...next, at: 'invoice' }) });
  const address = useDeliveryAddress();
  const returnKeys = useAttemptKeys();
  const [arriving, setArriving] = useState<MerchOrderItem | null>(null);
  const [invoicing, setInvoicing] = useState<MerchOrderItem | null>(null);
  const [rejecting, setRejecting] = useState<MerchOrderItem | null>(null);
  const [unavailable, setUnavailable] = useState<MerchOrderItem | null>(null);

  return (
    <section className="col" style={{ gap: 16 }} aria-labelledby="h-ship">
      <div className="section-title">
        <h2 id="h-ship">배송·반품 처리</h2>
      </div>
      <div className="banner banner-info" role="note">
        <i className="ic ic-shield" aria-hidden="true" />
        <div className="banner-body">
          <span className="banner-title">주문서에서 받은 제3자 제공 동의 범위의 항목만 가려서 보입니다</span>
          받는 분 이름·연락처는 가린 값으로, 배송 완료 후 3개월까지 봅니다. 현장에서 받은 상품의 반품은 상품을 거둘 곳을 반품이 끝날 때까지 봅니다. 가리지 않은 값과 주소는 [ 배송지 보기 ]나 [ 수거지 보기 ]로 주문마다 열고, 열 때마다 누가 언제 봤는지 접속기록에 남습니다.
        </div>
      </div>
      {isMember ? (
        <div className="banner banner-warning max-md:hidden" role="note" id={EXPORT_ROLE_ID}>
          <i className="ic ic-lock" aria-hidden="true" />
          <div className="banner-body">배송 명단 내려받기는 파트너 관리자만 할 수 있습니다. 송장 등록, 반품 확인과 거절, 현장 수령 확인은 실무자도 합니다</div>
        </div>
      ) : null}
      <BigScreenNotice title="송장 등록·반품 거절·배송 명단 내려받기·현장 수령 확인은 태블릿이나 데스크톱에서 합니다" body="휴대폰에서는 주문과 배송지를 보고 반품 도착을 확인할 수 있습니다" />
      <NoticeBanner notice={noticeAt('list')} />

      <div className="toolbar between max-lg:flex-col max-lg:items-stretch lg:items-end" style={{ gap: 12 }}>
        <div className="row max-lg:grid max-lg:grid-cols-3 max-md:grid-cols-1" style={{ gap: 12, alignItems: 'flex-end' }}>
          <SelectField id="s-status" label="상태" value={status} onChange={setStatus} options={STATUS_FILTERS} />
          <SelectField id="s-fulfillment" label="수령 방식" value={fulfillment} onChange={(v) => setFulfillment(v as '' | Fulfillment)} options={FULFILLMENT_FILTERS} />
        </div>
        <DeliveryExport roleReasonId={EXPORT_ROLE_ID} say={sayAtList} />
      </div>

      {list.status === 'loading' ? <LoadingCard label="배송·반품 목록을 불러오는 중입니다" /> : null}
      {list.status === 'failed' ? <ErrorCard title="배송·반품 목록을 불러오지 못했습니다" error={list.error} onRetry={orders.reload} fallback="잠시 뒤 다시 불러와 주세요." /> : null}
      {list.status === 'ready' && items.length === 0 && list.nextCursor === null ? <EmptyCard title="이 조건에 맞는 주문 항목이 없습니다" /> : null}
      <ListRefreshError list={list} title="목록을 다시 불러오지 못했습니다. 아래는 처리하기 전의 모습일 수 있습니다" onRetry={() => void refresh()} />

      {items.length > 0 ? (
        <>
          <OrderTable items={items} isInvoiceBusy={invoice.isSending} onViewAddress={address.open} onInvoice={invoice.pickFromList} onReturnInvoice={setInvoicing} onArrive={setArriving} onReject={setRejecting} onUnavailable={isMember ? undefined : setUnavailable} />
          <OrderCards items={items} onViewAddress={address.open} onArrive={setArriving} />
        </>
      ) : null}
      <ListRest list={list} onMore={orders.readMore} />
      {items.length > 0 ? (
        <p className="t-xs muted">
          반품 도착을 확인하면 PEAKET이 3영업일 안에 환급합니다.
          <span className="max-md:hidden"> 구매자가 상품을 훼손했거나 사용해 가치가 크게 줄었으면(전자상거래법 §17②1·2호) 근거를 적어 거절할 수 있고, 거절하면 PEAKET이 분쟁으로 접수해 확인합니다.</span>
        </p>
      ) : null}

      <div className="grid gap-4 max-md:hidden lg:grid-cols-12" style={{ alignItems: 'start' }}>
        <section className="card pad-lg col lg:col-span-7" style={{ gap: 14, minWidth: 0 }} aria-labelledby="h-inv">
          <h3 className="t-md fw-b" id="h-inv">
            송장 등록
          </h3>
          <ScanDesk onRegistered={() => void refresh()} />
          <hr className="divider" />
          <ShipmentFile items={items} hasMore={list.status === 'ready' && list.nextCursor !== null} onApplied={() => void refresh()} />
          <hr className="divider" />
          <InvoiceForm invoice={invoice} notice={noticeAt('invoice')} />
        </section>
        <section className="card pad-lg col lg:col-span-5" style={{ gap: 14, minWidth: 0 }} aria-labelledby="h-pick">
          <h3 className="t-md fw-b" id="h-pick">
            현장 수령
          </h3>
          <PickupDesk onPickedUp={() => void refresh()} />
        </section>
      </div>

      {address.view ? <DeliveryAddressDialog key={address.view.item.itemId} view={address.view} onRetry={() => address.view && address.open(address.view.item)} onClose={address.close} /> : null}
      {invoicing ? <ReturnInvoiceDialog item={invoicing} refresh={refresh} say={sayAtList} onClose={() => setInvoicing(null)} /> : null}
      {arriving ? <ArrivalDialog item={arriving} keys={returnKeys} refresh={refresh} say={sayAtList} onClose={() => setArriving(null)} /> : null}
      {unavailable ? <UnavailableDialog item={unavailable} refresh={refresh} say={sayAtList} onClose={() => setUnavailable(null)} /> : null}
      {rejecting ? <RejectionDialog item={rejecting} keys={returnKeys} refresh={refresh} say={sayAtList} onClose={() => setRejecting(null)} /> : null}
    </section>
  );
}
