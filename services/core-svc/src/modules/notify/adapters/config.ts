// F-06-6 GAT-250 운영 대행 설정: SES·Solapi·알림톡·VAPID·웹훅 비밀. 운영 값은 Secrets Manager가 환경으로 넣는다.
// staging·prod는 필수 값이 없거나 틀리면 시작 전에 던진다(fail-closed). 파일·가짜 대역은 local·ci·demo만.
// 실운영 밖에서 실제 제공자(ses·solapi)를 쓰면 PEAKET_NOTIFY_TEST_ALLOWLIST가 그 채널을 덮어야 한다(ADR-0420 결정 1).
import { createECDH, createHash, createPrivateKey, createPublicKey } from 'node:crypto';
import { PRODUCTION_PEAKET_ENVS, createExternalHttpClient, isPlaceholderHost, isProductionLikeEnv, needsRealAddress, publicAddressFromEnv } from '@peaket/platform';
import type { AlimtalkTemplateChooser } from '../domain/alimtalk-template.js';
import { domesticPhoneOf } from '../domain/fan-notify.js';
import type { MailTransport, SmsTransport, TestRecipientAllowlist, VapidConfig } from '../domain/fan-notify-ports.js';
import type { NotifyProviderAccount } from '../domain/notify-usage.js';
import { FakeMailTransport, FakeSmsTransport } from './fake-transports.js';
import { FileMailTransport, NOTIFY_MAIL_DIR_ENV } from './file-mail-transport.js';
import { FileSmsTransport, NOTIFY_SMS_DIR_ENV } from './file-sms-transport.js';
import { templateLedgerEndpointFromEnv } from './http-template-ledger.js';
import { SesMailTransport } from './ses-mail-transport.js';
import { SolapiSmsTransport } from './solapi-sms-transport.js';
import { TemplateLinkCheck } from './template-link-check.js';
import { FakeSolapiTemplateTransport, SolapiTemplateHttpTransport, UnavailableSolapiTemplateTransport, type SolapiTemplateFetch } from './solapi-template-transport.js';
import type { SolapiTemplateTransport as SolapiTemplateTransportPort } from '../domain/template-submission.js';

export { redactProviderText } from './redact.js';

export const OPTOUT_KEY_ENV = 'PEAKET_NOTIFY_OPTOUT_KEY';
export const TOPIC_KEY_ENV = 'PEAKET_NOTIFY_TOPIC_KEY';
export const VAPID_PRIVATE_ENV = 'PEAKET_VAPID_PRIVATE_KEY';
export const VAPID_PUBLIC_ENV = 'PEAKET_VAPID_PUBLIC_KEY';
export const VAPID_SUBJECT_ENV = 'PEAKET_VAPID_SUBJECT';
export const PUBLIC_ORIGIN_ENV = 'PEAKET_PUBLIC_ORIGIN';

export const MAIL_PROVIDER_ENV = 'PEAKET_NOTIFY_MAIL_PROVIDER';
export const SES_REGION_ENV = 'PEAKET_SES_REGION';
export const MAIL_FROM_ENV = 'PEAKET_NOTIFY_MAIL_FROM';
export const MAIL_FROM_DOMAIN_ENV = 'PEAKET_NOTIFY_MAIL_FROM_DOMAIN';
export const SES_CONFIGURATION_SET_ENV = 'PEAKET_SES_CONFIGURATION_SET';
export const SES_SNS_TOPIC_ENV = 'PEAKET_SES_SNS_TOPIC_ARN';
export const MAIL_RATE_ENV = 'PEAKET_NOTIFY_MAIL_RATE_PER_SEC';
export const SMS_PROVIDER_ENV = 'PEAKET_NOTIFY_SMS_PROVIDER';
export const SOLAPI_KEY_ENV = 'PEAKET_SOLAPI_API_KEY';
export const SOLAPI_SECRET_ENV = 'PEAKET_SOLAPI_API_SECRET';
export const SOLAPI_SENDER_ENV = 'PEAKET_SOLAPI_SENDER_NUMBER';
export const SMS_RATE_ENV = 'PEAKET_NOTIFY_SMS_RATE_PER_SEC';
export const SMS_WEBHOOK_SECRET_ENV = 'PEAKET_NOTIFY_SMS_WEBHOOK_SECRET';
export const ALIMTALK_PROVIDER_ENV = 'PEAKET_NOTIFY_ALIMTALK_PROVIDER';
export const ALIMTALK_PF_ENV = 'PEAKET_SOLAPI_ALIMTALK_PF_ID';
export const SOLAPI_CHANNEL_ID_ENV = 'PEAKET_SOLAPI_CHANNEL_ID';
export const ALIMTALK_TEMPLATES_ENV = 'PEAKET_NOTIFY_ALIMTALK_TEMPLATES';
export const SOLAPI_TEMPLATE_IDS_ENV = 'PEAKET_SOLAPI_TEMPLATE_IDS';
export const SOLAPI_BASE_URL_ENV = 'PEAKET_SOLAPI_BASE_URL';
/** Solapi 템플릿 반려·휴면으로 분류할 4자리 응답 코드 표(쉼표 구분). 실제 값은 T4가 확인해 채운다 */
export const SOLAPI_TEMPLATE_REJECT_CODES_ENV = 'PEAKET_SOLAPI_TEMPLATE_REJECT_CODES';
/** T4 전까지 운영자가 콘솔에서 확인한 제공자 계정 상태(없으면 그 게이지를 만들지 않는다) */
export const NOTIFY_SES_DAILY_QUOTA_ENV = 'PEAKET_NOTIFY_SES_DAILY_QUOTA';
export const NOTIFY_SOLAPI_DAILY_LIMIT_ENV = 'PEAKET_NOTIFY_SOLAPI_DAILY_LIMIT';
export const NOTIFY_SOLAPI_BALANCE_MESSAGES_ENV = 'PEAKET_NOTIFY_SOLAPI_BALANCE_MESSAGES';
export const NOTIFY_SOLAPI_BALANCE_AT_ENV = 'PEAKET_NOTIFY_SOLAPI_BALANCE_AT';
/** 확인 시각이 지금보다 이만큼 [가정] 넘게 미래면 시작을 거부한다 */
export const NOTIFY_PROVIDER_ACCOUNT_FUTURE_MS = 5 * 60 * 1000;
/** 확인값(잔액)의 신선도 [가정]. 넘으면 지표를 만들지 않는다 */
export const NOTIFY_SOLAPI_BALANCE_FRESH_MS = 24 * 60 * 60 * 1000;
/**
 * 실제 문자·메일을 받아도 되는 번호·주소 목록. 실운영(staging·prod)은 선택값이고 비우면 제한하지 않는다.
 * 실운영 밖에서 실제 제공자(메일 ses·문자 solapi)를 쓰면 필수다(ADR-0420 결정 1, assertTestAllowlistForRealProviders)
 */
export const NOTIFY_TEST_ALLOWLIST_ENV = 'PEAKET_NOTIFY_TEST_ALLOWLIST';

const LOCAL_ENVS = new Set(['local', 'ci', 'demo', 'test']);
const isLocal = (env: Record<string, string | undefined>): boolean => !isProductionLikeEnv(env) && (env.PEAKET_ENV === undefined || LOCAL_ENVS.has(env.PEAKET_ENV));
const text = (env: Record<string, string | undefined>, key: string): string => env[key]?.trim() ?? '';
const required = (env: Record<string, string | undefined>, key: string, purpose: string): string => {
  const v = text(env, key);
  if (!v) throw new Error(`${key}가 없다(${purpose}, Secrets Manager)`);
  return v;
};
const rateOf = (env: Record<string, string | undefined>, key: string): number => {
  const raw = required(env, key, '초당 발송 한도');
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`${key}는 1 이상 정수여야 합니다`);
  return n;
};

/**
 * T4 수신 허용 목록을 읽는다. 쉼표로 전화번호·메일을 섞어 쓸 수 있고, 빈 값이면 undefined다.
 * 전화번호는 전송기와 같은 국내 표기(숫자만)로 맞춘다. 잘못된 값은 시작 전에 거부한다.
 */
export function testRecipientAllowlistFromEnv(env: Record<string, string | undefined>): TestRecipientAllowlist | undefined {
  const raw = text(env, NOTIFY_TEST_ALLOWLIST_ENV);
  if (!raw) return undefined;
  const phones = new Set<string>();
  const emails = new Set<string>();
  for (const part of raw.split(',')) {
    const value = part.trim();
    if (!value) continue;
    if (value.includes('@')) {
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value)) throw new Error(`${NOTIFY_TEST_ALLOWLIST_ENV}의 메일이 올바르지 않다: ${value}`);
      emails.add(value.toLowerCase());
      continue;
    }
    const phone = domesticPhoneOf(value);
    if (!phone) throw new Error(`${NOTIFY_TEST_ALLOWLIST_ENV}의 전화번호가 국내 번호가 아니다: ${value}`);
    phones.add(phone);
  }
  return phones.size === 0 && emails.size === 0 ? undefined : { phones, emails };
}

/** 0 이상 정수(잔액). 없으면 undefined, 모양이 틀리면 던진다 */
function optionalCount(env: Record<string, string | undefined>, key: string): number | undefined {
  const raw = text(env, key);
  if (raw === '') return undefined;
  if (!/^\d+$/.test(raw)) throw new Error(`${key}는 0 이상 정수여야 합니다`);
  const n = Number(raw);
  if (!Number.isSafeInteger(n)) throw new Error(`${key}는 0 이상 정수여야 합니다`);
  return n;
}

/** 1 이상 정수(쿼터·한도). 없으면 undefined, 모양이 틀리면 던진다 */
function optionalPositiveInt(env: Record<string, string | undefined>, key: string): number | undefined {
  const n = optionalCount(env, key);
  if (n !== undefined && n <= 0) throw new Error(`${key}는 1 이상 정수여야 합니다`);
  return n;
}

/**
 * T4 전까지 운영자가 콘솔에서 확인한 SES 쿼터·Solapi 한도·잔액을 읽는다(notify §4.10.3, F-06-9 T1 §2.2).
 * 값이 하나라도 틀리면 시작 전에 던진다(fail-closed). 전부 없으면 `{}`이고 그 게이지는 조용히 없다.
 * 잔액은 값과 확인 시각이 함께 있어야 한다. 확인 시각이 5분 [가정] 넘게 미래면 거부한다. 24시간 지난 값은 받되 폴러가 지표를 만들지 않는다.
 */
export function providerAccountConfigFromEnv(env: Record<string, string | undefined>, nowMs: number): NotifyProviderAccount {
  const sesDailyQuota = optionalPositiveInt(env, NOTIFY_SES_DAILY_QUOTA_ENV);
  const solapiDailyLimit = optionalPositiveInt(env, NOTIFY_SOLAPI_DAILY_LIMIT_ENV);
  const rawBalance = text(env, NOTIFY_SOLAPI_BALANCE_MESSAGES_ENV);
  const rawAt = text(env, NOTIFY_SOLAPI_BALANCE_AT_ENV);
  if (rawBalance === '' && rawAt === '') {
    return {
      ...(sesDailyQuota !== undefined ? { sesDailyQuota } : {}),
      ...(solapiDailyLimit !== undefined ? { solapiDailyLimit } : {}),
    };
  }
  if (rawBalance === '' || rawAt === '') {
    throw new Error(`${NOTIFY_SOLAPI_BALANCE_MESSAGES_ENV}와 ${NOTIFY_SOLAPI_BALANCE_AT_ENV}는 함께 있어야 합니다`);
  }
  const solapiBalanceMessages = optionalCount(env, NOTIFY_SOLAPI_BALANCE_MESSAGES_ENV)!;
  if (!/T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/.test(rawAt)) {
    throw new Error(`${NOTIFY_SOLAPI_BALANCE_AT_ENV}는 시간대를 포함한 ISO 8601이어야 합니다`);
  }
  const atMs = Date.parse(rawAt);
  if (!Number.isFinite(atMs)) throw new Error(`${NOTIFY_SOLAPI_BALANCE_AT_ENV}를 읽지 못했습니다`);
  if (atMs - nowMs > NOTIFY_PROVIDER_ACCOUNT_FUTURE_MS) throw new Error(`${NOTIFY_SOLAPI_BALANCE_AT_ENV}가 지금보다 5분 넘게 미래입니다`);
  return {
    ...(sesDailyQuota !== undefined ? { sesDailyQuota } : {}),
    ...(solapiDailyLimit !== undefined ? { solapiDailyLimit } : {}),
    solapiBalanceMessages,
    solapiBalanceAt: new Date(atMs),
  };
}

/**
 * Solapi 템플릿 반려·휴면으로 볼 4자리 코드 표(쉼표 구분). 기본은 빈 표다.
 * 실제 코드는 T4가 제공자 응답을 확인해 채운다. 빈 칸·4자리가 아닌 값은 시작 전에 거부한다(추측하지 않는다)
 */
export function solapiTemplateRejectCodesFromEnv(env: Record<string, string | undefined>): ReadonlySet<string> {
  const raw = text(env, SOLAPI_TEMPLATE_REJECT_CODES_ENV);
  if (raw === '') return new Set();
  const codes = new Set<string>();
  for (const part of raw.split(',')) {
    const code = part.trim();
    if (!/^\d{4}$/.test(code)) throw new Error(`${SOLAPI_TEMPLATE_REJECT_CODES_ENV}는 쉼표로 구분한 4자리 코드여야 합니다: ${part}`);
    codes.add(code);
  }
  return codes;
}

/**
 * 실운영인가(ADR-0420 결정 1): PEAKET_ENV가 플랫폼 운영 이름(staging·prod·production)이거나,
 * PEAKET_ENV가 비었고 NODE_ENV=production일 때만 참이다. demo·local·ci·test는 NODE_ENV=production이어도(데모 D 이미지) 거짓이다.
 */
export function isOperationalNotifyEnv(env: Record<string, string | undefined>): boolean {
  const peaketEnv = env.PEAKET_ENV ?? '';
  if (peaketEnv === '') return env.NODE_ENV === 'production';
  return (PRODUCTION_PEAKET_ENVS as readonly string[]).includes(peaketEnv);
}

type RealProviderChannel = 'mail' | 'sms';
const CHANNEL_LABEL: Readonly<Record<RealProviderChannel, string>> = {
  mail: `메일(${MAIL_PROVIDER_ENV}=ses, 메일 주소 하나 이상)`,
  sms: `문자·알림톡(${SMS_PROVIDER_ENV}=solapi, 전화번호 하나 이상)`,
};

/** 실운영 밖에서 실제 제공자를 쓰는데 허용 목록이 덮지 않는 채널. 목록 해석은 testRecipientAllowlistFromEnv(틀린 값은 그 함수가 던진다) */
function uncoveredRealChannels(env: Record<string, string | undefined>, channels: readonly RealProviderChannel[]): RealProviderChannel[] {
  if (isOperationalNotifyEnv(env)) return [];
  const real = channels.filter((c) => (c === 'mail' ? text(env, MAIL_PROVIDER_ENV) === 'ses' : text(env, SMS_PROVIDER_ENV) === 'solapi'));
  if (real.length === 0) return [];
  const allowlist = testRecipientAllowlistFromEnv(env);
  return real.filter((c) => (c === 'mail' ? (allowlist?.emails.size ?? 0) === 0 : (allowlist?.phones.size ?? 0) === 0));
}

/** 오류 문구에는 목록 값(주소·번호)을 넣지 않는다. 변수 이름과 채널만 말한다 */
function throwUncovered(missing: readonly RealProviderChannel[]): void {
  if (missing.length === 0) return;
  throw new Error(
    `${NOTIFY_TEST_ALLOWLIST_ENV}가 ${missing.map((c) => CHANNEL_LABEL[c]).join('·')} 채널을 덮지 않는다. ` +
      '실운영(staging·prod) 밖에서 실제 대행사로 보내려면 받아도 되는 수신자 목록이 필요하다(ADR-0420 결정 1, 런북 docs/runbooks/F-06-6-notify-providers.md §9)',
  );
}

/**
 * 실운영 밖에서 메일 provider가 ses거나 문자 provider가 solapi면 PEAKET_NOTIFY_TEST_ALLOWLIST가 그 채널을 덮어야 한다
 * (ses → 메일 하나 이상, solapi → 전화번호 하나 이상). 어기면 던진다. 알림톡은 문자 solapi일 때만 켜지므로 문자 쪽 검사가 덮는다.
 * 실운영과 file·fake·off·미설정은 지금 그대로 통과한다.
 */
export function assertTestAllowlistForRealProviders(env: Record<string, string | undefined>): void {
  throwUncovered(uncoveredRealChannels(env, ['mail', 'sms']));
}

export interface SesMailConfig {
  kind: 'ses';
  region: string;
  from: string;
  fromDomain: string;
  configurationSet: string;
  snsTopicArn: string;
  ratePerSec: number;
  replyTo?: string;
}
export interface SolapiAlimtalkConfig {
  pfId: string;
  templates: Readonly<Record<string, string>>;
}
export interface SolapiSmsConfig {
  kind: 'solapi';
  apiKey: string;
  apiSecret: string;
  senderNumber: string;
  ratePerSec: number;
  webhookSecret: string;
  alimtalk: SolapiAlimtalkConfig | null;
}
export type MailProviderConfig = SesMailConfig | { kind: 'file'; dir: string } | { kind: 'fake' } | { kind: 'unset' };
export type SmsProviderConfig = SolapiSmsConfig | { kind: 'off' } | { kind: 'file'; dir: string } | { kind: 'fake' } | { kind: 'unset' };

/** 운영은 `ses`만. local·ci·demo는 `file`·`fake`·미설정(unset)을 허용한다 */
export function mailProviderConfigFromEnv(env: Record<string, string | undefined>): MailProviderConfig {
  const provider = text(env, MAIL_PROVIDER_ENV);
  const prod = isProductionLikeEnv(env);
  if (prod) {
    if (provider !== 'ses') {
      if (provider === 'file' || provider === 'fake') throw new Error(`${MAIL_PROVIDER_ENV}=${provider}는 local·ci·demo에서만 쓴다`);
      throw new Error(`${MAIL_PROVIDER_ENV}가 없다(운영은 ses만, Secrets Manager)`);
    }
  }
  if (provider === '') return { kind: 'unset' };
  if (provider === 'file') {
    if (!isLocal(env)) throw new Error(`${MAIL_PROVIDER_ENV}=file은 local·ci·demo에서만 쓴다`);
    const dir = required(env, NOTIFY_MAIL_DIR_ENV, '메일 파일 대역 폴더');
    return { kind: 'file', dir };
  }
  if (provider === 'fake') {
    if (!isLocal(env)) throw new Error(`${MAIL_PROVIDER_ENV}=fake는 local·ci·demo에서만 쓴다`);
    return { kind: 'fake' };
  }
  if (provider !== 'ses') throw new Error(`${MAIL_PROVIDER_ENV} 값이 올바르지 않다: ${provider}`);

  const region = required(env, SES_REGION_ENV, 'SES 리전');
  if (region !== 'ap-northeast-2') throw new Error(`${SES_REGION_ENV}는 ap-northeast-2(서울)만 쓴다: ${region}`);
  const from = required(env, MAIL_FROM_ENV, '발신 주소');
  const fromDomain = required(env, MAIL_FROM_DOMAIN_ENV, '발신 도메인');
  const at = from.lastIndexOf('@');
  if (at <= 0 || from.slice(at + 1).toLowerCase() !== fromDomain.toLowerCase()) {
    throw new Error(`${MAIL_FROM_ENV}가 발신 도메인(${MAIL_FROM_DOMAIN_ENV})과 다릅니다: ${from}`);
  }
  if (needsRealAddress(env) && isPlaceholderHost(fromDomain)) throw new Error(`${MAIL_FROM_DOMAIN_ENV}에 자리 표시 도메인이 남았다: ${fromDomain}`);
  const configurationSet = required(env, SES_CONFIGURATION_SET_ENV, 'SES 구성 묶음');
  const snsTopicArn = required(env, SES_SNS_TOPIC_ENV, 'SES 결과 SNS 토픽');
  const ratePerSec = rateOf(env, MAIL_RATE_ENV);
  const replyTo = text(env, 'PEAKET_NOTIFY_MAIL_REPLY_TO');
  return { kind: 'ses', region, from, fromDomain, configurationSet, snsTopicArn, ratePerSec, ...(replyTo ? { replyTo } : {}) };
}

/** 운영에서는 두 대행사 설정을 명시해야 한다(없으면 던진다) */
function assertProductionSmsProviders(provider: string, alimtalkProvider: string): void {
  if (provider === 'file' || provider === 'fake') throw new Error(`${SMS_PROVIDER_ENV}=${provider}는 local·ci·demo에서만 쓴다`);
  if (provider !== 'solapi' && provider !== 'off') throw new Error(`${SMS_PROVIDER_ENV}가 없다(운영은 solapi 또는 off, Secrets Manager)`);
  if (alimtalkProvider !== 'solapi' && alimtalkProvider !== 'off') throw new Error(`${ALIMTALK_PROVIDER_ENV}가 없다(운영은 solapi 또는 off)`);
}

/** 알림톡 채널과 템플릿. 꺼져 있으면 null */
function alimtalkConfigFromEnv(env: Record<string, string | undefined>, provider: string): SolapiAlimtalkConfig | null {
  if (provider === '' || provider === 'off') return null;
  if (provider !== 'solapi') throw new Error(`${ALIMTALK_PROVIDER_ENV} 값이 올바르지 않다: ${provider}`);
  const pfId = text(env, ALIMTALK_PF_ENV) || required(env, SOLAPI_CHANNEL_ID_ENV, '카카오 채널(PF) ID');
  const templates = {
    ...parseTemplates(text(env, ALIMTALK_TEMPLATES_ENV), ALIMTALK_TEMPLATES_ENV),
    ...parseTemplates(text(env, SOLAPI_TEMPLATE_IDS_ENV), SOLAPI_TEMPLATE_IDS_ENV),
  };
  // 관제 장부에서 번호를 읽을 수 있으면 설정은 비상 기본값이라 없어도 된다(ADR-0394 결정 3)
  if (Object.keys(templates).length === 0 && !templateLedgerEndpointFromEnv(env)) {
    throw new Error(`${ALIMTALK_TEMPLATES_ENV} 또는 ${SOLAPI_TEMPLATE_IDS_ENV}(알림톡 템플릿)가 없다. 관제 장부에서 읽으려면 PEAKET_OPS_HTTP_URL과 PEAKET_INTERNAL_TOKEN이 필요하다`);
  }
  return { pfId, templates };
}

/** 운영은 `solapi`·`off`와 `PEAKET_NOTIFY_ALIMTALK_PROVIDER`를 명시해야 한다. 알림톡이 solapi면 PF·템플릿도 필수다 */
export function smsProviderConfigFromEnv(env: Record<string, string | undefined>): SmsProviderConfig {
  const provider = text(env, SMS_PROVIDER_ENV);
  const alimtalkProvider = text(env, ALIMTALK_PROVIDER_ENV);
  if (isProductionLikeEnv(env)) assertProductionSmsProviders(provider, alimtalkProvider);
  if (provider === '') return { kind: 'unset' };
  if (provider === 'file') {
    if (!isLocal(env)) throw new Error(`${SMS_PROVIDER_ENV}=file은 local·ci·demo에서만 쓴다`);
    return { kind: 'file', dir: required(env, NOTIFY_SMS_DIR_ENV, '문자 파일 대역 폴더') };
  }
  if (provider === 'fake') {
    if (!isLocal(env)) throw new Error(`${SMS_PROVIDER_ENV}=fake는 local·ci·demo에서만 쓴다`);
    return { kind: 'fake' };
  }
  if (provider === 'off') {
    if (alimtalkProvider === 'solapi') throw new Error(`${SMS_PROVIDER_ENV}가 solapi여야 알림톡을 켤 수 있다`);
    return { kind: 'off' };
  }
  if (provider !== 'solapi') throw new Error(`${SMS_PROVIDER_ENV} 값이 올바르지 않다: ${provider}`);

  const apiKey = required(env, SOLAPI_KEY_ENV, 'Solapi API 키');
  const apiSecret = required(env, SOLAPI_SECRET_ENV, 'Solapi API 비밀');
  const senderRaw = required(env, SOLAPI_SENDER_ENV, '등록한 발신번호');
  const senderNumber = senderRaw.replace(/[^0-9]/g, '');
  if (!/^0\d{8,10}$/.test(senderNumber)) throw new Error(`${SOLAPI_SENDER_ENV}는 숫자만 남긴 국내 발신번호여야 합니다: ${senderRaw}`);
  const ratePerSec = rateOf(env, SMS_RATE_ENV);
  const webhookSecret = required(env, SMS_WEBHOOK_SECRET_ENV, 'Solapi 결과 웹훅 비밀');
  if (!/^[0-9a-f]{40}$/.test(webhookSecret)) throw new Error(`${SMS_WEBHOOK_SECRET_ENV}는 원래 비밀이 아니라 SHA1(secret) hex(소문자 40자)여야 합니다`);

  const alimtalk = alimtalkConfigFromEnv(env, alimtalkProvider);
  return { kind: 'solapi', apiKey, apiSecret, senderNumber, ratePerSec, webhookSecret, alimtalk };
}

/**
 * 템플릿 목록을 읽는다. 예전 `KIND=ID`와 F-06-9의 `KIND:LOCALE:VERSION=ID`를 모두 받는다.
 * 빈 글자면 빈 객체다(두 설정을 합칠 때 한쪽만 있어도 된다).
 */
function parseTemplates(raw: string, envName: string): Readonly<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const part of raw.split(',')) {
    const piece = part.trim();
    if (!piece) continue;
    const eq = piece.indexOf('=');
    if (eq <= 0 || eq === piece.length - 1) throw new Error(`${envName}는 종류[:언어[:판]]=템플릿ID 꼴이어야 합니다: ${piece}`);
    const key = piece.slice(0, eq).trim();
    const id = piece.slice(eq + 1).trim();
    const keyOk = /^[A-Z][A-Z0-9_]*(?::(?:ko|en|ja|zh))?(?::v[0-9]+)?$/.test(key);
    if (!keyOk || !/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new Error(`${envName} 값이 올바르지 않다: ${piece}`);
    out[key] = id;
  }
  return out;
}

export function mailTransportFromEnv(
  env: Record<string, string | undefined>,
  deps: { clock?: () => number } = {},
): MailTransport | null {
  const c = mailProviderConfigFromEnv(env);
  if (c.kind === 'unset') return null;
  if (c.kind === 'file') return new FileMailTransport(c.dir);
  if (c.kind === 'fake') return new FakeMailTransport();
  // 실운영 밖 실제 메일은 허용 목록이 메일을 덮어야 만든다(ADR-0420 결정 1)
  throwUncovered(uncoveredRealChannels(env, ['mail']));
  const allowlist = testRecipientAllowlistFromEnv(env);
  return new SesMailTransport({
    region: c.region,
    snsTopicArn: c.snsTopicArn,
    from: c.from,
    fromDomain: c.fromDomain,
    configurationSet: c.configurationSet,
    ratePerSec: c.ratePerSec,
    ...(c.replyTo ? { replyTo: c.replyTo } : {}),
    ...(allowlist ? { testAllowlist: allowlist } : {}),
    ...(deps.clock ? { clock: deps.clock } : {}),
  });
}

const solapiFetch = async (url: string, init: { method: 'POST'; headers: Record<string, string>; body: string }) => {
  const base = new URL(url);
  const client = createExternalHttpClient({ provider: 'solapi', baseUrl: base.origin, timeoutCapMs: 10_000 });
  const res = await client.request({ method: 'POST', path: base.pathname, headers: init.headers, body: init.body });
  return { status: res.status, headers: Object.fromEntries(res.headers.entries()), text: () => res.text() };
};

export interface SmsTransportDeps {
  readonly clock?: () => number;
  /** 알림톡 템플릿을 관제 장부에서 고른다(ADR-0394). 없으면 서버 설정의 번호만 쓴다 */
  readonly templateChooser?: AlimtalkTemplateChooser;
}

export function smsTransportFromEnv(env: Record<string, string | undefined>, deps: SmsTransportDeps = {}): SmsTransport | null {
  const c = smsProviderConfigFromEnv(env);
  if (c.kind === 'unset' || c.kind === 'off') return null;
  if (c.kind === 'file') return new FileSmsTransport(c.dir);
  if (c.kind === 'fake') return new FakeSmsTransport();
  // 실운영 밖 실제 문자·알림톡은 허용 목록이 전화번호를 덮어야 만든다(ADR-0420 결정 1)
  throwUncovered(uncoveredRealChannels(env, ['sms']));
  const allowlist = testRecipientAllowlistFromEnv(env);
  const templateRejectCodes = solapiTemplateRejectCodesFromEnv(env);
  const endpoint = isProductionLikeEnv(env) ? '' : text(env, SOLAPI_BASE_URL_ENV);
  return new SolapiSmsTransport({
    apiKey: c.apiKey,
    apiSecret: c.apiSecret,
    senderNumber: c.senderNumber,
    ratePerSec: c.ratePerSec,
    fetch: solapiFetch,
    ...(allowlist ? { testAllowlist: allowlist } : {}),
    ...(c.alimtalk ? { alimtalk: { ...c.alimtalk, ...(deps.templateChooser ? { chooser: deps.templateChooser } : {}) } } : {}),
    ...(templateRejectCodes.size > 0 ? { templateRejectCodes } : {}),
    // 시험은 지역 HTTP 서버만 가리킨다. 운영에서는 무시해 다른 주소로 보내지 않는다
    ...(endpoint !== '' ? { endpoint } : {}),
    // 흉내 서버에는 템플릿 조회가 없다. 실제 Solapi로 알림톡을 보낼 때만 본다
    ...(c.alimtalk && endpoint === '' ? { templateLinks: new TemplateLinkCheck({ templates: solapiTemplateTransportFromEnv(env), publicOrigin: publicOriginFromEnv(env) }) } : {}),
    ...(deps.clock ? { clock: deps.clock } : {}),
  });
}

export interface SolapiTemplateConfig {
  readonly apiKey: string;
  readonly apiSecret: string;
  /** Solapi v2 템플릿 API의 channelId(구 pfId) */
  readonly channelId: string;
}

/**
 * F-06-11 알림 템플릿 등록·검수·조회 설정. 자격 증명이나 채널 ID가 없으면 null이다.
 * 운영 검증은 smsProviderConfigFromEnv가 이미 하고, 여기서는 알림톡 채널 ID(PEAKET_SOLAPI_CHANNEL_ID)를 함께 본다.
 */
export function solapiTemplateConfigFromEnv(env: Record<string, string | undefined>): SolapiTemplateConfig | null {
  const apiKey = text(env, SOLAPI_KEY_ENV);
  const apiSecret = text(env, SOLAPI_SECRET_ENV);
  const channelId = text(env, SOLAPI_CHANNEL_ID_ENV) || text(env, ALIMTALK_PF_ENV);
  if (apiKey === '' || apiSecret === '' || channelId === '') return null;
  return { apiKey, apiSecret, channelId };
}

/** 템플릿 API는 POST·GET·PUT을 쓴다. 시험의 지역 서버도 이 함수로 닿는다 */
const solapiTemplateFetch: SolapiTemplateFetch = async (url, init) => {
  const base = new URL(url);
  const query = Object.fromEntries(base.searchParams.entries());
  const client = createExternalHttpClient({ provider: 'solapi', baseUrl: base.origin, timeoutCapMs: 10_000 });
  const res = await client.request({
    method: init.method,
    path: base.pathname,
    ...(Object.keys(query).length > 0 ? { query } : {}),
    headers: init.headers,
    ...(init.body === undefined ? {} : { body: init.body }),
  });
  return { status: res.status, headers: Object.fromEntries(res.headers.entries()), text: () => res.text() };
};

/**
 * F-06-11 core-svc notify의 Solapi v2 템플릿 transport(ADR-0391 결정 5).
 * 설정이 없으면 local·ci·demo는 가짜(아무것도 보내지 않음), 그 밖은 닫힌 대역(503)이다.
 * 운영 주소는 https://api.solapi.com으로 고정하고 PEAKET_SOLAPI_BASE_URL은 local·ci·demo에서만 읽는다.
 */
export function solapiTemplateTransportFromEnv(
  env: Record<string, string | undefined>,
  deps: { clock?: () => number; fetch?: SolapiTemplateFetch; log?: (line: Record<string, unknown>) => void } = {},
): SolapiTemplateTransportPort {
  const c = solapiTemplateConfigFromEnv(env);
  if (!c) {
    if (isProductionLikeEnv(env)) {
      console.warn(JSON.stringify({ level: 'warn', kind: 'notify-template-wiring', msg: 'Solapi 템플릿 자격 증명·채널 ID가 없어 제공자 제출이 503이다' }));
      return new UnavailableSolapiTemplateTransport();
    }
    return new FakeSolapiTemplateTransport();
  }
  return new SolapiTemplateHttpTransport({
    apiKey: c.apiKey,
    apiSecret: c.apiSecret,
    channelId: c.channelId,
    publicOrigin: publicOriginFromEnv(env),
    fetch: deps.fetch ?? solapiTemplateFetch,
    ...(!isProductionLikeEnv(env) && text(env, SOLAPI_BASE_URL_ENV) !== '' ? { baseUrl: text(env, SOLAPI_BASE_URL_ENV) } : {}),
    ...(deps.clock ? { clock: deps.clock } : {}),
    ...(deps.log ? { log: deps.log } : {}),
  });
}

/** 로그·기동 보고용 요약. 비밀 값은 절대 넣지 않는다 */
export function providerConfigSummary(config: MailProviderConfig | SmsProviderConfig | VapidConfig): Record<string, unknown> {
  if ('privateKey' in config) return { vapid: true, subject: config.subject };
  if (config.kind === 'ses') return { mail: 'ses', mailRegion: config.region, mailFromDomain: config.fromDomain, mailRatePerSec: config.ratePerSec };
  if (config.kind === 'solapi') return { sms: 'solapi', smsRatePerSec: config.ratePerSec, alimtalk: Boolean(config.alimtalk) };
  if (config.kind === 'off') return { sms: 'off', alimtalk: false };
  return { provider: config.kind };
}

/** 키는 base64url 32바이트 이상. local·ci는 값이 없으면 고정 시험 키를 쓴다(운영은 시작 실패) */
export function optOutKeyFromEnv(env: Record<string, string | undefined>): string {
  const raw = env[OPTOUT_KEY_ENV]?.trim();
  if (raw) {
    const b = Buffer.from(raw, 'base64url');
    if (b.length < 32) throw new Error(`${OPTOUT_KEY_ENV}는 base64url 32바이트 이상이어야 합니다`);
    return raw;
  }
  if (isProductionLikeEnv(env)) throw new Error(`${OPTOUT_KEY_ENV}가 없다(수신 거부 토큰 키, Secrets Manager)`);
  return Buffer.alloc(32, 7).toString('base64url');
}

export function topicKeyFromEnv(env: Record<string, string | undefined>, fallback: string): string {
  const raw = env[TOPIC_KEY_ENV]?.trim();
  if (!raw) return fallback;
  const b = Buffer.from(raw, 'base64url');
  if (b.length < 32) throw new Error(`${TOPIC_KEY_ENV}는 base64url 32바이트 이상이어야 합니다`);
  return raw;
}

/**
 * local·ci 고정 VAPID 시험 키(ADR-0363 결정 7). 화면의 공개 빌드 값 NEXT_PUBLIC_PEAKET_VAPID_PUBLIC_KEY와 같아야 구독이 이 서버의 키로 묶인다.
 * 개인키는 고정 글의 SHA-256에서 만든다(운영 키가 아니다. 운영은 Secrets Manager의 PEAKET_VAPID_PRIVATE_KEY·PUBLIC_KEY). 공개키 값은 apps/README.md에 적었다
 */
const LOCAL_VAPID_SEED = 'peaket-local-ci-vapid-test-key-v1';

export function localVapidKey(subject = 'mailto:notify@peaket.example'): VapidConfig {
  const d = createHash('sha256').update(LOCAL_VAPID_SEED, 'utf8').digest();
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(d);
  const point = ecdh.getPublicKey();
  const jwk = { kty: 'EC', crv: 'P-256', d: d.toString('base64url'), x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33, 65).toString('base64url') };
  return {
    privateKey: createPrivateKey({ key: jwk, format: 'jwk' }).export({ format: 'pem', type: 'pkcs8' }).toString(),
    publicKey: point.toString('base64url'),
    subject,
  };
}

const vapidSubjectOk = (subject: string): boolean => {
  if (subject.startsWith('mailto:')) {
    const addr = subject.slice('mailto:'.length);
    return addr.length > 3 && addr.split('@').length === 2 && !addr.startsWith('@') && !addr.endsWith('@');
  }
  if (subject.startsWith('https://')) {
    try {
      const u = new URL(subject);
      return u.protocol === 'https:' && Boolean(u.hostname);
    } catch {
      return false;
    }
  }
  return false;
};

/** VAPID 개인키(JWK JSON 또는 PEM)와 공개키(base64url 비압축 점). 운영은 키쌍·sub가 없거나 틀리면 던진다. local·ci는 없으면 고정 시험 키 */
export function vapidFromEnv(env: Record<string, string | undefined>): VapidConfig {
  const priv = env[VAPID_PRIVATE_ENV]?.trim();
  const pub = env[VAPID_PUBLIC_ENV]?.trim();
  const subjectRaw = env[VAPID_SUBJECT_ENV]?.trim();
  const prod = isProductionLikeEnv(env);
  if (!priv || !pub) {
    if (prod) throw new Error(`${VAPID_PRIVATE_ENV}·${VAPID_PUBLIC_ENV}가 없다(운영 VAPID 키쌍, Secrets Manager)`);
    const subject = subjectRaw || 'mailto:notify@peaket.example';
    if (!vapidSubjectOk(subject)) throw new Error(`${VAPID_SUBJECT_ENV}가 올바르지 않습니다`);
    return localVapidKey(subject);
  }
  if (!subjectRaw) throw new Error(`${VAPID_SUBJECT_ENV}가 없다(키를 넣으면 VAPID sub도 필요하다)`);
  const subject = subjectRaw;
  if (!vapidSubjectOk(subject)) throw new Error(`${VAPID_SUBJECT_ENV}는 mailto: 또는 https: 주소여야 합니다`);
  // 푸시 서비스가 문제를 알릴 연락처다. 자리 표시면 아무도 받지 못한다
  const contactHost = subject.startsWith('mailto:') ? subject.slice(subject.lastIndexOf('@') + 1) : new URL(subject).hostname;
  if (needsRealAddress(env) && isPlaceholderHost(contactHost)) throw new Error(`${VAPID_SUBJECT_ENV}에 자리 표시 도메인이 남았다: ${subject}`);
  // 시작할 때 키가 맞는지 본다(개인키에서 공개키를 꺼내 견준다)
  const key = priv.startsWith('{') ? createPrivateKey({ key: JSON.parse(priv) as { kty: string; crv: string; x: string; y: string; d: string }, format: 'jwk' }) : createPrivateKey(priv);
  const derived = createPublicKey(key).export({ format: 'jwk' });
  if (typeof derived.x !== 'string' || typeof derived.y !== 'string') throw new Error('VAPID 개인키 모양이 올바르지 않습니다');
  const expected = Buffer.concat([Buffer.from([4]), Buffer.from(derived.x, 'base64url'), Buffer.from(derived.y, 'base64url')]).toString('base64url');
  if (expected !== pub) throw new Error(`${VAPID_PUBLIC_ENV}가 개인키에서 나온 공개키와 다릅니다`);
  return { privateKey: priv, publicKey: pub, subject };
}

/** 신청 알림(오픈·취소표)을 문자로도 보낼지. 쓰지 않기로 정해 꺼 둔다(소유자 결정 2026-12-25). 'on'일 때만 켜진다. 켜면 팬 웹의 PHONE_ALERTS_AVAILABLE도 함께 켠다(ADR-0557) */
export const subscriptionSmsFromEnv = (env: Record<string, string | undefined>): boolean => env.PEAKET_NOTIFY_SUBSCRIPTION_SMS === 'on';
/** 소명 요청 이메일이 닿지 않은 사람에게 문자를 보낼지(소유자 결정 2026-12-25 다11). 건마다 돈이 들어 'on'일 때만 켜진다 */
export const fraudSmsFromEnv = (env: Record<string, string | undefined>): boolean => env.PEAKET_NOTIFY_FRAUD_SMS === 'on';
/** 팬 API의 공개 출처. 메일·알림의 한 번 누름 수신 거부 주소에 쓴다(화면 출처에는 /v1 경로가 없다) */
export const PUBLIC_API_ORIGIN_ENV = 'PEAKET_PUBLIC_API_ORIGIN';
export const publicApiOriginFromEnv = (env: Record<string, string | undefined>): string => publicAddressFromEnv(env, PUBLIC_API_ORIGIN_ENV, 'https://api.peaket.example');
/** 팬 웹의 공개 출처. 메일·알림톡의 화면 링크에 쓴다. staging·prod는 없거나 자리 표시 도메인이면 시작하지 않는다 */
export const publicOriginFromEnv = (env: Record<string, string | undefined>): string => publicAddressFromEnv(env, PUBLIC_ORIGIN_ENV, 'https://peaket.example');
