// SCR-047 쓰기의 결과. 상세가 길어 단추를 누른 곳에서도 보이게 위에 붙어 따라온다.
import type { DeskNotice } from '../model/use-cancellation-desk';

export function NoticeBanner({ notice, onClose }: { notice: DeskNotice; onClose(): void }) {
  const isOk = notice.tone === 'ok';
  return (
    <div className={`banner ${isOk ? 'banner-info' : 'banner-warning'} cs-cancel-notice`}>
      <div className="banner-body" role={isOk ? 'status' : 'alert'}>
        {notice.text}
      </div>
      <button className="btn btn-ghost btn-sm" type="button" onClick={onClose}>
        알림 닫기
      </button>
    </div>
  );
}
