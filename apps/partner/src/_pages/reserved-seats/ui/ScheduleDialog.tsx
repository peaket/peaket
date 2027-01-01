'use client';
// 고른 유보석의 자동으로 풀 시각을 한꺼번에 바꾼다.
import { useState } from 'react';
import { scheduleReservedSeats } from '@/shared/api/partner-live';
import { kstInputToIso, kstInputValue, kstStamp } from '@/shared/lib/kst';
import { unmarkedViewText } from '../model/restricted-view';
import { ReleaseTimeField } from './ReleaseTimeField';
import type { SeatWorkProps } from './seat-work';
import { WorkDialog } from './WorkDialog';

export type ScheduleDialogProps = SeatWorkProps;

export function ScheduleDialog({ board, seats, work, onDone, onClose }: ScheduleDialogProps) {
  const [releaseAt, setReleaseAt] = useState(() => kstInputValue(seats[0]?.releaseAt));

  async function schedule(): Promise<string> {
    const at = releaseAt ? kstInputToIso(releaseAt) : null;
    await scheduleReservedSeats(board.eventId, { reservationIds: seats.map((s) => s.reservationId), releaseAt: at });
    return at === null ? `${seats.length}석을 직접 풀 때까지 유보합니다.` : `${seats.length}석을 ${kstStamp(at)}에 풉니다.`;
  }

  return (
    <WorkDialog title={`유보석 ${seats.length}석의 풀 시각`} submitLabel="저장" blockedText={releaseAt ? unmarkedViewText(seats) : null} work={work} onSubmit={() => work.run(schedule, onDone)} onClose={onClose}>
      <ReleaseTimeField id="rs-schedule-at" value={releaseAt} startsAt={board.startsAt} onChange={setReleaseAt} />
      <p className="t-sm muted">그 시각에 초대권이 나가 있는 좌석은 풀리지 않습니다.</p>
    </WorkDialog>
  );
}
