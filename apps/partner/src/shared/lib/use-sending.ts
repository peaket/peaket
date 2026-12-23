'use client';
// 보내기 버튼의 잠금. 버튼을 끄는 것만으로는 다시 그려지기 전의 두 번째 누름(같은 틱, 리더기의 겹친 Enter)을 막지 못한다.
import { useRef, useState } from 'react';

/** 보내는 동안 다시 부르면 아무 일도 하지 않는다 */
export function useSending() {
  const isLocked = useRef(false);
  const [isSending, setIsSending] = useState(false);

  async function send(job: () => Promise<void>): Promise<void> {
    if (isLocked.current) return;
    isLocked.current = true;
    setIsSending(true);
    try {
      await job();
    } finally {
      isLocked.current = false;
      setIsSending(false);
    }
  }

  return { isSending, send };
}
