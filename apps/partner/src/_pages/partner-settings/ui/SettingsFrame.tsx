// 설정 네 페이지의 본문 틀(SCR-020). 설정 메뉴는 바깥 파트너 셸(PartnerShell)의 왼쪽 내비·메뉴 서랍이 맡는다.
// 안쪽에 별도 메뉴 카드·탭을 다시 그리면 같은 메뉴가 두 번 보이므로 본문만 감싼다.
import type { ReactNode } from 'react';

export type SettingsKey = 'account' | 'seller' | 'payout' | 'team';

/** 미리보기 검색 값(theme·role)을 남긴 주소 */
export function withKeep(href: string, keep: Record<string, string | undefined>, extra?: Record<string, string>): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(keep)) if (v !== undefined) params.set(k, v);
  for (const [k, v] of Object.entries(extra ?? {})) params.set(k, v);
  const q = params.toString();
  return q ? `${href}?${q}` : href;
}

export interface SettingsFrameProps {
  current: SettingsKey;
  isMember: boolean;
  keep: Record<string, string | undefined>;
  children: ReactNode;
}

export function SettingsFrame({ children }: SettingsFrameProps) {
  return (
    <div className="col gap-5 max-lg:gap-4" style={{ minWidth: 0 }}>
      {children}
    </div>
  );
}
