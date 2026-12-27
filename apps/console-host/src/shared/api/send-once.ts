// 멱등 키가 있는 쓰기(guidelines §4). 답을 듣지 못한 요청을 같은 내용으로 다시 보내면 처음 키를 써, 서버가 이미 처리했어도 두 번 처리하지 않는다.
import { useState } from 'react';
import { isOutcomeUnknown } from './write-outcome';

export type SendOnce = <R>(request: unknown, send: (idempotencyKey: string) => Promise<R>) => Promise<R>;

/** request는 보내는 대상과 내용 전부다. 하나라도 바뀌면 다른 요청이라 새 키를 쓴다. 답을 들은 요청(성공·거절)의 키는 버린다 */
export function createSendOnce(): SendOnce {
  const unheard = new Map<string, string>();
  return async (request, send) => {
    const content = JSON.stringify(request);
    const key = unheard.get(content) ?? crypto.randomUUID();
    unheard.set(content, key);
    try {
      const answer = await send(key);
      unheard.delete(content);
      return answer;
    } catch (e) {
      if (!isOutcomeUnknown(e)) unheard.delete(content);
      throw e;
    }
  };
}

export const useSendOnce = (): SendOnce => useState(createSendOnce)[0];
