// SCR-024의 저장·명단 요청이 실패한 까닭을 사람 말로 바꾼다. 상태 코드와 오류 이름은 openapi putPartnerSalePolicy·판매 자격 명단 세 경로의 것이다.
import type { SalePolicyRule } from '@peaket/validation/sale-policy';
import { isAnswerLost, isPartnerAdminRequired, isPreconditionFailed, isProblem, problemName } from '@/shared/api/problem';
import { ruleIssueText } from './rule-check';

const SUSPENDED_TEXT = '판매가 중지된 공연이라 바꿀 수 없습니다';
/** 답을 받지 못했다. 서버가 이미 받아들였을 수도 있어 실패라고 단정하지 않는다 */
export const isUnanswered = (e: unknown) => !isProblem(e);

/** 그 사이 명단이 잠겼다. 화면의 잠금 시각이 낡은 것이라 목록을 다시 읽어야 한다 */
export const isListLocked = (e: unknown): boolean => problemName(e) === 'sale-eligibility-list-locked';

export const isSuspended = (e: unknown): boolean => problemName(e) === 'production-suspended';

export interface SaveFailure {
  /** 다른 곳에서 먼저 바뀌었다. 다시 읽어야 저장할 수 있다 */
  isConflict: boolean;
  lines: string[];
}

interface ServerIssue {
  rule: number;
  path: string;
  code: string;
}

function serverIssuesOf(e: unknown): ServerIssue[] {
  const errors = isProblem(e) ? e.extensions?.errors : undefined;
  if (!Array.isArray(errors)) return [];
  return errors.filter((x): x is ServerIssue => typeof x?.rule === 'number' && typeof x.path === 'string' && typeof x.code === 'string');
}

/** sent는 보낸 규칙들이다. 저장하는 사이 목록이 바뀌어도 어느 규칙인지 맞게 가리킨다. wasLost는 앞서 보낸 저장의 답을 잃은 적이 있는가다 */
export function saveFailureOf(e: unknown, sent: readonly SalePolicyRule[], wasLost = false): SaveFailure {
  if (isPreconditionFailed(e)) {
    const why = wasLost ? '앞서 보낸 저장이 들어갔거나 다른 곳에서 판매 정책이 먼저 바뀌었습니다.' : '다른 곳에서 판매 정책이 먼저 바뀌어 저장하지 못했습니다.';
    return { isConflict: true, lines: [`${why} 다시 불러오면 저장하지 않은 규칙은 사라집니다.`] };
  }
  const linesOf = (): string[] => {
    if (isSuspended(e)) return [SUSPENDED_TEXT];
    if (isPartnerAdminRequired(e)) return ['판매 승인을 받은 공연의 판매 정책은 파트너 관리자만 바꿀 수 있습니다'];
    if (isAnswerLost(e)) return ['답을 받지 못했습니다. 이미 저장됐을 수 있습니다. 규칙은 그대로 있으니 잠시 뒤 다시 저장해 주세요'];
    if (isProblem(e) && e.status === 422) {
      const issues = serverIssuesOf(e);
      return issues.length > 0 ? issues.map((x) => ruleIssueText(x, sent)) : ['서버가 받아들이지 않은 규칙이 있습니다. 규칙을 확인해 주세요'];
    }
    return ['저장하지 못했습니다. 잠시 뒤 다시 저장해 주세요'];
  };
  return { isConflict: false, lines: linesOf() };
}

/** Retry-After(초)를 분으로. 없거나 날짜 꼴이면 '잠시' */
function waitTextOf(e: unknown): string {
  const seconds = Number((e as { retryAfter?: unknown }).retryAfter ?? Number.NaN);
  return seconds >= 60 ? `${Math.ceil(seconds / 60)}분` : '잠시';
}

export function uploadFailureText(e: unknown): string {
  if (isUnanswered(e)) return '서버에 연결하지 못해 올라갔는지 확인하지 못했습니다. 목록에 없으면 다시 올려 주세요';
  if (isPartnerAdminRequired(e)) return '명단은 파트너 관리자만 올릴 수 있습니다';
  switch (problemName(e)) {
    case 'production-suspended':
      return SUSPENDED_TEXT;
    case 'sale-eligibility-list-locked':
      return '그 사이 명단이 잠겨 바꿀 수 없습니다';
    case 'sale-eligibility-list-limit':
      return '명단은 공연마다 10개까지 올릴 수 있습니다. 쓰지 않는 명단을 지운 뒤 다시 올려 주세요';
    default:
      break;
  }
  switch ((e as { status: number }).status) {
    case 413:
      return '명단 파일은 8MB까지 올릴 수 있습니다';
    case 422:
      return '명단 파일을 읽을 수 없습니다. 한 줄에 회원 코드 하나씩 적은 CSV나 텍스트 파일인지 확인해 주세요';
    case 429:
      return `명단을 너무 자주 올렸습니다. ${waitTextOf(e)} 뒤에 다시 올려 주세요`;
    case 503:
      return '회원 코드를 지금 확인할 수 없습니다. 잠시 뒤 다시 올려 주세요';
    default:
      return '명단을 올리지 못했습니다. 잠시 뒤 다시 올려 주세요';
  }
}

export function removeFailureText(e: unknown): string {
  if (isUnanswered(e)) return '서버에 연결하지 못해 지웠는지 확인하지 못했습니다. 잠시 뒤 다시 눌러 주세요';
  if (isSuspended(e)) return SUSPENDED_TEXT;
  if (isPartnerAdminRequired(e)) return '명단은 파트너 관리자만 지울 수 있습니다';
  if (isListLocked(e)) return '그 사이 명단이 잠겨 지울 수 없습니다';
  return '명단을 지우지 못했습니다. 잠시 뒤 다시 눌러 주세요';
}
