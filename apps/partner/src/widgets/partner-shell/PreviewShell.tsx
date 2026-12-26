'use client';
// 시안(?state=)의 파트너 셸: 고정 값을 그리고 서버를 부르지 않는다. ShellFrame이 ?state=가 있을 때만 늦게 싣는다
import { usePathname, useSearchParams } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { PartnerShell } from '@peaket/ds/PartnerShell';
import { notifications, urgentNotice } from '@/entities/notification';
import { stellaOrg } from '@/entities/partner-org';
import { me } from '@/entities/partner-user';
import { readParam, resolveRole } from '@/shared/lib/preview';
import { renderNextLink } from '@/shared/ui/link';
import { HREFS, navKey, screenName } from './nav';

export function PreviewShell({ state, children }: { state: string; children: ReactNode }) {
  // 겹침 상태가 바뀌면 셸을 새로 그려 처음 열린 모양을 맞춘다
  const overlay = ['유휴 만료 2분 전 경고', '유휴 만료', '메뉴 열림', '긴급 공지 팝업'].includes(state) ? state : null;
  return (
    <PreviewOverlayShell key={overlay} overlay={overlay}>
      {children}
    </PreviewOverlayShell>
  );
}

/** 겹침 상태 하나가 처음부터 열린 시안 셸 */
function PreviewOverlayShell({ overlay, children }: { overlay: string | null; children: ReactNode }) {
  const sp = useSearchParams() ?? undefined;
  const current = navKey(usePathname() ?? '/');
  const [isUrgentOpen, setIsUrgentOpen] = useState(overlay === '긴급 공지 팝업');
  return (
    <PartnerShell
      orgName={stellaOrg.name}
      userName={me.displayName}
      avatarText={me.avatarText}
      role={resolveRole(sp)}
      current={current}
      hrefs={HREFS}
      inbox={{ items: notifications }}
      dark={readParam(sp, 'theme') === 'dark'}
      defaultMenuOpen={overlay === '메뉴 열림'}
      idle={overlay === '유휴 만료 2분 전 경고' ? 'warning' : overlay === '유휴 만료' ? 'expired' : null}
      idleReturnName={screenName(current)}
      urgentNotice={isUrgentOpen ? urgentNotice : null}
      onUrgentClose={() => setIsUrgentOpen(false)}
      renderLink={renderNextLink}
    >
      {children}
    </PartnerShell>
  );
}
