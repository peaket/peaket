// 결제사 흉내(pg-simulator)와 시험 회차의 결제사 지정.
import { lit } from './stage.mjs';

/** 결제사 흉내의 조종 경로. 장애는 주문을 정해 걸고, 끝나면 지운다 */
export function simulatorOf(stage) {
  const env = stage.env('pgSimulator');
  const authorization = `Basic ${Buffer.from(`${env.PG_SIMULATOR_SECRET_KEY}:`).toString('base64')}`;
  const send = async (method, path, body) => {
    const res = await fetch(`http://127.0.0.1:${env.PG_SIMULATOR_PORT}${path}`, {
      method,
      headers: { authorization, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`결제사 흉내 ${method} ${path} → ${res.status} ${text.slice(0, 200)}`);
    return text;
  };
  return {
    /** 결제창에서 인증을 마친 것과 같다 */
    authenticate: async (orderId, amount) => JSON.parse(await send('POST', '/sim/authenticate', { orderId, amount })),
    /**
     * 장애를 건다. 예: { op: 'confirm', orderId, kind: 'decline', code: 'REJECT_CARD_COMPANY', times: 1 }, { op: 'confirm', orderId, kind: 'drop', applied: true, times: 1 }
     * 다른 흐름의 결제에 걸리지 않게 orderId나 paymentKey를 꼭 준다
     */
    fault: (fault) => {
      if (fault.orderId === undefined && fault.paymentKey === undefined) throw new Error('장애에는 orderId나 paymentKey를 줍니다');
      return send('POST', '/sim/faults', fault);
    },
    /** 걸어 둔 장애를 모두 지운다 */
    clearFaults: () => send('DELETE', '/sim/faults'),
    /** 단말기에서 카드를 기다리는 결제. 매표소 결제의 orderId는 판매 번호다 */
    onsiteWaiting: async () => JSON.parse(await send('GET', '/sim/onsite/payments')).items,
    /** 단말기에 카드를 댄다. @param {'APPROVE' | 'DECLINE'} result */
    tapOnsite: (paymentKey, result) => send('POST', `/sim/onsite/payments/${encodeURIComponent(paymentKey)}/tap`, { result }),
    /** 결제사 쪽 원장(승인된 결제마다 한 줄) */
    ledger: async () => (await send('GET', '/sim/ledger')).split('\n').filter(Boolean).map((line) => JSON.parse(line)),
  };
}

/**
 * 이 회차만 결제사 흉내로 결제하게 한다. 관제의 결제사 지정은 토스·포트원만 받아서(진짜 결제창은 휴대폰 인증을 묻는다) 결제 DB의 사본에 바로 쓴다.
 * core-svc는 승인 직후 지정을 되풀이해 보내고 더 늦은 시각의 것만 덮는다. 뒤늦은 지정이 덮지 않게 하루 뒤 시각으로 쓴다. 회차를 승인한 뒤에 부른다.
 */
export function useSimulator(stage, results, eventId) {
  stage.write(
    'payment',
    `insert into event_pg_config (event_id, pg_primary, pg_fallback, updated_at) values (${lit(eventId)}, 'SIMULATOR', null, now() + interval '1 day')
     on conflict (event_id) do update set pg_primary = 'SIMULATOR', pg_fallback = null, updated_at = excluded.updated_at;`,
  );
  results.adjusted('결제 DB event_pg_config: 이 회차의 결제사를 흉내(SIMULATOR)로 지정');
}
