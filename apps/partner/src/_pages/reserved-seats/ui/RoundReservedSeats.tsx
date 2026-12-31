'use client';
// 회차 하나의 유보석: 비율, 목록, 유보·풀기·시각 바꾸기·초대권 발행. 바꾸는 일은 파트너 관리자만 한다.
import { useState } from 'react';
import { Select } from '@peaket/ds/Select';
import type { ExtraOpen, ReservedSeatBoard } from '@peaket/api-client/model';
import { useQuery } from '@tanstack/react-query';
import { ADMIN_ONLY_REASON } from '@/entities/partner-user';
import { useAdminGate } from '@/features/admin-only';
import { extraOpensQuery, reservedSeatBoardQuery } from '@/shared/api/queries/reserved-seats';
import { asyncReadOf, EmptyCard, ErrorCard, LoadingCard, RefreshError } from '@/shared/ui/Async';
import { upcomingOf } from '../model/extra-open';
import { reasonLabelOf } from '../model/reasons';
import { useReservedSeatWork } from '../model/use-reserved-seat-work';
import { ExtraOpenCard } from './ExtraOpenCard';
import { ExtraOpenDialog } from './ExtraOpenDialog';
import { InvitationList } from './InvitationList';
import { IssueInvitationDialog } from './IssueInvitationDialog';
import { ReleaseDialog } from './ReleaseDialog';
import { ReservedSeatTable } from './ReservedSeatTable';
import { ReserveSeatsDialog } from './ReserveSeatsDialog';
import { ScheduleDialog } from './ScheduleDialog';
import { TierRatios } from './TierRatios';

export function RoundReservedSeats({ eventId }: { eventId: string }) {
  const board = asyncReadOf(useQuery(reservedSeatBoardQuery(eventId)));
  const extraOpens = asyncReadOf(useQuery(extraOpensQuery(eventId)));
  if (board.status === 'loading') return <LoadingCard label="유보석을 불러오는 중입니다" />;
  if (board.status === 'error') return <ErrorCard title="유보석을 불러오지 못했습니다" error={board.error} onRetry={board.reload} fallback="잠시 뒤 다시 불러와 주세요." />;
  return (
    <>
      <RefreshError read={board} title="유보석을 다시 불러오지 못했습니다" />
      {extraOpens.status === 'error' ? <ErrorCard title="추가 오픈을 불러오지 못했습니다" error={extraOpens.error} onRetry={extraOpens.reload} fallback="잠시 뒤 다시 불러와 주세요." /> : null}
      <ReservedSeatPanel board={board.data} extraOpens={extraOpens.status === 'ready' ? extraOpens.data : undefined} />
    </>
  );
}

type OpenDialog = 'reserve' | 'release' | 'schedule' | 'extra-open' | 'invite';
const ALL = '';

interface ReservedSeatPanelProps {
  board: ReservedSeatBoard;
  /** 아직 읽지 못했으면 없다. 예정이 있는지 모르는 채로 추가 오픈을 정하지 않게 한다 */
  extraOpens: readonly ExtraOpen[] | undefined;
}

function ReservedSeatPanel({ board, extraOpens }: ReservedSeatPanelProps) {
  const { isMember, pending } = useAdminGate();
  const isAdmin = !isMember && !pending;
  const work = useReservedSeatWork(board.eventId);
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [reason, setReason] = useState(ALL);

  const shown = reason === ALL ? board.items : board.items.filter((s) => s.reason === reason);
  // 다시 읽은 목록에서 사라진 좌석은 고른 것에서도 빠진다
  const chosen = board.items.filter((s) => picked.has(s.reservationId));
  const reasons = [...new Set(board.items.map((s) => s.reason))];

  function open(next: OpenDialog) {
    work.clear();
    setDialog(next);
  }
  function finish() {
    setDialog(null);
    setPicked(new Set());
  }
  const selection = {
    picked,
    toggle: (id: string, isPicked: boolean) => setPicked(isPicked ? new Set([...picked, id]) : new Set([...picked].filter((p) => p !== id))),
    toggleAll: (isPicked: boolean) => setPicked(isPicked ? new Set(shown.map((s) => s.reservationId)) : new Set()),
  };
  const dialogProps = { board, seats: chosen, work, onDone: finish, onClose: () => setDialog(null) };

  return (
    <>
      <TierRatios tiers={board.tiers} />
      {work.done ? (
        <div className="banner banner-info" role="status">
          <div className="banner-body">{work.done}</div>
        </div>
      ) : null}
      {extraOpens ? <ExtraOpenCard board={board} extraOpens={extraOpens} isAdmin={isAdmin} work={work} /> : null}
      <section className="card col gap-4 p-4 md:p-6" aria-labelledby="rs-list-h">
        <div className="row between wrap" style={{ gap: 8 }}>
          <h3 className="t-md fw-b" id="rs-list-h">
            유보석 {board.items.length.toLocaleString('ko-KR')}석
          </h3>
          {isAdmin ? (
            <button className="btn btn-primary btn-sm" type="button" aria-haspopup="dialog" onClick={() => open('reserve')}>
              좌석 유보하기
            </button>
          ) : null}
        </div>
        {isMember ? <p className="t-sm muted">{ADMIN_ONLY_REASON}</p> : null}
        {board.items.length === 0 ? (
          <EmptyCard title="유보한 좌석이 없습니다">모든 좌석을 일반 판매로 팝니다.</EmptyCard>
        ) : (
          <>
            <div className="row wrap" style={{ gap: 8, alignItems: 'flex-end' }}>
              <Select id="rs-reason-filter" label="사유로 보기" size="sm" value={reason} onChange={(e) => setReason(e.target.value)} options={[{ value: ALL, label: '전체' }, ...reasons.map((r) => ({ value: r, label: reasonLabelOf(r) }))]} />
              {isAdmin ? (
                <SeatActions count={chosen.length} onRelease={() => open('release')} onSchedule={() => open('schedule')} onExtraOpen={extraOpens ? () => open('extra-open') : undefined} onInvite={() => open('invite')} />
              ) : null}
            </div>
            <ReservedSeatTable seats={shown} selection={isAdmin ? selection : undefined} />
          </>
        )}
      </section>
      {isAdmin ? <InvitationList board={board} work={work} /> : null}

      {dialog === 'reserve' ? <ReserveSeatsDialog board={board} work={work} onDone={finish} onClose={() => setDialog(null)} /> : null}
      {dialog === 'release' ? <ReleaseDialog {...dialogProps} /> : null}
      {dialog === 'schedule' ? <ScheduleDialog {...dialogProps} /> : null}
      {dialog === 'extra-open' && extraOpens ? <ExtraOpenDialog {...dialogProps} upcoming={upcomingOf(extraOpens, Date.now())} /> : null}
      {dialog === 'invite' ? <IssueInvitationDialog {...dialogProps} /> : null}
    </>
  );
}

interface SeatActionsProps {
  count: number;
  onRelease: () => void;
  onSchedule: () => void;
  onExtraOpen: (() => void) | undefined;
  onInvite: () => void;
}

function SeatActions({ count, onRelease, onSchedule, onExtraOpen, onInvite }: SeatActionsProps) {
  const isEmpty = count === 0;
  return (
    <div className="row wrap" style={{ gap: 8 }} role="group" aria-label="고른 좌석으로 할 일">
      <span className="t-sm muted">{isEmpty ? '좌석을 골라 주세요' : `${count}석 고름`}</span>
      <button className="btn btn-outline btn-sm" type="button" disabled={isEmpty} onClick={onRelease}>
        풀기
      </button>
      <button className="btn btn-outline btn-sm" type="button" disabled={isEmpty} onClick={onSchedule}>
        자동으로 풀 시각 바꾸기
      </button>
      <button className="btn btn-outline btn-sm" type="button" disabled={isEmpty || onExtraOpen === undefined} onClick={onExtraOpen}>
        추가 오픈으로 열기
      </button>
      <button className="btn btn-outline btn-sm" type="button" disabled={isEmpty} onClick={onInvite}>
        초대권 발행
      </button>
    </div>
  );
}
