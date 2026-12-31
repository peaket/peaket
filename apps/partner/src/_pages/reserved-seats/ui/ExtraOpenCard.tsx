'use client';
// 이 회차의 추가 오픈: 예정된 시각과 그때 풀릴 좌석 수, 취소, 취소한 뒤 남은 풀 시각 지우기(ADR-0707).
import { useState } from 'react';
import type { ExtraOpen, ReservedSeatBoard } from '@peaket/api-client/model';
import { cancelExtraOpen, scheduleReservedSeats } from '@/shared/api/partner-live';
import { kstStamp } from '@/shared/lib/kst';
import { justCancelledOf, scheduleSeats, seatsOpeningAt, upcomingOf } from '../model/extra-open';
import type { ReservedSeatWork } from '../model/use-reserved-seat-work';
import { WorkDialog } from './WorkDialog';

export interface ExtraOpenCardProps {
  board: ReservedSeatBoard;
  extraOpens: readonly ExtraOpen[];
  isAdmin: boolean;
  work: ReservedSeatWork;
}

export function ExtraOpenCard({ board, extraOpens, isAdmin, work }: ExtraOpenCardProps) {
  const upcoming = upcomingOf(extraOpens, Date.now());
  const cancelled = justCancelledOf(extraOpens, Date.now());
  return (
    <section className="card col gap-4 p-4 md:p-6" aria-labelledby="rs-extra-h">
      <h3 className="t-md fw-b" id="rs-extra-h">
        추가 오픈
      </h3>
      {upcoming ? <Upcoming board={board} extraOpen={upcoming} isAdmin={isAdmin} work={work} /> : null}
      {cancelled ? <Cancelled board={board} extraOpen={cancelled} isAdmin={isAdmin} work={work} /> : null}
      {upcoming ? null : <p className="t-sm muted">빼 둔 좌석을 정한 시각에 한꺼번에 열 수 있습니다. 아래 목록에서 좌석을 고른 뒤 [추가 오픈으로 열기]를 누르세요.</p>}
    </section>
  );
}

interface UpcomingProps {
  board: ReservedSeatBoard;
  extraOpen: ExtraOpen;
  isAdmin: boolean;
  work: ReservedSeatWork;
}

function Upcoming({ board, extraOpen, isAdmin, work }: UpcomingProps) {
  const [isAsking, setIsAsking] = useState(false);
  const count = seatsOpeningAt(board.items, extraOpen.opensAt).length;
  async function cancel(): Promise<string> {
    await cancelExtraOpen(board.eventId);
    return `${kstStamp(extraOpen.opensAt)} 추가 오픈을 취소했습니다.`;
  }
  return (
    <>
      <p>
        <strong>{kstStamp(extraOpen.opensAt)}</strong>에 {count.toLocaleString('ko-KR')}석을 엽니다. {kstStamp(extraOpen.admissionHoldFrom)}부터 새 입장을 멈춥니다.
      </p>
      {count === 0 ? (
        <div className="banner banner-warning" role="note">
          <div className="banner-body">이 시각에 풀릴 좌석이 없습니다. 목록에서 좌석을 골라 추가 오픈에 더하거나, 추가 오픈을 취소해 주세요.</div>
        </div>
      ) : null}
      {isAdmin ? (
        <button
          className="btn btn-outline btn-sm"
          style={{ alignSelf: 'flex-start' }}
          type="button"
          aria-haspopup="dialog"
          onClick={() => {
            work.clear();
            setIsAsking(true);
          }}
        >
          추가 오픈 취소
        </button>
      ) : null}
      {isAsking ? (
        <WorkDialog title="추가 오픈을 취소합니다" submitLabel="추가 오픈 취소하기" blockedText={null} work={work} onSubmit={() => work.run(cancel, () => setIsAsking(false))} onClose={() => setIsAsking(false)}>
          <p className="t-sm">공연 상세에서 시각이 사라지고, 아직 보내지 않은 알림은 보내지 않습니다. 이미 받은 사람에게 취소를 따로 알리지는 않습니다.</p>
          {count === 0 ? null : <p className="t-sm">좌석 {count}석은 취소한 뒤에도 그 시각에 저절로 풀립니다. 취소한 다음 풀 시각을 지워 주세요.</p>}
        </WorkDialog>
      ) : null}
    </>
  );
}

type CancelledProps = UpcomingProps;

function Cancelled({ board, extraOpen, isAdmin, work }: CancelledProps) {
  const left = seatsOpeningAt(board.items, extraOpen.opensAt);
  async function clear(): Promise<string> {
    await scheduleSeats(left, null, (reservationIds, releaseAt) => scheduleReservedSeats(board.eventId, { reservationIds, releaseAt }));
    return `${left.length}석의 풀 시각을 지웠습니다. 직접 풀 때까지 유보합니다.`;
  }
  return (
    <>
      {extraOpen.cancelledBy === 'PEAKET' ? (
        <p className="t-sm">
          PEAKET이 {kstStamp(extraOpen.opensAt)} 추가 오픈을 취소했습니다.{extraOpen.cancelReason ? ` 사유: ${extraOpen.cancelReason}` : ''}
        </p>
      ) : null}
      {left.length === 0 ? null : (
        <div className="banner banner-warning" role="note">
          <div className="banner-body col" style={{ gap: 8 }}>
            <span>
              취소한 추가 오픈의 좌석 {left.length}석이 {kstStamp(extraOpen.opensAt)}에 알리지 않은 채 풀립니다.
            </span>
            {isAdmin ? (
              <button className="btn btn-outline btn-sm" style={{ alignSelf: 'flex-start' }} type="button" disabled={work.isSending} onClick={() => work.run(clear, () => undefined)}>
                좌석의 풀 시각 지우기
              </button>
            ) : null}
          </div>
        </div>
      )}
      {work.error ? (
        <p className="t-sm tx-danger" role="alert">
          {work.error}
        </p>
      ) : null}
    </>
  );
}
