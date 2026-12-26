// SCR-064 계정 목록과 고른 계정. group은 계약의 필수 쿼리이고, 검색(q)은 계약에 없어 보내지 않는다.
import { useEffect, useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { accountListQuery } from './accounts-api';
import type { AccountGroup, AccountStatus } from './accounts';

export type StatusFilter = 'ALL' | AccountStatus;

export function useAccountList(enabled: boolean) {
  const [group, setGroup] = useState<AccountGroup>('OPS');
  const [status, setStatus] = useState<StatusFilter>('ALL');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const read = useInfiniteQuery({ ...accountListQuery({ group, ...(status === 'ALL' ? {} : { status }) }), enabled });
  const { data: rows, isFetching } = read;

  // 고른 계정이 목록에 없으면 첫 계정을 고른다. 다시 받는 동안에는 막 초대한 계정이 아직 없을 수 있어 두고 기다린다
  useEffect(() => {
    if (!rows) return;
    setSelectedId((prev) => {
      if (prev && (isFetching || rows.some((x) => x.adminAccountId === prev))) return prev;
      return rows[0]?.adminAccountId ?? null;
    });
  }, [rows, isFetching]);

  return {
    group,
    status,
    setStatus,
    selectedId,
    select: setSelectedId,
    /** 탭을 옮긴다. 계정을 정하지 않으면 그 탭의 첫 계정을 고른다 */
    openGroup: (next: AccountGroup, accountId: string | null = null) => {
      setGroup(next);
      setSelectedId(accountId);
    },
    read,
  };
}

export type AccountList = ReturnType<typeof useAccountList>;
