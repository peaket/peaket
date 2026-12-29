// identity DB: 팬 계정 40명과 로그인 수단·본인확인·기기·동의·병합, 파트너 관리 계정, 현장 스태프와 배정.
// 배경 작업: 탈퇴 대기 계정은 closure_next_check_at을 멀리 둬 다시 하기 고리가 집지 않게 한다. 본인확인은 1년이 지나지 않게 둬 재인증 알림이 나가지 않는다.
// 파트너·스태프 계정에는 비밀번호·로그인 수단이 없어 아무도 로그인할 수 없다.
import { DAY, HOUR, between, bytes, iso, sha256Hex, table, uid } from './lib.mjs';

export const STAFF = Object.freeze(
  ['남기훈', '도지안', '맹소희', '변우람', '서정현', '여민주', '진솔비', '하태경'].map((name, i) => ({ name, id: uid('staff', `staff-${i + 1}`), n: i + 1 })),
);
export const assignmentId = (event, staff) => uid('staff-assignment', `${event.key}-${staff.n}`);

export function identityTables(w) {
  const fans = w.fans;
  const accounts = fans.map((f) => ({
    id: f.id,
    status: f.status,
    kind: 'fan',
    merged_into_account_id: f.mergedInto,
    nickname: f.nickname,
    nickname_key: f.nickname,
    email: f.email,
    email_verified: f.email !== null,
    phone: f.phone,
    member_code: f.memberCode,
    saved_booker_name: f.saved ? f.name : null,
    saved_booker_phone: f.saved ? f.phone : null,
    age_verified: f.verified,
    locale: f.n % 13 === 0 ? 'en' : 'ko',
    created_at: iso(f.createdAt),
    deleted_at: f.status === 'DELETED' ? iso(w.now - 12 * DAY) : null,
    closure_reason: f.status === 'WITHDRAWAL_PENDING' || f.status === 'DELETED' ? 'WITHDRAWAL' : null,
    closure_started_at: f.status === 'WITHDRAWAL_PENDING' ? iso(w.now - f.n * HOUR) : f.status === 'DELETED' ? iso(w.now - 13 * DAY) : null,
    closure_next_check_at: f.status === 'WITHDRAWAL_PENDING' ? iso(w.now + 365 * DAY) : null,
  }));
  const staffAccounts = STAFF.map((s) => ({ id: s.id, status: 'ACTIVE', kind: 'staff', nickname: s.name, email: `gate${String(s.n).padStart(2, '0')}@example.test`, email_verified: true, locale: 'ko', created_at: iso(w.now - 30 * DAY) }));

  const active = fans.filter((f) => f.status === 'ACTIVE' || f.status === 'WITHDRAWAL_PENDING');
  const providers = active.flatMap((f) =>
    f.providers.map((provider, i) => ({
      account_id: f.id,
      provider,
      provider_user_id: `console-dummy-${provider}-${f.n}`,
      linked_at: iso(f.createdAt + i * DAY),
      last_login_at: i === 0 ? iso(w.now - between(`login-${f.key}`, 1, 20 * 24) * HOUR) : null,
    })),
  );
  const verifications = active
    .filter((f) => f.verified)
    .map((f) => {
      const at = Math.max(f.createdAt, w.now - 300 * DAY);
      return {
        account_id: f.id,
        ci_hmac: bytes(sha256Hex(`ci:${f.key}`)),
        ci_hmac_key_version: 1,
        pid: bytes(sha256Hex(`pid:${f.key}`)),
        pid_key_version: 1,
        verified_at: iso(at),
        contact_verified_at: iso(at),
        source_record: JSON.stringify({ source: 'console-dummy', purpose: 'FIRST', at: iso(at) }),
      };
    });
  const devices = active.flatMap((f) =>
    Array.from({ length: f.n % 4 === 0 ? 2 : 1 }, (_, i) => ({ id: uid('device', `${f.key}-${i}`), account_id: f.id, device_ref: `dummy.${sha256Hex(`device:${f.key}:${i}`).slice(0, 43)}`, bound_at: iso(f.createdAt + i * 9 * DAY) })),
  );
  const consents = active.flatMap((f) =>
    ['TERMS', 'PRIVACY_REQUIRED', ...(f.n % 3 === 0 ? ['MARKETING'] : [])].map((kind) => ({
      id: uid('consent', `${f.key}-${kind}`),
      account_id: f.id,
      kind,
      notice_version: '2026-11-01',
      channels: kind === 'MARKETING' ? 'EMAIL' : null,
      agreed_at: iso(f.createdAt),
    })),
  );
  const merges = fans
    .filter((f) => f.status === 'MERGED')
    .map((f, i) => {
      const at = w.now - (18 + i * 40) * DAY;
      return {
        id: uid('merge', f.key),
        primary_account_id: f.mergedInto,
        merged_account_id: f.id,
        merged_provider: f.providers[0],
        moved_summary: { $json: { orders: i, tickets: i, wishes: 2 } },
        requested_at: iso(at - 10 * 60_000),
        confirmed_at: iso(at),
        completed_at: iso(at + 30_000),
      };
    });

  const partnerAdmins = w.promoters.map((p, i) => ({
    id: p.adminId,
    role: 'partner_admin',
    promoter_id: p.id,
    status: i === 7 ? 'INVITED' : 'ACTIVE',
    email: p.adminEmail,
    display_name: p.adminName,
    invite_expires_at: i === 7 ? iso(w.now + 60 * DAY) : null,
    invitation_accepted_at: i === 7 ? null : iso(w.now - (90 - i * 6) * DAY),
    last_login_at: i === 7 ? null : iso(w.now - (i + 1) * 7 * HOUR),
    created_at: iso(w.now - (92 - i * 6) * DAY),
    updated_at: iso(w.now - (90 - i * 6) * DAY),
  }));

  const past = w.eventOf.get('dalmuri');
  const future = w.eventOf.get('byeolmuri-fest');
  const role = (s) => (s.n <= 2 ? 'gate_lead' : s.n === 8 ? 'box_office' : 'gate_staff');
  const assignments = [
    ...STAFF.map((s) => ({
      id: assignmentId(past, s),
      account_id: s.id,
      event_id: past.id,
      role: role(s),
      invite_expires_at: iso(past.startsAt),
      invited_by: past.promoter.adminId,
      valid_from: iso(past.startsAt - 6 * HOUR),
      valid_until: iso(past.endsAt + 2 * HOUR),
      status: 'ENDED',
      accepted_at: iso(past.startsAt - 5 * DAY),
      consent_version: '2026-11-01',
      promoter_id: past.promoter.id,
    })),
    ...STAFF.slice(0, 5).map((s) => ({
      id: assignmentId(future, s),
      account_id: s.id,
      event_id: future.id,
      role: role(s),
      invite_expires_at: iso(future.startsAt),
      invited_by: future.promoter.adminId,
      valid_from: iso(future.startsAt - 6 * HOUR),
      valid_until: iso(future.endsAt + 2 * HOUR),
      status: 'ASSIGNED',
      accepted_at: iso(w.now - 2 * DAY),
      consent_version: '2026-11-01',
      promoter_id: future.promoter.id,
    })),
    ...['gate-new1@example.test', 'gate-new2@example.test'].map((email, i) => ({
      id: uid('staff-assignment', `invite-${i}`),
      account_id: null,
      event_id: future.id,
      role: 'gate_staff',
      invite_email: email,
      invite_expires_at: iso(future.startsAt - DAY),
      invited_by: future.promoter.adminId,
      valid_from: iso(future.startsAt - 6 * HOUR),
      valid_until: iso(future.endsAt + 2 * HOUR),
      status: 'INVITED',
      promoter_id: future.promoter.id,
    })),
  ];
  const sessions = STAFF.slice(0, 6).map((s) => ({
    id: uid('scanner-session', `${past.key}-${s.n}`),
    staff_assignment_id: assignmentId(past, s),
    scanner_device_id: uid('scanner', `scanner-${s.n}`),
    role: role(s),
    proxy: false,
    approved_at: iso(past.startsAt - 3 * HOUR),
    expires_at: iso(past.endsAt + 2 * HOUR),
    last_seen_at: iso(past.startsAt + 90 * 60_000),
    terminated_at: iso(past.endsAt + HOUR),
    staff_account_id: s.id,
    device_name: `별무리 검표기 ${s.n}`,
  }));

  return [
    // 병합된 계정은 대표 계정을 가리키므로 대표 계정 뒤에 넣는다(외래키는 없지만 읽기 쉽게)
    table('account', [...accounts, ...staffAccounts]),
    table('account_provider', providers, ['provider', 'provider_user_id']),
    table('identity_verification', verifications, 'account_id'),
    table('device', devices),
    table('consent', consents),
    table('account_merge', merges),
    table('admin_account', partnerAdmins),
    table('staff_assignment', assignments),
    table('scanner_session', sessions),
  ];
}
