// SCR-064 계정 목록과 고른 계정. group은 계약의 필수 쿼리이고, 검색(q)은 계약에 없어 보내지 않는다.
// 사람이 고른 계정은 주소(/accounts/{계정 ID})에 둔다. 고르지 않았으면 목록의 첫 계정을 보인다(데스크톱).
import { useEffect, useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { matchPath, useLocation, useNavigate } from 'react-router';
import { accountDetailQuery, accountListQuery } from './accounts-api';
import type { AccountGroup, AccountStatus } from './accounts';

export type StatusFilter = 'ALL' | AccountStatus;

export function useAccountList({ enabled, isDesktop }: { enabled: boolean; isDesktop: boolean }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const chosenId = matchPath('/accounts/:accountId', pathname)?.params.accountId ?? null;
  const [chosenGroup, setChosenGroup] = useState<AccountGroup | null>(null);
  const [status, setStatus] = useState<StatusFilter>('ALL');
  const [firstId, setFirstId] = useState<string | null>(null);

  // 주소로 바로 연 계정은 어느 탭의 것인지 상세를 읽어야 안다
  const isGroupUnknown = enabled && chosenGroup === null && chosenId !== null;
  const linked = useQuery({ ...accountDetailQuery(chosenId ?? ''), enabled: isGroupUnknown });
  const isResolving = isGroupUnknown && linked.isPending;
  const group = chosenGroup ?? linked.data?.detail.group ?? 'OPS';

  const read = useInfiniteQuery({ ...accountListQuery({ group, ...(status === 'ALL' ? {} : { status }) }), enabled: enabled && !isResolving });
  const { data: rows, isFetching } = read;

  // 보이던 첫 계정이 목록에서 사라지면 지금의 첫 계정으로 바꾼다. 다시 받는 동안에는 그대로 둔다
  useEffect(() => {
    if (!rows) return;
    setFirstId((prev) => {
      if (prev && (isFetching || rows.some((x) => x.adminAccountId === prev))) return prev;
      return rows[0]?.adminAccountId ?? null;
    });
  }, [rows, isFetching]);

  /** 데스크톱은 옆에 상세가 열려 자리를 지키고, 좁은 화면은 상세가 다음 화면이라 맨 위로 간다 */
  const open = (accountId: string) => navigate(`/accounts/${accountId}`, { state: { keepPlace: isDesktop } });

  return {
    group,
    status,
    setStatus,
    /** 주소로 고른 계정 */
    chosenId,
    selectedId: chosenId ?? (isDesktop ? firstId : null),
    select: (accountId: string) => {
      setChosenGroup(group);
      open(accountId);
    },
    /** 탭을 옮긴다. 그 탭의 첫 계정을 보인다 */
    openGroup: (next: AccountGroup) => {
      setChosenGroup(next);
      setFirstId(null);
      if (chosenId !== null) navigate('/accounts', { state: { keepPlace: true } });
    },
    /** 막 초대한 계정을 그 탭에서 연다. 거르던 상태를 풀어야 목록에 보인다 */
    openInvited: (accountId: string, invitedGroup: AccountGroup) => {
      setChosenGroup(invitedGroup);
      setStatus('ALL');
      open(accountId);
    },
    read,
  };
}

export type AccountList = ReturnType<typeof useAccountList>;
