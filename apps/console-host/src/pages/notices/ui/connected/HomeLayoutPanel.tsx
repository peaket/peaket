// 홈 구성(SCR-068 [홈 구성], d5 §7.16). 배너·테마를 표로 고치고 사유를 적어 게시한다.
// 휴대폰은 보기만 하고 작성·게시 자리에 범위 밖 안내 카드를 둔다(d5 §3.9 SCR-068 행).
// 판매 승인·기간·개수 검사는 model/home-layout.ts가 맡고, 단추는 보이기만 막는다(서버가 다시 막는다).
import { useMemo } from 'react';
import { PhoneScopeCard } from '@/shared/ui/PhoneScopeCard';
import type { ApprovedProduction, HomeLayoutView } from '../../model/home-layout';
import type { HomeApproval } from '../../model/home-layout-edit';
import type { NoticeLayout, NoticeRole } from '../../model/notices';
import { HomeBannerEditor } from './HomeBannerEditor';
import { HomeConflictBanner } from './HomeConflictBanner';
import { HomeLayoutReadOnly } from './HomeLayoutReadOnly';
import { HomePreview } from './HomePreview';
import { HomePublishForm } from './HomePublishForm';
import { HomeThemeEditor } from './HomeThemeEditor';
import { productionNames } from './production-name';

interface HomeLayoutPanelProps {
  role: NoticeRole;
  layout: NoticeLayout;
  columns: 1 | 2 | 3;
  view: HomeLayoutView;
  approval?: HomeApproval;
  productions?: readonly ApprovedProduction[];
  previews?: Readonly<Record<string, string>>;
  /** 고치는 사이 다른 운영자가 저장한 구성 */
  conflict?: HomeLayoutView | null;
  reason: string;
  onChange: (view: HomeLayoutView) => void;
  onReason: (reason: string) => void;
  onPublish: () => void;
  onUpload: (index: number, file: File) => void;
  onReload: () => void;
  onKeepMine?: () => void;
  busy: boolean;
  problem?: string | null;
}

const NO_PRODUCTIONS: readonly ApprovedProduction[] = [];
const NO_PREVIEWS: Readonly<Record<string, string>> = {};
const noop = () => undefined;

export function HomeLayoutPanel({ role, layout, columns, view, approval, productions = NO_PRODUCTIONS, previews = NO_PREVIEWS, conflict = null, reason, onChange, onReason, onPublish, onUpload, onReload, onKeepMine = noop, busy, problem }: HomeLayoutPanelProps) {
  const phone = layout === 'phone';
  const nameOf = useMemo(() => productionNames(productions), [productions]);
  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="banner banner-info">
        <div className="banner-body">
          <span className="banner-title">팬 웹 첫 화면에 크게 보이는 배너와, 그 아래 기획전 줄을 정합니다</span>
          게시하면 팬 웹 첫 화면이 이 내용으로 통째로 바뀝니다. 판매 승인된 공연만 고를 수 있습니다. 배너와 테마는 운영자나 총괄 책임자가 한 사람으로 게시하고, 게시와 변경은 감사 로그에 남습니다. 장르별 랭킹과 지금 판매 중은 시스템이 계산하므로 여기서 고치지 않습니다.
        </div>
      </div>
      {phone ? <PhoneScopeCard title="홈 구성 편집·게시" /> : null}
      {conflict ? <HomeConflictBanner saved={conflict} onTakeSaved={onReload} onKeepMine={onKeepMine} /> : null}
      {problem && !conflict ? (
        <div className="banner banner-warning" role="alert">
          <div className="banner-body">
            <span className="banner-title">저장하지 못했습니다</span>
            {problem}
          </div>
          <button className="btn btn-outline btn-sm" type="button" onClick={onReload}>
            새로 읽기(고치던 내용 버림)
          </button>
        </div>
      ) : null}

      <div data-home-grid data-testid="home-grid" style={{ display: 'grid', gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gap: 12, alignItems: 'start' }}>
        {phone || role === 'viewer' ? (
          <HomeLayoutReadOnly view={view} nameOf={nameOf} />
        ) : (
          <>
            <HomeBannerEditor banners={view.banners} approval={approval} productions={productions} nameOf={nameOf} previews={previews} onChange={(banners) => onChange({ ...view, banners })} onUpload={onUpload} busy={busy} />
            <HomeThemeEditor themes={view.themes} approval={approval} productions={productions} nameOf={nameOf} onChange={(themes) => onChange({ ...view, themes })} />
            <div className="col" style={{ gap: 12 }}>
              <HomePreview view={view} nameOf={nameOf} previews={previews} />
              <HomePublishForm view={view} approval={approval} reason={reason} onReason={onReason} onPublish={onPublish} busy={busy} />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
