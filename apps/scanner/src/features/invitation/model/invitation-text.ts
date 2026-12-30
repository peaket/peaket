// 초대권 목록의 찾기와 상태 이름
import type { ScannerInvitation } from '../../../shared/api/client.ts';

const searchable = (text: string): string => text.replace(/\s+/g, '').toLowerCase();

/** 가린 이름, 전화번호 뒤 네 자리, 좌석 가운데 하나라도 맞으면 찾은 것이다 */
export function foundInvitations(items: readonly ScannerInvitation[], words: string): readonly ScannerInvitation[] {
  const needle = searchable(words);
  if (needle === '') return items;
  return items.filter((i) => [i.recipientMasked, i.recipientPhoneLast4 ?? '', i.seatLabel].some((text) => searchable(text).includes(needle)));
}

export function invitationStatusOf({ ready, printedAt }: Pick<ScannerInvitation, 'ready' | 'printedAt'>): { label: string; tone: 'primary' | 'warning' | 'success' } {
  if (!ready) return { label: '표 만드는 중', tone: 'primary' };
  return printedAt === undefined ? { label: '표 주기 전', tone: 'warning' } : { label: '표를 줌', tone: 'success' };
}
