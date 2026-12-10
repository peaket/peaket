// SCR-017 계정 설정(d5 §5.17, 캔버스 보드 SCR-017-m·t·d를 한 페이지 반응형으로 합쳤다).
// 섹션: 프로필(⑦) → 휴대폰 본인확인(①) → 로그인한 기기(②, CMP-052) → 로그인 수단(③ → SCR-040)·예매 제한(→ SCR-042) → 알림 수신(④ → SCR-054) → 개인정보(⑤ → SCR-057) → 회원 탈퇴(⑥).
// 휴대폰은 섹션 목록(사이에 회색 띠), 태블릿(md 768)은 카드 2열 격자, 데스크톱(lg 1280, 본문 1040)은 왼쪽 메뉴(3칸) + 오른쪽 카드(9칸).
// 탈퇴 뒤 화면(완료·미룸·결제 확정 대기)은 본문 자리를 바꾼다. 겹침 창은 SettingsFlows(클라이언트)가 연다. 상태는 ?state=, 다크는 ?theme=dark.
// 실제 경로(미리보기 상태가 '기본')는 SettingsLive가 GET /v1/identity/profile과 선택 동의 API로 그린다. 미리보기(?state=)는 기존 보드 목업을 유지한다.
import Link from 'next/link';
import { resolvePreviewState, resolvePreviewTheme } from '@peaket/ds/Preview';
import { ME } from '@/entities/me';
import { isLiveWithdraw } from '@/features/account-withdraw';
import { formatWon } from '@/entities/production';
import { SCR017_STATES } from '@/shared/config/screens.account';
import type { PageProps } from '@/shared/lib/page-props';
import { PreviewSwitcher } from '@/shared/ui/PreviewSwitcher';
import { AppShell } from '@/widgets/app-shell';
import {
  DEVICE_SESSIONS,
  FRAUD_HOLD_UNTIL,
  PREVIEW_PROFILE,
  PROVIDER_INFO,
  REMOTE_LOGGED_OUT_ID,
  SCANNER_SESSION_ID,
  UNKNOWN_PROVIDER,
  withdrawQuote,
  type WithdrawQuote,
} from '../model/account';
import { settingsView, type SettingsDone } from '../model/state';
import { AccountView } from './AccountView';
import { SettingsFlows } from './SettingsFlows';
import { SettingsLive } from './SettingsLive';

const SETTINGS_PATH = '/my/settings';

export async function SettingsPage({ searchParams }: PageProps) {
  const sp = await searchParams;
  const state = resolvePreviewState(sp, SCR017_STATES, '기본');
  const dark = resolvePreviewTheme(sp) === 'dark';
  const v = settingsView(state);
  // 실제 경로에도 목업 ME의 제공자 이름을 실제 로그인처럼 보이지 않는다. 재인증 창은 로그인 수단 목록에서 받은 제공자를 쓴다
  const live = isLiveWithdraw() && state === '기본';
  const provider = live ? UNKNOWN_PROVIDER : PROVIDER_INFO[ME.provider];
  const quote = withdrawQuote();
  const initial = v.overlay && v.overlay.kind !== 'logout' ? v.overlay : null;
  const scannerName = DEVICE_SESSIONS.find((d) => d.id === SCANNER_SESSION_ID)?.name ?? '현장 스캐너';
  // 스태프 세션 미리보기(d5 §5.17): 끝냄·이미 끝남은 줄을 빼고 토스트, 못 불러옴은 줄 자리에 실패 안내
  const removedIds = [...(v.remoteLoggedOut ? [REMOTE_LOGGED_OUT_ID] : []), ...(v.scanner === 'shown' ? [] : [SCANNER_SESSION_ID])];
  const toastOnMount = v.remoteLoggedOut
    ? 'Safari · iPhone에서 로그아웃했습니다'
    : v.scanner === 'ended'
      ? `${scannerName}의 스태프 세션을 끝냈습니다`
      : v.scanner === 'gone'
        ? '이미 끝난 스캐너 세션입니다'
        : undefined;

  return (
    // 탈퇴를 마치면 로그인 전 셸로 보인다(추천안). 접수(미룸)·결제 확정 대기는 계정이 남아 있다(보드 SCR-017-d '탈퇴 접수(미룸)')
    <AppShell dark={dark} guest={v.done === 'done'} defaultOpen={v.overlay?.kind === 'logout' ? 'logout' : null}>
      {/* 미리보기 상태를 고르면(클라이언트 이동) 창·목적·토큰 상태를 새로 시작한다. 목업과 실제 흐름이 섞이지 않게(BOT-036이 넘긴 것) */}
      <SettingsFlows
        key={state}
        initial={initial}
        devices={live ? [] : DEVICE_SESSIONS}
        removedIds={removedIds}
        devicesLoading={v.devicesLoading}
        toastOnMount={toastOnMount}
        provider={provider}
        quote={quote}
        fraudHoldUntil={FRAUD_HOLD_UNTIL}
        live={live}
        dark={dark}
      >
        <main className="page-main" id="main" tabIndex={-1}>
          {v.done ? (
            <DoneView done={v.done} quote={quote} />
          ) : live ? (
            // 실제 흐름: 프로필·본인확인·선택 동의를 서버 값으로 그린다. 목업 ME·PROFILE을 넘기지 않는다
            <SettingsLive restricted={v.restricted} scanner={v.scanner} />
          ) : (
            <AccountView
              profile={PREVIEW_PROFILE}
              // 목업 ME가 본인확인 완료라, 본인확인 전 갈래는 미리보기 상태 '본인확인 전'으로 본다(d5 §5.17 ①, BOT-020이 넘긴 것)
              verified={ME.verified && v.verified}
              providerLabel={PROVIDER_INFO[ME.provider].label}
              restricted={v.restricted}
              scanner={v.scanner}
              live={false}
            />
          )}
        </main>
      </SettingsFlows>
      <PreviewSwitcher path={SETTINGS_PATH} states={SCR017_STATES} current={state} keep={{ theme: dark ? 'dark' : undefined }} />
    </AppShell>
  );
}

/** 탈퇴 뒤 화면: 완료 · 접수(미룸) · 접수(결제 확정 대기) */
function DoneView({ done, quote }: { done: SettingsDone; quote: WithdrawQuote }) {
  const title = done === 'done' ? '탈퇴했습니다' : '탈퇴를 접수했습니다';
  const body =
    done === 'done'
      ? '환급은 3영업일 안에 결제한 수단으로 돌아갑니다. 언제든 다시 가입할 수 있습니다'
      : done === 'deferred'
        ? '결제 결과·환급이 끝나면 처리하고 이메일로 알려 드립니다. 그동안 새 예매와 양도는 할 수 없습니다.'
        : '결제 결과가 나온 뒤 탈퇴가 처리됩니다(보통 10분 안)';
  return (
    <div className="col gap-6 px-4 pt-14 pb-6 md:mx-auto md:w-full md:max-w-[480px] md:px-0 md:py-20 lg:py-24">
      <div className="state" role="status" style={{ padding: 0 }}>
        <span className={done === 'done' ? 'state-icon is-success' : 'state-icon'}>
          <i className={done === 'done' ? 'ic ic-check-circle' : 'ic ic-clock'} aria-hidden="true" />
        </span>
        <h1 className="t-xl lg:text-[32px] lg:leading-[42px] lg:tracking-[-.01em]">{title}</h1>
        <p className="t-md muted">{body}</p>
      </div>
      {done === 'done' ? (
        <>
          <section className="card-flat" style={{ padding: 16 }} aria-label="환급 예정">
            <dl className="kv">
              <dt>취소한 티켓</dt>
              <dd>{quote.ticketCount}장</dd>
              <dt>환급 예정 금액</dt>
              <dd>{formatWon(quote.refund)}</dd>
              <dt>돌려받는 곳</dt>
              <dd>결제한 수단</dd>
            </dl>
          </section>
          <p className="t-sm muted">주문·결제 기록은 법에 따라 5년간 분리 보관 후 파기됩니다</p>
        </>
      ) : null}
      <Link className="btn btn-primary btn-lg btn-block" href="/">
        홈으로 가기
      </Link>
    </div>
  );
}
