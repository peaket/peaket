'use client';
// SCR-021 등록 정보 고치기를 열 때 공연을 읽지 못했다: 없는 공연, 로그인 끝남, 그 밖(권한·판매 중지·서버 오류).
import Link from 'next/link';
import { routes } from '@/shared/config/routes';
import { problemOf } from '../../model/edit-live';

const FAILED_TITLE = {
  forbidden: '공연을 볼 권한이 없습니다',
  locked: '지금은 고칠 수 없습니다',
  error: '공연 정보를 불러오지 못했습니다',
} as const;

export interface UnreadProductionProps {
  productionId: string;
  error: unknown;
  onRetry: () => void;
}

export function UnreadProduction({ productionId, error, onRetry }: UnreadProductionProps) {
  const p = problemOf(error);
  if (p.kind === 'notfound') {
    return (
      <section className="card pad-lg col" style={{ gap: 10 }} role="alert">
        <h1 className="t-lg">공연을 찾을 수 없습니다</h1>
        <p className="t-sm">{p.text}</p>
        <Link className="btn btn-outline" href={routes.events()}>
          공연 목록으로
        </Link>
      </section>
    );
  }
  if (p.kind === 'login') {
    return (
      <section className="card pad-lg col" style={{ gap: 10 }} role="alert">
        <h1 className="t-lg">로그인이 필요합니다</h1>
        <p className="t-sm">{p.text}</p>
        <a className="btn btn-primary" href={`/login?next=${encodeURIComponent(routes.eventTab(productionId, 'edit'))}`}>
          로그인하기
        </a>
      </section>
    );
  }
  return (
    <section className="card pad-lg col" style={{ gap: 10 }} role="alert">
      <h1 className="t-lg">{FAILED_TITLE[p.kind]}</h1>
      <p className="t-sm">{p.text}</p>
      {p.traceId ? <p className="t-xs muted">문의 번호 {p.traceId}</p> : null}
      <div className="row" style={{ gap: 8 }}>
        <button className="btn btn-outline" type="button" onClick={onRetry}>
          다시 시도
        </button>
        <Link className="btn btn-ghost" href={routes.events()}>
          공연 목록으로
        </Link>
      </div>
    </section>
  );
}
