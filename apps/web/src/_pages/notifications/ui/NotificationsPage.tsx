// SCR-072 알림함(/my/notifications, d5 §5.36, d3 SCR-072, FR-053, ADR-0390).
// ① 제목·안 읽은 수·[모두 읽음] ② 탭 [새로운 알림]·[전체] ③ 분류 칩 ④ 목록(분류·제목·본문 2줄·시각·안 읽음) ⑤ [더 보기].
// 실제 경로(no ?state=)는 로그인한 팬의 서버 목록(NotificationsLive)을 그리고, ?state=는 퍼블리싱 보드(NotificationsPreview)를 그린다.
// sm 1열, lg는 가운데 720px [가정]. 셸의 계정 메뉴에서 들어온다.
import { resolvePreviewState, resolvePreviewTheme } from '@peaket/ds/Preview';
import { ORIGINS } from '@/shared/config/origins';
import { firstParam, type PageProps } from '@/shared/lib/page-props';
import { PreviewSwitcher } from '@/shared/ui/PreviewSwitcher';
import { AppShell } from '@/widgets/app-shell';
import { NOTIFICATION_PREVIEW_STATES } from '../model/preview';
import { NotificationsLiveLoader } from './NotificationsLiveLoader';
import { NotificationsPreview } from './NotificationsPreview';

export async function NotificationsPage({ searchParams }: PageProps) {
  const sp = await searchParams;
  const hasPreviewState = firstParam(sp, 'state') !== undefined;
  const state = resolvePreviewState(sp, NOTIFICATION_PREVIEW_STATES, '기본');
  const dark = resolvePreviewTheme(sp) === 'dark';
  // ?state=가 있으면 보드, 없고 API 주소가 있으면 실제 목록이다. 주소가 없는 퍼블리싱 빌드만 보드를 쓴다
  const live = !hasPreviewState && ORIGINS.api !== '';

  return (
    <AppShell dark={dark}>
      <main className="page-main px-4 pt-4 pb-10 md:px-6 md:pt-6 md:pb-12 lg:px-8 lg:pt-8 lg:pb-16" id="main" tabIndex={-1}>
        <div className="col mx-auto w-full max-w-[720px] gap-5 lg:gap-6">
          {live ? <NotificationsLiveLoader /> : <NotificationsPreview state={state} now={Date.now()} />}
        </div>
      </main>
      <PreviewSwitcher path="/my/notifications" states={NOTIFICATION_PREVIEW_STATES} current={state} keep={{ theme: dark ? 'dark' : undefined }} />
    </AppShell>
  );
}
