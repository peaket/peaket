#!/usr/bin/env node
// 로컬 서버의 문자·알림톡을 Solapi 흉내(e2e/solapi-sim.mjs)로 받는다. local 전용이고 `dev-stack.mjs up --solapi-sim`일 때만 켠다.
// 실제 대행사로 나가지 않게 셋을 겹쳐 둔다: 보내는 주소가 이 PC이고, 받아도 되는 번호가 아무에게도 배정하지 않는 국번(010-0000)뿐이며, 키가 켤 때마다 새로 만든 무작위 값이다.
// 알림톡 템플릿의 등록·심사도 여기서 받는다(local-solapi-templates.mjs). 심사는 몇 초 뒤 저절로 승인된다.
import { randomBytes } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SOLAPI_SIM_SEND_PATH, startSolapiSim } from './e2e/solapi-sim.mjs';
import { templateDesk } from './local-solapi-templates.mjs';

/** 끝자리가 이 가운데 하나인 번호는 알림톡이 닿지 않아 문자로 대체된 것으로 답한다 */
export const FALLBACK_LAST_DIGITS = '012';
/** 흐름 도구가 쓰는 번호. 010-0000은 배정하지 않는 국번이다. 환경 값 하나의 길이 한도 때문에 500개만 둔다 */
export const LOCAL_SOLAPI_PHONES = Object.freeze(Array.from({ length: 500 }, (_, i) => `0100000${9_500 + i}`));
const UNASSIGNED_PHONE = /^0100000\d{4}$/;
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

/**
 * core-svc와 흉내가 나눠 갖는 설정. 켤 때마다 새 키를 만든다
 * @param {{ simulatorPort: number, coreUrl: string }} o
 * @returns {{ core: Record<string, string>, simulator: Record<string, string> }}
 */
export function localSolapiEnv({ simulatorPort, coreUrl }) {
  const apiKey = `NCSSIM${randomBytes(6).toString('hex').toUpperCase()}`;
  const apiSecret = randomBytes(24).toString('hex');
  const webhookKey = randomBytes(20).toString('hex');
  const channelId = `KA01PFSIM${randomBytes(6).toString('hex')}`;
  return {
    core: {
      PEAKET_NOTIFY_SMS_PROVIDER: 'solapi',
      PEAKET_NOTIFY_ALIMTALK_PROVIDER: 'solapi',
      PEAKET_SOLAPI_BASE_URL: `http://127.0.0.1:${simulatorPort}${SOLAPI_SIM_SEND_PATH}`,
      PEAKET_SOLAPI_API_KEY: apiKey,
      PEAKET_SOLAPI_API_SECRET: apiSecret,
      PEAKET_SOLAPI_SENDER_NUMBER: '0215440000',
      PEAKET_NOTIFY_SMS_RATE_PER_SEC: '5',
      PEAKET_NOTIFY_SMS_WEBHOOK_SECRET: webhookKey,
      PEAKET_SOLAPI_ALIMTALK_PF_ID: channelId,
      PEAKET_SOLAPI_CHANNEL_ID: channelId,
      PEAKET_NOTIFY_ALIMTALK_TEMPLATES: '',
      PEAKET_SOLAPI_TEMPLATE_IDS: 'BOOKING_CONFIRMED=SIMTPLBOOKING,EVENT_CANCELLATION_CONFIRMED=SIMTPLCANCEL,TICKET_EXCHANGED_TO_PAPER=SIMTPLPAPER',
      PEAKET_NOTIFY_TEST_ALLOWLIST: LOCAL_SOLAPI_PHONES.join(','),
    },
    simulator: {
      PEAKET_ENV: 'local',
      SOLAPI_SIM_API_KEY: apiKey,
      SOLAPI_SIM_API_SECRET: apiSecret,
      SOLAPI_SIM_WEBHOOK_KEY_HEX: webhookKey,
      SOLAPI_SIM_REPORT_URL: `${coreUrl}/v1/notify-webhooks/solapi`,
    },
  };
}

const isLoopback = (address) => URL.canParse(address) && LOOPBACK.has(new URL(address).hostname);

/**
 * core-svc의 알림이 이 PC 밖으로 나가지 않는 설정인가. 나갈 수 있거나 확인할 수 없으면 까닭을, 안전하면 undefined를 준다. 값은 싣지 않는다
 * @param {Record<string, string | undefined>} env core-svc의 환경 값
 */
export function outsideSendingRisk(env) {
  if (env.PEAKET_ENV !== 'local') return 'core-svc가 로컬 설정이 아닙니다';
  if (env.PEAKET_NOTIFY_MAIL_PROVIDER !== 'file') return '이메일이 파일로 남지 않고 밖으로 나갈 수 있습니다';
  if (env.PEAKET_NOTIFY_SMS_PROVIDER !== 'solapi') return '문자·알림톡이 Solapi 흉내에 이어져 있지 않습니다';
  if (!isLoopback(env.PEAKET_SOLAPI_BASE_URL ?? '')) return '문자·알림톡을 보내는 주소가 이 PC가 아닙니다';
  const allowed = (env.PEAKET_NOTIFY_TEST_ALLOWLIST ?? '').split(',').filter(Boolean);
  if (allowed.length === 0 || !allowed.every((phone) => UNASSIGNED_PHONE.test(phone))) return '받아도 되는 번호에 배정하지 않는 국번이 아닌 것이 섞여 있습니다';
  return undefined;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { PEAKET_ENV, SOLAPI_SIM_API_KEY, SOLAPI_SIM_API_SECRET, SOLAPI_SIM_WEBHOOK_KEY_HEX, SOLAPI_SIM_REPORT_URL } = process.env;
  const port = Number(process.argv[2]);
  if (PEAKET_ENV !== 'local') throw new Error('로컬 서버에서만 씁니다(PEAKET_ENV가 local이 아님)');
  const templatesFile = process.argv[3];
  if (!Number.isInteger(port) || port < 1 || !templatesFile) throw new Error(`쓰는 법: node ${fileURLToPath(import.meta.url)} <포트> <템플릿 파일>`);
  if (!isLoopback(SOLAPI_SIM_REPORT_URL ?? '')) throw new Error('결과를 알릴 주소가 이 PC가 아닙니다');
  await startSolapiSim({
    host: '127.0.0.1',
    port,
    apiKey: SOLAPI_SIM_API_KEY,
    apiSecret: SOLAPI_SIM_API_SECRET,
    webhookKeyHex: SOLAPI_SIM_WEBHOOK_KEY_HEX,
    reportUrl: SOLAPI_SIM_REPORT_URL,
    mode: 'by-last-digit',
    fallbackLastDigits: FALLBACK_LAST_DIGITS,
    extraRoute: templateDesk({ file: templatesFile }),
  });
  console.log(`Solapi 흉내: http://127.0.0.1:${port}`);
}
