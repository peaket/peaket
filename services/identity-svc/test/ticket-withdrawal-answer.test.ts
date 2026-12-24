// ticket-svc 탈퇴 참여자 답의 해석(F-05-11, docs/features/identity.md §8 '참여자 호출'): 모르는 답을 '끝남'으로 접지 않는다.
import { describe, expect, test } from 'vitest';
import { toTicketWithdrawalAnswer } from '../src/modules/session/adapters/grpc-withdrawal-participants.js';
import { WithdrawalParticipantUnavailable } from '../src/modules/session/domain/withdrawal.js';

const DONE = 'WITHDRAWAL_PARTICIPANT_STATE_DONE';
const PENDING = 'WITHDRAWAL_PARTICIPANT_STATE_PENDING';
const TRANSFER = 'WITHDRAWAL_PENDING_REASON_TICKET_TRANSFER_PENDING';

describe('ticket-svc 탈퇴 참여자의 답', () => {
  test('I-T84 ③ 끝남·미룸과 이유를 옮기고, 이유가 붙은 끝남은 미룸으로 본다', () => {
    expect(toTicketWithdrawalAnswer({ state: DONE, reasons: [] })).toEqual({ state: 'DONE' });
    expect(toTicketWithdrawalAnswer({ state: PENDING, reasons: [TRANSFER, TRANSFER] })).toEqual({ state: 'PENDING', reasons: ['TICKET_TRANSFER_PENDING'] });
    expect(toTicketWithdrawalAnswer({ state: DONE, reasons: [TRANSFER] })).toEqual({ state: 'PENDING', reasons: ['TICKET_TRANSFER_PENDING'] });
  });

  test('I-T84 ③ 상태가 없거나 모르는 상태·이유면 답하지 않은 것으로 본다(계정을 지우지 않는다)', () => {
    for (const bad of [{}, { state: 'WITHDRAWAL_PARTICIPANT_STATE_UNSPECIFIED' }, { state: 'X' }, { state: PENDING, reasons: ['X'] }, { state: DONE, reasons: ['X'] }]) {
      expect(() => toTicketWithdrawalAnswer(bad), JSON.stringify(bad)).toThrow(WithdrawalParticipantUnavailable);
    }
  });
});
