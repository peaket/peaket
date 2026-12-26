// F-04-15 SCR-071 사건 작업대 운영 연결(동결 로컬, LCH-310).
// 이 파일은 주소의 사건을 고르기만 한다. 사건 하나의 읽기와 처리는 CaseWorkspace가 갖는다.
import { useParams } from 'react-router';
import { opsApiAvailable } from '@/shared/api';
import { CaseWorkspace } from './CaseWorkspace';

export function ConnectedPage() {
  const { caseId = '' } = useParams();
  if (!opsApiAvailable()) return <p className="state">관제 API 주소가 설정되지 않았습니다.</p>;
  // 사건을 옮기면 새로 연다: 앞 사건에서 연 IP 원문과 고른 계정이 다음 사건에 남지 않는다(UI-03)
  return <CaseWorkspace key={caseId} caseId={caseId} />;
}
