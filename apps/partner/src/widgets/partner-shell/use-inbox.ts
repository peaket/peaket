'use client';
// 실제 화면의 알림함(SCR-062, ADR-0509). 목록은 열 때마다 새로 읽고, 누른 알림은 부른 사람의 읽음으로 적는다.
// 읽지 않은 수의 답에 함께 오는 띄울 긴급 공지(ADR-0518)도 넘긴다. 언제 띄우고 닫는지는 use-urgent-notice가 정한다.
import { useEffect, useState } from 'react';
import { useIdentityEpoch } from '@peaket/api-client/query/use-identity-epoch';
import type { PartnerNotification } from '@peaket/api-client/model';
import type { PartnerShellInbox, PartnerShellInboxList } from '@peaket/ds/PartnerShell';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { shellNoticeOf } from '@/entities/notification';
import { noticesQuery, unreadCountQuery } from '@/shared/api/queries/notifications';
import { useContentShown } from '@/shared/lib/after-content';

interface Inbox {
  inbox: PartnerShellInbox;
  /** 서버가 지금 띄우라고 한 긴급 공지 */
  urgent: PartnerNotification | null;
  /** 알림 하나를 읽음으로 보낸다. 실패하면 읽지 않은 채로 둔다 */
  markRead: (id: string) => void;
}

/** 이 화면에서 읽음으로 적은 알림들. 목록과 따로 두어, 다음 쪽을 기다리는 사이 적은 것도 남는다. 사람이 바뀌면 비운다 */
function useReadHere() {
  const person = useIdentityEpoch();
  const [read, setRead] = useState<{ person: number; ids: readonly string[] }>({ person, ids: [] });
  const ids = read.person === person ? read.ids : [];
  return {
    isRead: (n: PartnerNotification) => n.readAt !== null || ids.includes(n.notificationId),
    add: (added: readonly string[]) => setRead((now) => ({ person, ids: now.person === person ? [...now.ids, ...added] : added })),
  };
}

/** 조회를 끄면 가던 것도 끊는다. 떠나는 중에 온 401이 로그인 주소를 바꾸지 않게 한다 */
function useCancelWhenOff(enabled: boolean): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!enabled) for (const { queryKey } of [unreadCountQuery, noticesQuery]) void queryClient.cancelQueries({ queryKey });
  }, [enabled, queryClient]);
}

export function useInbox(enabled: boolean): Inbox {
  const queryClient = useQueryClient();
  // 읽지 않은 수는 급하지 않아 본문 뒤에 읽는다(판매 현황 LCP, docs/frontend.md §5.8)
  const isContentShown = useContentShown();
  const { data: unread } = useQuery({ ...unreadCountQuery, enabled: enabled && isContentShown });
  const [hasOpened, setHasOpened] = useState(false);
  const notices = useInfiniteQuery({ ...noticesQuery, enabled: enabled && hasOpened });
  const readHere = useReadHere();
  const [readAll, setReadAll] = useState<PartnerShellInbox['readAll']>('idle');
  const items = notices.data?.pages.flatMap((page) => page.items) ?? [];

  useCancelWhenOff(enabled);

  const recount = () => void queryClient.invalidateQueries({ queryKey: unreadCountQuery.queryKey });
  /** 앞서 읽은 것을 버리고 첫 쪽부터 읽는다. 아직 듣지 않던 목록은 열리며 읽는다 */
  const readFirstPage = () => void queryClient.resetQueries({ queryKey: noticesQuery.queryKey, exact: true });

  const markRead = (id: string) => {
    sendRead(id).then(
      () => {
        readHere.add([id]);
        recount();
      },
      () => undefined, // 이동과 팝업 닫기는 막지 않는다. 알림은 읽지 않은 채로 남아 다음에 다시 누를 수 있다
    );
  };

  const onReadAll = () => {
    if (readAll === 'pending') return;
    setReadAll('pending');
    sendReadAll().then(
      () => {
        setReadAll('idle');
        const listed = queryClient.getQueryData(noticesQuery.queryKey)?.pages.flatMap((page) => page.items) ?? [];
        readHere.add(listed.map((n) => n.notificationId));
        queryClient.setQueryData(unreadCountQuery.queryKey, { count: 0, capped: false });
        // 그 사이 새 알림이 왔을 수 있다
        recount();
      },
      () => setReadAll('failed'),
    );
  };

  function shellListOf(): PartnerShellInboxList {
    if (notices.data === undefined) return { status: notices.isError ? 'failed' : 'loading' };
    return { status: 'ready', items: items.map((n) => shellNoticeOf(readHere.isRead(n) ? { ...n, readAt: n.readAt ?? new Date().toISOString() } : n)), more: moreOf() };
  }

  function moreOf(): 'none' | 'idle' | 'loading' | 'failed' {
    if (notices.isFetchingNextPage) return 'loading';
    if (!notices.hasNextPage) return 'none';
    return notices.isFetchNextPageError ? 'failed' : 'idle';
  }

  return {
    inbox: {
      unread: unread ?? null,
      list: shellListOf(),
      readAll,
      onOpen: () => {
        if (readAll === 'failed') setReadAll('idle');
        setHasOpened(true);
        readFirstPage();
      },
      onSelect: (id) => {
        const picked = items.find((n) => n.notificationId === id);
        if (picked && !readHere.isRead(picked)) markRead(id);
      },
      onReadAll,
      onMore: () => {
        if (notices.hasNextPage && !notices.isFetching) void notices.fetchNextPage();
      },
      onRetry: readFirstPage,
    },
    // 칸이 없는 답은 이 칸을 모르는 옛 서버다
    urgent: unread?.urgent ?? null,
    markRead,
  };
}

// API 실행부는 늦게 가져온다(첫 화면 JS 예산, docs/frontend.md §5.8)
async function sendRead(notificationId: string): Promise<void> {
  const { partnerApi, OPERATIONS } = await import('@/shared/api');
  await partnerApi().request(OPERATIONS.createPartnerNotificationRead, { params: { notificationId } });
}

async function sendReadAll(): Promise<void> {
  const { partnerApi, OPERATIONS } = await import('@/shared/api');
  await partnerApi().request(OPERATIONS.createPartnerNotificationReadAll);
}
