'use client';
// SCR-042 실제 팬 경로의 갈래 고르기(ADR-0213 결정 3, d5 §5.24).
// 주소의 id는 제한 ID(restrictionId)이고, 부정 예매 소명은 사건 ID다. 먼저 내 제한과 내가 낸 소명을 읽어
// 제한/양도 회수 소명이면 RestrictionAppealLive로, 아직 소명하지 않은 회수 예고면 ReclaimAppealLive로(ADR-0623), 아니면 기존 부정 예매 소명 화면(FraudAppealLive)으로 넘긴다.
// apl- 예시와 ?state= 보드는 서버 페이지가 그대로 그린다(목업). 실제 경로에는 목업을 쓰지 않는다.
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { WebQueryProvider } from '@/shared/api/query-client';
import { loginHrefAfterRefresh } from '@/shared/lib/token-refresh';
import { useOffline } from '@/shared/lib/use-offline';
import { PageLoadingSkeleton } from '@/shared/ui/PageLoadingSkeleton';
import { appealLiveProblem, findFraudAppeal, resolveAppealTarget } from '../model/restriction-live';
import { appealTargetQuery } from './appeal-api';
import { FraudAppealLive } from './FraudAppealLive';
import { ReclaimAppealLive } from './ReclaimAppealLive';
import { RestrictionAppealLive } from './RestrictionAppealLive';

export interface AppealLiveProps {
  id: string;
}

export function AppealLive(props: AppealLiveProps) {
  return (
    <WebQueryProvider>
      <Appeal {...props} />
    </WebQueryProvider>
  );
}

type AppealProps = AppealLiveProps;

function Appeal({ id }: AppealProps) {
  const { data, error, isFetching, refetch } = useQuery({ ...appealTargetQuery, refetchOnReconnect: ({ state }) => state.data === undefined });
  const offline = useOffline();

  if (!data) {
    if (isFetching || !error) return <PageLoadingSkeleton label="소명 정보를 불러오는 중" lines={3} />;
    const p = appealLiveProblem(error);
    if (p.kind === 'auth') {
      return (
        <p className="state">
          로그인한 뒤 다시 시도해 주세요.{' '}
          <Link href={loginHrefAfterRefresh(`/my/appeals/${encodeURIComponent(id)}`)}>로그인</Link>
        </p>
      );
    }
    return (
      <div className="col gap-4">
        <p className="banner banner-warning" role="alert">
          {p.message}
        </p>
        {p.retry ? (
          <button className="btn btn-secondary btn-block" type="button" onClick={() => void refetch()}>
            다시 시도
          </button>
        ) : null}
        <p className="t-sm">
          <Link href="/my/settings">계정 설정</Link>
        </p>
      </div>
    );
  }

  const target = resolveAppealTarget(id, data.restriction, data.appeals);
  const reclaim = data.reclaims.find((r) => r.requestId === id);
  if (target === 'restriction') return <RestrictionAppealLive id={id} restriction={data.restriction} appeals={data.appeals} reclaim={reclaim} offline={offline} />;
  if (reclaim) return <ReclaimAppealLive request={reclaim} offline={offline} />;
  // 부정 예매 소명이거나 없는 소명이다. 주소가 소명 ID여도 FraudAppealLive에는 사건 ID를 넘긴다.
  // 없으면 FraudAppealLive가 '내 소명 요청이 아닙니다'를 보인다.
  const fraud = findFraudAppeal(id, data.appeals);
  return <FraudAppealLive caseId={fraud?.targetId ?? id} />;
}
