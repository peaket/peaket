// SCR-048 검색 이름(/search-names, POL-045, search.md §11). 판매 승인과 다른 일이라 메뉴를 따로 둔다. 옛 주소(/sale-reviews?view=names)는 여기로 보낸다.
import { useChosenRole } from '@/features/preview-host';
import { NoAccess } from '@/features/screen-access';
import { opsApiAvailable } from '@/shared/api';
import { useLayout } from '@/shared/lib/layout';
import { ScreenGuide } from '@/shared/ui/ScreenGuide';
import { canAct, canRead } from '../model/sale-review';
import { SearchNamesPanel } from './SearchNamesPanel';

const TITLE = '검색 이름';

export function SearchNamesPage() {
  const role = useChosenRole();
  const isPhone = useLayout() === 'phone';
  if (role && !canRead(role)) return <NoAccess title={TITLE} role={role} who="열람자·운영자·총괄 책임자·CS 담당자" />;
  if (!opsApiAvailable()) {
    return (
      <section className="widget" role="alert">
        <div className="widget-body t-sm">관제 서버 주소가 설정되지 않아 검색 이름을 불러올 수 없습니다.</div>
      </section>
    );
  }
  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="page-head">
        <div className="col" style={{ gap: 4 }}>
          <h1>{TITLE}</h1>
          <p className="t-sm muted">팬이 줄임말이나 다른 표기로 검색해도 찾히게, 아티스트와 공연장에 다른 이름을 붙이는 곳입니다. 화면에 보이는 공연 정보는 바뀌지 않습니다.</p>
        </div>
      </div>
      <ScreenGuide
        title="언제 쓰나요?"
        steps={[
          { title: '결과가 없던 검색어 보기', text: '왼쪽에 팬이 찾았지만 아무것도 나오지 않은 말이 많은 순서로 나옵니다.' },
          { title: '누구를 찾은 말인지 고르기', text: '검색어를 누르면 오른쪽에서 같은 말로 아티스트와 공연장을 찾습니다.' },
          { title: '다른 이름으로 더하기', text: '예를 들어 아티스트 이름을 줄여 부르는 말을 더하면, 다음부터 그 말로 검색해도 공연이 나옵니다.' },
        ]}
      />
      <SearchNamesPanel canEdit={canAct(role) && !isPhone} isPhone={isPhone} canSeeZeroResults={role !== 'cs_agent' && role !== 'cs_lead'} />
    </div>
  );
}
