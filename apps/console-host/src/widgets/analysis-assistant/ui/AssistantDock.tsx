// 화면 오른쪽 아래의 분석 도우미 단추(d5 §7.2, ADR-0669 결정 1). 급한 조작과 경보를 가리는 두 탭과 부정 거래 조사에서는 숨긴다.
import { Suspense, lazy, useEffect, useRef } from 'react';
import { useLocation } from 'react-router';
import { useHost } from '@/features/preview-host';
import { canUseAssistant } from '../model/assistant-queries';
import { assistant, useAssistantStore } from '../model/assistant-store';
import '../assistant.css';

const AssistantWindow = lazy(() => import(/* webpackChunkName: "analysis-assistant" */ './AssistantWindow').then((m) => ({ default: m.AssistantWindow })));

/** 계정과 IP를 질문에 옮겨 적어 밖으로 보내는 일을 막는다 */
const isInvestigation = (pathname: string): boolean => pathname === '/investigations' || pathname.startsWith('/investigations/');

/** 본문이 비켜 줄 자리. 비킬 것이 없으면 undefined */
function layoutOf({ isShown, isOpen, isWide }: { isShown: boolean; isOpen: boolean; isWide: boolean }): 'button' | 'wide' | undefined {
  if (!isShown) return undefined;
  if (!isOpen) return 'button';
  return isWide ? 'wide' : undefined;
}

export function AssistantDock() {
  const { session, scope } = useHost();
  const { pathname } = useLocation();
  const isOpen = useAssistantStore((s) => s.isOpen);
  const isWide = useAssistantStore((s) => s.isWide);
  const isHiddenByScreen = useAssistantStore((s) => s.isHidden);
  const isShown = canUseAssistant(session.role) && !isHiddenByScreen && !isInvestigation(pathname);
  const layout = layoutOf({ isShown, isOpen, isWide });
  const button = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);

  // 본문이 도우미에 덮이지 않게 자리를 비운다: 단추만 있으면 아래쪽, 넓게 볼 때는 옆쪽(assistant.css)
  useEffect(() => {
    if (!layout) return undefined;
    const { dataset } = document.documentElement;
    dataset.assistant = layout;
    return () => void delete dataset.assistant;
  }, [layout]);
  // 접으면 초점이 단추로 돌아온다
  useEffect(() => {
    if (wasOpen.current && !isOpen) button.current?.focus();
    wasOpen.current = isOpen;
  }, [isOpen]);

  if (!isShown) return null;
  if (isOpen) {
    return (
      <Suspense fallback={null}>
        <AssistantWindow screenEventId={scope.eventId} />
      </Suspense>
    );
  }
  return (
    <button ref={button} className="assistant-button" type="button" aria-label="분석 도우미 열기" onClick={() => assistant.open()}>
      <i className="ic ic-chart" aria-hidden="true" />
    </button>
  );
}
