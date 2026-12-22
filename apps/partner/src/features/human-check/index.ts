// 사람 확인 창(CMP-047, Cloudflare Turnstile). 로그인 화면이 서버가 요구할 때만 늦게 가져온다(ADR-0519 결정 4).
export { openHumanCheck, type HumanCheckHandlers, type HumanCheckProblem } from './open';
