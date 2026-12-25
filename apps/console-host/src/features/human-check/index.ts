// 관제 로그인의 사람 확인 창(Cloudflare Turnstile, auth-controls §2.3, ADR-0590). 서버가 요구하고 운영자가 동의한 뒤에만 늦게 가져온다.
export { openHumanCheck, type HumanCheckProblem } from './open';
