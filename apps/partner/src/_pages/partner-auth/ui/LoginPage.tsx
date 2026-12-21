// SCR-020 파트너 로그인(/login). 셸 없이 가운데 카드(d5 §6.1, 보드 SCR-020-m·t·d).
// ?state=가 없으면 실제 API에 잇는 로그인(LoginLive), 있으면 기존 퍼블리싱 보드(1·2단계·실패·잠김·세션 종료 안내)를 고른다.
import { routes } from '@/shared/config/routes';
import { LOGIN_STATES } from '@/shared/config/states/scr020-auth';
import { readParam, readPreview, type RouteProps } from '@/shared/lib/preview';
import { PreviewStateSwitcher } from '@/shared/ui/PreviewStateSwitcher';
import { loginModeOf } from '../model/login-live';
import { AuthFrame } from './AuthFrame';
import { LoginCard, type LoginCardState } from './LoginCard';
import { LoginLive } from './LoginLive';
import { MustChangeCard, type MustChangeState } from './MustChangeCard';

type LoginState = (typeof LOGIN_STATES)[number];

const MUST_CHANGE: readonly LoginState[] = [
  '비밀번호를 바꿔야 하는 세션',
  '비밀번호 바꾸기 · 지금 비밀번호 틀림',
  '비밀번호 거절 · 유출',
  '비밀번호 거절 · 금칙어',
  '비밀번호 거절 · 흔한 비밀번호',
  '비밀번호 거절 · 길이',
  '비밀번호 확인 불가',
];

export default async function LoginPage({ searchParams }: RouteProps) {
  const sp = await searchParams;
  const pv = readPreview(sp, LOGIN_STATES, '로그인 1단계');
  if (loginModeOf({ state: readParam(sp, 'state') }) === 'live') {
    return (
      <AuthFrame dark={pv.theme === 'dark'} titleId="lg-title">
        <LoginLive next={readParam(sp, 'next')} />
      </AuthFrame>
    );
  }
  const must = MUST_CHANGE.includes(pv.state);
  return (
    <AuthFrame
      dark={pv.theme === 'dark'}
      titleId={must ? 'mc-title' : 'lg-title'}
      after={<PreviewStateSwitcher path={routes.login()} states={LOGIN_STATES} current={pv.state} keep={pv.keep} />}
    >
      {must ? <MustChangeCard state={pv.state as MustChangeState} /> : <LoginCard state={pv.state as LoginCardState} keep={pv.keep} />}
    </AuthFrame>
  );
}
