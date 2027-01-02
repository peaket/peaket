// SCR-017 계정 설정의 로그인 수단·예매 제한 요약. 서버 값(GET /v1/identity/providers, /v1/booking-restrictions/me)을 화면 값으로 바꾼다. 순수 함수만 둔다.
import { kstParts } from '../../../shared/lib/kst.ts';
import type { RestrictionState } from '../../../entities/booking-restriction/model.ts';

const KNOWN = ['kakao', 'naver', 'google'] as const;
export type LinkedProviders = readonly (typeof KNOWN)[number][];

/** 연결된 순서를 지키고 이 화면이 모르는 제공자는 뺀다. 하나도 없으면 null */
export function linkedProvidersOf(providers: readonly { provider?: unknown }[]): LinkedProviders | null {
  const linked = providers.flatMap(({ provider }) => KNOWN.filter((known) => known === String(provider).toLowerCase()));
  return linked.length > 0 ? linked : null;
}

export interface RestrictionSummary {
  /** 소명 기한 '10/27'. 기한을 모르거나 지났으면 없다 */
  appealDueText?: string;
  /** 제한이 끝나는 날. 정해지지 않았으면 없다 */
  endsText?: string;
  /** 소명 화면. 기한이 지났으면 없다 */
  appealHref?: string;
}

const dayText = (ms: number): string => {
  const { m, d } = kstParts(ms);
  return `${m}/${d}`;
};

/** 지금 걸린 제한만 보인다. 없으면 null, 아직 받지 못했으면 undefined */
export function restrictionSummaryOf(state: RestrictionState, nowMs: number, appealHref: (restrictionId: string) => string): RestrictionSummary | null | undefined {
  if (state.status === 'idle' || state.status === 'loading') return undefined;
  if (state.status === 'none' || (state.endsAtMs !== undefined && state.endsAtMs <= nowMs)) return null;
  const isAppealOpen = state.appealDueAtMs === undefined || state.appealDueAtMs > nowMs;
  return {
    ...(state.endsAtMs === undefined ? {} : { endsText: dayText(state.endsAtMs) }),
    ...(isAppealOpen && state.appealDueAtMs !== undefined ? { appealDueText: dayText(state.appealDueAtMs) } : {}),
    ...(isAppealOpen && state.restrictionId ? { appealHref: appealHref(state.restrictionId) } : {}),
  };
}
