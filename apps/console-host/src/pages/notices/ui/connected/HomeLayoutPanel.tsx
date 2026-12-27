// 홈 구성(SCR-068 [홈 구성], d5 §7.16). 배너·테마를 표로 고치고 사유를 적어 게시한다.
// 휴대폰은 보기만 하고 작성·게시 자리에 범위 밖 안내 카드를 둔다(d5 §3.9 SCR-068 행).
// 판매 승인·기간·개수 검사는 model/home-layout.ts가 맡고, 단추는 보이기만 막는다(서버가 다시 막는다).
import { PhoneScopeCard } from '@/shared/ui/PhoneScopeCard';
import type { HomeLayoutView } from '../../model/home-layout';
import type { HomeApproval } from '../../model/home-layout-edit';
import type { NoticeLayout, NoticeRole } from '../../model/notices';
import { HomeBannerEditor } from './HomeBannerEditor';
import { HomeLayoutReadOnly } from './HomeLayoutReadOnly';
import { HomePreview } from './HomePreview';
import { HomePublishForm } from './HomePublishForm';
import { HomeThemeEditor } from './HomeThemeEditor';

interface HomeLayoutPanelProps {
  role: NoticeRole;
  layout: NoticeLayout;
  columns: 1 | 2 | 3;
  view: HomeLayoutView;
  approval?: HomeApproval;
  reason: string;
  onChange: (view: HomeLayoutView) => void;
  onReason: (reason: string) => void;
  onPublish: () => void;
  onUpload: (index: number, file: File) => void;
  onReload: () => void;
  busy: boolean;
  problem?: string | null;
}

export function HomeLayoutPanel({ role, layout, columns, view, approval, reason, onChange, onReason, onPublish, onUpload, onReload, busy, problem }: HomeLayoutPanelProps) {
  const phone = layout === 'phone';
  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="banner banner-info">
        <span className="banner-title">판매 승인된 공연만 고를 수 있습니다</span>
        배너와 테마는 operator가 한 사람으로 게시하고, 게시와 변경은 감사 로그에 남습니다. 장르별 랭킹과 지금 판매 중은 시스템이 계산하므로 여기서 고치지 않습니다.
      </div>
      {phone ? <PhoneScopeCard title="홈 구성 편집·게시" /> : null}
      {problem ? (
        <div className="banner banner-warning" role="alert">
          <span className="banner-title">게시하지 못했습니다</span>
          {problem}
          <button className="btn btn-outline btn-sm" type="button" onClick={onReload} style={{ marginLeft: 8 }}>
            새로 읽기
          </button>
        </div>
      ) : null}

      <div data-home-grid data-testid="home-grid" style={{ display: 'grid', gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gap: 12, alignItems: 'start' }}>
        {phone || role === 'viewer' ? (
          <HomeLayoutReadOnly view={view} />
        ) : (
          <>
            <HomeBannerEditor banners={view.banners} approval={approval} onChange={(banners) => onChange({ ...view, banners })} onUpload={onUpload} />
            <HomeThemeEditor themes={view.themes} approval={approval} onChange={(themes) => onChange({ ...view, themes })} />
            <div className="col" style={{ gap: 12 }}>
              <HomePreview view={view} />
              <HomePublishForm view={view} reason={reason} onReason={onReason} onPublish={onPublish} busy={busy} />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
