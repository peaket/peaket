'use client';
// 화면이 API를 부를 때 같은 로딩·실패·빈 모양을 쓴다. 요청은 화면이 사라지면 끊는다(docs/frontend.md §4.4).
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { problemMessage } from '@/shared/api/problem';

export type AsyncState<T> =
  | { status: 'loading'; data: null; error: null }
  | { status: 'ready'; data: T; error: null }
  | { status: 'error'; data: null; error: unknown };

/** 읽기 하나의 상태와 [다시 불러오기] */
export type AsyncRead<T> = AsyncState<T> & { reload: () => void };

export type AsyncResult<T> = AsyncRead<T> & {
  setData: (next: T) => void;
};

/**
 * 질의(useQuery)의 결과를 이 앱의 읽기 상태로 바꾼다. 새 읽기는 useAsync 대신 이것을 쓴다(docs/frontend.md §3.1.1).
 * 한 번 받은 값은 뒤에서 다시 받는 동안이나 다시 받기가 실패했을 때도 그대로 보인다
 */
export function asyncReadOf<T>(query: UseQueryResult<T>): AsyncRead<T> {
  const reload = () => void query.refetch();
  if (query.data !== undefined) return { status: 'ready', data: query.data, error: null, reload };
  if (query.isError) return { status: 'error', data: null, error: query.error, reload };
  return { ...LOADING, reload };
}

const LOADING = { status: 'loading', data: null, error: null } as const;

/**
 * key가 바뀌면 다시 부른다. 그 순간부터 loading이라 앞 key의 값을 새 key의 것처럼 보이지 않는다. load는 매 렌더 새 함수여도 되고, 마지막 것만 쓴다.
 * 앞선 요청은 key가 바뀌거나 화면이 사라질 때 끊고(AbortController), 늦게 온 답은 버린다.
 * 부르는 동안은 loading으로 돌아가고, reload는 같은 key로 한 번 더 부른다.
 */
export function useAsync<T>(key: string, load: (signal: AbortSignal) => Promise<T>): AsyncResult<T> {
  const [read, setRead] = useState<{ key: string; state: AsyncState<T> }>({ key, state: LOADING });
  const [tick, setTick] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;
  const keyRef = useRef(key);
  keyRef.current = key;
  useEffect(() => {
    const ac = new AbortController();
    let alive = true;
    const setState = (state: AsyncState<T>) => setRead({ key, state });
    setState(LOADING);
    loadRef.current(ac.signal).then(
      (data) => {
        if (alive) setState({ status: 'ready', data, error: null });
      },
      (error: unknown) => {
        if (alive && !ac.signal.aborted) setState({ status: 'error', data: null, error });
      },
    );
    return () => {
      alive = false;
      ac.abort();
    };
  }, [key, tick]);
  const reload = useCallback(() => setTick((v) => v + 1), []);
  const setData = useCallback((next: T) => setRead({ key: keyRef.current, state: { status: 'ready', data: next, error: null } }), []);
  return { ...(read.key === key ? read.state : LOADING), reload, setData };
}

/** 마지막으로 읽은 값. 다시 읽는 동안이나 다시 읽기가 실패해도 그려 둔 내용을 남길 때 쓴다. 한 번도 읽지 못했으면 null */
export function useLastData<T>(result: AsyncResult<T>): T | null {
  const last = useRef<T | null>(null);
  if (result.status === 'ready') last.current = result.data;
  return last.current;
}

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
