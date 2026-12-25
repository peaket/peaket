// 대시보드 보드를 서버 그리기로 볼 때 앱이 두는 두 자리(서버 값 캐시, 라우터)를 함께 두는 도우미(시험 전용).
// board.test.resolve.mjs 갈고리를 건 뒤에 늦게 가져온다. 이름이 *.test.mjs로 끝나지 않아 node --test가 시험 파일로 돌리지 않는다.
import { createElement } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter as Router } from 'react-router';
import { queryClient } from '../../../shared/api/query-client.ts';

export const MemoryRouter = (props) => createElement(QueryClientProvider, { client: queryClient }, createElement(Router, props));
