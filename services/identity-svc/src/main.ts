// identity-svc 시작. 실행 명령: node --import @peaket/platform/telemetry/register dist/main.js
// (OTel SDK가 node:http보다 먼저 서야 한다, docs/devops.md §4.4)
// 앱 포트(REST: 팬 토큰 갱신 POST /v1/identity/access-tokens, 공개키 묶음 GET /internal/jwks/{set}.json)·관리 포트(/metrics, /ready)는
// 서비스 뼈대가, 업무 gRPC 포트는 이 파일이 연다.
// 종료 세션 목록(ADR-0333 결정 2): 듣기 전에 제어 토픽(설정·종료 세션) 소비를 켜고, 서비스를 닫은 뒤 끈다. identity 자신의 경로는 DB로도 끝난 세션을 막는다(identity §8)
import 'reflect-metadata';
import { disabledStaffMail, SesStaffMail, sesStaffMailConfigFromEnv } from './ses-staff-mail.js';
import { type AdminAuthzPort, CircuitBreaker, type CircuitBreakerOptions, Counter, createDatabase, createExternalHttpClient, createHotRedis, createService, internalGrpcTokenFromEnv, invRefKeyInfoGauge, loadPlatformConfig, publicOriginFromEnv, REDIS_GENERAL_DEADLINE_MS, systemClock, publicAddressFromEnv, scannerPwaOriginFromEnv } from '@peaket/platform';
import { AppModule } from './app.module.js';
import { KMSClient } from '@aws-sdk/client-kms';
import { adminAccountHandlers, adminAuthConfigFromEnv, adminDesignationHandlers, adminAuthzHandlers, adminMailerFromEnv, adminPepperFromEnv, adminSessionHandlers, CheckPasswordOnlyLogins, DispatchAdminNotices, GetAdminAuthz, hibpBreachListFromEnv, JoseAdminReauthVerifier, ManageAdminAccounts, JoseAdminTokenSigner, kmsPepperClient, loadPolicyLists, PromAdminLoginSignals, RedisLoginCounters, RedisPasskeyChallenges, relyingPartiesOf, TerminateAdminSessions, totpSeedCipherFromEnv, TURNSTILE_BREAKER, turnstileFromEnv } from './modules/admin/index.js';
import { DrizzleFanAccounts, fanAccountHandlers } from './modules/fan-read/index.js';
import { AuthorityDataReads, authorityDataHandlers, DrizzleAuthorityAccounts, identityAuthorityPackage } from './modules/authority-data/index.js';
import { startGrpcServer } from './grpc-server.js';
import {
  AddProvider,
  CheckScannerSession,
  TerminateScannerSessions,
  CreateSession,
  EndSession,
  GetLinkProposal,
  ComputeContactRef,
  contactRefHandlers,
  GetInvestigationRefs,
  GetVerificationStatus,
  GetRecipients,
  investigationRefHandlers,
  ListSignedInDevices,
  scannerSessionCheckHandlers,
  scannerSessionQueryHandlers,
  recipientQueryHandlers,
  adConsentHandlers,
  WithdrawAdConsent,
  InvRefKeyRing,
  phoneContactRefs,
  deviceRefsOf,
  IssueReauthToken,
  identityPackage,
  identityServiceHandlers,
  JoseTokenSigner,
  PromSessionSignals,
  accountHoldHandlers,
  MERGE_CHECK_BREAKER,
  GrpcTrustLoginRisk,
  TRUST_LOGIN_BREAKER,
  mergeCheckersFromEnv,
  RedisLinkProposals,
  RedisMergeProposals,
  RedisNicknameCheckLimits,
  SeparateAccount,
  SetAccountHold,
  sessionServiceHandlers,
  TokenKeyRing,
  tokenIssuerFromEnv,
  GrpcScannerDeviceRegistry,
  GrpcStaffWalkupRecords,
  FOLLOW_EVENT_SCHEDULE_EVERY_MS,
  DrizzleStaffAssignmentStore,
  FollowEventSchedule,
  HttpCoreEventOwners,
  RedisDeviceAuthorizations,
  RedisDeviceApprovalLimits,
  RedisScannerDpopReplayStore,
  RetryPendingWithdrawals,
  WITHDRAWAL_RETRY_INTERVAL_MS,
  staffInvitationUrlFromEnv,
  scannerApprovalUrlFromEnv,
  staffInviteMailerFromEnv,
  withdrawalParticipantsFromEnv,
  DrizzleMemberCodeResolver,
  memberCodeHandlers,
  identityPartnerTodoPackage,
  partnerTodoQueryHandlers,
  STAFF_ASSIGNMENT_STORE,
  type StaffAssignmentStore,
  GrpcMergeNotice,
  GrpcWithdrawalNotice,
  MergeNoticeSignals,
} from './modules/session/index.js';
import {
  assertKeyVersions,
  CheckReverification,
  DrizzleVerificationStore,
  HmacIdentityHashers,
  HttpMinorContractOrders,
  KmsIdentityHashers,
  kmsMacClient,
  restrictedCiHoldHandlers,
  reverificationCheckHandlers,
  boothReverificationHandlers,
  VerifyBoothReverification,
  SetRestrictedCiHold,
  TestVerificationProvider,
  measuredVerificationProvider,
  unavailableHashers,
  unavailableProvider,
  VERIFICATION_PROVIDER_ENV,
  VERIFICATION_STORE,
} from './modules/verification/index.js';

const SERVICE = 'identity-svc';

const url = process.env.PEAKET_DATABASE_URL;
if (!url) throw new Error('PEAKET_DATABASE_URL이 없다(비밀 관리에서 넣는다)');

// 의존성 차단기(docs/architecture.md §5 '2차 서비스 내부 차단', BOT-042·BOT-111이 넘긴 것): 세 서비스 병합 확인과 사람 확인에 의존성마다 하나.
// 지표는 서비스 지표 저장소에 싣는데 저장소는 서비스가 선 뒤에 생긴다. 그래서 어댑터에는 늦게 잇는 차단기를 넣고 서비스가 선 뒤 진짜 차단기를 단다
// (그 전에는 요청을 받지 않아 부르지 않는다). 설정 [가정]은 MERGE_CHECK_BREAKER·TURNSTILE_BREAKER다
const breakerSettings = new Map<string, Pick<CircuitBreakerOptions, 'minCalls' | 'maxConcurrent'>>();
const breakers = new Map<string, CircuitBreaker>();
const lateBreaker = (dependency: string, settings: Pick<CircuitBreakerOptions, 'minCalls' | 'maxConcurrent'>): Pick<CircuitBreaker, 'run'> => {
  breakerSettings.set(dependency, settings);
  return {
    run: <T>(action: () => Promise<T>): Promise<T> => {
      const b = breakers.get(dependency);
      return b ? b.run(action) : action();
    },
  };
};

// 관리 계정 인증 통제 설정의 범위 검사와 페퍼 키 설정(docs/security/auth-controls.md §5 AC-T10, identity §6): 범위를 벗어나면 시작하지 않는다
// 대조 목록 파일(L1·L3, 배포가 더한 L3 파일 포함), 유출 목록 주소, 사람 확인 주소도 여기서 본다. local·ci 밖은 페퍼가 필수다(identity §6 BOT-111)
const adminAuth = adminAuthConfigFromEnv(process.env);
// 서울 KMS가 응답하지 않으면 도쿄 복제 키로 넘긴다(PEAKET_KMS_FAILOVER_REGION, ADR-0102, BOT-131). 넘길 때마다 지표와 경고 로그(로거는 서비스가 선 뒤에 잇는다)
const kmsFailoverLog: { warn?: (use: 'pepper' | 'totp', error: string) => void } = {};
const adminSignals = new PromAdminLoginSignals({ refreshed: (aud, result) => signals.refreshed(aud, result) });
const onKmsFailover = (use: 'pepper' | 'totp', error: string) => {
  adminSignals.kmsFailover(use);
  kmsFailoverLog.warn?.(use, error);
};
const adminPepper = adminPepperFromEnv(process.env, (endpoint, region) => kmsPepperClient({ region, ...(endpoint ? { endpoint } : {}) }), onKmsFailover);
if (!adminPepper && !['local', 'ci'].includes(process.env.PEAKET_ENV ?? 'prod')) throw new Error('관리자 비밀번호 페퍼 설정(PEAKET_ADMIN_PEPPER_KMS_KEYS)이 없다');
const adminLists = loadPolicyLists(process.env);
const adminBreaches = hibpBreachListFromEnv(process.env, adminAuth);
const adminHumanCheck = turnstileFromEnv(process.env, lateBreaker('turnstile', TURNSTILE_BREAKER));
// 관리 토큰 갱신은 팬과 같은 갱신 지표(aud partner·ops)로 낸다: 재사용 탐지 SEV3 경보가 함께 본다(identity §10.1, BOT-130). adminSignals는 위(KMS 넘기기 앞)에서 만든다
// 계정 주인 메일(해제 링크 등): 운영 발송 대행은 정본에 없다 [가정]. local·ci는 PEAKET_ADMIN_MAIL_DIR 파일 대역(BOT-121)
// 운영 발송기(SES)는 PEAKET_ADMIN_MAIL_PROVIDER=ses일 때만 켠다(U-19, ADR-0562). 꺼져 있으면 /ready와 경보로 드러난다
const staffMailConfig = sesStaffMailConfigFromEnv(process.env);
const sesStaffMail = staffMailConfig ? new SesStaffMail(staffMailConfig) : undefined;
const adminMailer = adminMailerFromEnv(process.env) ?? sesStaffMail?.admin ?? null;
const consoleOrigins = { partner: publicAddressFromEnv(process.env, 'PEAKET_PARTNER_CONSOLE_ORIGIN', 'https://partner.peaket.example'), ops: publicAddressFromEnv(process.env, 'PEAKET_OPS_CONSOLE_ORIGIN', 'https://console.peaket.example') };
// 관리 계정 패스키의 RP ID·출처(identity §6 '관리 계정 패스키의 첫 구현', ADR-0206): RP ID는 콘솔 출처의 호스트다. 경로가 있거나 https가 아니면(local·ci는 localhost만 http) 시작하지 않는다
// 환경 이름이 없거나 비면 운영(prod)으로 본다(플랫폼 설정 loadPlatformConfig와 같은 닫힌 쪽 기본값, 새 맥락 리뷰 2026-11-05)
const relyingParties = relyingPartiesOf(consoleOrigins, { env: process.env.PEAKET_ENV || 'prod' });
// TOTP 시드 봉투 암호화(KMS 키, 로컬·CI는 키 값). local·ci에서 없으면 2단계가 503이고, 그 밖에서는 시작하지 않는다(identity §6 BOT-120)
const adminTotpCipher = totpSeedCipherFromEnv(process.env, (endpoint, region) => new KMSClient({ region, ...(endpoint ? { endpoint } : {}), maxAttempts: 2, requestHandler: { connectionTimeout: 1_000, requestTimeout: 2_000, throwOnRequestTimeout: true } }), onKmsFailover);
if (adminPepper && !adminTotpCipher && !['local', 'ci'].includes(process.env.PEAKET_ENV ?? 'prod')) throw new Error('TOTP 시드 키 설정(PEAKET_ADMIN_TOTP_KMS_KEY)이 없다');
const keys = await TokenKeyRing.fromEnv(process.env);
const signer = new JoseTokenSigner(keys, tokenIssuerFromEnv(process.env));
// 조사용 가명 라벨 키 링(identity §9.1 '조사용 값의 첫 구현'): 라벨마다 KMS GenerateMac(로컬·CI·demo는 라벨 키 값), 10분 [가정] 수명. 시작은 기다리지 않는다
const invRefs = InvRefKeyRing.fromEnv(process.env, systemClock, (endpoint) => kmsMacClient({ region: process.env.AWS_REGION ?? 'ap-northeast-2', ...(endpoint ? { endpoint } : {}) }));
const devices = deviceRefsOf(invRefs.ring);
// 본인확인기관: 계약 전에는 시험 어댑터만 있다(local·ci·demo). 켜지 않으면 본인확인 시작이 503 PROVIDER_DOWN이다(identity §5)
// 미성년 확인은 purchase-svc의 /internal/v1/orders/{orderId}/minor-contract-basis를 읽는다(IR-04).
const verification = process.env[VERIFICATION_PROVIDER_ENV]
  ? // 연계정보·pid 키: KMS 키 목록이 있으면 KMS, 없으면 설정값 키(local·ci·demo만, identity §5 '키 판·만 14세…')
    { provider: measuredVerificationProvider(TestVerificationProvider.fromEnv(process.env)), hashers: KmsIdentityHashers.fromEnv(process.env) ?? HmacIdentityHashers.fromEnv(process.env), phoneRefs: phoneContactRefs(invRefs.ring), ...(process.env.PEAKET_PURCHASE_HTTP_URL ? { minorContractOrders: new HttpMinorContractOrders(process.env.PEAKET_PURCHASE_HTTP_URL, process.env.PEAKET_INTERNAL_TOKEN) } : {}) }
  : { provider: unavailableProvider, hashers: unavailableHashers, ...(process.env.PEAKET_PURCHASE_HTTP_URL ? { minorContractOrders: new HttpMinorContractOrders(process.env.PEAKET_PURCHASE_HTTP_URL, process.env.PEAKET_INTERNAL_TOKEN) } : {}) };
/** 부스 대조 지표(identity_booth_reverifications_total{result}). 계정·티켓·토큰·연계정보는 싣지 않는다 */
const boothReverificationCounter = new Counter({ name: 'identity_booth_reverifications_total', help: '부스 재발급 본인확인 대조 결과(result)', labelNames: ['result'] as const, registers: [] });
const signals = new PromSessionSignals();
invRefs.ring.onMissing((label, reason) => signals.invRefMissing(label, reason));
// 뜰 때 라벨 키를 먼저 받는다(2초 [가정]까지 기다리고, 그 뒤에는 받는 대로 쓴다). 로거가 서기 전의 실패는 모아 두었다가 남긴다
const earlyInvRefErrors: { label: string; reason: string; err: unknown }[] = [];
invRefs.ring.onRefreshError((label, reason, err) => earlyInvRefErrors.push({ label, reason, err }));
const invRefStart = invRefs.ring.start();
await invRefStart.ready;
const stopInvRefs = invRefStart.stop;
const contactRefRps = process.env.PEAKET_CONTACT_REF_RPS ? Number(process.env.PEAKET_CONTACT_REF_RPS) : undefined;
if (contactRefRps !== undefined && !(Number.isInteger(contactRefRps) && contactRefRps > 0)) throw new Error(`PEAKET_CONTACT_REF_RPS가 틀렸다: ${process.env.PEAKET_CONTACT_REF_RPS}`);
const database = createDatabase({ url, applicationName: SERVICE });
/** 회원 코드 일괄 변환(GAT-050, ADR-0261 결정 6). 같은 DB의 account.member_code 색인을 읽는다 */
const memberCodes = new DrizzleMemberCodeResolver(database);
// 팬 조회(SCR-066, F-06-5)의 계정 요약·원문 열람. ops-svc만 부른다(내부 gRPC 토큰)
const fanAccounts = new DrizzleFanAccounts(database);
// 세션·캐시 Redis: 가입 때 연결 제안(id:link, identity §2.1). 운영·데모는 반드시 둔다. 로컬·CI만 없으면 프로세스 메모리로 대신한다(파드가 여럿이면 제안을 잃는다)
const cacheUrl = process.env.PEAKET_IDENTITY_REDIS_URL;
// 없거나 비면 운영으로 본다(위 RP 검사·플랫폼 설정과 같다). 로컬에서 Redis 없이 띄우려면 PEAKET_ENV=local을 준다
const env = process.env.PEAKET_ENV || 'prod';
// 파트너 현장 스태프 초대(BAT-450B, ADR-0353): 회차 소유는 core-svc 읽기 전용 내부 HTTP로 본다.
// local·ci 밖에서 주소가 없으면 시작하지 않는다(초대가 조용히 503이 되는 배포를 막는다). 초대 메일은 local·ci 파일 대역만 있다.
const coreHttpUrl = process.env.PEAKET_CORE_HTTP_URL;
if (!coreHttpUrl && env !== 'local' && env !== 'ci') throw new Error('PEAKET_CORE_HTTP_URL이 없다(파트너 초대의 회차 소유 확인, 운영 필수)');
const coreEventOwners = coreHttpUrl ? new HttpCoreEventOwners(createExternalHttpClient({ provider: 'core-svc', baseUrl: coreHttpUrl, timeoutCapMs: 5_000 }), process.env.PEAKET_INTERNAL_TOKEN) : undefined;
const staffInviteMailer = staffInviteMailerFromEnv(process.env) ?? sesStaffMail?.staff ?? null;
const staffInvitationUrl = staffInvitationUrlFromEnv(process.env);
// C2-09: 잘못된 게이트웨이 공개 출처(경로·질의·조각)는 첫 요청이 아니라 시작 때 닫는다
publicOriginFromEnv(process.env);
// 요청마다 읽는 승인 화면 주소와 스캐너 출처도 시작할 때 본다
scannerApprovalUrlFromEnv(process.env);
scannerPwaOriginFromEnv(process.env);
const internalGrpcToken = internalGrpcTokenFromEnv(process.env);
if (!cacheUrl && env !== 'local' && env !== 'ci') throw new Error('PEAKET_IDENTITY_REDIS_URL이 없다(세션·캐시 Redis, 비밀 관리에서 넣는다)');
// 로그인·가입·기기 승인은 핫패스가 아니라 일반 API다(architecture §5 '시간 초과 기본값' 일반 500ms). 핫패스 100ms면 비밀번호 확인 뒤처럼 잠깐 바쁠 때 로그인이 503이 되고, 끝내지 못한 단계 때문에 비밀번호 바꾸기까지 걸린다
const cache = cacheUrl ? await createHotRedis({ url: cacheUrl, deadlineMs: REDIS_GENERAL_DEADLINE_MS }) : undefined;
// 기기 승인 로그인(GAT-220): ticket-svc 기기 원장(gRPC)과 기기 승인 요청·한도·DPoP jti 저장소.
// ticket 주소가 없으면 기기 승인 로그인이 503이고, local·CI만 메모리로 대신한다.
const ticketGrpc = process.env.PEAKET_TICKET_GRPC_URL;
const scannerDevices = ticketGrpc ? new GrpcScannerDeviceRegistry(ticketGrpc, loadPlatformConfig(process.env).grpcLbProfile) : undefined;
// 파트너 스태프 명단에 붙이는 매표 담당의 판매 기록(purchase-svc, ADR-0692)
const staffWalkupRecords = process.env.PEAKET_PURCHASE_GRPC_URL
  ? new GrpcStaffWalkupRecords(process.env.PEAKET_PURCHASE_GRPC_URL, { profile: loadPlatformConfig(process.env).grpcLbProfile, ...(internalGrpcToken ? { internalToken: internalGrpcToken } : {}) })
  : undefined;
const deviceAuthorizations = cache ? new RedisDeviceAuthorizations(cache, () => systemClock.now()) : undefined;
const deviceApprovalLimits = cache ? new RedisDeviceApprovalLimits(cache) : undefined;
const scannerDpopReplay = cache ? new RedisScannerDpopReplayStore(cache) : undefined;
// 계정 병합의 세 서비스 확인(identity §2.1 '계정 병합의 첫 구현'). 주소가 없으면 로컬·CI만 대역, 운영·데모는 병합하지 않는다
const merge = mergeCheckersFromEnv(process.env, loadPlatformConfig(process.env).grpcLbProfile, (dependency) => lateBreaker(dependency, MERGE_CHECK_BREAKER));
// POL-034 흡수 계정 완료 통지(2026-11-28 소유자 결정): core-svc MergeNoticeService. identity는 주소를 저장하지 않는다(core-svc는 보낼 때까지 하루 안에만 암호로 둔다, ADR-0681).
// 주소가 없으면 로컬·시험은 보내지 않는 대역이고, 실패는 merge_notice_failed 지표로만 남긴다.
const mergeNoticeSignals = new MergeNoticeSignals();
const coreGrpcUrl = process.env.PEAKET_CORE_GRPC_URL;
const mergeNotice = coreGrpcUrl
  ? (() => {
      const client = new GrpcMergeNotice(coreGrpcUrl, loadPlatformConfig(process.env).grpcLbProfile);
      return { send: (i: { mergeId: string; absorbedAccountId: string; absorbedEmail: string }) => client.send(i), failed: (reason: string) => mergeNoticeSignals.failed(reason) };
    })()
  : undefined;
// 탈퇴 완료 통지(ADR-0681). 주소가 없으면 로컬·시험은 알리지 않는다
const withdrawalNotice = coreGrpcUrl ? new GrpcWithdrawalNotice(coreGrpcUrl, loadPlatformConfig(process.env).grpcLbProfile) : undefined;
// 탈퇴 참여자(identity §8 '탈퇴 참여자와 탈퇴 미룸의 첫 구현', ADR-0284, PRF-169): purchase-svc WithdrawalParticipantService. 병합 확인과 같은 purchase-svc 차단기다.
// 주소가 없으면 local·ci만 '늘 DONE' 대역, 그 밖은 '늘 답하지 않음'(탈퇴가 늘 202)
const withdrawal = withdrawalParticipantsFromEnv(process.env, loadPlatformConfig(process.env).grpcLbProfile, (dependency) => lateBreaker(dependency, MERGE_CHECK_BREAKER));
// 로그인 판정(identity §7, BOT-050): trust-svc 주소가 없으면 세션의 판정을 UNKNOWN으로 남긴다(양도·계좌 입력에서 안전 쪽, 로그인은 막지 않는다)
const trustGrpc = process.env.PEAKET_TRUST_GRPC_URL;
const loginRisk = trustGrpc ? new GrpcTrustLoginRisk(trustGrpc, loadPlatformConfig(process.env).grpcLbProfile, lateBreaker('trust-svc', TRUST_LOGIN_BREAKER)) : undefined;
// identity 자신의 관리 경로 역할 판정(ADR-0172): 같은 프로세스의 GetAdminAuthz를 가드 포트로 넣는다. 앱이 선 뒤에 잇는다(BOT-123)
const adminAuthzHolder: { port?: AdminAuthzPort } = {};
const adminAuthz: AdminAuthzPort = { getAdminAuthz: (q, o) => (adminAuthzHolder.port ? adminAuthzHolder.port.getAdminAuthz(q, o) : Promise.reject(new Error('관리 역할 판정이 아직 준비되지 않았다'))) };
// 관리 경로(페퍼가 있을 때만 싣는다)가 없으면 판정 포트도 넘기지 않는다: 시작 확인이 관리 역할 처리기 없음을 그대로 본다(새 맥락 리뷰 2026-11-05)
const service = await createService({
  name: SERVICE,
  // 파트너 테넌트당 600회/분 공용 가드(BAT-173, D-T50 ⑦). identity의 Redis는 세션·캐시 클러스터다
  ...(cache ? { tenantRateLimit: { redis: cache } } : {}),
  ...(adminPepper ? { adminAuthz } : {}),
  disabledFeatures: env === 'local' || env === 'ci' ? [] : disabledStaffMail({ admin: adminMailer !== null, staff: staffInviteMailer !== null }),
  module: AppModule.register({ database, session: { signer, keys, deviceRefs: devices, signals, cookieDomain: process.env.PEAKET_COOKIE_DOMAIN || undefined, ...(cache ? { linkProposals: new RedisLinkProposals(cache, Date.now), mergeProposals: new RedisMergeProposals(cache, Date.now), nicknameCheckLimits: new RedisNicknameCheckLimits(cache) } : {}), mergeCheckers: merge.checkers, ...(mergeNotice ? { mergeNotice } : {}), withdrawalParticipants: withdrawal.participants, withdrawalSignals: signals, ...(withdrawalNotice ? { withdrawalNotice } : {}), invRefs: invRefs.ring, ...(loginRisk ? { loginRisk } : {}), ...(contactRefRps ? { contactRefRps } : {}), ...(deviceAuthorizations ? { deviceAuthorizations } : {}), ...(deviceApprovalLimits ? { deviceApprovalLimits } : {}), ...(scannerDevices ? { scannerDevices, staffScanCounts: scannerDevices } : {}), ...(staffWalkupRecords ? { staffWalkupRecords } : {}), ...(scannerDpopReplay ? { scannerDpopReplay } : {}), ...(coreEventOwners ? { coreEventOwners } : {}), ...(staffInviteMailer ? { staffInviteMailer } : {}), staffInvitationUrl, partnerStaff: Boolean(adminPepper) }, verification: { ...verification, boothSignals: { result: (r: 'started' | 'verified' | 'mismatch' | 'consent' | 'not_verified') => boothReverificationCounter.inc({ result: r }) } }, ...(adminPepper ? { admin: { config: adminAuth, lists: adminLists, pepper: adminPepper, breaches: adminBreaches, humanCheck: adminHumanCheck, signals: adminSignals, totpCipher: adminTotpCipher, signer: keys.has('admin') ? new JoseAdminTokenSigner(keys, tokenIssuerFromEnv(process.env)) : null, reauthVerifier: keys.has('admin') ? new JoseAdminReauthVerifier(keys, tokenIssuerFromEnv(process.env), systemClock) : null, relyingParties, cookieDomain: process.env.PEAKET_COOKIE_DOMAIN || undefined, mailer: adminMailer, consoleOrigins, ...(cache ? { counters: new RedisLoginCounters(cache), passkeyChallenges: new RedisPasskeyChallenges(cache) } : {}) } } : {}) }) });
signals.register(service.metrics.registry);
service.metrics.registry.registerMetric(boothReverificationCounter);
mergeNoticeSignals.register(service.metrics.registry);
adminSignals.register(service.metrics.registry);
for (const [dependency, settings] of breakerSettings) breakers.set(dependency, new CircuitBreaker({ service: SERVICE, dependency, registry: service.metrics.registry, logger: service.logger, ...settings }));
kmsFailoverLog.warn = (use, error) => service.logger.warn({ use, error }, '서울 KMS가 응답하지 않아 복제 키로 넘겼다(ADR-0102)');
if (!adminPepper) service.logger.warn('관리자 비밀번호 페퍼 설정이 없어 관리 계정 로그인 경로를 싣지 않았다(local·ci만)');
if (adminPepper) adminAuthzHolder.port = service.app.get(GetAdminAuthz);
// 계정 주인 알림 발송 고리: 5초 [가정]마다 보내지 않은 알림을 보낸다(파드가 여럿이어도 행 잠금으로 한 번만, identity §6 BOT-121)
const ADMIN_NOTICE_INTERVAL_MS = 5_000;
let stopAdminNotices: () => Promise<void> = async () => {};
if (adminPepper && adminMailer) {
  const dispatch = service.app.get(DispatchAdminNotices);
  let inflight: Promise<unknown> | null = null;
  const timer = setInterval(() => {
    if (inflight) return;
    inflight = dispatch
      .run()
      .then((r) => {
        if (r.failed > 0) service.logger.warn({ failed: r.failed, done: r.done }, '관리 계정 알림 일부를 보내지 못해 미뤘다(다음 시도 때 다시 한다)');
      })
      .catch((err: unknown) => service.logger.warn({ err }, '관리 계정 알림을 보내지 못했다(다음 고리에서 다시 한다)'))
      .finally(() => {
        inflight = null;
      });
  }, ADMIN_NOTICE_INTERVAL_MS);
  timer.unref();
  // 종료 때는 새 고리를 멈추고 도는 중인 고리가 끝나기를 기다린 뒤 DB를 닫는다
  stopAdminNotices = async () => {
    clearInterval(timer);
    await inflight;
  };
}
// 비밀번호만 맞은 로그인 확인 고리: 1분 [가정]마다(identity §6 BOT-123). 메일이 없어도 비밀번호 바꾸기 필요는 켠다
const PASSWORD_ONLY_INTERVAL_MS = 60_000;
let stopPasswordOnly: () => Promise<void> = async () => {};
if (adminPepper) {
  const check = service.app.get(CheckPasswordOnlyLogins);
  let inflight: Promise<unknown> | null = null;
  const timer = setInterval(() => {
    if (inflight) return;
    inflight = check
      .run()
      .catch((err: unknown) => service.logger.warn({ err }, '비밀번호만 맞은 로그인을 확인하지 못했다(다음 고리에서 다시 한다)'))
      .finally(() => {
        inflight = null;
      });
  }, PASSWORD_ONLY_INTERVAL_MS);
  timer.unref();
  stopPasswordOnly = async () => {
    clearInterval(timer);
    await inflight;
  };
}
// 탈퇴 미룸 다시 하기 고리 withdrawal-pending-retry: API 파드마다 60초 [가정]마다(앞 바퀴가 도는 중이면 건너뛴다, identity §8 '다시 하기 고리', ADR-0284 결정 4).
// 잡기는 FOR UPDATE SKIP LOCKED와 다음 확인 시각 미루기라 파드가 여럿이어도 한 계정은 한 번만 잡힌다
const retryWithdrawals = service.app.get(RetryPendingWithdrawals);
const withdrawalAbort = new AbortController();
let withdrawalInflight: Promise<unknown> | null = null;
const withdrawalTimer = setInterval(() => {
  if (withdrawalInflight) return;
  withdrawalInflight = retryWithdrawals
    .run(withdrawalAbort.signal)
    .then((r) => {
      if (r.failed > 0) service.logger.warn({ ...r }, '미룬 탈퇴 일부를 끝내지 못했다(다음 확인 시각에 다시 한다)');
    })
    .catch((err: unknown) => service.logger.warn({ err }, '미룬 탈퇴를 잡지 못했다(다음 고리에서 다시 한다)'))
    .finally(() => {
      withdrawalInflight = null;
    });
}, WITHDRAWAL_RETRY_INTERVAL_MS);
withdrawalTimer.unref();
const stopWithdrawalRetry = async (): Promise<void> => {
  clearInterval(withdrawalTimer);
  withdrawalAbort.abort();
  await withdrawalInflight;
};
// 연기하거나 입장·종료 시각을 바꾼 회차의 스태프 유효 시간을 따라 옮긴다(ADR-0686). 값이 같으면 쓰지 않아 파드가 여럿이어도 된다
let stopFollowingSchedule: () => Promise<void> = async () => {};
if (coreEventOwners) {
  const follow = new FollowEventSchedule(new DrizzleStaffAssignmentStore(database, systemClock), coreEventOwners);
  let inflight: Promise<unknown> | null = null;
  const timer = setInterval(() => {
    if (inflight) return;
    inflight = follow
      .run()
      .then((r) => {
        if (r.moved > 0) service.logger.info({ moved: r.moved }, '바뀐 회차 시각에 맞춰 스태프 유효 시간을 옮겼다');
        if (r.failed > 0) service.logger.warn({ failed: r.failed }, '회차 시각을 읽지 못해 스태프 유효 시간을 그대로 뒀다(다음 고리에서 다시 묻는다)');
      })
      .catch((err: unknown) => service.logger.warn({ err }, '스태프 유효 시간을 맞추지 못했다(다음 고리에서 다시 한다)'))
      .finally(() => {
        inflight = null;
      });
  }, FOLLOW_EVENT_SCHEDULE_EVERY_MS);
  timer.unref();
  stopFollowingSchedule = async () => {
    clearInterval(timer);
    await inflight;
  };
}
if (adminPepper && !adminMailer) service.logger.warn('관리 계정 메일 포트가 없어 계정 주인 알림(해제 링크 등)을 보내지 않는다. 알림 행은 쌓인다(identity §6 BOT-121)');
// 기록이 쓰는 연계정보 키 판을 설정이 모두 갖지 않으면 시작하지 않는다(같은 사람이 계정을 하나 더 만들지 못하게, identity §5 '키 판·만 14세…')
if (process.env[VERIFICATION_PROVIDER_ENV]) await assertKeyVersions(service.app.get<DrizzleVerificationStore>(VERIFICATION_STORE), verification.hashers);
for (const w of invRefs.warnings) service.logger.warn(w);
// 라벨 키의 지문(키 값이 아니다): trust-svc의 device 지문과 같아야 한다(B-T16, ADR-0251 배포 조건)
const invRefKeyInfo = invRefKeyInfoGauge(service.metrics.registry, SERVICE);
invRefs.ring.onFingerprint((label, version, fingerprint) => {
  invRefKeyInfo(label, version, fingerprint);
  service.logger.info({ label, version, fingerprint }, '조사용 가명 라벨 키 지문');
});
for (const e of earlyInvRefErrors) service.logger.warn(e, '조사용 가명 라벨 키를 받지 못했다(identity §9.1)');
invRefs.ring.onRefreshError((label, reason, err) => service.logger.warn({ label, reason, err }, '조사용 가명 라벨 키를 다시 받지 못했다(identity §9.1)'));
for (const w of merge.warnings) service.logger.warn(w);
for (const w of withdrawal.warnings) service.logger.warn(w);
if (!loginRisk) service.logger.warn({ dep: 'trust-svc' }, 'PEAKET_TRUST_GRPC_URL이 없어 세션의 로그인 판정이 늘 UNKNOWN이다');
if (!cache) service.logger.warn('PEAKET_IDENTITY_REDIS_URL이 없어 가입 때 연결 제안을 이 프로세스 메모리에 둔다(local·ci만)');
if (!coreEventOwners) service.logger.warn('PEAKET_CORE_HTTP_URL이 없어 파트너 초대의 회차 소유 확인이 503이다(local·ci만)');
if (!staffInviteMailer) service.logger.warn('초대 메일 포트가 없어 파트너 초대 만들기·재발송이 503 staff-invite-mail-unavailable이다(운영 대행은 GAT-250/BAT-455)');

// 종료 세션 목록(ADR-0333 결정 2): 듣기 전에 두 제어 토픽을 읽기 시작한다(다 읽어야 /ready 200). 브로커가 없으면 local·ci만 경고로 끄고 그 밖은 여기서 시작에 실패한다.
// Kafka 클라이언트(네이티브 모듈)는 여기서 싣는다
const { startServiceControlSync } = await import('@peaket/platform/stream-worker');
const controlSync = startServiceControlSync(service, process.env);
await service.listen();
// 업무 gRPC 포트(PEAKET_GRPC_PORT, 기본 50051 [가정])와 부하 분산 프로필은 공용 설정이 읽는다(createService가 틀린 값이면 시작하지 않는다, BUILD_ORDER BAS-080)
const grpc = await startGrpcServer({
  host: process.env.PEAKET_GRPC_HOST ?? '0.0.0.0',
  port: service.config.grpcPort,
  profile: service.config.grpcLbProfile,
  metrics: service.metrics,
  services: [
    {
      definition: identityPackage().SessionService.service,
      handlers: sessionServiceHandlers(
        { create: service.app.get(CreateSession), end: service.app.get(EndSession), reauth: service.app.get(IssueReauthToken), linkView: service.app.get(GetLinkProposal), separate: service.app.get(SeparateAccount), addProvider: service.app.get(AddProvider) },
        (method, err) => service.logger.error({ err, method }, 'SessionService 처리 실패'),
      ),
    },
    // 주문 생성의 본인확인 재확인(purchase-svc, 전환 기간의 옛 pid 포함, identity §5 'pid 키 전환의 첫 구현')
    {
      definition: identityPackage().IdentityService.service,
      handlers: identityServiceHandlers({ status: service.app.get(GetVerificationStatus) }, (method, err) => service.logger.error({ err, method }, 'IdentityService 처리 실패')),
    },
    // 이의 제기·소명 계류(ops-svc만, 계정 병합의 APPEAL_PENDING, identity §2.1 '계정 병합의 첫 구현')
    {
      definition: identityPackage().AccountHoldService.service,
      handlers: accountHoldHandlers({ hold: service.app.get(SetAccountHold) }, (method, err) => service.logger.error({ err, method }, 'AccountHoldService 처리 실패')),
    },
    // 주문 예매자 번호의 연락처 가명(purchase-svc만), 조사 적재의 연결 값(inv-ingest만). 신원은 메시 L7 허용 목록(identity §9.1 '조사용 값의 첫 구현')
    {
      definition: identityPackage().ContactRefService.service,
      handlers: contactRefHandlers({ compute: service.app.get(ComputeContactRef) }, (method, err) => service.logger.error({ err, method }, 'ContactRefService 처리 실패')),
    },
    {
      definition: identityPackage().InvestigationRefService.service,
      handlers: investigationRefHandlers({ refs: service.app.get(GetInvestigationRefs) }, (method, err) => service.logger.error({ err, method }, 'InvestigationRefService 처리 실패')),
    },
    // 관리 경로의 역할 판정(관리 경로를 처리하는 서비스의 가드, ADR-0172, BOT-123)
    ...(adminPepper
      ? [
          { definition: identityPackage().AdminAuthzService.service, handlers: adminAuthzHandlers({ authz: service.app.get(GetAdminAuthz) }, (method, err) => service.logger.error({ err, method }, 'AdminAuthzService 처리 실패')) },
          // 관리 계정 관리와 지정(ops-svc만, BOT-150·151)
          { definition: identityPackage().AdminAccountService.service, handlers: adminAccountHandlers({ manage: service.app.get(ManageAdminAccounts) }, (method, err) => service.logger.error({ err, method }, 'AdminAccountService 처리 실패')) },
          { definition: identityPackage().AdminSessionService.service, handlers: adminSessionHandlers({ terminate: service.app.get(TerminateAdminSessions) }, (method, err) => service.logger.error({ err, method }, 'AdminSessionService 처리 실패')) },
          // 살아 있는 지정 조회(ops-svc만, 조사 경로 요청마다, BOT-151)
          { definition: identityPackage().AdminDesignationService.service, handlers: adminDesignationHandlers({ manage: service.app.get(ManageAdminAccounts) }, (method, err) => service.logger.error({ err, method }, 'AdminDesignationService 처리 실패')) },
        ]
      : []),
    // 이용 제한 중 탈퇴의 대조값 보관(ops-svc만, identity §8 '대조값 보관의 첫 구현')
    {
      definition: identityPackage().RestrictedCiHoldService.service,
      handlers: restrictedCiHoldHandlers({ hold: service.app.get(SetRestrictedCiHold) }, (method, err) => service.logger.error({ err, method }, 'RestrictedCiHoldService 처리 실패')),
    },
    // 추가 검증 제출의 본인확인 재통과 확인(queue-svc만, bot-defense §5.2 3단계, BOT-090). 신원은 메시 L7 허용 목록(I-T56 ⑤, HOT-400)
    {
      definition: identityPackage().ReverificationCheckService.service,
      handlers: {
        ...boothReverificationHandlers({ verify: service.app.get(VerifyBoothReverification) }, (method, err) => service.logger.error({ err, method }, 'VerifyBoothReverification 처리 실패')),
        ...reverificationCheckHandlers({ check: service.app.get(CheckReverification) }, (method, err) => service.logger.error({ err, method }, 'ReverificationCheckService 처리 실패')),
      },
    },
    // 스캐너 경로 가드의 세션 확인(ticket-svc만, offline-gate §6.1, ADR-0051 결정 4, GAT-170)
    {
      definition: identityPackage().ScannerSessionCheckService.service,
      handlers: scannerSessionCheckHandlers(
        { check: service.app.get(CheckScannerSession), terminate: service.app.get(TerminateScannerSessions) },
        (method, err) => service.logger.error({ err, method }, 'ScannerSessionCheckService 처리 실패'),
      ),
    },
    // 관제 입장 탭의 '기기에 스태프가 로그인했는가'(ops-svc만, ADR-0148 결정 1, ADR-0653)
    {
      definition: identityPackage().ScannerSessionQueryService.service,
      handlers: scannerSessionQueryHandlers(service.app.get(ListSignedInDevices), (method, err) => service.logger.error({ err, method }, 'ScannerSessionQueryService 처리 실패')),
    },
    // 알림 받는 사람 묶음(core-svc 팬 알림 발송 워커만, notify §2.1 E6, BAT-455 N-T24)
    {
      definition: identityPackage().RecipientQueryService.service,
      handlers: recipientQueryHandlers(
        {
          recipients: service.app.get(GetRecipients),
          resolvePhone: (digits) => memberCodes.resolvePhone(digits),
          resolveNicknames: (ids) => memberCodes.resolveNicknames(ids),
        },
        (method, err) => service.logger.error({ err, method }, 'RecipientQueryService 처리 실패'),
        { ...(internalGrpcToken ? { internalToken: internalGrpcToken } : {}) },
      ),
    },
    // 광고 알림의 로그인 없는 수신 거부(core-svc만, notify §7.4)
    {
      definition: identityPackage().AdConsentService.service,
      handlers: adConsentHandlers(
        service.app.get(WithdrawAdConsent),
        (method, err) => service.logger.error({ err, method }, 'AdConsentService 처리 실패'),
        { ...(internalGrpcToken ? { internalToken: internalGrpcToken } : {}) },
      ),
    },
    // 회원 코드 일괄 변환(core-svc 판매 자격 명단·ticket-svc 양도 받는 사람 찾기, GAT-050, ADR-0261 결정 6)
    {
      definition: identityPackage().MemberCodeService.service,
      handlers: memberCodeHandlers({ resolve: (codes) => memberCodes.resolve(codes) }, (method, err) =>
        service.logger.error({ err, method }, 'MemberCodeService 처리 실패'),
      ),
    },
    // 파트너 홈 할 일 카드의 수락 안 한 스태프 초대 개수(core-svc만, ADR-0506 결정 1, F-07-12-todo). 처리기가 토큰·호출자를 늘 본다
    // (토큰이 틀리면 UNAUTHENTICATED, 호출자가 틀리면 PERMISSION_DENIED이고 둘 다 저장소를 읽지 않는다)
    {
      definition: identityPartnerTodoPackage().PartnerTodoQueryService.service,
      handlers: partnerTodoQueryHandlers(
        { store: service.app.get<StaffAssignmentStore>(STAFF_ASSIGNMENT_STORE), now: () => systemClock.now() },
        (method, err) => service.logger.error({ err, method }, 'PartnerTodoQueryService 처리 실패'),
        { ...(internalGrpcToken ? { internalToken: internalGrpcToken } : {}) },
      ),
    },
    // 팬 조회(SCR-066, F-06-5): ops-svc만. 계정 요약·가림 값·원문 열람
    {
      definition: identityPackage().FanAccountService.service,
      handlers: fanAccountHandlers({ accounts: fanAccounts }, (method, err) => service.logger.error({ err, method }, 'FanAccountService 처리 실패'), {
        ...(internalGrpcToken ? { internalToken: internalGrpcToken } : {}),
      }),
    },
    // 수사기관 자료 원천(ops-svc만, F-03-8, ADR-0430 결정 4): 대상자 잇기·통신이용자정보 셈·뽑기.
    // 처리기가 호출자·토큰을 늘 보고 틀리면 PERMISSION_DENIED다(감독 결정 S-2 (가)). 그래서 아래 internal.services 가로채기 목록에 올리지 않는다
    // (올리면 토큰이 틀린 호출을 가로채기가 먼저 UNAUTHENTICATED로 끊는다)
    {
      definition: identityAuthorityPackage().AuthorityDataService.service,
      handlers: authorityDataHandlers(
        { reads: new AuthorityDataReads(new DrizzleAuthorityAccounts(database)) },
        { log: service.logger, ...(internalGrpcToken ? { internalToken: internalGrpcToken } : {}) },
      ),
    },
  ],
  internal: { ...(internalGrpcToken ? { token: internalGrpcToken } : {}), services: ['peaket.identity.v1.AdminAuthzService', 'peaket.identity.v1.FanAccountService'] },
});
service.logger.info({ port: grpc.port }, '업무 gRPC 포트를 열었다');

process.once('SIGTERM', () => {
  // gRPC 포트를 먼저 닫아 새 호출을 받지 않고, 처리 중인 호출이 끝나면 서비스와 연결을 닫는다
  void grpc
    .close()
    .then(() => Promise.all([stopAdminNotices(), stopPasswordOnly(), stopWithdrawalRetry(), stopFollowingSchedule()]))
    // 응답 뒤에서 도는 로그인 판정이 끝나기를 기다린다(시간 상한 5초 [가정]. 넘으면 그 세션은 UNKNOWN으로 남는다)
    .then(() => service.app.get(CreateSession).drain())
    .then(() => service.close())
    .then(() => {
      // 처리 중인 요청이 끝난 뒤 차단기를 끈다(끈 뒤에는 부르지 않는다)
      for (const b of breakers.values()) b.shutdown();
      loginRisk?.close();
      for (const c of withdrawal.clients) c.close();
    })
    .catch((err: unknown) => service.logger.error({ err }, 'identity-svc 종료 실패'))
    .finally(() => {
      stopInvRefs();
      scannerDevices?.close();
      staffWalkupRecords?.close();
      // 종료 세션 목록 소비는 서비스를 닫은 뒤(처리 중인 요청이 끝난 뒤) 끈다
      return Promise.all([controlSync?.close(), database.close(), cache?.close()]);
    });
});
