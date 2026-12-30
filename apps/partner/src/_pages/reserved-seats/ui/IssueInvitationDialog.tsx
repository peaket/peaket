'use client';
// 고른 유보석으로 초대권을 발행한다. 좌석마다 표가 하나씩 생기고, 손님은 공연 당일 매표소에서 받는다.
import { useState } from 'react';
import { Field, fieldControlProps } from '@peaket/ds/Field';
import { issueInvitations } from '@/shared/api/partner-live';
import { isInvitable } from '../model/reasons';
import type { SeatWorkProps } from './seat-work';
import { WorkDialog } from './WorkDialog';

/** 한 번에 발행할 수 있는 수(openapi createPartnerEventInvitations maxItems) */
const INVITATIONS_MAX = 20;
const NAME_HINT = '매표소에서 이 이름을 물어보고 표를 드립니다. 받는 사람에게 이름을 맡겨도 되는지 먼저 확인해 주세요.';
const PHONE_HINT = '이름이 같은 손님을 가릴 때 씁니다.';

export type IssueInvitationDialogProps = SeatWorkProps;

export function IssueInvitationDialog({ board, seats, work, onDone, onClose }: IssueInvitationDialogProps) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const left = Math.max(0, board.invitationLimit - board.invitationCount);
  const unusable = seats.filter((s) => !isInvitable(s)).length;

  function blockedText(): string | null {
    if (unusable > 0) return `초대권으로 쓸 수 없는 좌석 ${unusable}석이 들어 있습니다. 장비·무대, 다른 예매처 몫, 이미 발행한 좌석은 빼 주세요.`;
    if (seats.length > INVITATIONS_MAX) return `한 번에 ${INVITATIONS_MAX}장까지 발행할 수 있습니다.`;
    if (seats.length > left) return `이 회차에 더 발행할 수 있는 초대권은 ${left}장입니다.`;
    if (name.trim() === '') return '받는 사람의 이름을 적어 주세요.';
    if (phone !== '' && phone.length !== 4) return '전화번호 뒤 네 자리를 모두 적거나 비워 주세요.';
    return null;
  }

  async function issue(): Promise<string> {
    const count = await issueInvitations(board.eventId, { reservationIds: seats.map((s) => s.reservationId), recipientName: name.trim(), ...(phone ? { recipientPhoneLast4: phone } : {}) });
    return `초대권 ${count}장을 발행했습니다. 손님은 공연 당일 매표소에서 이름을 말하고 종이 표를 받습니다.`;
  }

  return (
    <WorkDialog title={`초대권 ${seats.length}장 발행`} submitLabel="발행하기" blockedText={blockedText()} work={work} onSubmit={() => work.run(issue, onDone)} onClose={onClose}>
      <p className="t-sm">돈을 받지 않는 0원 표입니다. 양도와 환불을 할 수 없고, 입장이 시작되기 전까지 거둘 수 있습니다.</p>
      <ul className="t-sm" aria-label="초대권을 발행할 좌석">
        {seats.slice(0, INVITATIONS_MAX).map((s) => (
          <li key={s.reservationId}>{s.seatLabel}</li>
        ))}
      </ul>
      <Field id="rs-guest" label="받는 사람 이름" requiredMark hint={NAME_HINT}>
        <input className="input" autoComplete="off" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} {...fieldControlProps({ id: 'rs-guest', hint: NAME_HINT })} />
      </Field>
      <Field id="rs-guest-phone" label="전화번호 뒤 네 자리" optional hint={PHONE_HINT}>
        <input className="input" autoComplete="off" inputMode="numeric" maxLength={4} value={phone} onChange={(e) => setPhone(e.target.value.replace(/\D/g, ''))} {...fieldControlProps({ id: 'rs-guest-phone', hint: PHONE_HINT })} />
      </Field>
    </WorkDialog>
  );
}
