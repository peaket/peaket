// 문제 본문(application/problem+json, RFC 9457) 응답
import { HttpResponse } from 'msw';

type Init = { status: number; title: string; headers?: Record<string, string> };

/** 이름이 있는 문제. 이름은 계약의 오류 목록에 있는 것만 쓴다 */
export const problem = (name: string, init: Init) => respond(`https://peaket.example/problems/${name}`, init);

export const badRequest = () => respond('about:blank', { status: 400, title: 'Bad Request' });
export const unauthorized = () => respond('about:blank', { status: 401, title: 'Unauthorized' });

const respond = (type: string, { status, title, headers }: Init) =>
  HttpResponse.json({ type, title, status }, { status, headers: { ...headers, 'content-type': 'application/problem+json' } });
