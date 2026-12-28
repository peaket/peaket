// 포렌식 화면이 받는 Arrow 파일의 대역(F-04-17의 S3 대역). 응답 머리와 바이트만 진짜처럼 준다
import { http, HttpResponse } from 'msw';
import { routeToMsw } from './msw-route.mjs';

const arrowFile = (bytes) => new HttpResponse(bytes, { headers: { 'content-type': 'application/vnd.apache.arrow.file' } });

/** 조사 원천: 사건의 재생 파일 */
export const mockCaseReplay = (page, bytes) => routeToMsw(page, '**/v1/ops/fraud-cases/*/replay-export*', [http.get('*/v1/ops/fraud-cases/:caseId/replay-export', () => arrowFile(bytes))]);

/** 연구 원천: 내보낸 연구 파일 */
export const mockResearchExport = (page, bytes) => routeToMsw(page, '**/v1/ops/research-exports/*', [http.get('*/v1/ops/research-exports/:exportId', () => arrowFile(bytes))]);
