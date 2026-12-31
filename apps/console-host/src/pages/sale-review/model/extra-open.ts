// SCR-048 추가 오픈 취소(ADR-0707): 보일 때와 서버 답의 안내.
import { failureOf } from '@/shared/api/ops-read';

/** 아직 열리지 않은 추가 오픈 시각. 없거나 지났으면 null */
export const upcomingExtraOpen = (extraOpenAt: string | null, nowMs: number): string | null => (extraOpenAt !== null && nowMs < Date.parse(extraOpenAt) ? extraOpenAt : null);

const MESSAGES: Readonly<Record<string, string>> = {
  'extra-open-not-reached': '취소를 적었지만 대기열에 아직 닿지 못했습니다. 이대로 두면 추가 오픈 시각까지 새 입장이 멈출 수 있습니다. 바로 다시 눌러 주세요.',
  'extra-open-closed': '이미 열렸거나 취소된 추가 오픈입니다. 지금 멈추려면 운영 명령의 입장 일시정지를 쓰세요.',
  'reauth-required': '다시 인증해야 합니다.',
};

export function extraOpenCancelProblem(e: unknown): { message: string; reload: boolean } {
  const { status, type = '' } = failureOf(e);
  const message = MESSAGES[type];
  if (message) return { message, reload: type === 'extra-open-closed' };
  if (status === 403) return { message: '추가 오픈 취소는 총괄 책임자만 할 수 있습니다.', reload: false };
  if (status === 404) return { message: '회차를 찾을 수 없습니다. 화면을 새로 고칩니다.', reload: true };
  return { message: '추가 오픈을 취소하지 못했습니다. 잠시 뒤 다시 시도해 주세요.', reload: false };
}
