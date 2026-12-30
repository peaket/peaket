'use client';
// [좌석 유보하기] 창: 구역의 빈 좌석과 사유를 고른다. 유보한 뒤의 일반 판매 비율을 먼저 보인다.
import { useState } from 'react';
import { Field, fieldControlProps } from '@peaket/ds/Field';
import { Select } from '@peaket/ds/Select';
import type { CreatePartnerEventReservedSeatsBodyReason, ReservableSeat, ReservedSeatBoard } from '@peaket/api-client/model';
import { reserveSeats } from '@/shared/api/partner-live';
import { kstInputToIso } from '@/shared/lib/kst';
import { reasonHintOf, RESERVE_REASONS } from '../model/reasons';
import { ratiosAfter } from '../model/sale-ratio';
import type { ReservedSeatWork } from '../model/use-reserved-seat-work';
import { ReleaseTimeField } from './ReleaseTimeField';
import { SeatPicker } from './SeatPicker';
import { TierRatios } from './TierRatios';
import { WorkDialog } from './WorkDialog';

/** 한 번에 유보할 수 있는 좌석 수(openapi createPartnerEventReservedSeats maxItems) */
const SEATS_MAX = 200;
const NOTE_HINT = '이름이나 연락처를 적지 마세요.';
const REASON_OPTIONS = RESERVE_REASONS.map(({ value, label }) => ({ value, label }));

export interface ReserveSeatsDialogProps {
  board: ReservedSeatBoard;
  work: ReservedSeatWork;
  onDone: () => void;
  onClose: () => void;
}

function blockedTextOf(count: number): string | null {
  if (count === 0) return '유보할 좌석을 골라 주세요.';
  if (count > SEATS_MAX) return `한 번에 ${SEATS_MAX}석까지 유보할 수 있습니다. ${count - SEATS_MAX}석을 빼 주세요.`;
  return null;
}

export function ReserveSeatsDialog({ board, work, onDone, onClose }: ReserveSeatsDialogProps) {
  const [picked, setPicked] = useState<readonly ReservableSeat[]>([]);
  const [reason, setReason] = useState<CreatePartnerEventReservedSeatsBodyReason>('PROMOTER');
  const [note, setNote] = useState('');
  const [releaseAt, setReleaseAt] = useState('');

  async function reserve(): Promise<string> {
    const count = await reserveSeats(board.eventId, {
      seatIds: picked.map((s) => s.seatId),
      reason,
      ...(note.trim() ? { note: note.trim() } : {}),
      ...(releaseAt ? { releaseAt: kstInputToIso(releaseAt) } : {}),
    });
    return `${count}석을 유보했습니다. 팬 화면에는 살 수 없는 좌석으로 보입니다.`;
  }

  return (
    <WorkDialog title="좌석 유보하기" submitLabel={picked.length === 0 ? '유보하기' : `${picked.length}석 유보하기`} blockedText={blockedTextOf(picked.length)} work={work} maxWidth={640} onSubmit={() => work.run(reserve, onDone)} onClose={onClose}>
      <SeatPicker eventId={board.eventId} sections={board.sections} picked={picked} onChange={setPicked} />
      <Select id="rs-reason" label="사유" requiredMark hint={reasonHintOf(reason)} value={reason} options={REASON_OPTIONS} onChange={(e) => setReason(e.target.value as CreatePartnerEventReservedSeatsBodyReason)} />
      <Field id="rs-note" label="메모" optional hint={NOTE_HINT}>
        <input className="input" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} {...fieldControlProps({ id: 'rs-note', hint: NOTE_HINT })} />
      </Field>
      <ReleaseTimeField id="rs-release-at" value={releaseAt} startsAt={board.startsAt} onChange={setReleaseAt} />
      {picked.length === 0 ? null : (
        <div className="col" style={{ gap: 6 }}>
          <span className="t-sm fw-b">유보한 뒤의 일반 판매 좌석</span>
          <TierRatios tiers={ratiosAfter(board.tiers, picked)} />
        </div>
      )}
    </WorkDialog>
  );
}
