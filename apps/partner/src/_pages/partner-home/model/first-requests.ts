'use client';
// 라이브 홈의 첫 목록·할 일·임시저장 목록 요청(CIFIX-WB ⑤). 화면 청크가 실행되는 즉시 시작해 하이드레이션을 기다리지 않는다.
// 조건 없는 첫 화면만 미리 부른다. 조건이 붙은 주소는 화면이 읽은 값을 그대로 쓴다.
import type { AccountDraftHead } from '@/features/partner-draft/browser';
import type { PartnerHomePage, PartnerHomeTodo } from '@/shared/api/partner-live';
import { getPartnerTodoSummary, listMyDrafts, listPartnerProductions } from './home-request';

let firstList: Promise<PartnerHomePage> | null = null;
let firstTodo: Promise<PartnerHomeTodo> | null = null;
let firstDrafts: Promise<AccountDraftHead[]> | null = null;

/** 화면이 꺼내 가기 전에 실패해도 처리하지 않은 거절로 남지 않게 한다. 꺼낸 쪽은 실패를 그대로 받는다 */
function startEarly<T>(request: Promise<T>): Promise<T> {
  request.catch(() => {});
  return request;
}

if (typeof window !== 'undefined' && window.location.search === '') {
  firstList = startEarly(listPartnerProductions({}));
  firstTodo = startEarly(getPartnerTodoSummary());
  firstDrafts = startEarly(listMyDrafts());
}

/** 미리 부른 목록. 한 번만 꺼낸다. 없으면 null이고 부르는 쪽이 새로 부른다 */
export function takeFirstList(): Promise<PartnerHomePage> | null {
  const request = firstList;
  firstList = null;
  return request;
}

/** 미리 부른 할 일. 한 번만 꺼낸다 */
export function takeFirstTodo(): Promise<PartnerHomeTodo> | null {
  const request = firstTodo;
  firstTodo = null;
  return request;
}

/** 미리 부른 임시저장 목록. 한 번만 꺼낸다 */
export function takeFirstDrafts(): Promise<AccountDraftHead[]> | null {
  const request = firstDrafts;
  firstDrafts = null;
  return request;
}
