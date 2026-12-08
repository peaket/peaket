// solapi-sim.mjs의 타입 선언(F-06-9-load). core-svc 시험(test-int/nt32-harness.ts)이 이 흉내를 가져올 때 checkJs가 JS 본문 대신 이 선언을 읽는다.
// 모양을 바꾸면 solapi-sim.mjs와 함께 고친다(자기 시험: tools/local/solapi-sim.test.mjs).
export declare const SOLAPI_SIM_SEND_PATH: '/messages/v4/send-many/detail';
export declare const SOLAPI_SIM_MODES: readonly ['alimtalk-ok', 'fallback-sms', 'reject', 'by-last-digit'];
export declare const SOLAPI_SIM_FAULTS: Readonly<{ 'ip-denied': 403; 'daily-limit': 429 }>;
export declare const SOLAPI_SIM_DEFAULT_FALLBACK_LAST_DIGITS: string;
export declare const SOLAPI_SIM_AUTH_TOLERANCE_MS: number;
export declare const SOLAPI_SIM_SMS_MAX_BYTES: number;

export type SolapiSimMode = (typeof SOLAPI_SIM_MODES)[number];
export type SolapiSimFaultKind = keyof typeof SOLAPI_SIM_FAULTS;

export interface SolapiSimPostInit {
  method: 'POST';
  headers: Record<string, string>;
  body: string;
}

export interface SolapiSimOptions {
  apiKey: string;
  apiSecret: string;
  webhookKeyHex: string;
  reportUrl: string;
  mode?: SolapiSimMode;
  reportDelayMs?: number;
  now?: () => number;
  post?: (url: string, init: SolapiSimPostInit) => Promise<{ status: number; text(): Promise<string> }>;
  fallbackLastDigits?: string;
  faults?: readonly { kind: SolapiSimFaultKind; fromMs: number; untilMs: number }[];
  manualReports?: boolean;
  port?: number;
  host?: string;
}

export interface SolapiSimMessage {
  messageId: string;
  groupId: string;
  receivedAt: string;
  to: string;
  from: string;
  country: string | undefined;
  text: string;
  type: string;
  kakaoOptions?: { pfId: string; templateId: string; variables?: Record<string, string>; disableSms?: boolean };
}

export interface SolapiSimRejected {
  at: string;
  status: number;
  reason: string;
}

export interface SolapiSimReportRecord {
  messageId: string;
  attempt: 'first' | 'resend';
  type: string;
  statusCode: string;
  to: string;
  sentAt: string;
  coreStatus: number | null;
  coreBody: string;
  error: string | null;
}

export interface SolapiSimResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

export interface SolapiSim {
  mode: SolapiSimMode;
  handle(req: { method?: string; url?: string; headers?: Record<string, unknown>; body?: Buffer | string }): Promise<SolapiSimResponse>;
  settled(): Promise<void>;
  flushReports(): Promise<SolapiSimReportRecord[]>;
  messages: SolapiSimMessage[];
  rejected: SolapiSimRejected[];
  reports: SolapiSimReportRecord[];
}

export declare function solapiSimTextBytes(text: string): number;
export declare function signSolapiReport(rawBody: Buffer, keyHex: string, tSec: number): string;
export declare function createSolapiSim(o: SolapiSimOptions): SolapiSim;
export declare function startSolapiSim(o: SolapiSimOptions): Promise<{ server: import('node:http').Server; sim: SolapiSim; port: number; url: string; close(): Promise<void> }>;
export declare function solapiSimOptionsFromEnv(env?: Record<string, string | undefined>): SolapiSimOptions;
