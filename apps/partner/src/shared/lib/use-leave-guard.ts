'use client';
// 저장하지 않은 것이 있는 화면을 떠나기 전에 묻는다. 문서를 떠나는 것은 브라우저가 묻고(beforeunload), 앱 안 링크는 화면이 대화상자로 묻는다.
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { sameTabLink } from './same-tab-link';

export interface LeaveGuard {
  /** 묻는 중이다. 대화상자를 연다 */
  isAsking: boolean;
  stay: () => void;
  leave: () => void;
}

export function useLeaveGuard(hasUnsaved: boolean): LeaveGuard {
  const router = useRouter();
  const [target, setTarget] = useState<string | null>(null);
  // 떠나기로 한 뒤에는 브라우저가 다시 묻지 않게 한다
  const isLeaving = useRef(false);

  useEffect(() => {
    if (!hasUnsaved) return undefined;
    const onUnload = (e: BeforeUnloadEvent) => {
      if (isLeaving.current) return;
      e.preventDefault();
      e.returnValue = '';
    };
    const onClick = (e: MouseEvent) => {
      const link = sameTabLink(e);
      if (!link) return;
      e.preventDefault();
      e.stopPropagation();
      setTarget(link.pathname + link.search + link.hash);
    };
    window.addEventListener('beforeunload', onUnload);
    window.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('beforeunload', onUnload);
      window.removeEventListener('click', onClick, true);
    };
  }, [hasUnsaved]);

  return {
    isAsking: target !== null,
    stay: () => setTarget(null),
    leave: () => {
      if (target === null) return;
      isLeaving.current = true;
      setTarget(null);
      router.push(target);
    },
  };
}
