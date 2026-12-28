// SCR-064 쓰기의 공통 자리: 한 번에 하나만 보내고, 대화상자들은 이것으로 보내고 알린다.
import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { createAccountActions, type AccountActions } from './account-actions';
import type { AccountRow } from './accounts';
import { accountChanged, accountDetailQuery, accountListChanged } from './accounts-api';
import type { AccountsActor } from './use-accounts-access';
import type { PermissionReauth } from './use-permission-reauth';

export function useAccountDesk({ actor, reauth, notify }: { actor: AccountsActor | null; reauth: PermissionReauth; notify(text: string): void }) {
  const client = useQueryClient();
  const [isBusy, setBusy] = useState(false);
  const { ask, setTarget } = reauth;
  const actions = useMemo(() => (actor ? createAccountActions({ role: actor.role, accountId: actor.accountId, askReauth: ask }) : null), [actor, ask]);

  return {
    client,
    notify,
    isBusy,
    canWrite: actions !== null,
    /** 쓰기의 답으로 온 계정을 바로 그리고, 상세·이력·목록을 다시 읽는다 */
    accountUpdated: (adminAccountId: string, account: AccountRow) => {
      client.setQueryData(accountDetailQuery(adminAccountId).queryKey, (old) => old && { ...old, detail: { ...account, sessions: old.detail.sessions } });
      void accountChanged(client, adminAccountId);
      void accountListChanged(client);
    },
    /** 다른 사람이 먼저 바꿨거나, 보낸 일이 처리됐는지 모른다. 지금 값을 다시 읽는다 */
    accountStale: (adminAccountId: string) => void accountChanged(client, adminAccountId),
    /** 쓰기 하나를 보내고 결과를 준다. 다른 쓰기가 가는 중이면 보내지 않고 null이다. reauthTarget은 재인증 대화상자에 적을 대상이다 */
    run: async <T>(send: (actions: AccountActions) => Promise<T>, { reauthTarget }: { reauthTarget?: string } = {}): Promise<T | null> => {
      if (!actions || isBusy) return null;
      setBusy(true);
      if (reauthTarget !== undefined) setTarget(reauthTarget);
      const out = await send(actions);
      setBusy(false);
      return out;
    },
  };
}

export type AccountDesk = ReturnType<typeof useAccountDesk>;
