// SCR-028 초대 수락의 단계 전환(openapi /v1/ops/auth/invitation-*). 다음 단계는 서버의 next를 따른다.
// 초대·단계 토큰은 이 화면의 메모리에만 둔다(저장소·주소에 남기지 않는다, ASVS 14.3.3).
import { useCallback, useEffect, useRef, useState } from 'react';
import { ensureConsoleApi } from '@/shared/api';
import { inviteProblem, stageOf, type InviteStage } from './invite';
import { useLinkToken } from './link-token';

const ops = () => import('@peaket/api-client/endpoints/ops');

export interface Invitee {
  step: string;
  emailMasked: string;
  role: string;
  passkeyRequired: boolean;
}
type InviteView = { kind: 'opening' } | { kind: 'step'; stage: InviteStage } | { kind: 'done' } | { kind: 'ended'; text: string };

const NO_TOKEN = '초대 링크가 온전하지 않습니다. 메일의 링크를 그대로 다시 열어 주세요';

export type InviteFlow = ReturnType<typeof useInviteFlow>;

export function useInviteFlow() {
  const token = useLinkToken();
  const [view, setView] = useState<InviteView>(token ? { kind: 'opening' } : { kind: 'ended', text: NO_TOKEN });
  const [invitee, setInvitee] = useState<Invitee | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** 요청 하나. 링크·단계가 끝났으면 끝 카드로, 아니면 그 자리에 글을 남긴다 */
  const run = useCallback(async (work: () => Promise<void>) => {
    if (!ensureConsoleApi()) {
      setError('관제 API 주소가 설정되지 않았습니다');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      const p = inviteProblem(e);
      if (p.ended) setView({ kind: 'ended', text: p.text });
      else setError(p.text);
    } finally {
      setBusy(false);
    }
  }, []);

  const show = useCallback((stage: InviteStage) => setView({ kind: 'step', stage }), []);

  /** 서버가 알린 다음 단계로 간다. 모르는 단계면 run이 끝 카드로 옮긴다 */
  const goTo = useCallback(
    (next: unknown) => {
      const stage = stageOf(next);
      if (!stage) throw Object.assign(new Error('unexpected'), { status: 409 });
      show(stage);
    },
    [show],
  );

  const open = useCallback(
    () =>
      run(async () => {
        const { createOpsAuthInvitationAcceptance } = await ops();
        const d = (await createOpsAuthInvitationAcceptance({ invitationToken: token ?? '' })).data as unknown as Record<string, unknown>;
        setInvitee({ step: String(d.acceptanceStep ?? ''), emailMasked: String(d.emailMasked ?? ''), role: String(d.role ?? ''), passkeyRequired: d.passkeyRequired !== false });
        goTo(d.next);
      }),
    [run, token, goTo],
  );

  const opened = useRef(false);
  useEffect(() => {
    if (!token || opened.current) return;
    opened.current = true;
    void open();
  }, [token, open]);

  return {
    view,
    stage: view.kind === 'step' ? view.stage : null,
    invitee,
    busy,
    error,
    setError,
    run,
    open,
    goTo,
    show,
    finish: () => setView({ kind: 'done' }),
  };
}
