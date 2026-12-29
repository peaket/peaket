// SCR-067 표본을 보일 수 없을 때의 자리: 회차 없음·설정 없음·읽는 중·표본 없음·기한 지남·오류(d5 §7.15).
import { EventStart } from '@/features/event-picker';
import type { Load } from '../model/use-review-load';

export function LoadNotice({ load, onRetry }: { load: Load; onRetry: () => void }) {
  switch (load.kind) {
    case 'idle':
      return (
        <div style={{ marginTop: 16 }}>
          <EventStart title="회차를 고르세요" guide="온세일이 끝난 회차를 고르면 그 회차의 표본을 검토합니다." />
        </div>
      );
    case 'config':
      return <section className="widget" role="alert"><div className="widget-body t-sm">관제 서버 주소가 설정되지 않아 표본을 불러올 수 없습니다.</div></section>;
    case 'loading':
      return <p className="t-sm muted" style={{ marginTop: 16 }}>표본을 불러오는 중…</p>;
    case 'empty':
      return (
        <section className="widget" style={{ marginTop: 16 }}>
          <div className="state" role="status">
            <span className="state-icon"><i className="ic ic-bot" aria-hidden="true" /></span>
            <h2 className="t-lg">검토할 표본이 없습니다</h2>
            <p className="t-sm muted">표본 배정 전이거나 이 회차·종류에 아직 표본이 없습니다. 다른 회차나 표본 종류를 골라 주세요.</p>
          </div>
        </section>
      );
    case 'expired':
      return (
        <section className="widget" style={{ marginTop: 16 }} role="alert">
          <div className="state">
            <h2 className="t-lg">검토 기한이 지났습니다</h2>
            <p className="t-sm muted">행동 신호는 오픈 30일 뒤 지워져 그 뒤에는 표본을 검토할 수 없습니다. 그때까지의 결과는 대시보드의 종료 후 탭에서 봅니다.</p>
          </div>
        </section>
      );
    case 'error':
      return (
        <section className="widget" style={{ marginTop: 16 }} role="alert">
          <div className="widget-body col" style={{ padding: 16, gap: 8 }}>
            <p className="t-sm">{load.message}</p>
            <div><button className="btn btn-outline" type="button" onClick={onRetry}>다시 시도</button></div>
          </div>
        </section>
      );
    default:
      return null;
  }
}
