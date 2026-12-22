// SCR-020 설정 › 팀 계정(/settings/team, d5 §6.1 ⑨, 보드 SCR-020 isTeam 구역). 파트너 관리자만 본다.
// ?state=가 없으면 서버의 목록(TeamLive), 있으면 시안의 고정 값을 그린다.
import type { ReactNode } from 'react';
import { stellaOrg } from '@/entities/partner-org';
import { PARTNER_ROLE_LABEL } from '@/entities/partner-user';
import { routes } from '@/shared/config/routes';
import { TEAM_STATES } from '@/shared/config/states/scr020-settings';
import { readParam, readPreview, type RouteProps } from '@/shared/lib/preview';
import { PreviewStateSwitcher } from '@/shared/ui/PreviewStateSwitcher';
import { accountPageMode } from '../model/account-live';
import { teamRows } from '../model/settings';
import { TeamLive } from './live/TeamLive';
import { SettingsFrame } from './SettingsFrame';
import { TeamDenied, TeamList } from './TeamList';

export default async function TeamPage({ searchParams }: RouteProps) {
  const sp = await searchParams;
  const pv = readPreview(sp, TEAM_STATES, '팀 계정');

  let content: ReactNode;
  if (accountPageMode(readParam(sp, 'state')) === 'live') content = <TeamLive />;
  else if (pv.isMember) content = <TeamDenied />;
  else content = <PreviewTeam />;

  return (
    <>
      <SettingsFrame current="team" isMember={pv.isMember} keep={pv.keep}>
        <div className="page-head">
          <h1>팀 계정</h1>
          <span className="badge badge-outline">파트너 관리자만 봅니다</span>
        </div>
        {content}
        <div className="banner banner-info">
          <i className="ic ic-info" aria-hidden="true" />
          <div className="banner-body">계정 추가·삭제·역할 변경은 PEAKET 운영자에게 요청하세요</div>
        </div>
      </SettingsFrame>
      <PreviewStateSwitcher path={routes.settingsTeam()} states={TEAM_STATES} current={pv.state} keep={pv.keep} />
    </>
  );
}

function PreviewTeam() {
  const rows = teamRows.map(({ role, status, isMe = false, ...row }) => ({ ...row, isMe, roleLabel: PARTNER_ROLE_LABEL[role], badges: [status] }));
  return <TeamList rows={rows} caption={`${stellaOrg.name} 파트너 계정 ${rows.length}개의 이름, 가린 이메일, 역할, 상태, 마지막 접속`} />;
}
