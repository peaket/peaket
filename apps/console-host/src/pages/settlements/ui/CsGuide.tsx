// SCR-049를 CS 담당자가 주소로 열었을 때(d5 §7.10 'CS 담당자' 행).
import { Link } from 'react-router';
import { PermissionDenied } from '@peaket/ds/PermissionDenied';

export function CsGuide() {
  return (
    <section className="widget" aria-label="정산 지급">
      <PermissionDenied
        variant="inline"
        headingLevel={1}
        title="정산 지급은 관제 역할이 봅니다"
        description="정산 이의는 CS 처리함에서 처리합니다."
        actions={
          <Link className="btn btn-outline" to="/cs/inbox">
            CS 처리함으로
          </Link>
        }
        style={{ padding: '64px 16px' }}
      />
    </section>
  );
}
