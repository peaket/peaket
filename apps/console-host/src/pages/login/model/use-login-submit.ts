// SCR-028 로그인의 단계마다의 전송(openapi createOpsAuthSession 두 단계). 결과에 따른 단계 전환은 use-login-flow.ts가 한다.
import { useHostStore } from '@/features/preview-host';
import { browserDeviceId } from '@/shared/lib/device-id';
import { openDocument } from '@/shared/lib/login-document';
import { completeLogin, LOGIN_MESSAGES, submitPassword, type LoginFailure } from './login';
import type { LoginFlow } from './use-login-flow';

/** 1단계 전송이 보는 사람 확인(ui/HumanCheck.tsx의 useHumanCheck) */
export interface HumanCheckGate {
  token: string | null;
  isPending: boolean;
  clear(): void;
  afterFailure(f: LoginFailure): void;
}

/** 2단계 전송과 세션 읽기. 1단계도 만료 카드에서는 이것으로 한 번에 마친다 */
function useFinishLogin(flow: LoginFlow) {
  const setSession = useHostStore((s) => s.setSession);
  return async (loginStep: string) => {
    const { code } = flow.entry;
    const r = await completeLogin({ loginStep, code }, { setSession, navigate: (home) => openDocument(flow.returnTo?.path ?? home) });
    if (r.kind === 'fail') flow.fail(r);
  };
}

export function usePasswordSubmit(flow: LoginFlow, human: HumanCheckGate) {
  const finish = useFinishLogin(flow);
  return async () => {
    const { email, password, code } = flow.entry;
    if (flow.busy) return;
    if (email.trim() === '' || password === '') {
      flow.showError('업무용 이메일과 비밀번호를 입력해 주세요');
      return;
    }
    if (human.isPending) {
      flow.showError(LOGIN_MESSAGES.humanCheck);
      return;
    }
    flow.setBusy(true);
    flow.showError(null);
    try {
      const r = await submitPassword({ email, password, deviceId: browserDeviceId(), ...(human.token === null ? {} : { humanCheckToken: human.token }) });
      if (r.kind === 'fail') {
        flow.fail(r);
        human.afterFailure(r);
        return;
      }
      human.clear();
      // 만료 카드에서 코드까지 넣었으면 두 단계를 한 번에 마친다. 아니면 보드처럼 TOTP 카드로 넘어간다
      if (flow.ended === 'expired' && code.trim() !== '') {
        await finish(r.loginStep);
        return;
      }
      flow.askCode(r.loginStep);
    } finally {
      flow.setBusy(false);
    }
  };
}

export function useTotpSubmit(flow: LoginFlow) {
  const finish = useFinishLogin(flow);
  return async () => {
    if (flow.busy) return;
    if (flow.entry.code.trim() === '') {
      flow.showError('인증 앱의 6자리 코드를 입력해 주세요');
      return;
    }
    flow.setBusy(true);
    flow.showError(null);
    try {
      await finish(flow.loginStep);
    } finally {
      flow.setBusy(false);
    }
  };
}
