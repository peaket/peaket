'use client';
// 화면이 API를 부를 때 같은 로딩·실패·빈 모양을 쓴다. 요청은 화면이 사라지면 끊는다(docs/frontend.md §4.4).
import type { ReactNode } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { problemMessage } from '@/shared/api/problem';

export type AsyncState<T> =
  | { status: 'loading'; data: null; error: null }
  | { status: 'ready'; data: T; error: null }
  | { status: 'error'; data: null; error: unknown };

/** 읽기 하나의 상태와 [다시 불러오기] */
export type AsyncRead<T> = AsyncState<T> & {
  reload: () => void;
  /** 값은 있는데 다시 받기에 실패한 까닭. 쓰기 뒤에 다시 받는 화면은 RefreshError로 알린다 */
  refreshError: unknown;
};

/**
 * 질의(useQuery)의 결과를 이 앱의 읽기 상태로 바꾼다(docs/frontend.md §3.1.1).
 * 한 번 받은 값은 뒤에서 다시 받는 동안이나 다시 받기가 실패했을 때도 그대로 보인다
 */
export function asyncReadOf<T>(query: UseQueryResult<T>): AsyncRead<T> {
  const reload = () => void query.refetch();
  if (query.data !== undefined) return { status: 'ready', data: query.data, error: null, reload, refreshError: query.error };
  if (query.isError) return { status: 'error', data: null, error: query.error, reload, refreshError: null };
  return { ...LOADING, reload, refreshError: null };
}

const LOADING = { status: 'loading', data: null, error: null } as const;

export function LoadingCard({ label = '불러오는 중입니다' }: { label?: string }) {
  return (
    <div className="card-flat pad col" style={{ gap: 8 }} role="status">
      <p className="row t-sm" style={{ gap: 8 }}>
        <span className="spinner" aria-hidden="true" style={{ color: 'var(--link)' }} />
        {label}
      </p>
      <div className="progress" aria-hidden="true">
        <span style={{ width: '38%' }} />
      </div>
    </div>
  );
}

/** 처리한 뒤 다시 받지 못했을 때. 앞서 받은 내용은 그대로 보인다 */
export function RefreshError({ read, title }: { read: Pick<AsyncRead<unknown>, 'refreshError' | 'reload'>; title: string }) {
  if (read.refreshError === null) return null;
  return <ErrorCard title={title} error={read.refreshError} onRetry={read.reload} fallback="아래 내용은 앞서 불러온 것이라 지금과 다를 수 있습니다." />;
}

export interface ErrorCardProps {
  error: unknown;
  onRetry?: () => void;
  /** 알려진 까닭이 아닐 때의 한 줄 */
  fallback: string;
  /** 무엇을 읽지 못했는가. 한 화면에 읽기가 여럿이면 준다(까닭은 아래 줄로 내려간다) */
  title?: string;
}

export function ErrorCard({ error, onRetry, fallback, title }: ErrorCardProps) {
  const reason = problemMessage(error, fallback);
  return (
    <div className="banner banner-danger" role="alert">
      <i className="ic ic-alert-circle" aria-hidden="true" />
      <div className="banner-body col" style={{ gap: 8 }}>
        <span className="banner-title">{title ?? reason}</span>
        {title ? <span>{reason}</span> : null}
        {onRetry ? (
          <button className="btn btn-outline btn-sm" type="button" onClick={onRetry} style={{ alignSelf: 'flex-start' }}>
            다시 불러오기
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function EmptyCard({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="card-flat pad col" style={{ gap: 6 }}>
      <p className="t-sm fw-b">{title}</p>
      {children ? <p className="t-sm muted">{children}</p> : null}
    </div>
  );
}
