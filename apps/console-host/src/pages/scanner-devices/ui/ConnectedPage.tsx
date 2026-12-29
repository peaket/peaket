// SCR-053 연결 화면: ticket-svc 스캐너 기기 API(ops-api 경유)로 목록·등록 코드·폐기를 한다.
// 디자인 보드(ui/board-*.tsx)는 미리보기(?state=)에 남기고, 실제 경로는 이 화면을 쓴다(d5 §7.11, offline-gate §6.1·§8).
// 이 파일은 목록·고른 기기·대화상자를 잇기만 한다. 입력과 전송은 대화상자와 model/use-*가 갖는다.
import { useEffect, useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useChosenRole } from '@/features/preview-host';
import { BigScreenNote } from '@/features/screen-access';
import { opsApiAvailable } from '@/shared/api';
import { promotersQuery } from '@/shared/api/promoters-query';
import { countText } from '@/shared/lib/count';
import { useLayout } from '@/shared/lib/layout';
import { ScreenGuide } from '@/shared/ui/ScreenGuide';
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
  const role = useChosenRole() ?? 'viewer';
  const canAct = role === 'operator' || role === 'commander';
  const isPhone = useLayout() === 'phone';
  const devices = useInfiniteQuery({ ...scannerDevicesQuery, enabled: opsApiAvailable() });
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
        <div className="widget-body">
          <h1 className="t-xl">스캐너 기기 관리</h1>
          <p className="t-sm muted">관제 서버 주소가 설정되지 않아 기기 목록을 부를 수 없습니다. 콘솔을 배포한 담당자에게 알려 주세요.</p>
        </div>
      </section>
    );
  }

  const items = devices.data ?? NO_DEVICES;
  const filtered = filterDevices(items, filter);
  // 고르기 전에는 첫 기기를 보인다
  const shownId = selectedId ?? items[0]?.deviceId ?? null;
  const selected = items.find((d) => d.deviceId === shownId) ?? null;
  const partnerName = (promoterId: string) => partnerNameOf(promoters, promoterId);

  return (
    <>
      <div className="row between wrap" style={{ alignItems: 'flex-end', gap: 24 }}>
        <div className="col" style={{ gap: 4 }}>
          <h1 className="t-xl">스캐너 기기 관리</h1>
          <p className="t-sm muted">공연장에서 표를 찍는 휴대폰이나 태블릿을 등록하는 곳입니다. 사람 계정이 아니라 기기 한 대가 한 줄입니다. 잃어버리면 바로 폐기해 못 쓰게 합니다.</p>
        </div>
        {canAct && !isPhone ? (
          <button className="btn btn-primary" type="button" onClick={() => setRegisterOpen(true)} disabled={desk.busy}>
            <i className="ic ic-plus" aria-hidden="true" />
            기기 등록하기
          </button>
        ) : null}
        {canAct ? null : <p className="hint">기기 등록과 폐기는 운영자 이상이 합니다.</p>}
      </div>
      {canAct && isPhone ? <BigScreenNote what="기기 등록하기" /> : null}
      <div style={{ marginTop: 16 }}>
        <ScreenGuide
          title="등록한 기기는 어떻게 쓰나요?"
          intro="표를 찍으려면 등록된 기기와 초대받은 스태프가 모두 필요합니다. 기기는 여기서 등록하고, 스태프는 파트너가 초대합니다."
          steps={[
            { title: '기기 등록(이 화면)', text: '이름과 쓸 파트너를 정하면 등록 코드와 QR이 나옵니다. 10분 안에 한 번만 쓸 수 있습니다.' },
            { title: '코드 입력(검표할 휴대폰)', text: <>휴대폰 브라우저로 <a className="link" href={`${__SCANNER_ORIGIN__}/enroll`} target="_blank" rel="noreferrer">스캐너 앱의 기기 등록 화면<span className="sr-only">(새 창)</span></a>을 열고 QR을 찍거나 코드를 적습니다.</> },
            { title: '배치와 초대(파트너 콘솔)', text: '파트너가 공연 회차의 [현장 스태프]에서 기기를 어느 출입구에 둘지 정하고, 현장 스태프를 이메일로 초대합니다.' },
            { title: '로그인(현장 스태프)', text: '입장 시작 3시간 전부터 스캐너 화면의 QR을 자기 휴대폰으로 찍어 로그인하고, 그 회차의 표 목록을 받습니다.' },
            { title: '검표', text: '표의 QR을 찍으면 입장 여부가 바로 나옵니다. 인터넷이 끊겨도 받아 둔 목록으로 계속 찍고, 연결되면 기록을 올립니다.' },
            { title: '분실·고장(이 화면)', text: '[폐기]를 누르면 바로 로그아웃되고 다시 쓸 수 없습니다. 새 기기를 등록해 같은 자리에 배치합니다.' },
          ]}
        />
      </div>

      <div className="grid-12" style={{ rowGap: 16, alignItems: 'start', marginTop: 16 }}>
        <div className="span-8 col" style={{ gap: 16 }}>
          <section className="widget" aria-labelledby="h-dev">
            <div className="widget-head">
              <h2 className="t-sm fw-b" id="h-dev">
                기기 {countText(devices.data !== undefined, filtered.length, '대')}
                {devices.hasNextPage ? ' 이상' : ''}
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
              isPhone={isPhone}
              partnerName={partnerName}
              onSelect={(deviceId) => {
                setSelectedId(deviceId);
                enrollment.clear();
              }}
            />
            {devices.hasNextPage ? (
              <div className="row wrap" style={{ gap: 8, padding: 12 }}>
                <button className="btn btn-outline btn-sm" type="button" disabled={devices.isFetchingNextPage} onClick={() => void devices.fetchNextPage()}>
                  {devices.isFetchingNextPage ? '불러오는 중…' : '기기 더 보기'}
                </button>
                <span className="t-xs muted">지금은 불러온 {items.length}대 안에서만 거릅니다.</span>
                {devices.isFetchNextPageError ? (
                  <span className="error-msg" role="alert">
                    더 불러오지 못했습니다. 다시 눌러 주세요
                  </span>
                ) : null}
              </div>
            ) : null}
          </section>
        </div>

        <aside className="span-4 col" style={{ gap: 16 }}>
          <section className="widget" aria-labelledby="h-detail">
            <div className="widget-head"><h2 className="t-sm fw-b" id="h-detail">기기 상세</h2></div>
            {selected ? (
              <DeviceDetail device={selected} partnerName={partnerName(selected.promoterId)} canAct={canAct} isPhone={isPhone} desk={desk} enrollment={enrollment} onRevoke={() => setRevokeOpen(true)} />
            ) : (
              <p className="t-sm muted" style={{ padding: 16 }}>목록에서 기기를 고르세요.</p>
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
