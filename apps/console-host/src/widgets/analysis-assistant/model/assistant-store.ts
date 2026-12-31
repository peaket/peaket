// 분석 도우미 창의 상태(d5 §7.2 '분석 도우미'). 메뉴를 옮겨도 대화가 이어지도록 화면 밖에 둔다.
import { useEffect } from 'react';
import { create } from 'zustand';

export type AssistantView = 'chat' | 'history' | 'reviews' | 'settings';

interface AssistantState {
  isOpen: boolean;
  isWide: boolean;
  /** 급한 조작을 가리지 않게 단추까지 숨긴 화면 */
  isHidden: boolean;
  view: AssistantView;
  /** 이 대화가 묻는 회차. 화면의 회차가 바뀌어도 저절로 바꾸지 않는다 */
  eventId: string | null;
  conversationId: string | null;
  /** 리포트의 [이 차트에 대해 묻기]가 채워 둔 글 */
  draft: string;
}

const CLOSED: AssistantState = { isOpen: false, isWide: false, isHidden: false, view: 'chat', eventId: null, conversationId: null, draft: '' };

export const useAssistantStore = create<AssistantState>()(() => CLOSED);
const set = useAssistantStore.setState;

export const assistant = {
  open: (draft = '') => set((s) => ({ isOpen: true, view: 'chat', draft: draft || s.draft })),
  close: () => set({ isOpen: false }),
  toggleWide: () => set((s) => ({ isWide: !s.isWide })),
  show: (view: AssistantView) => set({ view }),
  setDraft: (draft: string) => set({ draft }),
  startOver: (eventId: string | null) => set({ eventId, conversationId: null, view: 'chat' }),
  continueWith: (eventId: string, conversationId: string) => set({ eventId, conversationId, view: 'chat' }),
  /** 다른 사람이 로그인하면 앞 사람의 대화를 버린다 */
  forget: () => set(CLOSED),
};

/** 대시보드의 [T=0]·[판매 중] 탭처럼 도우미가 가리면 안 되는 화면이 부른다 */
export function useHideAssistant(isHidden: boolean): void {
  useEffect(() => {
    set({ isHidden });
    return () => set({ isHidden: false });
  }, [isHidden]);
}
