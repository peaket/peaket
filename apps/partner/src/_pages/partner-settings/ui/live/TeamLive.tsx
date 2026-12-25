'use client';
// 팀 계정의 실제 판(openapi GET /v1/partner/team-accounts, SCR-020 ⑨, ADR-0519 결정 6).
// 파트너 관리자만 부른다. 역할을 읽지 못했으면 부르고 서버의 403에 맡긴다(ADR-0508 결정 3).
import { apiKey } from '@peaket/api-client/query/key';
import type { PartnerTeamAccount } from '@peaket/api-client/model';
import { usePartnerAccount } from '@/entities/partner-session';
import { useAdminGate } from '@/features/admin-only';
import { usePagedList } from '@/shared/lib/use-paged-list';
import { EmptyCard, ErrorCard, LoadingCard } from '@/shared/ui/Async';
import { getTeamAccounts, type TeamPage } from '../../api/team';
import { teamRowsOf } from '../../model/team-live';
import { TeamDenied, TeamList } from '../TeamList';

export function TeamLive() {
  const { isMember, pending } = useAdminGate();
  if (isMember) return <TeamDenied />;
  if (pending) return <LoadingCard label="팀 계정을 불러오는 중입니다" />;
  return <TeamAccounts />;
}

function TeamAccounts() {
  const { session } = usePartnerAccount();
  const { noteRefusal } = useAdminGate();
  const { list, reload, readMore } = usePagedList<PartnerTeamAccount, TeamPage>({
    queryKey: apiKey('/v1/partner/team-accounts'),
    start: () => (cursor, signal) =>
      getTeamAccounts(cursor, signal).catch((error: unknown) => {
        // 역할 거절이면 화면이 '관리자만 볼 수 있습니다'로 바뀐다
        noteRefusal(error);
        throw error;
      }),
  });

  if (list.status === 'loading') return <LoadingCard label="팀 계정을 불러오는 중입니다" />;
  if (list.status === 'failed') return <ErrorCard error={list.error} onRetry={reload} fallback="팀 계정을 불러오지 못했습니다" />;
  if (list.items.length === 0) return <EmptyCard title="등록된 팀 계정이 없습니다" />;

  const isLoadingMore = list.more === 'loading';
  const rows = teamRowsOf(list.items, session.status === 'ready' ? session.value : null, list.nextCursor === null);
  return (
    <>
      <TeamList rows={rows} caption={`파트너 계정 ${rows.length}개의 이름, 가린 이메일, 역할, 상태, 마지막 접속`} />
      {list.more === 'failed' ? (
        <span className="error-msg" role="alert">
          <i className="ic ic-alert-circle" aria-hidden="true" />
          다음 계정을 불러오지 못했습니다. 다시 눌러 주세요
        </span>
      ) : null}
      {list.nextCursor === null ? null : (
        <button className="btn btn-outline" type="button" disabled={isLoadingMore} style={{ alignSelf: 'center' }} onClick={readMore}>
          {isLoadingMore ? <span className="spinner" aria-hidden="true" /> : null}
          더 보기
        </button>
      )}
    </>
  );
}
