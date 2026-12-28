// '내 승인 대기' 링크(/commands?view=approvals)로 들어오면 승인할 명령을 바로 연다. 둘 이상이면 목록에서 고르게 둔다.
import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router';
import type { LiveHostState } from '@/shared/model/live-host';

/** 돌려주는 값은 지금 '내 승인 대기' 주소인가 */
export function useApprovalsLink({ pending, known }: LiveHostState['commands'], onOpen: (commandId: string) => void): boolean {
  const { key, search } = useLocation();
  const isAsked = new URLSearchParams(search).get('view') === 'approvals';
  /** 한 번 답한 이동. 그 뒤 승인 대기가 바뀌어도 화면을 저절로 옮기지 않는다 */
  const answeredKey = useRef<string | null>(null);
  useEffect(() => {
    if (!isAsked || !known || answeredKey.current === key) return;
    answeredKey.current = key;
    if (pending.length === 1) onOpen(pending[0]!.commandId);
  }, [isAsked, known, key, pending, onOpen]);
  return isAsked;
}
