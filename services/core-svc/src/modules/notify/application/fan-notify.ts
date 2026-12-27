// BAT-455 GAT-250 유스케이스: 신청 설정·웹 푸시 구독·한 번 누름 수신 거부(openapi §3).
import {
  newId,
  checkPushEndpoint,
  checkPushKeys,
  DEFAULT_SUBSCRIPTION_CHANNELS,
  FanNotifyProblem,
  SUBSCRIPTION_CHANNELS,
  SUBSCRIPTION_LIMIT,
  PUSH_SUBSCRIPTION_LIMIT,
  subscriptionKeyOf,
  readAdOptOutToken,
  readOptOutToken,
  type SubscriptionChannel,
  type SubscriptionKind,
} from '../domain/fan-notify.js';
import { isPublicAddress } from '../domain/public-address.js';
import type { AdConsentDirectory, NotificationEventDirectory, NotifyEvent, PushLookup, RecipientDirectory, FanNotifyStore, SubscriptionPage, SubscriptionStateView } from '../domain/fan-notify-ports.js';
import type { NotificationSubscription, PushSubscriptionRecord } from '../domain/fan-notify-records.js';
import type { Clock } from '@peaket/platform';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = 24 * 60 * 60 * 1000;
const LIMIT_DEFAULT = 20;

export interface FanSubscriptionsDeps {
  readonly store: FanNotifyStore;
  readonly events: NotificationEventDirectory;
  readonly clock: Clock;
  /** 휴대폰 알림(PHONE)을 고를 때 본인확인 여부를 본다. 없으면 검사하지 않는다(시험 대역) */
  readonly recipients?: RecipientDirectory;
}

const channelsOf = (row: NotificationSubscription | undefined): SubscriptionChannel[] =>
  row?.channels && row.channels.length > 0 ? [...row.channels] : [...DEFAULT_SUBSCRIPTION_CHANNELS];

const normalizeChannels = (list: readonly SubscriptionChannel[] | undefined): SubscriptionChannel[] | undefined => {
  if (list === undefined) return undefined;
  const out: SubscriptionChannel[] = [];
  for (const c of list) {
    if (!SUBSCRIPTION_CHANNELS.includes(c)) throw new FanNotifyProblem('INVALID', '알 수 없는 알림 채널입니다');
    if (!out.includes(c)) out.push(c);
  }
  return out;
};

const stateOf = (eventId: string, rows: readonly NotificationSubscription[]): SubscriptionStateView => {
  const open = rows.find((r) => r.kind === 'OPEN');
  const cancel = rows.find((r) => r.kind === 'CANCELLATION');
  return {
    eventId,
    open: open !== undefined,
    cancellation: cancel !== undefined,
    nightPush: (open ?? cancel)?.nightPush ?? false,
    channels: channelsOf(open ?? cancel),
    cancellationStatus: cancel?.status ?? null,
    endReason: cancel?.endReason ?? null,
    sentCount: cancel?.sentCount ?? 0,
  };
};

interface AlertSettings {
  readonly nightPush: boolean;
  readonly channels: SubscriptionChannel[];
}

/** 팬에게 보이는 회차: 판매 승인을 받았고 초안·중지가 아니다 */
const isVisibleToFans = (ev: NotifyEvent): boolean => ev.saleReview !== 'DRAFT' && ev.saleReview !== 'SUSPENDED' && ev.saleApprovedAt !== null;

/** 오픈 알림은 오픈 전까지, 취소표 알림은 공연 24시간 전까지만 신청한다 */
function assertKindOpen(kind: SubscriptionKind, ev: Pick<NotifyEvent, 'openAt' | 'startsAt'>, now: Date): void {
  if (kind === 'OPEN' && now.getTime() >= ev.openAt.getTime()) throw new FanNotifyProblem('OPEN_PASSED', '오픈 시각이 지났습니다');
  if (kind === 'CANCELLATION' && now.getTime() >= ev.startsAt.getTime() - DAY) throw new FanNotifyProblem('SALE_ENDED', '판매가 끝났습니다');
}

/** 있던 신청에 새 설정을 얹는다. 끝난 신청은 다시 살리되, 판매가 끝나 닫힌 것은 살리지 않는다 */
function renewed(existing: NotificationSubscription, settings: AlertSettings, now: Date): NotificationSubscription {
  if (existing.status !== 'ENDED') return { ...existing, ...settings, updatedAt: now };
  if (existing.endReason === 'SALE_ENDED') throw new FanNotifyProblem('SALE_ENDED', '판매가 끝났습니다');
  return { ...existing, status: 'ACTIVE', endReason: null, sentCount: 0, ...settings, updatedAt: now };
}

export class FanSubscriptions {
  constructor(private readonly d: FanSubscriptionsDeps) {}

  async #assertPhoneVerified(accountId: string, channels: readonly SubscriptionChannel[]): Promise<void> {
    if (!channels.includes('PHONE') || !this.d.recipients) return;
    const [r] = await this.d.recipients.getMany([accountId], false, false);
    if (!r || r.status !== 'ACTIVE' || !r.verified) throw new FanNotifyProblem('PHONE_VERIFICATION_REQUIRED', '휴대폰 본인확인이 필요합니다');
  }

  /** 같은 회차의 다른 종류 신청에도 고친 알림 설정을 쓴다. 이미 같으면 쓰지 않는다(ADR-0618) */
  async #syncOther(other: NotificationSubscription | undefined, settings: AlertSettings, now: Date): Promise<void> {
    if (!other) return;
    const same = other.nightPush === settings.nightPush && channelsOf(other).join(',') === settings.channels.join(',');
    if (!same) await this.d.store.saveSubscription({ ...other, ...settings, updatedAt: now });
  }

  async create(
    accountId: string,
    eventId: string,
    input: { kind: SubscriptionKind; nightPush?: boolean; channels?: readonly SubscriptionChannel[] },
  ): Promise<{ created: boolean; state: SubscriptionStateView }> {
    const id = eventId.toLowerCase();
    if (!UUID.test(id)) throw new FanNotifyProblem('NOT_FOUND', '회차를 찾을 수 없습니다');
    const ev = await this.d.events.find(id);
    if (!ev || !isVisibleToFans(ev)) throw new FanNotifyProblem('NOT_FOUND', '회차를 찾을 수 없습니다');
    const now = new Date(this.d.clock.now());
    assertKindOpen(input.kind, ev, now);

    const supplied = normalizeChannels(input.channels);
    const existing = await this.d.store.findSubscription(accountId, id, input.kind);
    // 한 회차의 알림 설정은 하나로 본다: 싣지 않은 값은 앞 신청을 지키고, 새 신청은 같은 회차의 다른 종류에서 이어받는다(ADR-0618).
    // 고친 값은 그 다른 종류 행에도 함께 쓴다
    const other = await this.d.store.findSubscription(accountId, id, input.kind === 'OPEN' ? 'CANCELLATION' : 'OPEN');
    const before = existing ?? other;
    const nightPush = input.nightPush ?? before?.nightPush ?? false;
    const channels = supplied ?? channelsOf(before);
    await this.#assertPhoneVerified(accountId, channels);
    if (existing) {
      const next = renewed(existing, { nightPush, channels }, now);
      await this.d.store.saveSubscription(next);
      await this.#syncOther(other, { nightPush, channels }, now);
      return { created: false, state: stateOf(id, [next, ...(other ? [{ ...other, nightPush, channels }] : [])]) };
    }

    if ((await this.d.store.countActiveSubscriptions(accountId)) >= SUBSCRIPTION_LIMIT) throw new FanNotifyProblem('SUBSCRIPTION_LIMIT', `살아 있는 알림 신청은 ${SUBSCRIPTION_LIMIT}건까지입니다`);
    const row: NotificationSubscription = {
      id: newId(),
      accountId,
      eventId: id,
      kind: input.kind,
      nightPush,
      channels,
      sentCount: 0,
      status: 'ACTIVE',
      endReason: null,
      createdAt: now,
      updatedAt: now,
    };
    await this.d.store.insertSubscription(row);
    await this.#syncOther(other, { nightPush, channels }, now);
    return { created: true, state: stateOf(id, [row, ...(other ? [{ ...other, nightPush, channels }] : [])]) };
  }

  async remove(accountId: string, eventId: string, kind: SubscriptionKind): Promise<void> {
    await this.d.store.deleteSubscription(accountId, eventId.toLowerCase(), kind);
  }

  async list(accountId: string, eventIds: readonly string[] | undefined, cursor: string | null, limit: number): Promise<SubscriptionPage> {
    const normalized = eventIds?.map((e) => e.toLowerCase());
    const lim = Math.max(1, Math.min(100, limit || LIMIT_DEFAULT));
    if (normalized) {
      const rows = await this.d.store.listSubscriptions(accountId, normalized, null, 500);
      return { items: [...new Set(normalized)].map((eventId) => stateOf(eventId, rows.filter((r) => r.eventId === eventId))), nextCursor: null };
    }
    const rows = await this.d.store.listSubscriptions(accountId, undefined, cursor, lim + 1);
    const page = rows.slice(0, lim);
    const grouped = new Map<string, NotificationSubscription[]>();
    for (const r of page) grouped.set(r.eventId, [...(grouped.get(r.eventId) ?? []), r]);
    const items = [...grouped.entries()].map(([eventId, rs]) => stateOf(eventId, rs));
    const nextCursor = rows.length > lim ? page.at(-1)?.id ?? null : null;
    return { items, nextCursor: nextCursor ? encodeCursor(page.at(-1)!) : null };
  }
}

const encodeCursor = (r: NotificationSubscription): string => Buffer.from(`v1:${r.createdAt.getTime()}:${r.id}`, 'utf8').toString('base64url');

/** 보안 사건 한 줄(ASVS 16.3.3). 계정 ID·구독 주소·토큰은 싣지 않는다 */
export type SecurityLog = (line: { security: string } & Record<string, unknown>) => void;

export interface PushSubscriptionsDeps {
  readonly store: FanNotifyStore;
  readonly clock: Clock;
  readonly lookup: PushLookup;
  readonly securityLog?: SecurityLog;
}

export class PushSubscriptions {
  constructor(private readonly d: PushSubscriptionsDeps) {}

  async register(accountId: string, input: { endpoint: string; keys: { p256dh: string; auth: string }; expirationTime?: number | null }): Promise<{ created: boolean; subscriptionKey: string; service: string }> {
    const { parts, keys } = await this.#check(input).catch((e: unknown) => {
      if (e instanceof FanNotifyProblem) this.d.securityLog?.({ security: 'notify_push_subscription_rejected', reason: e.code });
      throw e;
    });

    const now = new Date(this.d.clock.now());
    const hash = subscriptionKeyOf(parts.endpoint);
    const existing = await this.d.store.findPushSubscriptionByEndpoint(parts.endpoint);
    const expiresAt = typeof input.expirationTime === 'number' && Number.isFinite(input.expirationTime) ? new Date(input.expirationTime) : null;
    if (existing) {
      // 같은 브라우저에서 계정을 바꿔 로그인하면 일어나는 일이지만, 남의 구독을 끌어가는 시도도 같은 모양이다
      if (existing.accountId !== accountId) this.d.securityLog?.({ security: 'notify_push_subscription_rebound', service: parts.service });
      await this.d.store.savePushSubscription({ ...existing, accountId, endpointHash: hash, service: parts.service, p256dh: keys.p256dh, auth: keys.auth, expiresAt, boundAt: now });
      // 다른 계정에서 다시 묶을 때도 그 계정의 10개 한도를 지킨다
      await this.d.store.trimPushSubscriptions(accountId, PUSH_SUBSCRIPTION_LIMIT);
      return { created: false, subscriptionKey: hash, service: parts.service };
    }
    const row: PushSubscriptionRecord = {
      id: newId(),
      accountId,
      endpoint: parts.endpoint,
      endpointHash: hash,
      service: parts.service,
      p256dh: keys.p256dh,
      auth: keys.auth,
      expiresAt,
      boundAt: now,
      createdAt: now,
    };
    await this.d.store.insertPushSubscription(row, PUSH_SUBSCRIPTION_LIMIT);
    return { created: true, subscriptionKey: hash, service: parts.service };
  }

  /** 주소·키 모양과, 주소의 이름이 풀리는 모든 IP가 공인 대역인지 본다(notify §3.4) */
  async #check(input: { endpoint: string; keys: { p256dh: string; auth: string } }) {
    const parts = checkPushEndpoint(input.endpoint);
    const keys = checkPushKeys(input.keys);
    // 이름을 풀지 못한 것도 받지 않는다. 허용 목록의 호스트라 잠깐의 실패면 브라우저가 다음에 다시 등록한다
    const addresses = await this.d.lookup(parts.host).catch(() => []);
    if (addresses.length === 0 || addresses.some((a) => !isPublicAddress(a.address))) throw new FanNotifyProblem('PUSH_SERVICE_NOT_ALLOWED', '구독 주소가 공인 주소로 풀리지 않습니다');
    return { parts, keys };
  }

  async remove(accountId: string, subscriptionKey: string): Promise<void> {
    await this.d.store.deletePushSubscription(accountId, subscriptionKey);
  }
}

export interface SubscriptionOptOutsDeps {
  readonly store: FanNotifyStore;
  readonly optOutKey: string;
  readonly securityLog?: SecurityLog;
  /** 광고 수신 거부를 계정의 동의에 반영한다. 실패하면 던져서 처리하지 못했다고 답하게 한다 */
  readonly adConsents: AdConsentDirectory;
}

/** 거부를 반영할 곳이 없는 배선: 처리했다고 답하지 않도록 실패한다 */
export const unavailableAdConsents: AdConsentDirectory = {
  withdraw: async () => {
    throw new Error('광고 수신 거부를 계정 동의에 반영할 길이 아직 없습니다');
  },
};

export class SubscriptionOptOuts {
  constructor(private readonly d: SubscriptionOptOutsDeps) {}

  async redeem(token: string, body: { 'List-Unsubscribe'?: unknown }): Promise<void> {
    if (body['List-Unsubscribe'] !== 'One-Click') throw new FanNotifyProblem('INVALID', 'List-Unsubscribe=One-Click 본문이 필요합니다');
    const adAccountId = readAdOptOutToken(token, this.d.optOutKey);
    if (adAccountId) {
      await this.d.adConsents.withdraw(adAccountId);
      return;
    }
    const id = readOptOutToken(token, this.d.optOutKey);
    if (id) await this.d.store.deleteSubscriptionById(id);
    else this.d.securityLog?.({ security: 'notify_opt_out_token_invalid' });
  }
}

/** 시험·로컬용 받는 사람 조회 대역 */
export class MemoryRecipientDirectory implements RecipientDirectory {
  readonly rows = new Map<string, import('../domain/fan-notify-ports.js').Recipient>();
  async getMany(accountIds: readonly string[], includeEmail: boolean) {
    return accountIds.map((accountId) => {
      const r = this.rows.get(accountId);
      if (!r) return { accountId, status: 'NOT_FOUND' as const, verified: false, locale: 'ko', email: includeEmail ? null : undefined };
      return { ...r, ...(includeEmail ? { email: r.email ?? null } : { email: undefined }) };
    });
  }
}
