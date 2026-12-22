// 모듈 조립 파일: 관리 계정 컨텍스트의 포트에 어댑터를 묶는다(층 규칙의 밖. 모든 층을 가져온다, BUILD_ORDER BOT-110·BOT-111).
import { type DynamicModule, Module } from '@nestjs/common';
import { DrizzleAdminAccountStore } from './adapters/db/drizzle-admin-account-store.js';
import { MemoryAdminAccountStore } from './adapters/memory-admin-account-store.js';
import { MemoryLoginCounters } from './adapters/memory-login-counters.js';
import { MemoryPasskeyChallenges } from './adapters/memory-passkey-challenges.js';
import { SimpleWebAuthnCeremonies } from './adapters/simple-webauthn.js';
import { Pbkdf2AdminPasswords, RECOVERY_CODE_ITERATIONS } from './adapters/pbkdf2-admin-passwords.js';
import { AcceptAdminInvitation } from './application/accept-admin-invitation.js';
import { LoginPasswordStep } from './application/login-password-step.js';
import { CONSOLE_ORIGINS, type ConsoleOrigins, DispatchAdminNotices } from './application/dispatch-admin-notices.js';
import { ChangeAdminPassword } from './application/change-admin-password.js';
import { EndAdminSession } from './application/end-admin-session.js';
import { ManageAccountSecurity } from './application/manage-account-security.js';
import { ManageAdminAccounts } from './application/manage-admin-accounts.js';
import { TerminateAdminSessions } from './application/terminate-admin-sessions.js';
import { ManagePasskeys } from './application/manage-passkeys.js';
import { ReauthenticateAdmin } from './application/reauthenticate-admin.js';
import { RefreshAdminSession } from './application/refresh-admin-session.js';
import { CheckPasswordOnlyLogins } from './application/check-password-only-logins.js';
import { GetAdminAuthz } from './application/get-admin-authz.js';
import { GetMyPartnerSession } from './application/get-my-partner-session.js';
import { LoginSecondStep } from './application/login-second-step.js';
import { RequestUnlockLink, UnlockWithLink } from './application/unlock-account.js';
import { RecordAdminLoginSuccess } from './application/record-login-success.js';
import { BeginTotpEnrollment, ConfirmTotpEnrollment } from './application/totp-enrollment.js';
import { ADMIN_AUTH_CONFIG, POLICY_LISTS, SetAdminPassword } from './application/set-admin-password.js';
import type { AdminAuthConfig } from './domain/auth-config.js';
import { type RelyingParties, relyingPartiesOf } from './domain/passkey.js';
import type { PolicyLists } from './domain/password-policy.js';
import {
  ADMIN_ACCOUNT_STORE,
  ADMIN_INVITATION_STORE,
  ADMIN_LOGIN_SIGNALS,
  ADMIN_LOGIN_STORE,
  ADMIN_PASSWORDS,
  ADMIN_MAILER,
  ADMIN_SECOND_STEP_STORE,
  ADMIN_MANAGEMENT_STORE,
  ADMIN_PASSKEY_STORE,
  ADMIN_REAUTH_VERIFIER,
  AdminReauthRejected,
  type AdminReauthSigner,
  type AdminReauthVerifier,
  PASSKEY_CHALLENGES,
  type PasskeyChallenges,
  WEBAUTHN,
  WEBAUTHN_RPS,
  ADMIN_REFRESH_STORE,
  ADMIN_SESSION_STORE,
  ADMIN_TOKEN_SIGNER,
  ADMIN_UNLOCK_STORE,
  type AdminMailer,
  type AdminLoginSignals,
  type AdminTokenSigner,
  RECOVERY_CODE_HASHER,
  TOTP_SEED_CIPHER,
  type TotpSeedCipher,
  TotpKeyUnavailable,
  type AdminPepper,
  BREACH_LIST,
  type BreachList,
  HUMAN_CHECK,
  type HumanCheck,
  LOGIN_COUNTERS,
  type LoginCounters,
} from './domain/ports.js';
import { ADMIN_COOKIE_DOMAIN } from './inbound/admin-cookies.js';
import { AdminAccountSecurityController } from './inbound/admin-account-security.controller.js';
import { AdminInvitationController } from './inbound/admin-invitation.controller.js';
import { AdminLoginController } from './inbound/admin-login.controller.js';
import { AdminPasskeyController } from './inbound/admin-passkey.controller.js';
import { AdminPasswordChangeController } from './inbound/admin-password-change.controller.js';
import { AdminTokenController } from './inbound/admin-token.controller.js';
import { PartnerTeamAccountsController } from './inbound/partner-team-accounts.controller.js';
import { AdminUnlockController } from './inbound/admin-unlock.controller.js';

export interface AdminModuleOptions {
  storage: 'database' | 'memory';
  config: AdminAuthConfig;
  lists: PolicyLists;
  pepper: AdminPepper;
  breaches: BreachList;
  humanCheck: HumanCheck;
  signals: AdminLoginSignals;
  /** 세션·캐시 Redis의 셈(id:alf:*). 없으면 메모리(local·ci만, 파드가 여럿이면 셈이 나뉜다) */
  counters?: LoginCounters;
  /** 시험용 PBKDF2 반복 횟수(운영은 600,000) */
  iterations?: number;
  /** TOTP 시드 봉투 암호화. 없으면 2단계는 503(키가 없다) */
  totpCipher: TotpSeedCipher | null;
  /** 관리 액세스·재인증 토큰 서명. 없으면 2단계·재인증은 503 */
  signer: (AdminTokenSigner & AdminReauthSigner) | null;
  /** 관리 재인증 토큰 확인(내 패스키 등록·지우기의 ACCOUNT_SECURITY). 없으면 그 경로는 늘 403 reauth-required */
  reauthVerifier?: AdminReauthVerifier | null;
  /** 패스키 챌린지(세션·캐시 Redis id:wa:*). 없으면 메모리(local·ci만, 파드가 여럿이면 챌린지가 나뉜다) */
  passkeyChallenges?: PasskeyChallenges;
  /** 콘솔마다의 RP ID·출처(main.ts가 시작 검사로 만든다). 없으면 consoleOrigins에서 만든다 */
  relyingParties?: RelyingParties;
  /** 파트너 쿠키의 Domain(운영 peaket.example). 없으면 그 호스트만 */
  cookieDomain?: string;
  /** 계정 주인 메일. 없으면 발송 고리를 돌리지 않는다(알림 행은 쌓인다, BOT-121) */
  mailer?: AdminMailer | null;
  /** 해제 링크의 콘솔 출처 */
  consoleOrigins?: ConsoleOrigins;
}

const noMailer: AdminMailer = {
  send: async () => {
    throw new Error('관리 계정 메일 포트가 없다');
  },
};

const unavailableCipher: TotpSeedCipher = {
  encrypt: async () => {
    throw new TotpKeyUnavailable('not-configured');
  },
  decrypt: async () => {
    throw new TotpKeyUnavailable('not-configured');
  },
};
const unavailableSigner: AdminTokenSigner & AdminReauthSigner = {
  access: async () => {
    throw new TotpKeyUnavailable('admin-token-key-not-configured');
  },
  reauth: async () => {
    throw new TotpKeyUnavailable('admin-token-key-not-configured');
  },
};
const rejectingVerifier: AdminReauthVerifier = {
  verify: async () => {
    throw new AdminReauthRejected('verifier-not-configured');
  },
};
const DEFAULT_CONSOLE_ORIGINS = { partner: 'https://partner.peaket.example', ops: 'https://console.peaket.example' };

@Module({})
export class AdminModule {
  static register(o: AdminModuleOptions): DynamicModule {
    const store = o.storage === 'database' ? { provide: DrizzleAdminAccountStore, useClass: DrizzleAdminAccountStore } : { provide: DrizzleAdminAccountStore, useValue: new MemoryAdminAccountStore() };
    return {
      module: AdminModule,
      controllers: [AdminInvitationController, AdminLoginController, AdminUnlockController, AdminPasswordChangeController, AdminTokenController, PartnerTeamAccountsController, AdminPasskeyController, AdminAccountSecurityController],
      providers: [
        store,
        { provide: ADMIN_ACCOUNT_STORE, useExisting: DrizzleAdminAccountStore },
        { provide: ADMIN_INVITATION_STORE, useExisting: DrizzleAdminAccountStore },
        { provide: ADMIN_LOGIN_STORE, useExisting: DrizzleAdminAccountStore },
        { provide: ADMIN_SECOND_STEP_STORE, useExisting: DrizzleAdminAccountStore },
        { provide: ADMIN_UNLOCK_STORE, useExisting: DrizzleAdminAccountStore },
        { provide: ADMIN_SESSION_STORE, useExisting: DrizzleAdminAccountStore },
        { provide: ADMIN_REFRESH_STORE, useExisting: DrizzleAdminAccountStore },
        { provide: ADMIN_MANAGEMENT_STORE, useExisting: DrizzleAdminAccountStore },
        { provide: ADMIN_PASSKEY_STORE, useExisting: DrizzleAdminAccountStore },
        { provide: PASSKEY_CHALLENGES, useValue: o.passkeyChallenges ?? new MemoryPasskeyChallenges() },
        { provide: WEBAUTHN, useValue: new SimpleWebAuthnCeremonies() },
        // 조립이 relyingParties를 넘기지 않으면 콘솔 출처로 만든다. 이때 출처 검사는 local·ci 규칙이라 http://localhost도 받는다
        // (운영 조립은 main.ts가 실제 환경 값으로 만든 relyingParties를 넘긴다)
        { provide: WEBAUTHN_RPS, useValue: o.relyingParties ?? relyingPartiesOf(o.consoleOrigins ?? DEFAULT_CONSOLE_ORIGINS, { env: 'ci' }) },
        { provide: ADMIN_REAUTH_VERIFIER, useValue: o.reauthVerifier ?? rejectingVerifier },
        { provide: ADMIN_MAILER, useValue: o.mailer ?? noMailer },
        { provide: CONSOLE_ORIGINS, useValue: o.consoleOrigins ?? DEFAULT_CONSOLE_ORIGINS },
        { provide: TOTP_SEED_CIPHER, useValue: o.totpCipher ?? unavailableCipher },
        { provide: ADMIN_TOKEN_SIGNER, useValue: o.signer ?? unavailableSigner },
        { provide: ADMIN_COOKIE_DOMAIN, useValue: o.cookieDomain },
        { provide: RECOVERY_CODE_HASHER, useValue: new Pbkdf2AdminPasswords(o.pepper, { iterations: RECOVERY_CODE_ITERATIONS, context: 'admin-rc-v1' }) },
        { provide: ADMIN_PASSWORDS, useValue: new Pbkdf2AdminPasswords(o.pepper, o.iterations ? { iterations: o.iterations } : {}) },
        { provide: BREACH_LIST, useValue: o.breaches },
        { provide: HUMAN_CHECK, useValue: o.humanCheck },
        { provide: ADMIN_LOGIN_SIGNALS, useValue: o.signals },
        { provide: LOGIN_COUNTERS, useValue: o.counters ?? new MemoryLoginCounters() },
        { provide: ADMIN_AUTH_CONFIG, useValue: o.config },
        { provide: POLICY_LISTS, useValue: o.lists },
        SetAdminPassword,
        AcceptAdminInvitation,
        LoginPasswordStep,
        RecordAdminLoginSuccess,
        LoginSecondStep,
        BeginTotpEnrollment,
        ConfirmTotpEnrollment,
        UnlockWithLink,
        RequestUnlockLink,
        DispatchAdminNotices,
        CheckPasswordOnlyLogins,
        ChangeAdminPassword,
        GetAdminAuthz,
        GetMyPartnerSession,
        RefreshAdminSession,
        EndAdminSession,
        ManageAdminAccounts,
        TerminateAdminSessions,
        ReauthenticateAdmin,
        ManagePasskeys,
        ManageAccountSecurity,
      ],
      exports: [SetAdminPassword, LoginPasswordStep, RecordAdminLoginSuccess, LoginSecondStep, BeginTotpEnrollment, ConfirmTotpEnrollment, UnlockWithLink, RequestUnlockLink, DispatchAdminNotices, CheckPasswordOnlyLogins, ChangeAdminPassword, GetAdminAuthz, RefreshAdminSession, EndAdminSession, ManageAdminAccounts, TerminateAdminSessions, ReauthenticateAdmin, ManagePasskeys, ManageAccountSecurity, ADMIN_ACCOUNT_STORE, ADMIN_LOGIN_STORE, ADMIN_PASSKEY_STORE],
    };
  }
}
