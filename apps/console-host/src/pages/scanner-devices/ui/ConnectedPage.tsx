// SCR-053 연결 화면: ticket-svc 스캐너 기기 API(ops-api 경유)로 목록·등록 코드·폐기를 한다.
// 디자인 보드(ui/board-*.tsx)는 미리보기(?state=)에 남기고, 실제 경로는 이 화면을 쓴다(d5 §7.11, offline-gate §6.1·§8).
// 이 파일은 목록·고른 기기·대화상자를 잇기만 한다. 입력과 전송은 대화상자와 model/use-*가 갖는다.
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useChosenRole } from '@/features/preview-host';
import { opsApiAvailable } from '@/shared/api';
import { promotersQuery } from '@/shared/api/promoters-query';
import { countText } from '@/shared/lib/count';
import { filterDevices, type DeviceRow } from '../model/devices';
import { scannerDevicesQuery } from '../model/devices-query';
import { partnerNameOf, promotersOf } from '../model/promoters';
import { useDeviceDesk } from '../model/use-device-desk';
import { useEnrollmentCode } from '../model/use-enrollment-code';
import { DeviceDetail } from './DeviceDetail';
import { DeviceFilter, type DeviceFilterValue } from './DeviceFilter';
import { DeviceTable, type DeviceTableProps } from './DeviceTable';
import { RegisterDeviceDialog } from './RegisterDeviceDialog';
import { RevokeDeviceDialog } from './RevokeDeviceDialog';

const NO_DEVICES: readonly DeviceRow[] = [];
const RELATIVE_TIME_TICK_MS = 15_000;

/** '9초 전' 같은 상대 시각만 다시 그린다(서버를 다시 부르지는 않는다) */
function useRelativeTimeTick() {
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((n) => n + 1), RELATIVE_TIME_TICK_MS);
    return () => clearInterval(timer);
  }, []);
}

/** 받지 못한 목록을 '기기 없음'으로 보이지 않는다 */
function DeviceListBody({ isPending, isLoaded, onRetry, ...table }: DeviceTableProps & { isPending: boolean; isLoaded: boolean; onRetry(): void }) {
  if (isPending) return <p className="t-sm muted" role="status" aria-busy="true" style={{ padding: 16 }}>기기 목록을 불러오는 중입니다…</p>;
  if (isLoaded) return <DeviceTable {...table} />;
  return (
    <div className="state" style={{ padding: 24 }} role="alert">
      <p className="t-md">기기 목록을 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요.</p>
      <button className="btn btn-secondary" type="button" onClick={onRetry}>다시 불러오기</button>
    </div>
  );
}

export function ConnectedPage() {
  const role = useChosenRole() ?? 'operator';
  const canAct = role === 'operator' || role === 'commander';
  const devices = useQuery({ ...scannerDevicesQuery, enabled: opsApiAvailable() });
  // 파트너 목록만 실패해도 기기 목록은 그린다. 이름 대신 짧은 파트너 ID를 쓰고 화면에 그 사실을 알린다
  const { data: promoters = [], isLoadingError: isPartnerUnknown } = useQuery({ ...promotersQuery(), enabled: opsApiAvailable(), select: promotersOf });
  const desk = useDeviceDesk();
  const enrollment = useEnrollmentCode(desk);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filter, setFilter] = useState<DeviceFilterValue>({ promoterId: '', status: 'ALL' });
  const [isRegisterOpen, setRegisterOpen] = useState(false);
  const [isRevokeOpen, setRevokeOpen] = useState(false);
  useRelativeTimeTick();

  if (!opsApiAvailable()) {
    return (
      <section className="widget" role="alert">
        <h1 className="t-xl">스캐너 기기 관리</h1>
        <p className="t-sm muted">관제 API 주소가 설정되지 않아 기기 목록을 부를 수 없습니다. 빌드의 `PEAKET_OPS_API_ORIGIN`을 확인해 주세요.</p>
      </section>
    );
  }

  const items = devices.data?.items ?? NO_DEVICES;
  const filtered = filterDevices(items, filter);
  // 고르기 전에는 첫 기기를 보인다
  const shownId = selectedId ?? items[0]?.deviceId ?? null;
  const selected = items.find((d) => d.deviceId === shownId) ?? null;
  const partnerName = (promoterId: string) => partnerNameOf(promoters, promoterId);

  return (
    <>
      <div className="row between" style={{ alignItems: 'flex-end', gap: 24 }}>
        <div className="col" style={{ gap: 4 }}>
          <h1 className="t-xl">스캐너 기기 관리</h1>
          <p className="t-sm muted">현장 스캐너 기기를 등록해 한 파트너에 배정하고, 분실·도난이면 즉시 폐기합니다.</p>
        </div>
        <button className="btn btn-primary" type="button" onClick={() => setRegisterOpen(true)} disabled={!canAct} title={canAct ? undefined : 'viewer는 기기를 등록할 수 없습니다'}>
          <i className="ic ic-plus" aria-hidden="true" />
          기기 등록하기
        </button>
      </div>

      <div className="grid-12" style={{ rowGap: 16, alignItems: 'start', marginTop: 16 }}>
        <div className="span-8 col" style={{ gap: 16 }}>
          <section className="widget" aria-labelledby="h-dev">
            <div className="widget-head">
              <h2 className="t-sm fw-b" id="h-dev">
                기기 {countText(devices.data !== undefined, filtered.length, '대')}
              </h2>
              <DeviceFilter filter={filter} onFilter={setFilter} promoters={promoters} isPartnerUnknown={isPartnerUnknown} />
            </div>
            <DeviceListBody
              isPending={devices.isPending}
              isLoaded={devices.data !== undefined}
              onRetry={() => void devices.refetch()}
              devices={filtered}
              isFiltered={items.length > 0}
              selectedId={shownId}
              partnerName={partnerName}
              onSelect={(deviceId) => {
                setSelectedId(deviceId);
                enrollment.clear();
              }}
            />
          </section>
        </div>

        <aside className="span-4 col" style={{ gap: 16 }}>
          <section className="widget" aria-labelledby="h-detail">
            <div className="widget-head"><h2 className="t-sm fw-b" id="h-detail">기기 상세</h2></div>
            {selected ? (
              <DeviceDetail device={selected} partnerName={partnerName(selected.promoterId)} canAct={canAct} desk={desk} enrollment={enrollment} onRevoke={() => setRevokeOpen(true)} />
            ) : (
              <p className="t-sm muted" style={{ padding: 16 }}>왼쪽에서 기기를 고르세요.</p>
            )}
          </section>
        </aside>
      </div>

      <RegisterDeviceDialog
        open={isRegisterOpen}
        promoters={promoters}
        desk={desk}
        onClose={() => setRegisterOpen(false)}
        onCode={(code) => {
          enrollment.show(code);
          setSelectedId(code.deviceId);
        }}
      />
      <RevokeDeviceDialog key={selected?.deviceId} open={isRevokeOpen} device={selected} desk={desk} onClose={() => setRevokeOpen(false)} onRevoked={enrollment.clear} />

      <div className="pointer-events-none fixed inset-x-0 bottom-6 z-[101] flex justify-center px-4" role="status" aria-live="polite">
        {desk.toast ? <div className="toast"><i className="ic ic-info" aria-hidden="true" /><span>{desk.toast}</span></div> : null}
      </div>
    </>
  );
}
