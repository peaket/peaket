// 고치는 사이 다른 운영자가 홈 구성을 저장했다(412). 고치던 내용을 지우지 않고, 저장된 구성을 보여 준 뒤 어느 쪽에서 이어 갈지 고르게 한다.
import { StaffName } from '@/features/staff-name';
import { kstDateTime } from '@/shared/lib/kst';
import type { HomeLayoutView } from '../../model/home-layout';

export interface HomeConflictBannerProps {
  saved: HomeLayoutView;
  onTakeSaved(): void;
  onKeepMine(): void;
}

const namesText = (names: readonly string[]): string => (names.length > 0 ? names.join(', ') : '없음');

export function HomeConflictBanner({ saved, onTakeSaved, onKeepMine }: HomeConflictBannerProps) {
  return (
    <div className="banner banner-warning" role="alert">
      <div className="banner-body">
        <span className="banner-title">다른 운영자가 먼저 저장했습니다. 고치던 내용은 그대로 있습니다</span>
        <p>
          <StaffName accountId={saved.updatedBy} /> · {kstDateTime(saved.updatedAt)}에 저장한 구성: 배너 {saved.banners.length}장({namesText(saved.banners.map((b) => b.title ?? '제목 없음'))}), 테마 {saved.themes.length}개(
          {namesText(saved.themes.map((t) => t.name))})
        </p>
        <div className="row wrap" style={{ gap: 8, marginTop: 8 }}>
          <button className="btn btn-outline btn-sm" type="button" onClick={onTakeSaved}>
            저장된 구성으로 바꾸기(고치던 내용 버림)
          </button>
          <button className="btn btn-outline btn-sm" type="button" onClick={onKeepMine}>
            고치던 내용으로 이어 가기(게시하면 덮어씀)
          </button>
        </div>
      </div>
    </div>
  );
}
