'use client';
// 고른 유보석을 정한 시각에 한꺼번에 연다(추가 오픈). 이미 예정이 있으면 그 시각에 좌석만 더한다.
import { useState } from 'react';
import { Field, fieldControlProps } from '@peaket/ds/Field';
import type { ExtraOpen } from '@peaket/api-client/model';
import { registerExtraOpen, scheduleReservedSeats } from '@/shared/api/partner-live';
import { kstInputToIso, kstInputValue, kstStamp } from '@/shared/lib/kst';
import { extraOpenTimeIssue, openSeatsAt, scheduleSeats } from '../model/extra-open';
import { unmarkedViewText } from '../model/restricted-view';
import type { SeatWorkProps } from './seat-work';
import { WorkDialog } from './WorkDialog';

export interface ExtraOpenDialogProps extends SeatWorkProps {
  /** 이미 예정된 추가 오픈 */
  upcoming: ExtraOpen | undefined;
}

const HINT = '지금부터 24시간 뒤보다 늦은 시각을 5분 단위로 고릅니다. 다른 공연의 오픈과 5분 이상 떨어져야 합니다.';

export function ExtraOpenDialog({ board, seats, work, upcoming, onDone, onClose }: ExtraOpenDialogProps) {
  const [typed, setTyped] = useState('');
  const opensAt = upcoming?.opensAt ?? (typed ? kstInputToIso(typed) : '');
  const invited = seats.filter((s) => s.invited).length;

  const writeSeats = (reservationIds: string[], releaseAt: string | null) => scheduleReservedSeats(board.eventId, { reservationIds, releaseAt });
  async function submit(): Promise<string> {
    if (upcoming) {
      await scheduleSeats(seats, opensAt, writeSeats);
      return `${seats.length}석을 ${kstStamp(opensAt)} 추가 오픈에 더했습니다.`;
    }
    await openSeatsAt(seats, opensAt, { scheduleSeats: writeSeats, register: (at) => registerExtraOpen(board.eventId, at) });
    return `${kstStamp(opensAt)}에 ${seats.length}석을 엽니다. 공연 상세에 이 시각을 알리고, 취소표 알림을 신청한 사람에게 알림을 보냅니다.`;
  }
  const clearSeats = async () => {
    await scheduleSeats(seats, null, writeSeats);
    return `${seats.length}석의 풀 시각을 지웠습니다. 직접 풀 때까지 유보합니다.`;
  };

  return (
    <WorkDialog
      title={upcoming ? `유보석 ${seats.length}석을 추가 오픈에 더합니다` : `유보석 ${seats.length}석을 추가 오픈으로 엽니다`}
      submitLabel={upcoming ? '더하기' : '추가 오픈 정하기'}
      blockedText={invited > 0 ? `초대권이 나간 좌석 ${invited}석은 풀리지 않습니다. 빼거나 초대권을 먼저 거둬 주세요.` : (unmarkedViewText(seats) ?? (upcoming ? null : extraOpenTimeIssue(Date.parse(opensAt), Date.now(), board.onlineSaleEndsAt)))}
      work={work}
      onSubmit={() => work.run(submit, onDone)}
      onClose={onClose}
    >
      {upcoming ? (
        <p className="t-sm">{kstStamp(upcoming.opensAt)}에 이미 정한 좌석과 함께 풀립니다.</p>
      ) : (
        <Field id="rs-extra-at" label="여는 시각(KST)" hint={HINT}>
          <input className="input" type="datetime-local" step={300} value={typed} max={kstInputValue(board.onlineSaleEndsAt)} onChange={(e) => setTyped(e.target.value)} {...fieldControlProps({ id: 'rs-extra-at', hint: HINT })} />
        </Field>
      )}
      <p className="t-sm muted">여는 시각 45분 전부터 그 시각까지 새로 들어오는 사람을 멈춥니다. 그동안 남은 좌석도 새 사람에게 팔리지 않습니다. 기다리던 사람은 대기열 순서대로 함께 들어갑니다.</p>
      {work.isHalfDone ? (
        <button className="btn btn-outline btn-sm" style={{ alignSelf: 'flex-start' }} type="button" disabled={work.isSending} onClick={() => work.run(clearSeats, onDone)}>
          좌석의 풀 시각 지우기
        </button>
      ) : null}
    </WorkDialog>
  );
}
