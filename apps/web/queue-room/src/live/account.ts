// 대기실 머리 계정 표시(SCR-007·008·018, ADR-0202·0481). 대기실은 React의 팬 세션 가게를 쓰지 않으므로 같은 계약
// GET /v1/identity/me(FanAccountSummary)를 페이지마다 한 번 작은 fetch 층으로 받는다(ADR-0207 결정 2).
// - 401이면 팬 토큰을 한 번 갱신하고 다시 보낸다(§4.1 '401').
// - 비로그인·서버 실패·꼴이 틀린 응답이면 null: 머리는 이름 없이 '계정'으로 두고 대기열 흐름을 막지 않는다.
import type { Net, Reply } from './net.ts';

export interface AccountDisplay {
  /** 표시 이름(닉네임, 가입을 마치기 전이면 '회원') */
  name: string;
  /** 아바타 글자(닉네임 첫 문자소) */
  initial: string;
}

export interface AccountDeps {
  net: Pick<Net, 'getFan'>;
  api: string;
  refresh(): Promise<'ok' | 'rejected' | 'unavailable'>;
}

const PENDING_NAME = '회원';

function firstGrapheme(s: string): string {
  const seg = new Intl.Segmenter('ko', { granularity: 'grapheme' }).segment(s)[Symbol.iterator]().next();
  return seg.done ? '' : seg.value.segment;
}

/** FanAccountSummary → 머리 표시 값. 꼴이 틀리면 null */
export function accountFromSummary(raw: unknown): AccountDisplay | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  if (!('nickname' in raw)) return null;
  const nickname = (raw as { nickname?: unknown }).nickname;
  if (nickname !== null && (typeof nickname !== 'string' || nickname.length > 64)) return null;
  const name = typeof nickname === 'string' && nickname.length > 0 ? nickname : PENDING_NAME;
  return { name, initial: firstGrapheme(name) };
}

export async function loadAccount(d: AccountDeps, signal?: AbortSignal): Promise<AccountDisplay | null> {
  const call = async (): Promise<Reply | null> => {
    try {
      return await d.net.getFan(`${d.api}/v1/identity/me`, signal);
    } catch {
      return null;
    }
  };
  let r = await call();
  if (r?.status === 401 && !signal?.aborted) {
    const refreshed = await d.refresh().catch(() => 'unavailable' as const);
    if (signal?.aborted) return null;
    if (refreshed === 'ok') r = await call();
  }
  return r?.status === 200 ? accountFromSummary(r.body) : null;
}
