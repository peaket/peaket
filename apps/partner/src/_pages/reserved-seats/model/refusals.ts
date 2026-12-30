// 유보·풀기·초대권의 거절된 까닭(openapi 문제 유형 이름). 답을 잃은 것도 여기서 말한다.
import { isAnswerLost, isForbidden, isNotFound, isProblem, problemMessage, problemName } from '../../../shared/api/problem.ts';

const REFUSALS: Readonly<Record<string, string>> = {
  'reserved-seats-closed': '이미 시작했거나 취소된 회차라 좌석을 유보할 수 없습니다.',
  'reserved-seat-invited': '초대권이 나간 좌석이 들어 있습니다. 초대권을 먼저 거둔 뒤 다시 해 주세요.',
  'reserved-seat-state-conflict': '그사이 이미 풀린 좌석이 들어 있습니다. 새로 읽은 목록에서 다시 골라 주세요.',
  'reserved-seat-schedule-invalid': '자동으로 풀 시각은 지금보다 뒤이고 공연 시작보다 앞이어야 합니다.',
  'invitation-not-allowed': '초대권으로 쓸 수 없는 좌석이 들어 있습니다. 장비·무대와 다른 예매처 몫, 이미 초대권이 나간 좌석은 빼 주세요.',
  'invitation-limit-exceeded': '이 회차에 발행할 수 있는 초대권 수를 넘었습니다.',
  'invitation-not-reclaimable': '지금은 거둘 수 없습니다. 입장이 시작됐거나, 이미 들어갔거나, 표를 만드는 중입니다.',
  'seat-store-unavailable': '좌석 정보를 읽지 못했습니다. 판매 승인을 받은 회차인지 확인하고, 잠시 뒤 다시 시도해 주세요.',
};

export function reservedSeatRefusalOf(e: unknown): string {
  const name = problemName(e) ?? '';
  // 막힌 좌석의 이름은 서버만 안다
  if (name === 'seat-not-reservable') return `이미 팔렸거나 다른 사람이 잡고 있는 좌석이 있습니다${seatNamesOf(e)}. 한 좌석도 유보하지 않았습니다.`;
  if (REFUSALS[name]) return REFUSALS[name];
  if (isAnswerLost(e)) return '답을 받지 못했습니다. 목록에서 처리됐는지 확인한 뒤 다시 해 주세요.';
  if (isNotFound(e)) return '회차를 찾을 수 없습니다.';
  if (isForbidden(e)) return '파트너 관리자만 할 수 있습니다.';
  return problemMessage(e, '처리하지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
}

const seatNamesOf = (e: unknown): string => (isProblem(e) && e.detail ? `(${e.detail})` : '');
