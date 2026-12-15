'use client';
// SCR-072 ?state= 미리보기 보드(d5 §5.36, d3 SCR-072). 퍼블리싱 빌드에서만 목업을 쓰고 실서버 모드에서는 부르지 않는다.
// 탭·분류 칩·빈 화면·읽지 않음 없음·에러·로그인 필요·오프라인 모양을 보여 준다(개인정보·주소·전화번호 없음).
import Link from 'next/link';
import { useState } from 'react';
import { EmptyState } from '@peaket/ds/EmptyState';
import { ErrorState } from '@peaket/ds/ErrorState';
import { Tabs } from '@peaket/ds/Tabs';
import { useToast } from '@/shared/ui/toast';
import { filterNotificationItems, unreadCountOf, type NotificationFilterKey, type NotificationTab } from '../model/inbox';
import { previewNotificationItems, type NotificationPreviewState } from '../model/preview';
import { CategoryChips } from './CategoryChips';
import { NotificationRows } from './NotificationRows';
import { NotificationsHead } from './NotificationsHead';

export interface NotificationsPreviewProps {
  state: NotificationPreviewState;
  /** 서버가 한 번 정한 '지금'. 서버 HTML과 브라우저 첫 그리기의 상대 시각이 같게 한다 */
  now: number;
}

export function NotificationsPreview({ state, now }: NotificationsPreviewProps) {
  const toast = useToast();
  const [tab, setTab] = useState<NotificationTab>('unread');
  const [category, setCategory] = useState<NotificationFilterKey | null>(null);
  const allRead = state === '읽지 않음 없음';
  // 오프라인은 목록을 브라우저에 남기지 않는다(d5 §5.36). 다시 연결되면 처음부터 읽는다
  const items = state === '빈 화면' || state === '오프라인' ? [] : previewNotificationItems(now, allRead);
  const unread = unreadCountOf(items);
  const shown = filterNotificationItems(items, tab, category);
  const notice = (message: string) => toast(message, 'ic-info');

  if (state === '로그인 필요') {
    return (
      <>
        <NotificationsHead unread={0} />
        <div className="state" role="status">
          <span className="state-icon">
            <i className="ic ic-bell" aria-hidden="true" />
          </span>
          <h2 className="t-lg">로그인하면 알림을 볼 수 있습니다</h2>
          <p className="t-sm muted">로그인한 뒤 이 화면으로 돌아옵니다.</p>
          <Link className="btn btn-secondary" href="/login">
            로그인
          </Link>
        </div>
      </>
    );
  }

  if (state === '에러') {
    return (
      <>
        <NotificationsHead unread={0} />
        <ErrorState
          headingLevel={2}
          title="알림을 불러오지 못했습니다"
          description="다시 시도해 주세요. 계속되면 고객센터에 문의해 주세요."
          onRetry={() => notice('미리보기에서는 다시 불러오지 않습니다')}
        />
      </>
    );
  }

  return (
    <>
      <NotificationsHead
        unread={unread}
        onReadAll={unread > 0 ? () => notice('미리보기에서는 서버에 저장하지 않습니다') : undefined}
      />
      <Tabs
        label="알림 보기"
        value={tab}
        onValueChange={(value) => setTab(value === 'unread' ? 'unread' : 'all')}
        items={[
          { value: 'unread', label: '새로운 알림' },
          { value: 'all', label: '전체' },
        ]}
      >
        {() => (
          <div className="col gap-4">
            <CategoryChips value={category} onChange={setCategory} />
            {state === '오프라인' ? (
              <EmptyState icon="wifi-off" headingLevel={2} title="인터넷 연결이 없습니다" description="연결되면 불러옵니다." />
            ) : shown.length > 0 ? (
              <NotificationRows items={shown} />
            ) : (
              <EmptyState
                icon="inbox"
                headingLevel={2}
                title={tab === 'unread' ? '새로운 알림이 없습니다' : category ? '이 분류의 알림이 없습니다' : '알림이 없습니다'}
                description={tab === 'unread' ? '새 알림이 오면 여기에 보입니다.' : '예매·취소·입장 소식이 오면 여기에 모아 보여 드립니다.'}
                actions={
                  tab === 'unread' ? (
                    <button className="btn btn-secondary" type="button" onClick={() => setTab('all')}>
                      전체 알림 보기
                    </button>
                  ) : (
                    <Link className="btn btn-secondary" href="/">
                      홈으로 가기
                    </Link>
                  )
                }
              />
            )}
            {shown.length > 0 ? (
              <div className="col items-center">
                <button className="btn btn-outline" type="button" onClick={() => notice('미리보기에서는 더 불러오지 않습니다')}>
                  더 보기
                </button>
              </div>
            ) : null}
          </div>
        )}
      </Tabs>
    </>
  );
}
