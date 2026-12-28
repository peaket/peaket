'use client';
// 에디터 위에 띄우는 한 일의 결과(저장·내보내기·가져오기·채우기). 모양은 공용 띠 안내(.banner)를 따른다.

export interface Notice {
  tone: 'success' | 'warning' | 'danger';
  title: string;
  detail?: string;
}

const ICON: Record<Notice['tone'], string> = { success: 'ic-check-circle', warning: 'ic-alert', danger: 'ic-alert-circle' };

export function NoticeBar({ notice, onClose }: { notice: Notice; onClose: () => void }) {
  return (
    <div className={`banner banner-${notice.tone}`} role={notice.tone === 'danger' ? 'alert' : 'status'} style={{ alignItems: 'center' }}>
      <i className={`ic ${ICON[notice.tone]}`} aria-hidden="true" />
      <div className="banner-body" style={{ overflowWrap: 'anywhere' }}>
        <span className="banner-title" style={notice.detail === undefined ? { marginBottom: 0 } : undefined}>
          {notice.title}
        </span>
        {notice.detail}
      </div>
      <button className="icon-btn icon-btn-sm" type="button" aria-label="안내 닫기" onClick={onClose}>
        <i className="ic ic-close" aria-hidden="true" />
      </button>
    </div>
  );
}
