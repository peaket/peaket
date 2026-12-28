// SCR-028 운영자 로그인 연결 화면(/login, FR-028, POL-020). 보드(SCR-028-d·t·m)는 ?state= 미리보기에서만 쓰고,
// 실제 경로는 이 화면이 openapi POST /v1/ops/auth/sessions 두 단계와 GET /v1/ops/auth/sessions/me를 부른다.
// 실패·잠금·역할 없음·세션 종료는 보드의 상태 이름과 같은 카드로 옮긴다(계약에 있는 코드만, model/login.ts).
import { useEffect } from 'react';
import { useSearchParams } from 'react-router';
import { isForeignDocument, openDocument, returnPlaceOf } from '@/shared/lib/login-document';
import { useDocumentTitle } from '@/shared/lib/title';
import { useLoginFlow } from '../model/use-login-flow';
import { useHumanCheck } from './HumanCheck';
import { LoginCard } from './LoginCard';
import { LockedCard, NoRoleCard, ProtectedCard } from './LoginStateCards';

export function ConnectedLogin() {
  const [params] = useSearchParams();
  // 동의는 단계를 오가도 남아야 해서 1단계 부품이 아니라 화면이 갖는다
  const human = useHumanCheck();
  const flow = useLoginFlow({ notice: params.get('notice'), returnTo: returnPlaceOf(params.get('next')), clearHumanCheck: human.clear });
  useDocumentTitle('운영자 로그인');

  // 다른 화면에서 앱 안 이동으로 왔으면 문서를 새로 연다. 로그인 문서만 사람 확인 도구를 띄울 수 있는 CSP를 받는다(ADR-0590)
  useEffect(() => {
    if (isForeignDocument()) openDocument(`${window.location.pathname}${window.location.search}`);
  }, []);

  switch (flow.stage) {
    case 'locked':
      return <LockedCard flow={flow} />;
    case 'protected':
      return <ProtectedCard flow={flow} />;
    case 'no-role':
      return <NoRoleCard flow={flow} />;
    default:
      return <LoginCard flow={flow} human={human} />;
  }
}
