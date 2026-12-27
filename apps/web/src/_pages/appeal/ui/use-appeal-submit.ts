// SCR-042 소명 제출과 상태 다시 확인(예매 제한·양도 회수가 함께 쓴다).
import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { appealContentError } from '../model/content';
import { appealLiveProblem, type AppealTarget } from '../model/restriction-live';
import { appealSubmitted, appealTargetQuery, submitAppeal } from './appeal-api';

export function useAppealSubmit(target: AppealTarget, offline: boolean) {
  const client = useQueryClient();
  const [message, setMessage] = useState('');
  const [login, setLogin] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const lastAttempt = useRef<{ key: string; body: string } | null>(null);

  /** 서버의 지금 상태를 다시 읽는다. 읽지 못했으면 그 까닭을 준다 */
  const reread = (): Promise<Error | null> =>
    client.fetchQuery(appealTargetQuery).then(
      () => null,
      (e: Error) => e,
    );

  const refresh = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    const failure = await reread();
    if (failure) {
      const p = appealLiveProblem(failure);
      if (p.kind === 'auth') setLogin(true);
      else setMessage(p.message);
    }
    busyRef.current = false;
    setBusy(false);
  };

  const submit = async (text: string) => {
    if (busyRef.current) return;
    if (offline) {
      setMessage('연결이 끊겼습니다. 연결을 확인한 뒤 다시 시도해 주세요');
      return;
    }
    const issue = appealContentError(text);
    if (issue) {
      setMessage(issue);
      return;
    }
    // 화면을 오래 열어 둔 사이 기한이 지났을 수 있다. 제출 직전에 한 번 더 본다(서버도 막는다)
    if (target.dueAtMs !== null && Date.now() > target.dueAtMs) {
      setMessage('기한이 지났습니다. 고객센터로 문의해 주세요');
      return;
    }
    // 같은 본문을 다시 보내면 같은 멱등 키를 쓴다(응답을 못 받고 다시 눌러도 한 번만 접수, guidelines §4)
    const body = text.trim();
    const previous = lastAttempt.current;
    const key = previous !== null && previous.body === body ? previous.key : crypto.randomUUID();
    lastAttempt.current = { key, body };
    busyRef.current = true;
    setBusy(true);
    setMessage('');
    try {
      const saved = await submitAppeal(target, body, key);
      lastAttempt.current = null;
      appealSubmitted(client, saved);
    } catch (e) {
      const p = appealLiveProblem(e, 'submit');
      if (p.kind === 'auth') {
        setLogin(true);
        return;
      }
      if (p.kind === 'conflict') {
        // 기한 경과·이미 접수는 원본을 다시 읽어 상태 화면으로 바꾼다. 다시 읽지 못해도 아래 안내는 남긴다
        await reread();
      }
      setMessage(p.message);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return { busy, message, login, submit, refresh };
}
