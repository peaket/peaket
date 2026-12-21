'use client';
// SCR-042 실제 팬 경로의 갈래 고르기(ADR-0213 결정 3, d5 §5.24).
// 주소의 id는 제한 ID(restrictionId)이고, 부정 예매 소명은 사건 ID다. 먼저 내 제한과 내가 낸 소명을 읽어
// 제한/양도 회수 소명이면 RestrictionAppealLive로, 아니면 기존 부정 예매 소명 화면(FraudAppealLive)으로 넘긴다.
// apl- 예시와 ?state= 보드는 서버 페이지가 그대로 그린다(목업). 실제 경로에는 목업을 쓰지 않는다.
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { loginHrefAfterRefresh } from '@/shared/lib/token-refresh';
import { PageLoadingSkeleton } from '@/shared/ui/PageLoadingSkeleton';
import {
  appealLiveProblem,
  findFraudAppeal,
  resolveAppealTarget,
  type AppealLiveView,
  type BookingRestrictionLive,
} from '../model/restriction-live';
import { loadAppealTarget } from './appeal-api';
import { FraudAppealLive } from './FraudAppealLive';
import { RestrictionAppealLive } from './RestrictionAppealLive';

type Load =
  | { kind: 'loading' }
  | { kind: 'login' }
  | { kind: 'error'; text: string; retry: boolean }
  | { kind: 'ready'; restriction: BookingRestrictionLive; appeals: readonly AppealLiveView[] };

const subscribeOnline = (cb: () => void) => {
  window.addEventListener('online', cb);
  window.addEventListener('offline', cb);
  return () => {
    window.removeEventListener('online', cb);
    window.removeEventListener('offline', cb);
  };
};

/** 연결이 끊겼는가(서버가 그릴 때와 첫 그리기는 연결된 것으로 본다) */
function useOffline(): boolean {
  return useSyncExternalStore(
    subscribeOnline,
    () => !navigator.onLine,
    () => false,
  );
}

export function AppealLive({ id }: { id: string }) {
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const offline = useOffline();

  const fetchTarget = useCallback(async () => {
    setLoad({ kind: 'loading' });
    try {
      const data = await loadAppealTarget();
      setLoad({ kind: 'ready', restriction: data.restriction, appeals: data.appeals });
    } catch (e) {
      const p = appealLiveProblem(e);
      setLoad(p.kind === 'auth' ? { kind: 'login' } : { kind: 'error', text: p.message, retry: p.retry });
    }
  }, []);

  useEffect(() => {
    void fetchTarget();
  }, [fetchTarget]);

  // 끊겼다가 연결되면 읽지 못한 것을 스스로 다시 읽는다(연결 안내만 남기고 멈추지 않는다)
  const wasOffline = useRef(offline);
  useEffect(() => {
    if (wasOffline.current && !offline && load.kind === 'error') void fetchTarget();
    wasOffline.current = offline;
  }, [offline, load.kind, fetchTarget]);

  if (load.kind === 'loading') return <PageLoadingSkeleton label="소명 정보를 불러오는 중" lines={3} />;
  if (load.kind === 'login') {
    return (
      <p className="state">
        로그인한 뒤 다시 시도해 주세요.{' '}
        <Link href={loginHrefAfterRefresh(`/my/appeals/${encodeURIComponent(id)}`)}>로그인</Link>
      </p>
    );
  }
  if (load.kind === 'error') {
    return (
      <div className="col gap-4">
        <p className="banner banner-warning" role="alert">
          {load.text}
        </p>
        {load.retry ? (
          <button className="btn btn-secondary btn-block" type="button" onClick={() => void fetchTarget()}>
            다시 시도
          </button>
        ) : null}
        <p className="t-sm">
          <Link href="/my/settings">계정 설정</Link>
        </p>
      </div>
    );
  }

  const target = resolveAppealTarget(id, load.restriction, load.appeals);
  if (target === 'restriction') {
    return <RestrictionAppealLive id={id} restriction={load.restriction} appeals={load.appeals} offline={offline} />;
  }
  // 부정 예매 소명이거나 없는 소명이다. 주소가 소명 ID여도 FraudAppealLive에는 사건 ID를 넘긴다.
  // 없으면 FraudAppealLive가 '내 소명 요청이 아닙니다'를 보인다.
  const fraud = findFraudAppeal(id, load.appeals);
  return <FraudAppealLive caseId={fraud?.targetId ?? id} />;
}
