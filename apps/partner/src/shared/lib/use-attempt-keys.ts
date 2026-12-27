'use client';
// 쓰기를 다시 보낼 때의 멱등 키(docs/frontend.md §4.1 '멱등 키'). 답을 잃은 쓰기는 처음 키로 다시 보내 서버가 처음 결과를 돌려주게 한다.
// 결과를 들으면(성공이든 거절이든) 키를 버린다. 계속 쓰면 옛 성공을 지금 것처럼 받는다.
import { useMemo, useRef } from 'react';
import { newIdempotencyKey } from '@/shared/api/partner-live';
import { isAnswerLost } from '@/shared/api/problem';

export interface AttemptKeys {
  /** target은 무엇에 하는 일인가(주문 항목 등), content는 보내는 내용이다. 내용이 바뀌면 새 요청이라 새 키를 쓴다 */
  send: <T>(target: string, content: string, request: (idempotencyKey: string) => Promise<T>) => Promise<T>;
  /** 이 일을 다시 보낼 까닭이 없어졌다. 기억한 내용도 함께 치운다 */
  forget: (target: string) => void;
}

/** 답을 잃은 요청은 이 부품이 사라질 때까지 기억한다. 비밀인 값을 content로 넘기면 그 부품을 닫을 때 치운다 */
export function useAttemptKeys(): AttemptKeys {
  const unanswered = useRef(new Map<string, { content: string; key: string }>());
  return useMemo(
    () => ({
      async send(target, content, request) {
        const before = unanswered.current.get(target);
        const key = before?.content === content ? before.key : newIdempotencyKey();
        unanswered.current.set(target, { content, key });
        try {
          const answer = await request(key);
          unanswered.current.delete(target);
          return answer;
        } catch (e) {
          if (!isAnswerLost(e)) unanswered.current.delete(target);
          throw e;
        }
      },
      forget: (target) => void unanswered.current.delete(target),
    }),
    [],
  );
}
