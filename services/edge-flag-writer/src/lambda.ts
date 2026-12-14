// 배포 진입점(lambda.handler). 읽히는 순간 환경 값을 확인해, 틀리면 함수가 뜨지 않는다.
import { createHandler } from './handler.js';

export const handler = createHandler(process.env);
