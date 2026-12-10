// SCR-073 알림 템플릿 관리(?state= 미리보기). 실제 경로는 ConnectedPage, 미리보기만 디자인 보드를 그린다.
// d5 §7.20: /notifications/templates, 상세 /notifications/templates/[templateId].
import { useSearchParams } from 'react-router';
import { ConnectedPage } from './ConnectedPage';
import { PreviewBoard } from './PreviewBoard';

export function Page() {
  const [sp] = useSearchParams();
  return __PREVIEW__ && sp.get('state') ? <PreviewBoard /> : <ConnectedPage />;
}
