'use client';
// 화면 제목 옆의 동그란 i 안내 아이콘. 설명은 아이콘만 보이고 마우스를 올리거나 초점을 가져가면 기존 제목 아래 설명 글이 툴팁으로 보여 준다.
// 설명 요소는 숨어 있어도 DOM에 있어 기존 aria-describedby 참조(id)가 깨지지 않게 둔다. Esc·바깥 누르기로 닫는다.
import { createElement, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

const h = createElement;

/** 열린 풍선과 화면 가장자리 사이에 남기는 폭(px). 풍선의 최대 폭(globals.css의 100vw - 32px)과 짝이다 */
const EDGE_GAP = 16;

/** 제목 길이에 따라 버튼 자리가 다르므로, 연 풍선이 화면 오른쪽을 넘는 만큼 왼쪽으로 옮긴다(왼쪽 가장자리는 넘지 않는다) */
function keepInView(bubble: HTMLElement): void {
  bubble.style.setProperty('--tip-shift', '0px');
  const { left, width } = bubble.getBoundingClientRect();
  const overRight = left + width + EDGE_GAP - document.documentElement.clientWidth;
  if (overRight > 0) bubble.style.setProperty('--tip-shift', `${-Math.min(overRight, Math.max(0, left - EDGE_GAP))}px`);
}

export interface InfoTipProps {
  /** 제목 아래 있던 설명 */
  description: ReactNode;
  /** 화면 이름. 버튼의 접근 가능한 이름을 만든다(예: '내 계정 안내') */
  label: string;
  /** 기존 설명 문단의 id. 다른 버튼의 aria-describedby가 가리키던 값을 그대로 잇는다. */
  id?: string;
}

export function InfoTip({ description, label, id }: InfoTipProps) {
  const autoId = useId();
  const tipId = id ?? `${autoId}-tip`;
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const bubbleRef = useRef<HTMLSpanElement>(null);

  // 그리기 전에 옮겨야 화면이 가로로 한 번 밀렸다 돌아오지 않는다
  useLayoutEffect(() => {
    if (open && bubbleRef.current) keepInView(bubbleRef.current);
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
    };
  }, [open]);

  return h(
    'span',
    { ref: wrapRef, className: 'partner-info-tip' },
    h(
      'button',
      {
        type: 'button',
        className: open ? 'partner-info-tip-button is-open' : 'partner-info-tip-button',
        'aria-label': `${label} 안내`,
        'aria-describedby': tipId,
        onMouseEnter: () => setOpen(true),
        onMouseLeave: () => setOpen(false),
        onFocus: () => setOpen(true),
        onBlur: () => setOpen(false),
      },
      h('i', { className: 'ic ic-info ic-16', 'aria-hidden': 'true' }),
    ),
    h(
      'span',
      { ref: bubbleRef, className: open ? 'partner-info-tip-bubble is-open' : 'partner-info-tip-bubble', id: tipId, role: 'tooltip' },
      description,
    ),
  );
}
