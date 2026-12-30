// 운영 확인 지표(docs/features/identity.md §10.1, docs/architecture.md §8.4). 이름표는 제공자·강도·까닭처럼 값이 몇 개뿐인 것만 단다(observability §8).
import { Counter, Gauge, type Registry } from '@prometheus-io/client';
import type { SessionSignals } from '../domain/ports.js';
import type { WithdrawalOutcome, WithdrawalPath, WithdrawalSignals } from '../domain/withdrawal.js';

export class PromSessionSignals implements SessionSignals, WithdrawalSignals {
  readonly #created = new Counter({ name: 'identity_session_created_total', help: '소셜 로그인으로 만든 세션 수', labelNames: ['provider', 'new_account'] as const, registers: [] });
  readonly #replayed = new Counter({ name: 'identity_create_session_replay_total', help: '같은 멱등 키로 다시 온 CreateSession(같은 세션에 토큰을 다시 줌)', labelNames: ['provider'] as const, registers: [] });
  readonly #deviceLimit = new Counter({ name: 'identity_session_device_limit_total', help: '기기 한도(5대)를 넘어 끝낸 세션 수', registers: [] });
  readonly #reauth = new Counter({ name: 'identity_reauth_issued_total', help: '준 팬 재인증 토큰 수', labelNames: ['provider', 'strength'] as const, registers: [] });
  readonly #mismatch = new Counter({ name: 'identity_reauth_mismatch_total', help: '다른 제공자 계정으로 다시 로그인해 주지 않은 재인증', labelNames: ['provider'] as const, registers: [] });
  readonly #refresh = new Counter({ name: 'identity_refresh_total', help: '토큰 갱신 결과(rotated·retried·reused·invalid)', labelNames: ['aud', 'result'] as const, registers: [] });
  readonly #retry = new Counter({ name: 'identity_refresh_retry_reuse_total', help: '응답을 잃은 재시도로 받아 준 바로 앞 리프레시 토큰', labelNames: ['aud'] as const, registers: [] });
  readonly #reuse = new Counter({ name: 'identity_refresh_reuse_detected_total', help: '탈취로 본 리프레시 토큰 재사용', labelNames: ['aud'] as const, registers: [] });
  readonly #invRefMissing = new Counter({ name: 'inv_ref_missing_total', help: '라벨 키가 없어 계산하지 못한 조사용 가명(SEV3, docs/observability.md §5)', labelNames: ['service', 'label', 'reason'] as const, registers: [] });
  readonly #mergeInvariant = new Counter({ name: 'identity_merge_invariant_violation_total', help: '흡수 계정에 티켓·후기가 있어 막은 병합(불변식 위반, SEV3)', registers: [] });
  readonly #reverify = new Counter({ name: 'identity_reauth_reverify_required_total', help: '본인확인 재통과가 필요해 주지 않은 고위험 재인증', labelNames: ['provider'] as const, registers: [] });
  readonly #scannerEnded = new Counter({ name: 'identity_scanner_session_ended_total', help: '스캐너 세션을 끝낸 수(self: 스태프 본인이 휴대폰에서 끝냄, ADR-0362. device: 스캐너에서 로그아웃, ADR-0524)', labelNames: ['cause'] as const, registers: [] });
  readonly #othersEnded = new Counter({ name: 'identity_other_sessions_ended_total', help: '다른 기기의 세션을 끝낸 수(원격 로그아웃, 로그인 수단을 바꾼 뒤, ADR-0209)', labelNames: ['cause'] as const, registers: [] });

  readonly #signup = new Counter({ name: 'identity_signup_completed_total', help: '가입 마무리를 끝낸 수(ADR-0235)', labelNames: ['marketing'] as const, registers: [] });
  readonly #loginVerdict = new Counter({ name: 'identity_login_verdict_total', help: '로그인 판정 결과(UNKNOWN은 trust-svc 판정을 받지 못했거나 기록하지 못함)', labelNames: ['verdict'] as const, registers: [] });
  readonly #nickLimited = new Counter({ name: 'identity_nickname_check_limited_total', help: '요청 한도에 걸린 닉네임 확인(ADR-0235)', registers: [] });
  // 탈퇴 참여자와 탈퇴 미룸(identity §8 '지표', ADR-0284, PRF-169)
  readonly #withdrawalParticipant = new Counter({
    name: 'identity_withdrawal_participant_total',
    help: '탈퇴 참여자 호출 결과(path request·retry, outcome done·pending·failed)',
    labelNames: ['participant', 'path', 'outcome'] as const,
    registers: [],
  });
  readonly #withdrawalOldest = new Gauge({ name: 'identity_withdrawal_pending_oldest_seconds', help: '가장 오래 미룬 탈퇴(WITHDRAWAL)의 closure_started_at부터 지금까지의 초(없으면 0)', registers: [] });
  /** 탈퇴 전 미사용 티켓 견적 결과(identity §8 '지표', PRF-174, I-T26) */
  readonly #withdrawalTicketQuote = new Counter({
    name: 'identity_withdrawal_ticket_quote_total',
    help: '탈퇴 전 미사용 티켓 견적 결과(result: ok 409로 안내·none 0장·error 견적 실패)',
    labelNames: ['result'] as const,
    registers: [],
  });

  /** 탈퇴는 끝났지만 완료를 알리지 못한 수(ADR-0681) */
  readonly #withdrawalNoticeFailed = new Counter({ name: 'withdrawal_notice_failed_total', help: '탈퇴 완료를 이메일로 알리도록 core-svc에 넘기지 못한 횟수. 탈퇴는 되돌리지 않는다', registers: [] });

  /** 서비스의 지표 모음(/metrics)에 단다 */
  register(registry: Registry): this {
    const all: Array<Parameters<Registry['registerMetric']>[0]> = [this.#loginVerdict, this.#signup, this.#nickLimited, this.#created, this.#replayed, this.#deviceLimit, this.#reauth, this.#mismatch, this.#reverify, this.#refresh, this.#retry, this.#reuse, this.#mergeInvariant, this.#invRefMissing, this.#othersEnded, this.#scannerEnded, this.#withdrawalParticipant, this.#withdrawalOldest, this.#withdrawalTicketQuote, this.#withdrawalNoticeFailed];
    for (const m of all) registry.registerMetric(m);
    return this;
  }

  participant(participant: string, path: WithdrawalPath, outcome: WithdrawalOutcome): void {
    this.#withdrawalParticipant.inc({ participant, path, outcome });
  }

  ticketQuote(result: 'ok' | 'none' | 'error'): void {
    this.#withdrawalTicketQuote.inc({ result });
  }

  noticeFailed(): void {
    this.#withdrawalNoticeFailed.inc();
  }

  pendingOldest(seconds: number): void {
    this.#withdrawalOldest.set(seconds);
  }

  loginVerdict(verdict: string): void {
    this.#loginVerdict.inc({ verdict });
  }

  created(provider: string, newAccount: boolean): void {
    this.#created.inc({ provider, new_account: String(newAccount) });
  }

  replayed(provider: string): void {
    this.#replayed.inc({ provider });
  }

  terminated(reason: string, count: number): void {
    if (reason === 'DEVICE_LIMIT') this.#deviceLimit.inc(count);
  }

  reauthIssued(provider: string, strength: string): void {
    this.#reauth.inc({ provider, strength });
  }

  reauthMismatch(provider: string): void {
    this.#mismatch.inc({ provider });
  }

  reverifyRequired(provider: string): void {
    this.#reverify.inc({ provider });
  }

  invRefMissing(label: string, reason: string): void {
    this.#invRefMissing.inc({ service: 'identity-svc', label, reason });
  }

  mergeInvariantViolated(): void {
    this.#mergeInvariant.inc();
  }

  signupCompleted(marketing: boolean): void {
    this.#signup.inc({ marketing: marketing ? 'yes' : 'no' });
  }

  nicknameCheckLimited(): void {
    this.#nickLimited.inc();
  }

  scannerSessionEnded(cause: 'self' | 'device', count: number): void {
    this.#scannerEnded.inc({ cause }, count);
  }

  othersEnded(cause: 'remote_logout' | 'login_method_changed', count: number): void {
    this.#othersEnded.inc({ cause }, count);
  }

  refreshed(aud: string, result: string): void {
    this.#refresh.inc({ aud, result });
    if (result === 'retried') this.#retry.inc({ aud });
    if (result === 'reused') this.#reuse.inc({ aud });
  }
}
