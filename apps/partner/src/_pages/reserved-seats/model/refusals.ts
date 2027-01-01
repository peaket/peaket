// 유보·풀기·초대권의 거절된 까닭(openapi 문제 유형 이름). 답을 잃은 것도 여기서 말한다.
import { kstStamp } from '../../../shared/lib/kst.ts';
import { SeatsScheduledOnly } from './extra-open.ts';
import { isAnswerLost, isForbidden, isNotFound, isProblem, problemMessage, problemName } from '../../../shared/api/problem.ts';

const REFUSALS: Readonly<Record<string, string>> = {
  'reserved-seats-closed': '이미 시작했거나 취소된 회차라 좌석을 유보할 수 없습니다.',
  'reserved-seat-invited': '초대권이 나간 좌석이 들어 있습니다. 초대권을 먼저 거둔 뒤 다시 해 주세요.',
  'reserved-seat-state-conflict': '그사이 이미 풀린 좌석이 들어 있습니다. 새로 읽은 목록에서 다시 골라 주세요.',
  'reserved-seat-schedule-invalid': '자동으로 풀 시각은 지금보다 뒤이고 공연 시작보다 앞이어야 합니다.',
  'extra-open-not-on-sale': '판매 중인 회차만 추가 오픈을 정할 수 있습니다. 처음 오픈이 지났는지 확인해 주세요.',
  'extra-open-time-invalid': '지금부터 24시간 뒤보다 늦고 온라인 판매가 끝나기 전인 시각을 5분 단위로 골라 주세요.',
  'extra-open-exists': '이미 다른 시각에 예정된 추가 오픈이 있습니다. 먼저 취소한 뒤 다시 정해 주세요.',
  'extra-open-closed': '취소할 추가 오픈이 없거나 이미 열렸습니다.',
  'extra-open-not-reached': '적어 두었지만 대기열에 아직 닿지 못했습니다. 바로 다시 눌러 주세요.',
  'invitation-not-allowed': '초대권으로 쓸 수 없는 좌석이 들어 있습니다. 장비·무대와 다른 예매처 몫, 이미 초대권이 나간 좌석은 빼 주세요.',
  'invitation-limit-exceeded': '이 회차에 발행할 수 있는 초대권 수를 넘었습니다.',
  'invitation-not-reclaimable': '지금은 거둘 수 없습니다. 입장이 시작됐거나, 이미 들어갔거나, 표를 만드는 중입니다.',
  'seat-store-unavailable': '좌석 정보를 읽지 못했습니다. 판매 승인을 받은 회차인지 확인하고, 잠시 뒤 다시 시도해 주세요.',
};

export function reservedSeatRefusalOf(e: unknown): string {
  if (e instanceof SeatsScheduledOnly) return `좌석의 풀 시각은 바뀌었지만 추가 오픈은 정하지 못했습니다. ${reservedSeatRefusalOf(e.cause)} 그만두려면 좌석의 풀 시각을 지워 주세요.`;
  const name = problemName(e) ?? '';
  // 막힌 좌석의 이름은 서버만 안다
  if (name === 'seat-not-reservable') return `이미 팔렸거나 다른 사람이 잡고 있는 좌석이 있습니다${seatNamesOf(e)}. 한 좌석도 유보하지 않았습니다.`;
  if (name === 'restricted-view-not-marked') return `좌석맵에 '시야 제한'을 적지 않은 좌석이 있습니다${seatNamesOf(e)}. 좌석맵 에디터에서 표시해 승인을 받은 뒤 다시 해 주세요.`;
  if (name === 'open-too-close' || name === 'open-maintenance-window') return `${name === 'open-too-close' ? '다른 공연의 오픈과 5분 이상 떨어져야 합니다.' : '정비 시간에는 열 수 없습니다.'}${possibleTimeOf(e)}`;
  if (REFUSALS[name]) return REFUSALS[name];
  if (isAnswerLost(e)) return '답을 받지 못했습니다. 목록에서 처리됐는지 확인한 뒤 다시 해 주세요.';
  if (isNotFound(e)) return '회차를 찾을 수 없습니다.';
  if (isForbidden(e)) return '파트너 관리자만 할 수 있습니다.';
  return problemMessage(e, '처리하지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
}

const seatNamesOf = (e: unknown): string => (isProblem(e) && e.detail ? `(${e.detail})` : '');

/** 서버가 찾아 준 가장 이른 가능 시각 */
function possibleTimeOf(e: unknown): string {
  const at = isProblem(e) ? e.extensions?.suggestedOpenAt : undefined;
  return typeof at === 'string' ? ` 가장 이른 가능 시각은 ${kstStamp(at)}입니다.` : '';
}
