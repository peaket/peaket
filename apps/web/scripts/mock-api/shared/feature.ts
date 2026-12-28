// 가짜 API의 기능 하나가 서버에 내놓는 것(ADR-0632)
import type { HttpHandler } from 'msw';

export type Feature = {
  handlers: HttpHandler[];
  /** /__mock/state로 옵션이 바뀐 뒤 부른다. 정한 순간의 시각을 붙들거나 기록을 비울 때 쓴다 */
  onStateChange?: (query: URLSearchParams) => void;
};
