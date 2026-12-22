'use client';
// 실제 화면의 알림함(SCR-062, ADR-0509). 목록은 열 때마다 새로 읽고, 누른 알림은 부른 사람의 읽음으로 적는다.
// 읽지 않은 수의 답에 함께 오는 띄울 긴급 공지(ADR-0518)도 넘긴다. 언제 띄우고 닫는지는 use-urgent-notice가 정한다.
import { useEffect, useRef, useState } from 'react';
import type { PartnerNotification, PartnerNotificationPage } from '@peaket/api-client/model';
import type { PartnerShellInbox, PartnerShellInboxList } from '@peaket/ds/PartnerShell';
import { shellNoticeOf } from '@/entities/notification';
import { useUnreadCount } from './use-unread-count';

type InboxList =
  | { status: 'loading' }
  | { status: 'failed' }
  | { status: 'ready'; items: readonly PartnerNotification[]; nextCursor: string | null; more: 'idle' | 'loading' | 'failed' };

/** 읽음으로 바꾼다. 서버에 적힌 시각은 다음에 읽을 때 온다(화면은 읽었는지만 본다) */
const markedRead = (list: InboxList, picked: (n: PartnerNotification) => boolean): InboxList =>
  list.status === 'ready' ? { ...list, items: list.items.map((n) => (n.readAt === null && picked(n) ? { ...n, readAt: new Date().toISOString() } : n)) } : list;

const shellListOf = (list: InboxList): PartnerShellInboxList =>
  list.status === 'ready' ? { status: 'ready', items: list.items.map(shellNoticeOf), more: list.nextCursor === null ? 'none' : list.more } : list;

interface Inbox {
  inbox: PartnerShellInbox;
  /** 서버가 지금 띄우라고 한 긴급 공지 */
  urgent: PartnerNotification | null;
  /** 알림 하나를 읽음으로 보낸다. 실패하면 읽지 않은 채로 둔다 */
  markRead: (id: string) => void;
}

export function useInbox(enabled: boolean): Inbox {
  const { unread, setUnread, refresh } = useUnreadCount(enabled);
  const [list, setList] = useState<InboxList>({ status: 'loading' });
  const [readAll, setReadAll] = useState<PartnerShellInbox['readAll']>('idle');
  const readingRef = useRef<AbortController | null>(null);
  useEffect(() => () => readingRef.current?.abort(), []);

  /** 앞선 읽기를 끊고 한 쪽을 읽는다. 끊긴 읽기의 답은 버린다 */
  const readPage = (cursor: string | null, onDone: (page: PartnerNotificationPage) => void, onFailed: () => void) => {
    readingRef.current?.abort();
    const abort = new AbortController();
    readingRef.current = abort;
    const unlessAborted = <A extends unknown[]>(fn: (...args: A) => void) => (...args: A) => {
      if (!abort.signal.aborted) fn(...args);
    };
    requestPage(cursor, abort.signal).then(unlessAborted(onDone), unlessAborted(onFailed));
  };

  const readFirstPage = () => {
    setList({ status: 'loading' });
    readPage(
      null,
      (page) => setList({ status: 'ready', items: page.items, nextCursor: page.nextCursor, more: 'idle' }),
      () => setList({ status: 'failed' }),
    );
  };

  const onMore = () => {
    if (list.status !== 'ready' || list.nextCursor === null || list.more === 'loading') return;
    setList({ ...list, more: 'loading' });
    // 기다리는 사이 읽음으로 바뀐 표시를 지키려고 그때의 목록에 잇는다
    readPage(
      list.nextCursor,
      (page) => setList((now) => (now.status === 'ready' ? { status: 'ready', items: [...now.items, ...page.items], nextCursor: page.nextCursor, more: 'idle' } : now)),
      () => setList((now) => (now.status === 'ready' ? { ...now, more: 'failed' } : now)),
    );
  };

  const markRead = (id: string) => {
    sendRead(id).then(
      () => {
        setList((now) => markedRead(now, (n) => n.notificationId === id));
        refresh();
      },
      () => undefined, // 이동과 팝업 닫기는 막지 않는다. 알림은 읽지 않은 채로 남아 다음에 다시 누를 수 있다
    );
  };

  const onSelect = (id: string) => {
    const isUnread = list.status === 'ready' && list.items.some((n) => n.notificationId === id && n.readAt === null);
    if (isUnread) markRead(id);
  };

  const onReadAll = () => {
    if (readAll === 'pending') return;
    setReadAll('pending');
    sendReadAll().then(
      () => {
        setReadAll('idle');
        setList((now) => markedRead(now, () => true));
        setUnread({ count: 0, capped: false });
        // 그 사이 새 알림이 왔을 수 있다
        refresh();
      },
      () => setReadAll('failed'),
    );
  };

  return {
    inbox: {
      unread,
      list: shellListOf(list),
      readAll,
      onOpen: () => {
        if (readAll === 'failed') setReadAll('idle');
        readFirstPage();
      },
      onSelect,
      onReadAll,
      onMore,
      onRetry: readFirstPage,
    },
    // 칸이 없는 답은 이 칸을 모르는 옛 서버다
    urgent: unread?.urgent ?? null,
    markRead,
  };
}

// API 실행부는 늦게 가져온다(첫 화면 JS 예산, docs/frontend.md §5.8)
async function requestPage(cursor: string | null, signal: AbortSignal): Promise<PartnerNotificationPage> {
  const { partnerApi, OPERATIONS } = await import('@/shared/api');
  return partnerApi().request<PartnerNotificationPage>(OPERATIONS.listPartnerNotifications, { ...(cursor === null ? {} : { query: { cursor } }), signal });
}

async function sendRead(notificationId: string): Promise<void> {
  const { partnerApi, OPERATIONS } = await import('@/shared/api');
  await partnerApi().request(OPERATIONS.createPartnerNotificationRead, { params: { notificationId } });
}

async function sendReadAll(): Promise<void> {
  const { partnerApi, OPERATIONS } = await import('@/shared/api');
  await partnerApi().request(OPERATIONS.createPartnerNotificationReadAll);
}
