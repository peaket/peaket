// 관리자 초대·잠금 해제·보안 알림과 현장 스태프 초대 메일의 운영 발송기(U-19, ADR-0562, docs/features/identity.md §6·§6.1).
// core-svc 알림과 같은 SES 계정·발신 주소·구성 묶음을 쓴다. 기본은 꺼짐이고, 꺼진 채 뜨면 /ready와 지표·경보로 드러난다.
// 본문은 글만 쓴다: SES의 누름 추적은 HTML 링크를 바꿔 한 번 쓰는 토큰(#token=)을 잃게 한다. 로그에는 주소도 링크도 남기지 않는다.
import { createHash, randomUUID } from 'node:crypto';
import { type DisabledFeature, isPlaceholderHost, needsRealAddress, type SesClientLike, sesClientOf } from '@peaket/platform';
import type { AdminMailer, AdminMailKind } from './modules/admin/index.js';
import type { StaffInviteMailer, StaffRole } from './modules/session/index.js';

type Env = Readonly<Record<string, string | undefined>>;

export const STAFF_MAIL_PROVIDER_ENV = 'PEAKET_ADMIN_MAIL_PROVIDER';

export interface SesStaffMailConfig {
  region: string;
  from: string;
  configurationSet: string;
  /** 계정의 초당 발송 한도 안에서 보낸다(초대 200명을 한 번에 보내다 거절되지 않게) */
  ratePerSec: number;
}

/** `ses`면 설정, 비었거나 `off`면 null. 켰는데 값이 빠졌거나 틀리면 던져 시작을 막는다 */
export function sesStaffMailConfigFromEnv(env: Env): SesStaffMailConfig | null {
  const provider = env[STAFF_MAIL_PROVIDER_ENV]?.trim() ?? '';
  if (provider === '' || provider === 'off') return null;
  if (provider !== 'ses') throw new Error(`${STAFF_MAIL_PROVIDER_ENV}는 ses·off 가운데 하나다`);
  // 실제 메일은 staging·prod에서만 보낸다. 로컬과 데모는 파일 대역(PEAKET_ADMIN_MAIL_DIR·PEAKET_STAFF_MAIL_DIR)을 쓴다
  if (!needsRealAddress(env)) throw new Error(`${STAFF_MAIL_PROVIDER_ENV}=ses는 staging·prod에서만 쓴다`);
  const need = (name: string): string => {
    const v = env[name]?.trim();
    if (!v) throw new Error(`${name}이 없다(${STAFF_MAIL_PROVIDER_ENV}=ses에 필요하다)`);
    return v;
  };
  const region = need('PEAKET_SES_REGION');
  if (region !== 'ap-northeast-2') throw new Error('PEAKET_SES_REGION은 ap-northeast-2(서울)만 쓴다');
  const from = need('PEAKET_NOTIFY_MAIL_FROM');
  const m = /^[^\s@]+@([^\s@]+)$/.exec(from);
  if (!m || isPlaceholderHost(m[1]!)) throw new Error('PEAKET_NOTIFY_MAIL_FROM은 실제 도메인의 메일 주소여야 한다');
  const ratePerSec = Number(need('PEAKET_NOTIFY_MAIL_RATE_PER_SEC'));
  if (!Number.isInteger(ratePerSec) || ratePerSec < 1) throw new Error('PEAKET_NOTIFY_MAIL_RATE_PER_SEC는 1 이상의 정수여야 한다');
  return { region, from, configurationSet: need('PEAKET_SES_CONFIGURATION_SET'), ratePerSec };
}

/** 꺼진 채 뜨면 알릴 기능 둘. 메일 통로가 있는(파일 대역이나 SES) 쪽은 빼고 준다 */
export function disabledStaffMail(o: { admin: boolean; staff: boolean }): DisabledFeature[] {
  return [
    ...(o.admin ? [] : [{ feature: 'admin-mail', missing: STAFF_MAIL_PROVIDER_ENV, effect: '관리자 초대와 잠금 해제 메일이 나가지 않는다. 새 관리자가 들어올 수 없고 알림은 쌓여 있다가 켜면 나간다' }]),
    ...(o.staff ? [] : [{ feature: 'staff-invite-mail', missing: STAFF_MAIL_PROVIDER_ENV, effect: '현장 스태프를 초대할 수 없다(503)' }]),
  ];
}

const HOUR = 60 * 60_000;
const seoul = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const FOOT = '본인이 요청하지 않았거나 모르는 내용이면 링크를 누르지 말고 피켓 담당자에게 알려 주세요.\n이 메일은 발신 전용입니다.';

/** 종류마다의 제목과 본문. 링크가 있는 둘은 언제까지 쓸 수 있는지 함께 적는다 */
export function adminMailText(kind: AdminMailKind, at: number, link?: string): { subject: string; body: string } {
  const withLink = (lead: string, until: string) => `${lead}\n\n${link ?? ''}\n\n${until}`;
  const t: Record<AdminMailKind, [string, string]> = {
    INVITATION: ['[피켓] 관리 계정 초대', withLink('피켓 관리 계정에 초대받았습니다. 아래 주소에서 비밀번호와 인증 앱을 등록해 주세요.', `이 주소는 ${seoul.format(at + 24 * HOUR)}까지 한 번만 쓸 수 있습니다.`)],
    TIMED_LOCK: ['[피켓] 계정이 잠겼습니다', withLink('로그인 실패가 이어져 계정을 잠갔습니다. 본인이라면 아래 주소와 인증 앱으로 바로 풀 수 있습니다.', '주소는 30분 동안 한 번만 쓸 수 있습니다. 지나면 로그인 화면에서 다시 받아 주세요.')],
    UNLOCK_LINK: ['[피켓] 계정 잠금 해제', withLink('아래 주소와 인증 앱으로 계정 잠금을 풀 수 있습니다.', '주소는 30분 동안 한 번만 쓸 수 있습니다. 지나면 로그인 화면에서 다시 받아 주세요.')],
    PASSWORD_FAILURE_NOTICE: ['[피켓] 비밀번호 실패가 이어지고 있습니다', '비밀번호를 여러 번 틀렸습니다. 본인이 아니라면 비밀번호를 바꿔 주세요.'],
    PASSWORD_ONLY_LOGIN: ['[피켓] 비밀번호만 맞은 로그인이 있었습니다', '누군가 이 계정의 비밀번호를 맞혔지만 인증 앱 단계를 지나지 못했습니다. 본인이 아니라면 비밀번호가 새어 나갔을 수 있으니 바로 바꿔 주세요.'],
    MULTI_SOURCE_ALERT: ['[피켓] 여러 곳에서 로그인을 시도했습니다', '여러 곳에서 이 계정으로 로그인을 시도했습니다. 본인이 아니라면 비밀번호를 바꿔 주세요.'],
    PROTECT_LOCK: ['[피켓] 계정을 보호 잠금했습니다', '의심스러운 로그인 시도가 이어져 계정을 잠갔습니다. 이 잠금은 피켓 담당자만 풀 수 있습니다.'],
    SESSION_LIMIT: ['[피켓] 오래된 로그인을 끝냈습니다', '동시에 쓸 수 있는 로그인 수를 넘어 가장 오래된 로그인을 끝냈습니다. 본인이 아니라면 비밀번호를 바꿔 주세요.'],
    UNLOCKED: ['[피켓] 계정 잠금이 풀렸습니다', '계정 잠금이 풀렸습니다. 본인이 풀지 않았다면 바로 피켓 담당자에게 알려 주세요.'],
    PASSKEY_ADDED: ['[피켓] 패스키가 등록됐습니다', '계정에 패스키가 새로 등록됐습니다. 본인이 하지 않았다면 바로 피켓 담당자에게 알려 주세요.'],
    PASSKEY_REMOVED: ['[피켓] 패스키가 삭제됐습니다', '계정에서 패스키가 삭제됐습니다. 본인이 하지 않았다면 바로 피켓 담당자에게 알려 주세요.'],
  };
  const [subject, body] = t[kind];
  return { subject, body: `${body}\n\n${FOOT}` };
}

/** 초대 메일의 역할 말. 받침에 따라 조사가 달라 함께 적는다 */
const ROLE_TEXT: Record<StaffRole, string> = { gate_lead: '게이트 책임자로', gate_staff: '게이트 담당으로', box_office: '매표 담당으로' };

/** SES 한 통로로 관리자 메일과 스태프 초대를 함께 보낸다. 보내지 못하면 던지고, 다시 보내는 일은 부르는 쪽이 한다 */
export class SesStaffMail {
  #client: SesClientLike | undefined;
  /** 다음에 보내도 되는 때. 같은 파드의 두 갈래가 함께 쓴다 */
  #nextAt = 0;

  constructor(
    private readonly c: SesStaffMailConfig,
    client?: SesClientLike,
    private readonly time: { now(): number; sleep(ms: number): Promise<void> } = { now: () => Date.now(), sleep: (ms) => new Promise((r) => setTimeout(r, ms)) },
  ) {
    this.#client = client;
  }

  readonly admin: AdminMailer = {
    send: async (m) => {
      await this.#send(m.to, adminMailText(m.kind, m.at, m.link));
    },
  };

  readonly staff: StaffInviteMailer = {
    send: async (m) => {
      await this.#send(m.to, {
        subject: '[피켓] 현장 스태프 초대',
        body: `공연 현장의 ${ROLE_TEXT[m.role]} 초대받았습니다. 아래 주소에서 공연을 확인하고 수락해 주세요.\n\n${m.link}\n\n이 주소는 ${seoul.format(m.expiresAt)}까지 한 번만 쓸 수 있습니다.\n\n${FOOT}`,
      });
    },
  };

  async #send(to: string, m: { subject: string; body: string }): Promise<void> {
    const now = this.time.now();
    const at = Math.max(now, this.#nextAt);
    this.#nextAt = at + Math.ceil(1_000 / this.c.ratePerSec);
    if (at > now) await this.time.sleep(at - now);
    this.#client ??= sesClientOf(await import('@aws-sdk/client-sesv2'), this.c.region, { requestMs: 8_000 });
    try {
      await this.#client.send({
        FromEmailAddress: this.c.from,
        Destination: { ToAddresses: [to] },
        Content: { Simple: { Subject: { Data: m.subject, Charset: 'UTF-8' }, Body: { Text: { Data: m.body, Charset: 'UTF-8' } } } },
        ConfigurationSetName: this.c.configurationSet,
        // 반송 결과를 받는 core-svc가 자기 알림이 아닌 줄로 알아보게 하는 난수 표시. 주소나 계정은 싣지 않는다
        EmailTags: [{ Name: 'peaket-dedup', Value: createHash('sha256').update(randomUUID()).digest('base64url') }],
      });
    } catch (e) {
      // SDK 오류 글에는 받는 주소가 들어 있을 수 있다. 이름과 상태만 남긴다
      const x = e as { name?: unknown; $metadata?: { httpStatusCode?: unknown } };
      throw new Error(`SES 발송 실패(${typeof x.name === 'string' ? x.name : 'unknown'}, ${typeof x.$metadata?.httpStatusCode === 'number' ? x.$metadata.httpStatusCode : '응답 없음'})`);
    }
  }
}
