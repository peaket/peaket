// SCR-028 로그인의 단계 전환. 전환할 때 지우거나 남기는 값(이메일·비밀번호·코드·loginStep·오류·링크 안내)을 여기 모아, 비밀 값을 언제 지우는지 한곳에서 보이게 한다.
// 비밀번호·loginStep·인증 앱 코드는 이 상태로만 두고 저장소·주소에 남기지 않는다(ASVS 3.3.4, frontend §4.1).
import { useState } from 'react';
import { useNavigate } from 'react-router';
import type { ReturnPlace } from '@/shared/lib/login-document';
import type { LoginFailure } from './login';

export type LoginStage = 'password' | 'totp' | 'locked' | 'protected' | 'no-role';
/** 이 화면으로 돌아온 까닭. idle이면 처음 여는 로그인이고, expired는 유휴 만료, ended는 까닭을 모르는 세션 종료다(서버의 갱신 401이 까닭을 주지 않는다) */
export type EndedReason = 'idle' | 'expired' | 'ended' | 'role-changed' | 'password-changed' | 'removed';

/** 사람이 적은 값. 코드 칸은 만료 카드(1단계)와 2단계가 함께 쓰고, 이메일은 2단계·잠금 카드도 쓴다 */
export interface LoginEntry {
  email: string;
  password: string;
  code: string;
}

export interface LoginProblem {
  text: string;
  retryAfterSeconds: number | null;
}

/** ?notice=(세션 종료 안내·역할 없음)는 /me·셸이 401·역할 없음일 때 되돌려 보내는 값이다. 미리보기 ?state=와 섞지 않는다 */
function initialOf(notice: string | null): { stage: LoginStage; ended: EndedReason } {
  switch (notice) {
    case 'expired':
    case 'ended':
    case 'role-changed':
    case 'password-changed':
    case 'removed':
      return { stage: 'password', ended: notice };
    case 'no-role':
      return { stage: 'no-role', ended: 'idle' };
    default:
      return { stage: 'password', ended: 'idle' };
  }
}

export type LoginFlow = ReturnType<typeof useLoginFlow>;

interface LoginFlowOptions {
  notice: string | null;
  /** 로그인한 뒤 돌아갈 화면. 없으면 대시보드다 */
  returnTo: ReturnPlace | null;
  clearHumanCheck(): void;
}

export function useLoginFlow({ notice, returnTo, clearHumanCheck }: LoginFlowOptions) {
  const navigate = useNavigate();
  const [first] = useState(() => initialOf(notice));
  const [stage, setStage] = useState(first.stage);
  const [ended, setEnded] = useState(first.ended);
  const [entry, setEntry] = useState<LoginEntry>({ email: '', password: '', code: '' });
  const [loginStep, setLoginStep] = useState('');
  const [problem, setProblem] = useState<LoginProblem | null>(null);
  /** 해제·확인 링크를 보낸 결과 글 */
  const [linkNote, setLinkNote] = useState<string | null>(null);
  /** 단계가 바뀌어도 앞 요청이 끝날 때까지 다음 요청을 막는다 */
  const [busy, setBusy] = useState(false);

  const enter = (name: keyof LoginEntry, value: string) => setEntry((now) => ({ ...now, [name]: value }));

  /** loginStep이 끝나 1단계부터 다시 한다. 적었던 인증 앱 코드는 이미 지난 코드라 새 2단계에 채워 두지 않는다 */
  const startOver = () => {
    setStage('password');
    setLoginStep('');
    enter('code', '');
  };

  /** 1단계로 돌아간다. 이메일만 남기고 적은 값을 모두 지운다 */
  const back = () => {
    setLinkNote(null);
    setStage('password');
    setEnded('idle');
    setEntry((now) => ({ ...now, password: '', code: '' }));
    setLoginStep('');
    setProblem(null);
    clearHumanCheck();
  };

  return {
    stage,
    ended,
    returnTo,
    entry,
    enter,
    loginStep,
    problem,
    showError: (text: string | null) => setProblem(text === null ? null : { text, retryAfterSeconds: null }),
    linkNote,
    setLinkNote,
    busy,
    setBusy,
    back,
    /** 다른 계정으로 로그인하려고 처음 로그인 카드로. 주소의 안내와 앞사람이 보던 화면도 지운다 */
    restart: () => {
      back();
      navigate('/login', { replace: true });
    },
    /** 1단계를 마쳤다. 비밀번호는 더 쓰지 않으므로 바로 지운다 */
    askCode: (step: string) => {
      setLoginStep(step);
      enter('password', '');
      setStage('totp');
    },
    /** 실패를 보드 상태 이름으로 옮긴다. 단계 안의 실패는 같은 카드에 문구만 남긴다 */
    fail: (f: LoginFailure) => {
      setProblem({ text: f.message, retryAfterSeconds: f.retryAfterSeconds ?? null });
      switch (f.state) {
        case '반복 실패·시간 잠금':
          setLinkNote(null);
          setStage('locked');
          return;
        case '보호 잠금':
          setStage('protected');
          return;
        case '역할 없음':
          setStage('no-role');
          return;
        case '유휴 만료':
          // 배너가 세션이 끝난 까닭을 설명하므로 인라인 오류는 지운다
          setProblem(null);
          setEnded('expired');
          startOver();
          return;
        case '로그인':
          // 처음부터 다시(loginStep 만료)면 1단계로 돌린다. 코드만 틀린 것은 TOTP 카드에 머문다
          if (stage !== 'totp') return;
          startOver();
      }
    },
  };
}
