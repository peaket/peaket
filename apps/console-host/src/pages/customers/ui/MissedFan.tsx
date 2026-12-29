// SCR-066 계정을 보일 수 없을 때의 자리: 찾는 계정이 없거나 팬 조회 권한이 없다.
import { Link } from 'react-router';
import type { MissedWhy } from '../model/use-fan-search';

export function MissedFan({ why }: { why: MissedWhy }) {
  if (why === 'not-found') {
    return (
      <section className="widget" aria-labelledby="h-none">
        <div className="state" role="status">
          <span className="state-icon">
            <i className="ic ic-search" aria-hidden="true" />
          </span>
          <h2 className="t-lg" id="h-none">
            찾는 계정이 없습니다
          </h2>
          <p className="t-sm muted">
            이름·휴대폰 번호·이메일은 전체가 똑같아야 나옵니다. 이름은 팬이 계정에 저장한 예매자 이름과 견주므로, 이름으로 나오지 않으면 휴대폰 번호나 주문번호로 찾아 주세요.
          </p>
        </div>
      </section>
    );
  }
  return (
    <section className="widget" role="status">
      <div className="state">
        <span className="state-icon">
          <i className="ic ic-lock" aria-hidden="true" />
        </span>
        <h2 className="t-lg">팬 조회를 볼 권한이 없습니다</h2>
        <p className="t-sm muted">CS 담당자와 운영자·총괄 책임자가 씁니다.</p>
        <Link to="/dashboard" className="btn btn-outline">
          대시보드로
        </Link>
      </div>
    </section>
  );
}
