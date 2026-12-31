// 돌려주기 재인증에서 돌아온 뒤 하던 일을 마친다: 토큰을 받고 돌려주기를 보낸다. 돌아온 때만 쓰므로 WalletLive가 늦게 가져온다(docs/frontend.md §5.8 첫 JS).
import { pickupReauthToken } from '../../../shared/lib/reauth-return.ts';
import { reauthFailureText } from '../../../shared/lib/reauth-failure.ts';
import { returnTicket, type Net } from './transfer-actions.ts';
import { returnFailureOf } from './transfer-rules.ts';

export interface ReturnOutcome {
  readonly returned: boolean;
  readonly text: string;
}

/** 떠나기 전에 남긴 값(return-action.tsx). 모양이 다르면 null */
function pendingOf(raw: string): { ticketId: string; eventId: string; key: string } | null {
  try {
    const p = JSON.parse(raw) as { ticketId?: unknown; eventId?: unknown; key?: unknown } | null;
    if (typeof p?.ticketId === 'string' && typeof p.eventId === 'string' && typeof p.key === 'string') return { ticketId: p.ticketId, eventId: p.eventId, key: p.key };
  } catch {
    // 우리가 남긴 값이 아니다
  }
  return null;
}

/** 이어 갈 일이 없으면 null */
export async function finishReturn(raw: string, net: Net, pickup: typeof pickupReauthToken = pickupReauthToken): Promise<ReturnOutcome | null> {
  const pending = pendingOf(raw);
  if (!pending) return null;
  if (net.origin === '') return { returned: false, text: '지금은 돌려줄 수 없습니다. 잠시 뒤 다시 시도해 주세요' };
  const reauth = await pickup();
  if (reauth.kind !== 'token') return { returned: false, text: `다시 로그인하지 못했습니다: ${reauthFailureText(reauth.reason)}` };
  const out = await returnTicket({ ticketId: pending.ticketId, eventId: pending.eventId, reauthToken: reauth.token, idempotencyKey: pending.key, ...net });
  return out.kind === 'ok' ? { returned: true, text: '결제한 분에게 돌려주었습니다' } : { returned: false, text: returnFailureOf(out).text };
}
