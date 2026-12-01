// SCR-054 관심 공연·알림 신청(d5 §5.28, 캔버스 보드 SCR-054-m·t·d를 한 페이지 반응형으로 합쳤다).
// ① 탭(관심 공연·알림 신청) ② 관심 공연 카드(공연 단위, 찜 해제) ③ 알림 신청 카드(끄기·밤 웹 푸시·끝난 까닭) ④ 오프라인 저장 대기 띠 ⑤ 알림 권한 설정(CMP-068).
// 휴대폰 1열 → 태블릿(md 768) 2열 → 데스크톱(lg 1280, 본문 1040) 관심 공연 3열·알림 2열. 상태는 ?state=(보드 state 값), 다크는 ?theme=dark.
// 계정 설정의 '오픈·취소표 신청 목록' 링크(?tab=alerts)로 들어오면 알림 신청 탭을 먼저 연다(추천안).
// 실제 경로(no ?state=)는 찜·알림 모두 서버 목록만 쓴다. 목업(alertItems)은 ?state= 미리보기 보드에만 남긴다.
import { resolvePreviewState, resolvePreviewTheme } from '@peaket/ds/Preview';
import { SCR054_STATES } from '@/shared/config/screens.account';
import { ORIGINS } from '@/shared/config/origins';
import { firstParam, type PageProps } from '@/shared/lib/page-props';
import { PreviewSwitcher } from '@/shared/ui/PreviewSwitcher';
import { AppShell } from '@/widgets/app-shell';
import { activeAlertCount } from '../model/alerts';
import { alertItems, likeCards, type LiveCard } from '../model/lists';
import { likesView } from '../model/state';
import { AlertsPanel } from './AlertsPanel';
import { LikesTabs } from './LikesClient';
import { LikeCardList, LikesEmpty } from './LikeCardList';
import { LikesLive } from './LikesLive';

/** 목업 카드 → 공통 카드(미리보기 화면 전용) */
function previewCards(offline: boolean): LiveCard[] {
  return likeCards(offline).map((c) => ({ ...c, badgeText: c.badge.text, badgeCls: c.badge.cls }));
}

export async function LikesPage({ searchParams }: PageProps) {
  const sp = await searchParams;
  const hasPreviewState = firstParam(sp, 'state') !== undefined;
  const fromSettings = !hasPreviewState && firstParam(sp, 'tab') === 'alerts';
  const state = fromSettings ? '알림 신청 탭' : resolvePreviewState(sp, SCR054_STATES, '관심 공연');
  const dark = resolvePreviewTheme(sp) === 'dark';
  const v = likesView(state);
  // ?state=가 없으면 실서버 목록(F-05-8). 있으면 디자인 보드 미리보기다.
  const live = !hasPreviewState && ORIGINS.api !== '';
  // 실서버 모드에는 목업 카드를 만들지 않는다(IR-06). 목업은 API 주소가 없는 퍼블리싱 빌드에만 남긴다
  const likes = live ? [] : previewCards(v.offline);
  // 실서버 모드의 알림 신청은 useAlertFeed가 읽는다. 여기서는 미리보기 보드일 때만 alertItems를 만든다
  const alerts = live || v.empty ? [] : alertItems(v.endedSample);
  const pendingCount = likes.filter((c) => c.pending).length;
  const alertsBadge = v.empty || live ? undefined : activeAlertCount(alerts);
  const previewLikesPanel = likes.length === 0 ? <LikesEmpty /> : <LikeCardList cards={likes} offline={v.offline} pendingCount={pendingCount} />;

  return (
    <AppShell dark={dark}>
      <main
        className="page-main gap-5 px-4 pt-4 pb-10 md:px-6 md:pt-6 md:pb-12 lg:mx-auto lg:w-full lg:max-w-[1040px] lg:gap-6 lg:px-8 lg:pt-8 lg:pb-16"
        id="main"
        tabIndex={-1}
      >
        <h1 className="t-xl">관심 공연·알림 신청</h1>
        {live ? (
          <LikesLive initialTab={v.tab} initialOffline={v.offline} />
        ) : (
          <LikesTabs
            initial={v.tab}
            likesBadge={v.empty ? undefined : likes.length}
            alertsBadge={alertsBadge}
            likesPanel={previewLikesPanel}
            alertsPanel={<AlertsPanel items={alerts} />}
          />
        )}
      </main>
      <PreviewSwitcher path="/my/likes" states={SCR054_STATES} current={state} keep={{ theme: dark ? 'dark' : undefined }} />
    </AppShell>
  );
}
