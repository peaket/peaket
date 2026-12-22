// 공연 문맥 화면의 없는 공연 안내(d5 §3.2). 꼴이 틀린 공연 주소와 서버가 404로 답한 공연(없음·다른 판매자)에 같은 글을 보인다.
import Link from 'next/link';
import { routes } from '@/shared/config/routes';

export function EventNotFound() {
  return (
    <section className="card state">
      <h1 className="t-lg">공연을 찾을 수 없습니다</h1>
      <p className="t-sm muted">없는 공연이거나 다른 파트너의 공연입니다.</p>
      <Link className="btn btn-outline" href={routes.events()}>
        공연 관리로 돌아가기
      </Link>
    </section>
  );
}
