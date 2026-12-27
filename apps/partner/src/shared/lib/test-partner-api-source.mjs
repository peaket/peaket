// 파트너 API 원본의 글(시험 전용). shared/api/partner-live.ts는 partner/ 아래 업무별 파일을 모아 내므로, 배선 시험은 그 파일들을 이어서 읽는다.
import { readdirSync, readFileSync } from 'node:fs';

const FOLDER = new URL('../api/partner/', import.meta.url);

export const PARTNER_API_SOURCE = readdirSync(FOLDER)
  .filter((name) => name.endsWith('.ts'))
  .map((name) => readFileSync(new URL(name, FOLDER), 'utf8'))
  .join('\n');
