// core-webhook-dispatcher의 환경 값(docs/infra.md §9 '네트워크 격리 계층', ASVS notify 13.2.2).
// 파트너가 적은 주소로 요청을 보내는 파드라 발송 원장(core_notify) 주소 하나만 받는다. 다른 저장소 주소가 하나라도 있으면(빈 값도) 뜨지 않는다.
export const NOTIFY_DATABASE_URL_ENV = 'PEAKET_NOTIFY_DATABASE_URL';

const STORE_ADDRESS = /DATABASE_URL|REDIS/i;

export function loadWebhookDispatcherConfig(env: Record<string, string | undefined>): { databaseUrl: string } {
  const extra = Object.keys(env)
    .filter((k) => env[k] !== undefined && k !== NOTIFY_DATABASE_URL_ENV && STORE_ADDRESS.test(k))
    .sort();
  if (extra.length > 0) throw new Error(`core-webhook-dispatcher는 발송 원장 주소만 받는다. 이 환경 값을 빼야 뜬다: ${extra.join(', ')}`);
  const databaseUrl = env[NOTIFY_DATABASE_URL_ENV];
  if (!databaseUrl) throw new Error(`${NOTIFY_DATABASE_URL_ENV}이 없다(core_notify 역할 주소)`);
  return { databaseUrl };
}
