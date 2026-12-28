// 관리자·스태프 메일의 운영 발송기(U-19, ADR-0562, I-T11·I-T21·I-T59). SES 클라이언트 자리만 대역이다.
import { describe, expect, test } from 'vitest';
import type { SesSendInput } from '@peaket/platform';
import { adminMailText, disabledStaffMail, SesStaffMail, sesStaffMailConfigFromEnv } from '../src/ses-staff-mail.js';

const ENV = { PEAKET_ENV: 'prod', PEAKET_ADMIN_MAIL_PROVIDER: 'ses', PEAKET_SES_REGION: 'ap-northeast-2', PEAKET_NOTIFY_MAIL_FROM: 'no-reply@notify.peaket.site', PEAKET_SES_CONFIGURATION_SET: 'peaket-notify', PEAKET_NOTIFY_MAIL_RATE_PER_SEC: '10' };
const AT = Date.parse('2026-12-25T03:00:00Z');
const LINK = 'https://console.peaket.site/invite#token=SECRET-TOKEN';

function setup(fail?: () => unknown) {
  const sent: SesSendInput[] = [];
  const slept: number[] = [];
  let now = AT;
  const mail = new SesStaffMail(
    sesStaffMailConfigFromEnv(ENV)!,
    {
      send: async (i) => {
        const e = fail?.();
        if (e) throw e;
        sent.push(i);
        return { MessageId: 'm' };
      },
    },
    { now: () => now, sleep: async (ms) => void (slept.push(ms), (now += ms)) },
  );
  return { mail, sent, slept };
}
const text = (i: SesSendInput) => i.Content.Simple.Body.Text.Data;

describe('U-19 관리자·스태프 메일 발송기', () => {
  test('I-T59 ⑫ 켜지 않으면 null이고, 켰는데 값이 빠지거나 자리 표시면 이름을 밝히고 던진다', () => {
    for (const v of [undefined, '', 'off']) expect(sesStaffMailConfigFromEnv({ ...ENV, PEAKET_ADMIN_MAIL_PROVIDER: v })).toBeNull();
    for (const name of ['PEAKET_SES_REGION', 'PEAKET_NOTIFY_MAIL_FROM', 'PEAKET_SES_CONFIGURATION_SET', 'PEAKET_NOTIFY_MAIL_RATE_PER_SEC']) expect(() => sesStaffMailConfigFromEnv({ ...ENV, [name]: '' }), name).toThrow(name);
    expect(() => sesStaffMailConfigFromEnv({ ...ENV, PEAKET_NOTIFY_MAIL_FROM: 'no-reply@notify.peaket.example' })).toThrow('PEAKET_NOTIFY_MAIL_FROM');
    expect(() => sesStaffMailConfigFromEnv({ ...ENV, PEAKET_ADMIN_MAIL_PROVIDER: 'smtp' })).toThrow('PEAKET_ADMIN_MAIL_PROVIDER');
    // 로컬·데모에서 실제 메일이 나가지 않는다
    for (const PEAKET_ENV of ['local', 'ci', 'demo']) expect(() => sesStaffMailConfigFromEnv({ ...ENV, PEAKET_ENV })).toThrow('staging·prod');
  });

  test('I-T59 ⑫ 초대 메일은 링크와 끝나는 시각을 글로만 싣는다(HTML이면 누름 추적이 토큰을 잃게 한다)', async () => {
    const { mail, sent } = setup();
    await mail.admin.send({ to: 'new.admin@corp.test', kind: 'INVITATION', link: LINK, at: AT });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ FromEmailAddress: ENV.PEAKET_NOTIFY_MAIL_FROM, Destination: { ToAddresses: ['new.admin@corp.test'] }, ConfigurationSetName: 'peaket-notify' });
    expect(sent[0]!.Content.Simple.Body.Html).toBeUndefined();
    expect(text(sent[0]!)).toContain(`\n${LINK}\n`);
    expect(text(sent[0]!)).toContain('12월 26일 12:00까지');
    // 표시 값으로 사람이나 링크를 알 수 없다
    expect(JSON.stringify(sent[0]!.EmailTags)).not.toMatch(/admin|SECRET/);
  });

  test('I-T11 ⑫ 알림 종류마다 제목이 다르고, 링크가 없는 알림은 링크를 말하지 않는다', () => {
    const kinds = ['PASSWORD_FAILURE_NOTICE', 'MULTI_SOURCE_ALERT', 'PROTECT_LOCK', 'SESSION_LIMIT', 'UNLOCKED', 'PASSWORD_ONLY_LOGIN', 'PASSKEY_ADDED', 'PASSKEY_REMOVED'] as const;
    const all = kinds.map((k) => adminMailText(k, AT));
    expect(new Set(all.map((x) => x.subject)).size).toBe(kinds.length);
    for (const x of all) expect(x.body).not.toMatch(/https?:|아래 주소|undefined/);
    expect(adminMailText('UNLOCK_LINK', AT, LINK).body).toContain(LINK);
  });

  test('I-T21 ⑫ 스태프 초대는 역할과 링크를 싣고, 여럿을 보낼 때 초당 한도에 맞춰 띄운다', async () => {
    const { mail, sent, slept } = setup();
    for (const to of ['a@x.test', 'b@x.test', 'c@x.test']) await mail.staff.send({ to, link: 'https://staff.peaket.site/i#token=T', expiresAt: AT, eventId: 'e', role: 'gate_lead', at: AT });
    expect(sent.map((s) => s.Destination.ToAddresses[0])).toEqual(['a@x.test', 'b@x.test', 'c@x.test']);
    expect(text(sent[0]!)).toContain('게이트 책임자로 초대');
    expect(slept).toEqual([100, 100]);
  });

  test('BX-T9 ⑥ 초대 메일은 역할마다 맞는 조사로 역할을 밝힌다', async () => {
    const { mail, sent } = setup();
    for (const role of ['gate_staff', 'gate_lead', 'box_office'] as const) await mail.staff.send({ to: 'a@x.test', link: 'https://staff.peaket.site/i#token=T', expiresAt: AT, eventId: 'e', role, at: AT });
    expect(sent.map((s) => text(s).split(' 초대받았습니다')[0])).toEqual(['공연 현장의 게이트 담당으로', '공연 현장의 게이트 책임자로', '공연 현장의 매표 담당으로']);
  });

  test('I-T59 ⑫ 보내지 못하면 던지되 받는 주소와 링크를 오류 글에 남기지 않는다', async () => {
    const { mail } = setup(() => Object.assign(new Error('Email address is not verified: new.admin@corp.test'), { name: 'MessageRejected', $metadata: { httpStatusCode: 400 } }));
    const e = await mail.admin.send({ to: 'new.admin@corp.test', kind: 'INVITATION', link: LINK, at: AT }).catch((x: Error) => x);
    expect(String(e)).toContain('MessageRejected, 400');
    expect(String(e)).not.toMatch(/corp\.test|SECRET/);
  });

  test('I-T59 ⑫ 통로가 없으면 꺼진 기능으로 알린다', () => {
    expect(disabledStaffMail({ admin: false, staff: false }).map((f) => [f.feature, f.missing])).toEqual([['admin-mail', 'PEAKET_ADMIN_MAIL_PROVIDER'], ['staff-invite-mail', 'PEAKET_ADMIN_MAIL_PROVIDER']]);
    expect(disabledStaffMail({ admin: true, staff: true })).toEqual([]);
  });
});
