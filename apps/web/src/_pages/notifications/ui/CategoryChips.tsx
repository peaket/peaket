'use client';
// SCR-072 분류 칩(d5 §5.36). 예매·결제·취소·환불·양도·입장·문의·보안·공연 알림·광고를 한 줄로 두고,
// 좁은 화면에서는 가로로 밀어 본다. 방향키·Home·End로 칩 사이를 옮기면 그 칩을 고른다(roving tabindex).
import { useRef, type KeyboardEvent } from 'react';
import { cx } from '@/shared/lib/cx';
import { NOTIFICATION_CATEGORY_FILTERS, type NotificationFilterKey } from '../model/inbox';

interface ChipChoice {
  key: NotificationFilterKey | null;
  label: string;
}

const CHOICES: readonly ChipChoice[] = [{ key: null, label: '전체' }, ...NOTIFICATION_CATEGORY_FILTERS.map((f) => ({ key: f.key, label: f.label }))];

export interface CategoryChipsProps {
  value: NotificationFilterKey | null;
  onChange: (value: NotificationFilterKey | null) => void;
}

export function CategoryChips({ value, onChange }: CategoryChipsProps) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let next: number | null = null;
    if (event.key === 'ArrowRight') next = (index + 1) % CHOICES.length;
    else if (event.key === 'ArrowLeft') next = (index - 1 + CHOICES.length) % CHOICES.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = CHOICES.length - 1;
    if (next === null) return;
    event.preventDefault();
    refs.current[next]?.focus();
    onChange(CHOICES[next]?.key ?? null);
  };

  return (
    <div className="row gap-2 overflow-x-auto pb-1" role="group" aria-label="알림 분류">
      {CHOICES.map((choice, index) => {
        const selected = choice.key === value;
        return (
          <button
            key={choice.key ?? 'all'}
            ref={(el) => {
              refs.current[index] = el;
            }}
            className={cx('chip chip-sm', selected && 'is-selected')}
            type="button"
            aria-pressed={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(choice.key)}
            onKeyDown={(event) => onKeyDown(event, index)}
          >
            {choice.label}
          </button>
        );
      })}
    </div>
  );
}
