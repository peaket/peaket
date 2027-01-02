// 2인 승인 시연 막대(ADR-0095 결정 4, C-T47 ②③). 데모 빌드의 명령 상세에만 있다. 서버 검사를 건너뛰지 않는다:
// 왼쪽 단추는 지금 로그인한 사람으로 보통의 승인을 불러 서버가 거절하는 것을 보이고, 오른쪽 단추는 데모 도우미(tools/local/demo-approver.mjs)가
// 두 번째 총괄 책임자로 로그인·재인증해 같은 승인 API를 부른다. 이 파일은 운영 묶음에 들지 않는다(tools/web-checks/static/assets.mjs가 막는다).
import { useState } from 'react';
import { approveAsDemoApprover } from './approve-as-demo-approver';

export interface DemoApprovalBarProps {
  commandId: string;
  busy: boolean;
  /** 지금 로그인한 사람으로 승인을 부른다. 결과 글은 부르는 화면이 보인다 */
  onApproveAsMe(): void;
  onApproved(): void;
}

export function DemoApprovalBar({ commandId, busy, onApproveAsMe, onApproved }: DemoApprovalBarProps) {
  const [isWaiting, setWaiting] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  const approve = async () => {
    setWaiting(true);
    setResult(null);
    const answer = await approveAsDemoApprover(commandId);
    setWaiting(false);
    setResult(answer.isApproved ? '데모 승인자가 승인했습니다. 감사 기록에 두 사람이 따로 남습니다.' : answer.message);
    if (answer.isApproved) onApproved();
  };

  return (
    <section className="widget" aria-labelledby="h-demo-approval">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-demo-approval">
          데모 · 두 사람 승인
        </h2>
      </div>
      <div className="widget-body">
        <p className="t-sm muted">요청한 사람은 자기 명령을 승인할 수 없습니다. 먼저 내 계정으로 눌러 서버가 거절하는지 보고, 다른 총괄 책임자 계정으로 승인합니다.</p>
        <div className="row wrap" style={{ gap: 8 }}>
          <button className="btn btn-outline" type="button" disabled={busy || isWaiting} onClick={onApproveAsMe}>
            내 계정으로 승인해 보기
          </button>
          <button className="btn btn-primary" type="button" disabled={busy || isWaiting} onClick={() => void approve()}>
            {isWaiting ? '다시 인증하고 승인하는 중…' : '데모 승인자로 승인'}
          </button>
        </div>
        <p className="t-sm" role="status">
          {isWaiting ? '인증 앱 코드가 바뀔 때까지 30초쯤 걸릴 수 있습니다.' : result}
        </p>
      </div>
    </section>
  );
}
