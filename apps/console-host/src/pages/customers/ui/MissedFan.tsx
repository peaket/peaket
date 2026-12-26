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
          <p className="t-sm muted">주문번호·예매번호·회원 코드를 다시 확인해 주세요. 이름·전화번호로는 찾지 않습니다.</p>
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
        <p className="t-sm muted">CS 담당자와 operator·commander가 씁니다. 셸 메뉴에도 이 화면이 없습니다.</p>
        <Link to="/dashboard" className="btn btn-outline">
          대시보드로
        </Link>
      </div>
    </section>
  );
}
