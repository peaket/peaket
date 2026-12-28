import type { DeskNotice } from '../model/use-approval-desk';

/** 누른 결과. 단추 바로 아래에 둔다 */
export function DeskNoticeBanner({ notice }: { notice: DeskNotice | null }) {
  if (!notice) return null;
  return (
    <p className={notice.tone === 'ok' ? 'banner banner-success' : 'banner banner-danger'} role={notice.tone === 'ok' ? 'status' : 'alert'}>
      {notice.text}
    </p>
  );
}
