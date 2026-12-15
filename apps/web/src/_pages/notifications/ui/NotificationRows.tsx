'use client';
// SCR-072 목록(d5 §5.36). 항목 하나는 링크 하나이고 이름에 분류·제목·시각·읽음 여부를 넣는다.
// 새 알림은 바탕색·굵은 제목·'새 알림' 배지로, 읽은 알림은 흰 바탕과 보통 굵기로 보인다(색만으로 나누지 않는다, 소유자 결정 2026-12-14). 서버가 만든 제목·본문은 그대로 글자로 그린다.
import type { MouseEvent } from 'react';
import { cx } from '@/shared/lib/cx';
import type { NotificationItem } from '../model/inbox';

export interface NotificationRowsProps {
  items: readonly NotificationItem[];
  /** 읽음 표시를 서버에 보내는 중인 항목 */
  busyId?: string | null;
  /** 있으면 항목을 누를 때 화면이 읽음 처리 뒤 이동을 맡는다. 없으면 링크가 그대로 이동한다(미리보기) */
  onOpen?: (item: NotificationItem) => void;
}

export function NotificationRows({ items, busyId = null, onOpen }: NotificationRowsProps) {
  const handleClick = (event: MouseEvent<HTMLAnchorElement>, item: NotificationItem) => {
    if (!onOpen) return;
    // 새 탭·새 창으로 열기(보조키·가운데 버튼)는 브라우저에 맡긴다
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onOpen(item);
  };

  return (
    <ul className="col gap-2" aria-label="알림 목록" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
      {items.map((item) => {
        const busy = busyId === item.id;
        return (
          <li key={item.id}>
            <a
              className={cx(
                'card row items-start gap-3 px-4 py-3.5 md:gap-4 md:px-5 md:py-4',
                item.unread && 'border-(--border-primary)! bg-(--primary-subtle)!',
              )}
              href={item.href}
              // 읽음 처리 뒤 화면이 스스로 옮긴다: DocumentNavigation이 먼저 가로채지 않게 한다
              data-self-navigate={onOpen ? '' : undefined}
              aria-busy={busy || undefined}
              aria-label={`${item.categoryLabel}, ${item.title}, ${item.timeText}${item.unread ? ', 새 알림' : ', 읽은 알림'}`}
              style={{ color: 'inherit', textDecoration: 'none' }}
              onClick={(event) => handleClick(event, item)}
            >
              <span
                aria-hidden="true"
                className="grid shrink-0 place-items-center"
                style={{ width: 36, height: 36, borderRadius: 999, ...(item.unread ? { background: 'var(--primary)', color: 'var(--text-on-primary)' } : { background: 'var(--fill-weak)', color: 'var(--text-muted)' }) }}
              >
                <i className={`ic ic-${item.icon}`} aria-hidden="true" />
              </span>
              <span className="col grow" style={{ gap: 4, minWidth: 0 }}>
                <span className="row wrap items-center" style={{ gap: 6 }}>
                  <span className="badge badge-outline">{item.categoryLabel}</span>
                  {item.unread ? (
                    <span className="badge" style={{ background: 'var(--primary)', color: 'var(--text-on-primary)' }}>
                      새 알림
                    </span>
                  ) : null}
                  {busy ? <span className="t-xs muted">읽음으로 바꾸는 중</span> : null}
                </span>
                <span className={item.unread ? 't-md fw-b' : 't-md'} style={item.unread ? undefined : { fontWeight: 500 }}>
                  {item.title}
                </span>
                {item.body ? <span className="t-sm muted line-clamp-2">{item.body}</span> : null}
                <span className="t-xs muted">{item.timeText}</span>
              </span>
            </a>
          </li>
        );
      })}
    </ul>
  );
}
