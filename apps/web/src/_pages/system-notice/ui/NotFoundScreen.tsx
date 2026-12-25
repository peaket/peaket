// SCR-059 시스템 안내 '404'(d5 §5.33, 보드 SCR-059 '404'). 묶음별 not-found.tsx와 global-not-found.tsx가 함께 쓴다.
// 상태 표시(404)를 함께 그린다(ADR-0201). 앞 서버는 위 서버가 200인 HTML에서만 그 표시로 상태를 맞춘다. 화면 안 notFound()는 이 화면이
// 화면 데이터로만 흘러 표시가 HTML에 실리지 않으므로, 없는 값이 많이 오는 경로는 proxy가 먼저 거른다(공연 상세, ADR-0201 결정 3).
import { SystemNoticeMain } from './ServerErrorCard';
import { SystemNoticeCard } from './SystemNoticeCard';

export function NotFoundScreen() {
  // 404는 헤더·푸터 없는 문서 본문만 보인다(소유자 결정 2026-12-14). 루트 문서의 CSS·글꼴은 그대로 쓴다.
  return (
    <>
      <meta name="peaket-status" content="404" />
      {/* 셸이 없으므로 카드를 화면 한가운데 둔다 */}
      <div className="col min-h-dvh justify-center">
        <SystemNoticeMain>
          <SystemNoticeCard variant="404" />
        </SystemNoticeMain>
      </div>
    </>
  );
}
