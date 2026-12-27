// 초대 메일 링크를 언제 읽는가(/invite#token=, d5 §6.1 ④). 읽고 지우는 법은 invite-token.ts에 있다.
import { useEffect, useRef } from 'react';
import { forgetInviteLinkInRouter, takeInviteLink } from './invite-token';

export interface InviteLinkHandlers {
  onToken: (token: string) => void;
  /** 쓸 수 있는 링크가 없다(직접 열었거나 잘렸다) */
  onNoLink: () => void;
}

/** 화면이 열릴 때 한 번, 그 뒤에는 조각이 바뀔 때마다 읽는다. 처음 그림의 함수를 계속 부르므로 넘기는 함수는 ref와 setState만 써야 한다 */
export function useInviteLink({ onToken, onNoLink }: InviteLinkHandlers): void {
  // StrictMode는 효과를 두 번 돌린다. 주소는 처음 한 번만 읽고 초대도 한 번만 시작한다
  const linkRead = useRef(false);

  useEffect(() => {
    const read = (whenNone: () => void) => {
      const link = takeInviteLink(window);
      if (link.kind === 'none') whenNone();
      else if (link.kind === 'broken') onNoLink();
      else onToken(link.token);
    };
    if (!linkRead.current) {
      linkRead.current = true;
      read(onNoLink);
    }
    const settleAddress = () => setTimeout(() => forgetInviteLinkInRouter(window), 0);
    let timer = settleAddress();
    // 이 화면이 열린 탭에 초대 링크를 붙여 넣으면 조각만 바뀌어 화면이 다시 열리지 않는다. 그때도 읽고 지운다
    const onHashChange = () => {
      read(() => {});
      clearTimeout(timer);
      timer = settleAddress();
    };
    window.addEventListener('hashchange', onHashChange);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('hashchange', onHashChange);
    };
    // 처음 그린 뒤 한 번만 건다
  }, []);
}
