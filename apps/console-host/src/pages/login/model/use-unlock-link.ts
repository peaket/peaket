// 업무 이메일로 링크 보내기(openapi createOpsAuthUnlockLink). 잠금 카드의 해제 링크와, 사람 확인에 동의하지 않은 사람의 확인 링크가 같은 요청이다.
import { ensureConsoleApi } from '@/shared/api';
import { unlockLinkProblem } from './unlock';
import type { LoginFlow } from './use-login-flow';

/** 보냈는지는 서버가 알리지 않는다(auth-controls §3.3). sentText는 받은 사람이 이어서 할 일이다 */
export function useUnlockLink(flow: LoginFlow, sentText: string) {
  return async () => {
    const email = flow.entry.email.trim();
    if (flow.busy || email === '') return;
    flow.setBusy(true);
    flow.setLinkNote(null);
    try {
      if (!ensureConsoleApi()) throw new Error('config');
      const { createOpsAuthUnlockLink } = await import('@peaket/api-client/endpoints/ops');
      await createOpsAuthUnlockLink({ email });
      flow.setLinkNote(sentText);
    } catch (e) {
      flow.setLinkNote(unlockLinkProblem(e, Date.now()));
    } finally {
      flow.setBusy(false);
    }
  };
}
