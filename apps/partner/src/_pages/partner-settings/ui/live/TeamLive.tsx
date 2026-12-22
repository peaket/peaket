'use client';
// 팀 계정의 실제 판(openapi GET /v1/partner/team-accounts, SCR-020 ⑨, ADR-0519 결정 6).
// 파트너 관리자만 부른다. 역할을 읽지 못했으면 부르고 서버의 403에 맡긴다(ADR-0508 결정 3).
import { useEffect, useRef, useState } from 'react';
import type { PartnerTeamAccount } from '@peaket/api-client/model';
import { usePartnerAccount } from '@/entities/partner-session';
import { useAdminGate } from '@/features/admin-only';
import { EmptyCard, ErrorCard, LoadingCard } from '@/shared/ui/Async';
import { getTeamAccounts } from '../../api/team';
import { teamRowsOf } from '../../model/team-live';
import { TeamDenied, TeamList } from '../TeamList';

type Team =
  | { status: 'loading' }
  | { status: 'failed'; error: unknown }
  | { status: 'ready'; accounts: readonly PartnerTeamAccount[]; nextCursor: string | null; more: 'idle' | 'loading' | 'failed' };

export function TeamLive() {
  const { isMember, pending } = useAdminGate();
  if (isMember) return <TeamDenied />;
  if (pending) return <LoadingCard label="팀 계정을 불러오는 중입니다" />;
  return <TeamAccounts />;
}

function TeamAccounts() {
  const { session } = usePartnerAccount();
  const { noteRefusal } = useAdminGate();
  const [team, setTeam] = useState<Team>({ status: 'loading' });
  const reading = useRef<AbortController | null>(null);

  /** 한 쪽을 읽는다. 앞선 읽기는 끊고 그 답은 버린다 */
  function read(cursor: string | null, before: readonly PartnerTeamAccount[], onFailed: (error: unknown) => void) {
    reading.current?.abort();
    const abort = new AbortController();
    reading.current = abort;
    getTeamAccounts(cursor, abort.signal).then(
      ({ items, nextCursor }) => {
        if (!abort.signal.aborted) setTeam({ status: 'ready', accounts: [...before, ...(items ?? [])], nextCursor: nextCursor ?? null, more: 'idle' });
      },
      (error: unknown) => {
        // 역할 거절이면 화면이 '관리자만 볼 수 있습니다'로 바뀐다
        if (!abort.signal.aborted && !noteRefusal(error)) onFailed(error);
      },
    );
  }

  function readFirst() {
    setTeam({ status: 'loading' });
    read(null, [], (error) => setTeam({ status: 'failed', error }));
  }

  function readMore() {
    if (team.status !== 'ready' || team.nextCursor === null || team.more === 'loading') return;
    setTeam({ ...team, more: 'loading' });
    read(team.nextCursor, team.accounts, () => setTeam({ ...team, more: 'failed' }));
  }

  useEffect(() => {
    readFirst();
    return () => reading.current?.abort();
    // 처음 그린 뒤 한 번만 읽는다. 안에서 부르는 함수는 ref와 setState만 쓴다
  }, []);

  if (team.status === 'loading') return <LoadingCard label="팀 계정을 불러오는 중입니다" />;
  if (team.status === 'failed') return <ErrorCard error={team.error} onRetry={readFirst} fallback="팀 계정을 불러오지 못했습니다" />;
  if (team.accounts.length === 0) return <EmptyCard title="등록된 팀 계정이 없습니다" />;

  const isLoadingMore = team.more === 'loading';
  const rows = teamRowsOf(team.accounts, session.status === 'ready' ? session.value : null, team.nextCursor === null);
  return (
    <>
      <TeamList rows={rows} caption={`파트너 계정 ${rows.length}개의 이름, 가린 이메일, 역할, 상태, 마지막 접속`} />
      {team.more === 'failed' ? (
        <span className="error-msg" role="alert">
          <i className="ic ic-alert-circle" aria-hidden="true" />
          다음 계정을 불러오지 못했습니다. 다시 눌러 주세요
        </span>
      ) : null}
      {team.nextCursor === null ? null : (
        <button className="btn btn-outline" type="button" disabled={isLoadingMore} style={{ alignSelf: 'center' }} onClick={readMore}>
          {isLoadingMore ? <span className="spinner" aria-hidden="true" /> : null}
          더 보기
        </button>
      )}
    </>
  );
}
