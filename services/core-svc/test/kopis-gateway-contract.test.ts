// 전산망 보내기 포트 계약을 진짜 짝(HttpKopisGateway + 대역 서버)과 일 시험의 대역(ScriptedGateway)에 함께 돌린다(R-T16 ⑧, 시험 리뷰 RV-05).
// 인터페이스 빈칸(계획 '실패 확인' 절): new HttpKopisGateway({ baseUrl, timeoutMs? }).
import { HttpKopisGateway } from '../src/modules/kopis/index.js';
import { ScriptedGateway } from './kopis-doubles.js';
import { describeKopisGatewayContract } from './kopis-gateway-contract.js';
import { type KopisSimulatorMode, startKopisSimulator } from './kopis-simulator.js';

const MODE = { ok: 'ok', UNAVAILABLE: 'down', TIMEOUT: 'hang', REDIRECT: 'redirect', REJECTED: 'reject', BAD_RESPONSE: 'malformed' } as const satisfies Record<string, KopisSimulatorMode>;

describeKopisGatewayContract('HttpKopisGateway + 대역 서버', async () => {
  const sim = await startKopisSimulator();
  // real-time: TIMEOUT은 HTTP 어댑터의 실제 시간 한도(150ms)로만 난다. 대역 서버는 127.0.0.1 임시 포트 R-T16
  const gateway = new HttpKopisGateway({ baseUrl: sim.url, timeoutMs: 150 });
  sim.redirectTo = `${sim.url}/elsewhere`;
  return {
    gateway,
    script: (outcome) => {
      sim.mode = MODE[outcome];
    },
    close: () => sim.close(),
  };
});

describeKopisGatewayContract('ScriptedGateway(일 시험 대역)', async () => {
  const gateway = new ScriptedGateway();
  return {
    gateway,
    script: (outcome) => {
      gateway.failAll = outcome === 'ok' ? undefined : outcome;
    },
    close: async () => {},
  };
});
