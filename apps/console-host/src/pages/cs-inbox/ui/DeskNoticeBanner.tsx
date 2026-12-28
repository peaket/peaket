// SCR-045 쓰기의 결과 한 줄. 이어서 할 일이 다른 화면에 있으면 그 링크를 함께 둔다.
import { Link } from 'react-router';
import type { DeskNotice } from '../model/use-case-desk';

export function DeskNoticeBanner({ notice }: { notice: DeskNotice }) {
  const isOk = notice.tone === 'ok';
  return (
    <div className={`banner ${isOk ? 'banner-info' : 'banner-warning'}`} role={isOk ? 'status' : 'alert'}>
      <div className="banner-body">
        {notice.text}
        {notice.link ? (
          <>
            {' '}
            <Link to={notice.link.to}>{notice.link.label}</Link>
          </>
        ) : null}
      </div>
    </div>
  );
}
