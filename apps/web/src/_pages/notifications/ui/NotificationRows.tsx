'use client';
// SCR-072 목록(d5 §5.36). 항목 하나는 링크 하나이고 이름에 분류·제목·시각·읽음 여부를 넣는다.
// 안 읽음은 색만이 아니라 점과 '읽지 않음' 글자로 함께 알린다. 서버가 만든 제목·본문은 그대로 글자로 그린다.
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
                'card row items-start gap-3 px-4 py-3.5 transition-opacity duration-300 motion-reduce:transition-none md:gap-4 md:px-5 md:py-4',
                item.unread ? 'opacity-100' : 'opacity-75',
              )}
              href={item.href}
              // 읽음 처리 뒤 화면이 스스로 옮긴다: DocumentNavigation이 먼저 가로채지 않게 한다
              data-self-navigate={onOpen ? '' : undefined}
              aria-busy={busy || undefined}
              aria-label={`${item.categoryLabel}, ${item.title}, ${item.timeText}${item.unread ? ', 읽지 않음' : ''}`}
              style={{ color: 'inherit', textDecoration: 'none' }}
              onClick={(event) => handleClick(event, item)}
            >
              <span
                aria-hidden="true"
                className="grid shrink-0 place-items-center"
                style={{ width: 36, height: 36, borderRadius: 999, background: 'var(--fill-weak)' }}
              >
                <i className={`ic ic-${item.icon}`} aria-hidden="true" />
              </span>
              <span className="col grow" style={{ gap: 4, minWidth: 0 }}>
                <span className="row wrap items-center" style={{ gap: 6 }}>
                  <span className="badge badge-outline">{item.categoryLabel}</span>
                  {item.unread ? (
                    <span className="badge badge-primary">
                      <span aria-hidden="true" style={{ display: 'inline-block', width: 6, height: 6, borderRadius: 999, background: 'currentColor' }} />
                      읽지 않음
                    </span>
                  ) : null}
                  {busy ? <span className="t-xs muted">읽음으로 바꾸는 중</span> : null}
                </span>
                <span className="t-md fw-b">{item.title}</span>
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
