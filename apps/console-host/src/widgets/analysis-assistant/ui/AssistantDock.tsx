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

export function AssistantDock() {
  const { session, scope } = useHost();
  const { pathname } = useLocation();
  const isOpen = useAssistantStore((s) => s.isOpen);
  const isWide = useAssistantStore((s) => s.isWide);
  const isHiddenByScreen = useAssistantStore((s) => s.isHidden);
  const isShown = canUseAssistant(session.role) && !isHiddenByScreen && !isInvestigation(pathname);
  const isWideOpen = isShown && isOpen && isWide;
  const button = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);

  // 넓게 볼 때는 본문을 덮지 않고 옆으로 민다(assistant.css)
  useEffect(() => {
    if (!isWideOpen) return undefined;
    const { dataset } = document.documentElement;
    dataset.assistant = 'wide';
    return () => void delete dataset.assistant;
  }, [isWideOpen]);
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
