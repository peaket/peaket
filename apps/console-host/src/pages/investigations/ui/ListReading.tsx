// SCR-070 목록 하나의 불러오는 중·오류·더 보기. 목록마다 따로 다시 시도한다.
import type { ReactNode } from 'react';
import type { UseInfiniteQueryResult } from '@tanstack/react-query';
import { Skeleton } from '@peaket/ds/Skeleton';
import { investigationsProblem } from '../model/investigations';

export interface ListReadingProps {
  /** '후보 묶음'처럼 무엇의 목록인지 */
  label: string;
  read: UseInfiniteQueryResult;
  /** 더 보기를 누른 때의 일. 주지 않으면 다음 쪽만 받는다 */
  onMore?: () => void;
  children: ReactNode;
}

export function ListReading({ label, read, onMore, children }: ListReadingProps) {
  if (read.isPending) return <Skeleton height={96} />;
  if (read.isLoadingError) {
    return (
      <div className="banner banner-warning" role="alert">
        <div className="banner-body">{label} 목록을 불러오지 못했습니다. {investigationsProblem(read.error)}</div>
        <button className="btn btn-outline btn-sm" type="button" onClick={() => void read.refetch()}>다시 시도</button>
      </div>
    );
  }
  return (
    <>
      {read.isRefetchError ? <p className="t-sm tx-warning" role="alert">{label} 목록을 다시 읽지 못해 앞서 받은 값을 보이고 있습니다.</p> : null}
      {children}
      {read.isFetchNextPageError ? <p className="t-sm tx-warning" role="alert">더 불러오지 못했습니다. 다시 눌러 주세요.</p> : null}
      {read.hasNextPage ? (
        <button className="btn btn-outline btn-sm" type="button" disabled={read.isFetchingNextPage} style={{ alignSelf: 'center' }} onClick={() => (onMore ? onMore() : void read.fetchNextPage())}>
          {read.isFetchingNextPage ? '더 불러오는 중…' : `${label} 더 보기`}
        </button>
      ) : null}
    </>
  );
}
