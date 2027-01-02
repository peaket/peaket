'use client';
// SCR-027 [예매자 명단] 실제 API 판(openapi listPartnerEventAttendees). 명단 보기와 내려받기는 파트너 관리자만 한다.
// 판매를 시작하지 않은 회차는 예매자가 있을 수 없어 묻지 않고(볼 때마다 접속기록이 남는다) 언제부터 볼 수 있는지 알린다.
// 이 파일은 회차를 골라 명단을 읽는다. 내려받기의 입력·재인증·전송은 use-roster-export와 RosterExportDialog가 갖는다.
import { useState } from 'react';
import { apiKey } from '@peaket/api-client/query/key';
import { useAdminGate } from '@/features/admin-only';
import { listAttendees, type AttendeePage, type AttendeeRow } from '@/shared/api/partner-live';
import { isProblem, isRetentionEnded } from '@/shared/api/problem';
import { useIsPhone } from '@/shared/lib/use-is-phone';
import { usePagedList } from '@/shared/lib/use-paged-list';
import { EmptyCard, ErrorCard, LoadingCard } from '@/shared/ui/Async';
import { BigScreenNotice } from '@/shared/ui/BigScreenNotice';
import { ListRest } from '@/shared/ui/ListRest';
import { rosterCountText } from '../../model/roster-live';
import type { SettlementRound } from '../../model/rounds';
import { useRosterExport } from '../../model/use-roster-export';
import { SaleNotStartedCard } from './NotYetCard';
import { RosterExportDialog } from './RosterExportDialog';
import { NO_ROSTER_FILTER, RosterFilterForm, type RosterFilter } from './RosterFilterForm';
import { RosterTable } from './RosterTable';
import { useRoundChoice } from './use-round-choice';

function AdminLock() {
  return (
    <div className="card-flat pad col" style={{ gap: 6 }}>
      <p className="t-sm fw-b">
        <i className="ic ic-lock" aria-hidden="true" /> 예매자 명단은 파트너 관리자만 볼 수 있습니다
      </p>
      <p className="t-sm muted">명단 내려받기도 파트너 관리자만 할 수 있습니다</p>
    </div>
  );
}

const PAGE_SIZE = 100;

export interface LiveRosterPanelProps {
  /** 시안 공연은 서버에 없어 null이다. 그때는 등급을 고르지 못한다 */
  productionId: string | null;
  eventName: string;
  rounds: readonly SettlementRound[];
  /** 처음 고를 회차. 없으면 첫 회차 */
  startRound?: string;
}
type AdminRosterProps = LiveRosterPanelProps;

/** 명단은 관리자 전용 읽기라 역할을 알기 전에는 부르지 않는다 */
export function LiveRosterPanel(props: LiveRosterPanelProps) {
  const { isMember, pending } = useAdminGate();
  const isPhone = useIsPhone();
  if (props.rounds.length === 0) return <EmptyCard title="회차가 없습니다">명단을 볼 회차가 아직 없습니다.</EmptyCard>;
  if (isMember) return <AdminLock />;
  if (pending || isPhone === null) return <LoadingCard label="예매자 명단을 불러오는 중입니다" />;
  // 개인정보라 휴대폰에서는 가리기만 하지 않고 읽지도 않는다(d5 §3.9)
  if (isPhone) return <BigScreenNotice always title="예매자 명단 보기와 내려받기는 태블릿이나 데스크톱에서 합니다" body="휴대폰에서는 명단을 불러오지 않습니다" />;
  return <AdminRoster {...props} />;
}

function AdminRoster({ productionId, eventName, rounds, startRound }: AdminRosterProps) {
  const [selected, setSelected] = useRoundChoice(rounds, startRound);
  const notStarted = rounds.find((r) => r.eventId === selected)?.notStarted ?? null;

  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="field" style={{ maxWidth: 360 }}>
        <label className="label" htmlFor="roster-round">
          회차
        </label>
        <div className="input-group input-group-sm">
          <select id="roster-round" value={selected} onChange={(e) => setSelected(e.target.value)}>
            {rounds.map((r) => (
              <option key={r.eventId} value={r.eventId}>
                {r.label}
              </option>
            ))}
          </select>
          <i className="ic ic-chevron-down ic-16" aria-hidden="true" />
        </div>
      </div>
      {notStarted ? (
        <SaleNotStartedCard notStarted={notStarted}>판매를 시작하면 예매한 사람의 명단이 보입니다. 회차가 끝나고 1개월까지 보고 내려받을 수 있습니다.</SaleNotStartedCard>
      ) : (
        <RoundRoster productionId={productionId} eventName={eventName} rounds={rounds} selected={selected} />
      )}
    </div>
  );
}

/** 고른 회차의 명단. 회차를 바꿔도 거르기와 내려받기 창에 적던 사유는 남는다 */
function RoundRoster({ productionId, eventName, rounds, selected }: Pick<AdminRosterProps, 'productionId' | 'eventName' | 'rounds'> & { selected: string }) {
  const [filter, setFilter] = useState<RosterFilter>(NO_ROSTER_FILTER);
  const query = { limit: PAGE_SIZE, ...(filter.orderId ? { orderId: filter.orderId } : {}), ...(filter.tier ? { tier: filter.tier } : {}) };
  const { list, reload, readMore } = usePagedList<AttendeeRow, AttendeePage>({
    queryKey: apiKey('/v1/partner/events/{eventId}/attendees', { params: { eventId: selected }, query }),
    start: () => (cursor, signal) => listAttendees(selected, { ...query, ...(cursor ? { cursor } : {}) }, signal),
    idOf: (row) => row.orderId,
    // 볼 때마다 접속기록이 남고 개인정보가 든 명단이다. 저절로 다시 읽지 않고, 떠나면 버린다
    freshness: 'decision',
  });
  const roundLabelOf = (eventId: string): string => rounds.find((r) => r.eventId === eventId)?.label ?? '회차를 확인할 수 없음';
  const rosterExport = useRosterExport({ eventId: selected, eventName, roundLabel: roundLabelOf(selected) });

  const retention = list.status === 'failed' && isRetentionEnded(list.error);
  const forbidden = list.status === 'failed' && isProblem(list.error) && list.error.status === 403;

  return (
    <>
      <div className="banner banner-info" role="note">
        <i className="ic ic-shield" aria-hidden="true" />
        <div className="banner-body">예매 때 받은 제3자 제공 동의 범위의 항목만 보입니다(예매자 이름·휴대폰 번호·예매번호·회차·좌석·매수). 회차가 끝나고 1개월까지 볼 수 있습니다.</div>
      </div>
      {rosterExport.doneText ? (
        <div className="banner banner-success" role="status">
          <i className="ic ic-check-circle" aria-hidden="true" />
          <div className="banner-body">{rosterExport.doneText}</div>
        </div>
      ) : null}
      <RosterFilterForm productionId={productionId} onApply={setFilter} />
      {list.status === 'loading' ? <LoadingCard label="예매자 명단을 불러오는 중입니다" /> : null}
      {retention ? (
        <div className="card-flat pad col" style={{ gap: 6 }}>
          <p className="t-sm fw-b">
            <i className="ic ic-lock" aria-hidden="true" /> 회차가 끝나고 1개월이 지나 명단을 볼 수 없습니다
          </p>
          <p className="t-sm muted">예매 때 받은 제3자 제공 동의의 보유 기간이 끝났습니다.</p>
        </div>
      ) : null}
      {forbidden ? <AdminLock /> : null}
      {list.status === 'failed' && !retention && !forbidden ? <ErrorCard error={list.error} onRetry={reload} fallback="예매자 명단을 불러오지 못했습니다" /> : null}

      {list.status === 'ready' ? (
        <>
          <div className="row between wrap" style={{ gap: 8, alignItems: 'flex-end' }}>
            <span className="t-sm muted num">
              {rosterCountText(list.firstPage)}
            </span>
            <div className="col" style={{ gap: 4, alignItems: 'flex-end' }}>
              <button className="btn btn-outline" type="button" onClick={rosterExport.open} aria-describedby="rs-dl-h">
                <i className="ic ic-download" aria-hidden="true" />
                명단 내려받기
              </button>
              <span className="t-xs muted" id="rs-dl-h">
                파트너 관리자 · 사유를 적고 다시 인증한 뒤 내려받습니다
              </span>
            </div>
          </div>
          {list.items.length === 0 && list.nextCursor === null ? (
            <EmptyCard title={filter === NO_ROSTER_FILTER ? '예매자가 없습니다' : '조건에 맞는 예매가 없습니다'} />
          ) : (
            <RosterTable eventName={eventName} rows={list.items} roundLabelOf={roundLabelOf} />
          )}
          <ListRest list={list} onMore={readMore} />
        </>
      ) : null}

      {rosterExport.isOpen ? <RosterExportDialog eventName={eventName} form={rosterExport} /> : null}
    </>
  );
}
