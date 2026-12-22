// 계정 잠금 풀기와 해제 링크 다시 받기의 실패 갈래와 글(d5 §6.1 '잠금 해제 화면'·'해제 링크 다시 받기 한도', auth-controls §3.3).
// 서버의 title·detail 원문은 보이지 않는다.
import { isProblem, problemName } from '@/shared/api/problem';
import { kstTime } from '@/shared/lib/kst';
import { lockBodyOf, lockTitleOf, type AccountLock } from '@/shared/lib/account-lock';

const BUSY_TEXT = '같은 계정의 다른 요청을 처리하고 있습니다. 잠시 뒤 다시 시도해 주세요';
const RETRY_TEXT = '서버가 응답하지 못했습니다. 잠시 뒤 다시 시도해 주세요';
const NETWORK_TEXT = '서버에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요';

/** 그 자리에서 다시 할 수 있는 실패의 글 */
function retryTextOf(e: unknown): string {
  if (e instanceof TypeError) return NETWORK_TEXT;
  if (isProblem(e) && e.status === 429) return BUSY_TEXT;
  if (isProblem(e) && e.status === 400) return '입력한 내용을 확인해 주세요';
  return RETRY_TEXT;
}

/* ---------- 잠금 풀기 ---------- */

/**
 * 본인 해제는 계정의 시간 잠금만 풀고, 실패를 되풀이한 출발지의 묶음 잠금은 시간이 끝날 때까지 남는다(auth-controls §3.2).
 * 묶음은 IP와 기기 식별값인데 파트너 화면은 기기 식별값을 보내지 않으므로, 다른 브라우저가 아니라 다른 인터넷 연결이어야 달라진다
 */
export const UNLOCKED_TEXT =
  '다시 로그인해 주세요. 로그인에 여러 번 실패한 곳과 같은 인터넷 연결(예: 사무실 와이파이)에서는 잠금 시간이 끝난 뒤에 로그인할 수 있습니다. 바로 로그인하려면 휴대폰 데이터처럼 다른 인터넷 연결을 쓰세요';

/** 더 이어 갈 수 없을 때의 화면 */
export interface UnlockEnd {
  icon: string;
  title: string;
  body: string;
}

export const NO_LINK_END: UnlockEnd = {
  icon: 'ic-mail',
  title: '해제 링크를 다시 열어 주세요',
  body: '화면을 새로 고쳤거나 링크의 일부가 빠졌습니다. 업무 이메일로 받은 해제 링크를 그대로 열어 주세요.',
};

const DEAD_LINK_END: UnlockEnd = { icon: 'ic-ban', title: '이 링크는 더 쓸 수 없습니다', body: '로그인 화면에서 [해제 링크 다시 받기]를 누르세요' };

const PROTECT: AccountLock = { lock: 'PROTECT', retryAfterSeconds: null };
/** 보호 잠금은 재초대로만 풀린다. 원인은 쓰지 않고, 새 링크를 받으라고 하지 않는다(auth-controls §3.2) */
const PROTECTED_END: UnlockEnd = { icon: 'ic-lock', title: lockTitleOf(PROTECT), body: lockBodyOf(PROTECT) };

export type UnlockFailure =
  | { kind: 'end'; end: UnlockEnd }
  /** 같은 링크로 다시 할 수 있다. isCodeWrong이면 코드 칸의 잘못이다 */
  | { kind: 'retry'; text: string; isCodeWrong: boolean };

export function unlockFailureOf(e: unknown): UnlockFailure {
  if (isProblem(e)) {
    if (e.status === 410) return { kind: 'end', end: DEAD_LINK_END };
    if (e.status === 423) return { kind: 'end', end: PROTECTED_END };
    if (e.status === 422 && problemName(e) === 'unlock-code-invalid') {
      const left = e.extensions?.remainingAttempts;
      // 0이면 서버가 링크를 이미 무효로 했다
      if (typeof left === 'number' && left <= 0) return { kind: 'end', end: DEAD_LINK_END };
      const more = typeof left === 'number' ? `. 이 링크로 ${left}번 더 시도할 수 있습니다` : '';
      return { kind: 'retry', text: `코드가 맞지 않습니다${more}`, isCodeWrong: true };
    }
  }
  return { kind: 'retry', text: retryTextOf(e), isCodeWrong: false };
}

/* ---------- 해제 링크 다시 받기 ---------- */

/** 계정이 있는지 알리지 않는다(ASVS v5.0.0-6.3.8, ADR-0519 결정 5) */
export const RESENT_TEXT = '잠긴 계정이면 업무 이메일로 새 링크를 보냈습니다. 앞에 받은 링크는 쓸 수 없습니다';

const MINUTE_MS = 60_000;

/** 한도가 풀리는 시각. 초가 남으면 분을 올린다(내리면 그 시각에 눌러도 다시 거절된다) */
function nextAtText(e: { retryAfter?: unknown }, now: number): string | null {
  const seconds = Number(e.retryAfter ?? Number.NaN);
  if (!Number.isFinite(seconds)) return null;
  return kstTime(new Date(Math.ceil((now + seconds * 1000) / MINUTE_MS) * MINUTE_MS));
}

export function resendFailureText(e: unknown, now: number): string {
  if (isProblem(e) && problemName(e) === 'unlock-link-resend-limit') {
    const at = nextAtText(e as { retryAfter?: unknown }, now);
    return `해제 링크는 1시간에 3번까지 다시 받을 수 있습니다. ${at ? `${at} 뒤에` : '잠시 뒤에'} 다시 시도하세요`;
  }
  return retryTextOf(e);
}
