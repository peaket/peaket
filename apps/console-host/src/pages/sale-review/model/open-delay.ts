// SCR-048 오픈 미루기(ADR-0706): 고를 수 있는 시각과 서버 답의 안내.
import { failureOf } from '@/shared/api/ops-read';
import { fromKstInput } from '@/shared/lib/kst-input';
import { kstDateTime } from '@/shared/lib/kst';

const MIN = 60_000;
/** 서버와 같은 값: 오픈 1분 전까지, 새 시각은 지금부터 10분 뒤, 5분 단위(core-svc domain/open-delay.ts) */
const CLOSE_MS = MIN;
const NOTICE_MS = 10 * MIN;
const STEP_MS = 5 * MIN;

export interface OpenDelayDraft {
  /** 한국 시각의 datetime-local 값 */
  openAt: string;
  reason: string;
  partnerConfirmation: string;
}

export const canDelayOpen = (openAt: string, nowMs: number): boolean => nowMs < Date.parse(openAt) - CLOSE_MS;

/** 보내기 전에 화면이 알려 줄 것. 다른 공연과의 간격과 선예매는 서버가 본다 */
export function openDelayIssues(d: OpenDelayDraft, openAt: string, nowMs: number): string[] {
  const iso = fromKstInput(d.openAt);
  const at = iso === null ? Number.NaN : Date.parse(iso);
  const issues: string[] = [];
  if (Number.isNaN(at)) issues.push('새 오픈 시각을 골라 주세요');
  else if (at <= Date.parse(openAt)) issues.push('지금 오픈보다 늦은 시각만 고를 수 있습니다');
  else if (at < nowMs + NOTICE_MS) issues.push('지금부터 10분 뒤보다 늦은 시각을 골라 주세요');
  else if (at % STEP_MS !== 0) issues.push('5분 단위로 골라 주세요');
  if (d.reason.trim() === '') issues.push('사유를 적어 주세요');
  if (d.partnerConfirmation.trim() === '') issues.push('파트너에게 확인한 내용을 적어 주세요');
  return issues;
}

export const openDelayBody = (d: OpenDelayDraft) => ({ openAt: fromKstInput(d.openAt) ?? '', reason: d.reason.trim(), partnerConfirmation: d.partnerConfirmation.trim() });

const suggestedOf = (e: unknown): string | undefined => {
  const at = (e as { extensions?: { suggestedOpenAt?: unknown } | null } | null)?.extensions?.suggestedOpenAt;
  return typeof at === 'string' ? at : undefined;
};

const MESSAGES: Readonly<Record<string, string>> = {
  'open-delay-not-reached': '새 시각을 적었지만 대기열에 아직 닿지 못했습니다. 이대로 두면 옛 시각에 열릴 수 있습니다. 같은 시각으로 바로 다시 눌러 주세요.',
  'open-delay-closed': '오픈이 1분 안으로 남았거나 이미 열렸습니다. 지금 멈추려면 운영 명령의 입장 일시정지를 쓰세요.',
  'open-delay-breaks-presale': '그 시각에는 선예매가 이미 끝나 있습니다. 더 이른 시각을 고르거나, 파트너가 판매 정책의 선예매 기간을 먼저 고쳐야 합니다.',
  'open-delay-not-on-sale': '판매 승인되어 팬에게 열린 회차만 미룰 수 있습니다.',
  'open-delay-time-invalid': '고를 수 없는 시각입니다. 지금 오픈보다 늦고, 온라인 판매가 끝나기 전의 5분 단위 시각인지 확인해 주세요.',
  'reauth-required': '다시 인증해야 합니다.',
};

export function openDelayProblem(e: unknown): { message: string; reload: boolean } {
  const { status, type = '' } = failureOf(e);
  if (type === 'open-too-close' || type === 'open-maintenance-window') {
    const why = type === 'open-too-close' ? '다른 공연의 오픈과 5분 안입니다.' : '정비 시간에는 열 수 없습니다.';
    const at = suggestedOf(e);
    return { message: at ? `${why} 가장 가까운 시각은 ${kstDateTime(at)}입니다.` : why, reload: false };
  }
  const message = MESSAGES[type];
  if (message) return { message, reload: type === 'open-delay-closed' || type === 'open-delay-not-on-sale' };
  if (status === 403) return { message: '오픈 미루기는 총괄 책임자만 할 수 있습니다.', reload: false };
  if (status === 404) return { message: '회차를 찾을 수 없습니다. 화면을 새로 고칩니다.', reload: true };
  return { message: '오픈을 미루지 못했습니다. 잠시 뒤 다시 시도해 주세요.', reload: false };
}
