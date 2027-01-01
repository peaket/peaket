// 파기 기록과 다시 지우기(ADR-0555, FR-044, V-T32, docs/security/data-classification.md '백업 보존 상한과 파기').
// - 서비스가 개인정보를 지울 때 erasureMessages가 만든 사건(audit.data-erased)을 지우기와 같은 트랜잭션의 Outbox에 적는다.
// - 백업을 되살리면 옛 개인정보가 다시 보인다. ops-svc의 작업이 그 기록을 읽어 reapplyErasure로 다시 지운다.
// - 다시 지울 수 있는 것은 아래 목록(ERASURE_TARGETS)뿐이다. 표·칸 이름은 이 파일의 글자이고, 기록에서 오는 값은 ID뿐이라 매개변수로만 들어간다.
// - 기록에는 이름·연락처 같은 원문을 넣지 않는다. ID도 꼴이 맞아야 받는다.
// 새 파기를 더하면 여기에 대상을 더하고, 지우는 자리에서 erasureMessages를 부르고, tools/ci/erasure-coverage.json에 적는다.
import { createHash } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import type { PoolClient } from 'pg';
import type { Clock } from './clock.js';
import type { Database, DbTransaction } from './database.js';
import { type OutboxMessage, outboxTrace, writeOutbox } from './outbox.js';
import { uuidv7 } from './uuid.js';

export const DATA_ERASED_TOPIC = 'audit.data-erased';
/** 기록 하나에 싣는 ID 수 [가정]. 사건 하나가 수십 KB를 넘지 않게 나눈다 */
export const ERASURE_REFS_PER_RECORD = 1_000;

export type ErasureBasis = 'WITHDRAWAL' | 'RETENTION_EXPIRED';
export type ErasureRefKind = 'ACCOUNT' | 'ROW' | 'PARTITION';
export type ErasureMethod = 'DELETE' | 'CLEAR' | 'DROP_PARTITION';

interface ErasureStep {
  table: string;
  method: ErasureMethod;
  /** $1은 ID 배열, $2는 지운 시각이다 */
  apply: string;
  /** 아직 지워지지 않은 행 수(n). 0이면 이 단계는 끝난 것이다 */
  pending: string;
}

export interface ErasureTarget {
  refKind: ErasureRefKind;
  /** ROW인데 기본 키가 UUID 하나가 아닐 때의 꼴 */
  refShape?: RegExp;
  steps: readonly ErasureStep[];
}

const del = (table: string, where: string): ErasureStep => ({
  table,
  method: 'DELETE',
  apply: `delete from ${table} where ${where}`,
  pending: `select count(*)::int as n from ${table} where ${where}`,
});
const clear = (table: string, set: string, where: string): ErasureStep => ({
  table,
  method: 'CLEAR',
  apply: `update ${table} set ${set} where ${where}`,
  pending: `select count(*)::int as n from ${table} where ${where}`,
});
const byId = (table: string, key = 'id') => del(table, `${key} = any($1::uuid[])`);
const byAccount = (table: string) => byId(table, 'account_id');

/** 기본(DEFAULT) 파티션이 있는 표를 회차를 만든 달로 나눈 파티션(이름 배열이 $1) 하나. 백업을 뜬 뒤에 만든 파티션이면 되살린 DB에는 그 달의 행이 기본 파티션에 있다 */
const eventMonth = (table: string): ErasureStep[] => {
  // 앞 48비트가 한국 시각 1일 0시의 유닉스 밀리초(ticket 0041의 함수와 같다)
  const bound = (month: string) => `(lpad(to_hex((extract(epoch from (${month}) at time zone 'Asia/Seoul') * 1000)::bigint), 12, '0') || repeat('0', 20))::uuid`;
  const month = "to_date(right(p.name, 6), 'YYYYMM')::timestamp";
  return [
    { table, method: 'DROP_PARTITION', apply: '', pending: 'select count(*)::int as n from unnest($1::text[]) as p(name) where to_regclass(p.name) is not null' },
    del(`${table}_default`, `exists (select 1 from unnest($1::text[]) as p(name) where event_id >= ${bound(month)} and event_id < ${bound(`${month} + interval '1 month'`)})`),
  ];
};

const UUID_TEXT = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const yearsAfter = (at: string, years: number) => `(${at} at time zone 'UTC' + interval '${years} years') at time zone 'UTC'`;

/** 주문의 5년을 세는 때: 만든 때와 마지막 상태 변화 가운데 늦은 때(취소·환불 기록도 5년을 채운다) */
const ORDER_KEEP_FROM = 'greatest(o.created_at, (select max(e.occurred_at) from order_event e where e.order_id = o.id))';
/** 굿즈 주문의 5년을 세는 때: 주문·배송·수령·반품·환급 가운데 가장 늦은 때 */
const MERCH_KEEP_FROM = `greatest(o.ordered_at,
  (select max(greatest(i.shipped_at, i.delivered_at, i.picked_up_at, i.return_resolved_at)) from merch_order_item i where i.order_id = o.id),
  (select max(r.updated_at) from merch_refund r where r.order_id = o.id))`;
const HAS_BUYER = '(buyer_name is not null or buyer_phone is not null)';
const HAS_RECIPIENT = '(recipient_name is not null or recipient_phone is not null or delivery_address is not null)';

/** 탈퇴 회원의 개인 칸을 보존 전용 표로 옮기고 원래 칸을 비운다(docs/data.md §6). 옮긴 행이 이미 있으면 처음 것을 둔다 */
const separate = (o: { table: string; to: string; columns: string; keep: string; set: string; has: string }): ErasureStep => ({
  table: o.table,
  method: 'CLEAR',
  apply: `with kept as (
            insert into ${o.to} (${o.columns}, moved_at, delete_at)
            select ${o.columns.replace(/^\w+/, 'o.id')}, $2::timestamptz, ${o.keep} from ${o.table} o where o.id = any($1::uuid[]) and ${o.has}
            on conflict do nothing)
          update ${o.table} set ${o.set} where id = any($1::uuid[]) and ${o.has}`,
  pending: `select count(*)::int as n from ${o.table} where id = any($1::uuid[]) and ${o.has}`,
});

/** 옮긴 문의에 남기는 글. 제목 5자·본문 10자 이상 제약을 지킨다(core 0114의 방아쇠와 같은 글) */
export const SEPARATED_INQUIRY_TITLE = '분리 보관한 문의';
const SEPARATED_INQUIRY_BODY = '분리 보관한 문의 내용입니다';

const NO_CASE_OF_CLUSTER = 'not exists (select 1 from fraud_case c where c.cluster_id = k.id)';
const EVENTS_WITH_CASE = 'select c.event_id from fraud_case c where c.event_id = any($1::uuid[])';

/** 첫 단계가 세 표를 모두 비우고 나머지 단계는 비울 것이 없다. 표마다 나눈 것은 기록과 남은 행 세기를 위해서다 */
const boxOfficeStaff = (table: string, has: string): ErasureStep => ({
  table,
  method: 'CLEAR',
  apply: 'select public.peaket_box_office_staff_clear((select array_agg(x) from unnest($1::uuid[]) as x))',
  pending: `select count(*)::int as n from ${table} where event_id = any($1::uuid[]) and ${has}`,
});

const SESSIONS_OF = '(select id from session where account_id = any($1::uuid[]))';

/** 서비스마다 다시 지울 수 있는 대상. 단계는 적힌 차례로 한 트랜잭션에서 돈다 */
export const ERASURE_TARGETS: Readonly<Record<string, Readonly<Record<string, ErasureTarget>>>> = {
  'identity-svc': {
    // DrizzleSessionStore eraseAccount와 세션 끝내기(endIn)가 지우는 것과 같다
    account: {
      refKind: 'ACCOUNT',
      steps: [
        byAccount('account_provider'),
        del('session_create_key', `session_id in ${SESSIONS_OF}`),
        del('refresh_token_hash', `session_id in ${SESSIONS_OF}`),
        clear(
          'session',
          "terminated_at = coalesce(terminated_at, $2::timestamptz), terminated_reason = coalesce(terminated_reason, 'DELETE'), device_label = null",
          'account_id = any($1::uuid[]) and (terminated_at is null or device_label is not null)',
        ),
        byAccount('device'),
        byAccount('account_contact_ref'),
        byAccount('consent'),
        del('account_merge', 'primary_account_id = any($1::uuid[]) or primary_account_id in (select id from account where merged_into_account_id = any($1::uuid[]))'),
        clear(
          'account',
          `status = 'DELETED', deleted_at = coalesce(deleted_at, $2::timestamptz), nickname = null, nickname_key = null, email = null, email_verified = false, phone = null,
           member_code = null, saved_booker_name = null, saved_booker_phone = null, closure_reason = null, closure_started_at = null, closure_next_check_at = null`,
          `id = any($1::uuid[]) and (status <> 'DELETED' or num_nonnulls(nickname, nickname_key, email, phone, member_code, saved_booker_name, saved_booker_phone) > 0)`,
        ),
      ],
    },
    // DrizzleVerificationStore eraseAccount와 같다. 1년이 지나지 않은 처리 기록은 지우기 전에 보존 전용 표로 옮긴다
    verification: {
      refKind: 'ACCOUNT',
      steps: [
        {
          table: 'identity_verification',
          method: 'DELETE',
          apply: `with gone as (delete from identity_verification where account_id = any($1::uuid[]) returning account_id, source_record, verified_at),
                  kept as (
                    insert into retention.verification_record (account_id, source_record, verified_at, moved_at, delete_at)
                    select account_id, source_record, verified_at, $2::timestamptz, (verified_at at time zone 'UTC' + interval '1 year') at time zone 'UTC' from gone
                    where (verified_at at time zone 'UTC' + interval '1 year') at time zone 'UTC' > $2::timestamptz
                    on conflict (account_id) do nothing)
                  select account_id from gone`,
          pending: 'select count(*)::int as n from identity_verification where account_id = any($1::uuid[])',
        },
        del('verification_attempt', "account_id = any($1::uuid[]) and status <> 'UNDER_14'"),
      ],
    },
    // 현장 스태프 배정과 그 배정의 스캐너 세션(회차 종료 뒤 1년, ADR-0051)
    'staff-assignment': { refKind: 'ROW', steps: [byId('scanner_session', 'staff_assignment_id'), byId('staff_assignment')] },
    // 부스 본인확인 대조(회차 종료 뒤 1년)
    'booth-reverification': { refKind: 'ROW', steps: [byId('booth_reverification')] },
    'verification-record': { refKind: 'ACCOUNT', steps: [byAccount('retention.verification_record')] },
  },
  'purchase-svc': {
    // 홀드 원장(판매 종료 뒤 90일). ID는 회차다. 보전 표시가 걸린 주문의 홀드는 남긴다
    'seat-hold': {
      refKind: 'ROW',
      steps: [del('seat_hold', 'event_id = any($1::uuid[]) and not exists (select 1 from purchase_order o join retention.order_hold h on h.order_id = o.id where o.hold_id = seat_hold.hold_id)')],
    },
    // 탈퇴 회원의 예매자 이름·연락처를 보존 전용 표로 옮긴다
    'order-buyer-separate': {
      refKind: 'ROW',
      steps: [separate({ table: 'purchase_order', to: 'retention.order_buyer', columns: 'order_id, buyer_name, buyer_phone', keep: yearsAfter(ORDER_KEEP_FROM, 5), set: 'buyer_name = null, buyer_phone = null', has: HAS_BUYER })],
    },
    // 5년이 지난 예매자 이름·연락처(남은 회원은 주문 행, 탈퇴 회원은 보존 전용 표)
    'order-buyer': {
      refKind: 'ROW',
      steps: [clear('purchase_order', 'buyer_name = null, buyer_phone = null', `id = any($1::uuid[]) and ${HAS_BUYER}`), byId('retention.order_buyer', 'order_id')],
    },
    // 매표소 기록 속 직원 계정 ID(회차 종료 뒤 1년, ADR-0719 결정 6). ID는 회차다. 정비 역할은 그 칸을 읽지 못해 좁은 함수(purchase 0073)가 기한·보전을 다시 보고 세 표를 한꺼번에 비운다
    'box-office-staff': {
      refKind: 'ROW',
      steps: [
        boxOfficeStaff('walkup_sale', 'seller_account_id is not null'),
        boxOfficeStaff('walkup_sale_event', "actor_account_id is not null and kind not in ('ENABLED', 'DISABLED')"),
        boxOfficeStaff('seat_reservation_event', "actor_account_id is not null and kind in ('PRINTED', 'REISSUED')"),
      ],
    },
  },
  'core-svc': {
    // DrizzleReviewStore purgeAccountRows와 같다. 사진 파일은 review-image-cleanup이 DELETED 행을 보고 지운다
    review: {
      refKind: 'ACCOUNT',
      steps: [
        clear(
          'review',
          `status = 'DELETED', body = '', rating = null, content_fingerprint = null, author_display = '', notice = null, notice_until = null,
           account_id = id, basis_order_id = id, deleted_at = coalesce(deleted_at, $2::timestamptz), updated_at = $2::timestamptz`,
          'account_id = any($1::uuid[])',
        ),
        clear('review_image', "status = 'DELETED', deleted_at = coalesce(deleted_at, $2::timestamptz)", "account_id = any($1::uuid[]) and status <> 'DELETED'"),
      ],
    },
    wish: { refKind: 'ACCOUNT', steps: [byAccount('wish')] },
    'push-subscription': { refKind: 'ACCOUNT', steps: [byAccount('push_subscription')] },
    'notification-subscription': { refKind: 'ACCOUNT', steps: [byAccount('notification_subscription')] },
    'notification-inbox': { refKind: 'ACCOUNT', steps: [byAccount('notification_inbox')] },
    'notification-inbox-expired': { refKind: 'ROW', steps: [byId('notification_inbox')] },
    'merch-recipient-separate': {
      refKind: 'ROW',
      steps: [
        separate({
          table: 'merch_order',
          to: 'retention.merch_order_recipient',
          columns: 'order_id, recipient_name, recipient_phone, delivery_address',
          keep: yearsAfter(MERCH_KEEP_FROM, 5),
          set: 'recipient_name = null, recipient_phone = null, delivery_address = null',
          has: HAS_RECIPIENT,
        }),
      ],
    },
    'merch-recipient': {
      refKind: 'ROW',
      steps: [
        clear('merch_order', 'recipient_name = null, recipient_phone = null, delivery_address = null', `id = any($1::uuid[]) and ${HAS_RECIPIENT}`),
        byId('retention.merch_order_recipient', 'order_id'),
      ],
    },
    // 정비 일 inquiry-retention이 지우는 것과 같다(ADR-0551). 기록이 문의를 가리키므로 기록부터 지운다
    inquiry: { refKind: 'ROW', steps: [byId('retention.inquiry_text', 'inquiry_id'), byId('inquiry_message', 'inquiry_id'), byId('inquiry')] },
    // 탈퇴 회원의 닫힌 문의: 제목과 팬이 쓴 글을 보존 전용 표로 옮기고 원래 자리에는 정해 둔 글만 둔다
    'inquiry-text-separate': {
      refKind: 'ROW',
      steps: [
        {
          table: 'inquiry',
          method: 'CLEAR',
          apply: `with kept as (
                    insert into retention.inquiry_text (inquiry_id, title, messages, moved_at, delete_at)
                    select q.id, q.title, coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'body', m.body) order by m.created_at, m.id) from inquiry_message m where m.inquiry_id = q.id and m.author_kind = 'FAN'), '[]'::jsonb),
                      $2::timestamptz, q.purge_at
                    from inquiry q where q.id = any($1::uuid[]) and q.status = 'CLOSED' and q.title <> '${SEPARATED_INQUIRY_TITLE}'
                    on conflict do nothing)
                  update inquiry set title = '${SEPARATED_INQUIRY_TITLE}' where id = any($1::uuid[]) and status = 'CLOSED' and title <> '${SEPARATED_INQUIRY_TITLE}'`,
          pending: `select count(*)::int as n from inquiry where id = any($1::uuid[]) and title <> '${SEPARATED_INQUIRY_TITLE}'`,
        },
        clear('inquiry_message', `body = '${SEPARATED_INQUIRY_BODY}'`, `inquiry_id = any($1::uuid[]) and author_kind = 'FAN' and body <> '${SEPARATED_INQUIRY_BODY}'`),
      ],
    },
    'appeal-body-separate': {
      refKind: 'ROW',
      steps: [separate({ table: 'appeal', to: 'retention.appeal_body', columns: 'appeal_id, body', keep: yearsAfter('o.decided_at', 3), set: "body = '', result_note = null", has: "decided_at is not null and body <> ''" })],
    },
    'appeal-body': { refKind: 'ROW', steps: [clear('appeal', "body = '', result_note = null", "id = any($1::uuid[]) and body <> ''"), byId('retention.appeal_body', 'appeal_id')] },
    // 기본 키가 (계정, 사건)이라 둘을 이어 한 값으로 적는다
    'fraud-appeal-notice': {
      refKind: 'ROW',
      refShape: new RegExp(`^${UUID_TEXT}:${UUID_TEXT}$`),
      steps: [del('fraud_appeal_notice', "(account_id::text || ':' || case_id::text) = any($1::text[])")],
    },
    'content-report': { refKind: 'ROW', steps: [byId('content_report')] },
    'takedown-action': { refKind: 'ROW', steps: [byId('takedown_action')] },
    // 공연 그림을 내린 기록과 열어 본 기록(ADR-0582 결정 7)
    'production-image-takedown': { refKind: 'ROW', steps: [byId('production_image_takedown')] },
    'production-image-view': { refKind: 'ROW', steps: [byId('production_image_view')] },
    'notification-delivery': {
      refKind: 'PARTITION',
      steps: [{ table: 'notification_delivery', method: 'DROP_PARTITION', apply: '', pending: 'select count(*)::int as n from unnest($1::text[]) as p(name) where to_regclass(p.name) is not null' }],
    },
  },
  'payment-svc': {
    // PAYMENT_RETENTION_SPEC의 자식 → 부모 차례와 같다
    payment: { refKind: 'ROW', steps: [byId('payment_event', 'payment_id'), byId('payment_confirm_job', 'payment_id'), byId('payment_cancel', 'payment_id'), byId('payment')] },
  },
  'ticket-svc': {
    // 탈퇴한 계정의 입장 기기 이름과 공개키(ADR-0493 보완)
    'admission-device': { refKind: 'ACCOUNT', steps: [byAccount('account_admission_device')] },
    'transfer-withdrawal-run': { refKind: 'ROW', steps: [byId('transfer_withdrawal_run')] },
    'transfer-notice': { refKind: 'ROW', steps: [byId('transfer_notice')] },
    // 입장 스캔 기록(ADR-0588): 파티션째 떼거나, 남길 회차가 섞인 파티션에서는 기한이 지난 회차의 행만 지운다. ID는 회차 ID다
    'scan-event': { refKind: 'PARTITION', steps: eventMonth('scan_event') },
    'scan-event-rows': { refKind: 'ROW', steps: [byId('scan_event', 'event_id')] },
    // 스캔 기록 속 스태프 계정 ID(회차 종료 뒤 1년, ADR-0051). ID는 회차다. 정비 역할은 그 칸을 읽지 못해 좁은 함수(ticket 0070)가 기한·보전을 다시 보고 비운다
    'scan-event-staff': {
      refKind: 'ROW',
      steps: [{ table: 'scan_event', method: 'CLEAR', apply: 'select public.peaket_scan_staff_clear((select array_agg(x) from unnest($1::uuid[]) as x))', pending: 'select count(*)::int as n from scan_event where event_id = any($1::uuid[]) and staff_account_id is not null' }],
    },
    // 종이 교환 기록 속 스태프 계정 ID(회차 종료 뒤 1년, ADR-0719 결정 10). 스캔 기록과 같은 방식이다(ticket 0073)
    'paper-exchange-staff': {
      refKind: 'ROW',
      steps: [{ table: 'paper_exchange_log', method: 'CLEAR', apply: 'select public.peaket_paper_exchange_staff_clear((select array_agg(x) from unnest($1::uuid[]) as x))', pending: 'select count(*)::int as n from paper_exchange_log where event_id = any($1::uuid[]) and staff_account_id is not null' }],
    },
    // 끝난 부정 예매 양도 잠금(공연일 + 30일, ADR-0173). ID는 사건과 회차를 이은 값이다. 계정 ID는 기록에 싣지 않는다
    'fraud-transfer-lock': {
      refKind: 'ROW',
      refShape: new RegExp(`^${UUID_TEXT}:${UUID_TEXT}$`),
      steps: [del('fraud_transfer_lock', "locked = false and (case_id::text || ':' || event_id::text) = any($1::text[])")],
    },
    // 스캐너에 내려보낸 변경분. 티켓 ID가 들어 있다
    'scanner-change': { refKind: 'PARTITION', steps: eventMonth('scanner_change') },
    'scanner-change-rows': { refKind: 'ROW', steps: [byId('scanner_change', 'event_id')] },
  },
  'ops-svc': {
    // 기관 제공 대장의 보존 끝 파기(ops 0086)와 같다. 보류한 줄은 지우지 않아 기록에도 없다
    'provision-ledger': { refKind: 'ROW', steps: [byId('provision_ledger')] },
    // 사건 이력은 지울 수 없게 막혀 있어 좁은 함수(ops 0091)만 부른다. 함수가 3년·증거 보전을 다시 보고, 이력·그래프 점·묶음 계정까지 함께 지운다
    'fraud-case': {
      refKind: 'ROW',
      steps: [{ table: 'fraud_case', method: 'DELETE', apply: 'select public.peaket_fraud_case_purge((select array_agg(x) from unnest($1::uuid[]) as x))', pending: 'select count(*)::int as n from fraud_case where id = any($1::uuid[])' }],
    },
    // ID는 회차다. 사건에 이어지지 않은 후보 묶음과, 사건이 없는 회차의 계산·고정 기록
    'fraud-event-record': {
      refKind: 'ROW',
      steps: [
        del('fraud_cluster_member', `cluster_id in (select k.id from fraud_cluster k where k.event_id = any($1::uuid[]) and ${NO_CASE_OF_CLUSTER})`),
        del('fraud_cluster', `id in (select k.id from fraud_cluster k where k.event_id = any($1::uuid[]) and ${NO_CASE_OF_CLUSTER})`),
        del('fraud_cluster_run', `event_id = any($1::uuid[]) and event_id not in (${EVENTS_WITH_CASE})`),
        del('fraud_snapshot', `event_id = any($1::uuid[]) and event_id not in (${EVENTS_WITH_CASE})`),
        del('fraud_step_baseline', 'event_id = any($1::uuid[])'),
        del('fraud_rule_trial_cluster', 'trial_id in (select t.id from fraud_rule_trial t where t.event_id = any($1::uuid[]))'),
      ],
    },
    // ID는 규칙 돌려 보기 시험이다. 시험의 수는 남기고 사람을 가리키는 걸린 목록만 지운다(ADR-0701)
    'fraud-rule-trial-list': { refKind: 'ROW', steps: [byId('fraud_rule_trial_cluster', 'trial_id')] },
    // 남은 제한이 없는 계정은 보낼 사본도 지운다
    'booking-restriction': {
      refKind: 'ROW',
      steps: [
        del('booking_restriction_dispatch', `account_id in (select r.account_id from booking_restriction r where r.id = any($1::uuid[])
          and not exists (select 1 from booking_restriction o where o.account_id = r.account_id and o.id <> all($1::uuid[])))`),
        byId('booking_restriction'),
      ],
    },
    // 기관에 낸 제출 파일(ops 0107). 파일 바이트는 저장소에서 지웠고 DB를 되살려도 돌아오지 않는다. 되살아난 것은 메타데이터 행뿐이다
    'submission-file': { refKind: 'ROW', steps: [byId('compliance_document')] },
    // 기관이 보낸 요청서·허가서 원본(ops 0109). 지운 것과 되살아나는 것은 제출 파일과 같다
    'agency-original': { refKind: 'ROW', steps: [byId('compliance_document')] },
    // 자료 요청에 적힌 대상자 값(ops 0109). 요청 행은 남는다
    'request-subject': { refKind: 'ROW', steps: [clear('data_request', "subjects = '[]'::jsonb, subjects_erased_at = $2::timestamptz", 'id = any($1::uuid[]) and subjects_erased_at is null')] },
    // 사건에 쓰이지 않은 외부 게시물 수집본(ADR-0627). 캡처 파일은 저장소에서 먼저 지웠고 되살아나는 것은 행뿐이다
    'external-post': { refKind: 'ROW', steps: [byId('external_post')] },
    // 끝난 보전 표시 기록(ops 0120)
    'retention-hold': { refKind: 'ROW', steps: [byId('retention_hold')] },
  },
};

/** 파기 기록 하나(asyncapi DataErased) */
export interface ErasureRecord {
  eventKey: string;
  service: string;
  target: string;
  basis: ErasureBasis;
  refKind: ErasureRefKind;
  refs: string[];
  tables: { table: string; method: ErasureMethod }[];
  erasedAt: string;
}

const UUID = new RegExp(`^${UUID_TEXT}$`);

export function erasureTarget(service: string, target: string): ErasureTarget {
  const targets = Object.hasOwn(ERASURE_TARGETS, service) ? ERASURE_TARGETS[service]! : {};
  if (!Object.hasOwn(targets, target)) throw new RangeError('다시 지울 수 있는 대상 목록에 없다');
  return targets[target]!;
}

/** 목록에 있는 대상이고 ID 꼴이 맞는지 본다. 오류 글에 ID를 넣지 않는다 */
export function checkErasure(r: Pick<ErasureRecord, 'service' | 'target' | 'refKind' | 'refs'>): ErasureTarget {
  const target = erasureTarget(r.service, r.target);
  if (r.refKind !== target.refKind) throw new RangeError(`${r.service} ${r.target}의 ID 종류가 다르다`);
  if (r.refs.length === 0 || r.refs.length > ERASURE_REFS_PER_RECORD) throw new RangeError(`기록 하나의 ID는 1~${ERASURE_REFS_PER_RECORD}개다`);
  const parents = target.steps.filter((s) => s.method === 'DROP_PARTITION').map((s) => s.table);
  const shape = target.refKind === 'PARTITION' ? (ref: string) => parents.some((p) => new RegExp(`^${p}_p[0-9]{6}$`).test(ref)) : (ref: string) => (target.refShape ?? UUID).test(ref);
  if (!r.refs.every(shape)) throw new RangeError(`${r.service} ${r.target}의 ID 꼴이 틀렸다`);
  return target;
}

export interface ErasureInput {
  service: string;
  target: string;
  basis: ErasureBasis;
  refs: readonly string[];
  erasedAt: number;
}

/** 같은 파기를 다시 적어도 같은 값이 되는 중복 제거 키(파티션처럼 지우기 전에 적는 파기에 쓴다) */
function stableKey(parts: readonly string[]): string {
  const h = createHash('sha256').update(parts.join('\0')).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** 파기 기록을 사건으로 만든다. ID가 많으면 나눈다 */
export function erasureRecords(clock: Clock, i: ErasureInput): ErasureRecord[] {
  const refs = [...new Set(i.refs.map((r) => r.toLowerCase()))];
  const out: ErasureRecord[] = [];
  for (let at = 0; at < refs.length; at += ERASURE_REFS_PER_RECORD) {
    const part = refs.slice(at, at + ERASURE_REFS_PER_RECORD);
    const { refKind, steps } = erasureTarget(i.service, i.target);
    const record: ErasureRecord = {
      eventKey: refKind === 'PARTITION' ? stableKey([i.service, i.target, ...part]) : uuidv7(clock),
      service: i.service,
      target: i.target,
      basis: i.basis,
      refKind,
      refs: part,
      tables: steps.map(({ table, method }) => ({ table, method })),
      erasedAt: new Date(i.erasedAt).toISOString(),
    };
    checkErasure(record);
    out.push(record);
  }
  return out;
}

const messageOf = (r: ErasureRecord): OutboxMessage => ({ topic: DATA_ERASED_TOPIC, key: `${r.service}:${r.target}`, payload: Buffer.from(JSON.stringify(r), 'utf8') });

/**
 * 기록을 적는 길. outbox는 Outbox에 넣을 수 있는 서비스 역할의 길이다.
 * function은 정비·파기 역할의 길이다: 그 역할은 Outbox에 넣지 못하고, 파기 기록만 받는 표 주인의 함수 public.peaket_erasure_record를 부른다.
 */
export type ErasureRoute = 'outbox' | 'function';

async function writeRecords(tx: DbTransaction, clock: Clock, records: readonly ErasureRecord[], route: ErasureRoute): Promise<void> {
  if (route === 'outbox') {
    await writeOutbox(tx, clock, records.map(messageOf));
    return;
  }
  const headers = JSON.stringify(outboxTrace());
  for (const r of records) await tx.execute(sql`select public.peaket_erasure_record(${uuidv7(clock)}::uuid, ${JSON.stringify(r)}::jsonb, ${headers}::jsonb)`);
}

/** 지우기와 같은 트랜잭션에서 파기 기록을 적는다. 지운 것이 없으면(refs가 비면) 적지 않는다 */
export async function recordErasure(tx: DbTransaction, clock: Clock, i: ErasureInput, route: ErasureRoute = 'outbox'): Promise<void> {
  await writeRecords(tx, clock, erasureRecords(clock, i), route);
}

/** 목록의 문장($1 ID 배열, $2 지운 시각)을 drizzle 문장으로 바꾼다. 문장의 글자는 이 파일의 상수뿐이고 값은 매개변수로 묶인다 */
const bound = (text: string, refs: readonly string[], erasedAt: string): SQL =>
  sql.join(text.split(/(\$[12])/).map((part) => (part === '$1' ? sql`${`{${refs.join(',')}}`}` : part === '$2' ? sql`${erasedAt}` : sql.raw(part))));

/**
 * 목록의 문장으로 지우고 같은 트랜잭션에서 기록한다. 지운 행(고친 행) 수를 돌려준다.
 * 처음 지울 때와 되살린 뒤 다시 지울 때가 같은 문장을 쓰므로 둘이 어긋나지 않는다. 새 파기는 이 함수를 쓴다.
 */
export async function eraseAndRecord(tx: DbTransaction, clock: Clock, i: ErasureInput, route: ErasureRoute = 'outbox'): Promise<number> {
  const records = erasureRecords(clock, i);
  let changed = 0;
  for (const r of records) {
    for (const s of checkErasure(r).steps) {
      if (s.method === 'DROP_PARTITION') throw new RangeError('파티션째 지우기는 트랜잭션 안에서 하지 않는다');
      changed += (await tx.execute(bound(s.apply, r.refs, r.erasedAt))).rowCount ?? 0;
    }
  }
  await writeRecords(tx, clock, records, route);
  return changed;
}

const params = (text: string, refs: readonly string[], erasedAt: string): unknown[] => (text.includes('$2') ? [refs, erasedAt] : [refs]);

/** 기록대로라면 없어야 하는데 남아 있는 행(또는 파티션) 수. 아무것도 바꾸지 않는다 */
export async function countUnerased(database: Database, r: ErasureRecord): Promise<number> {
  const target = checkErasure(r);
  let n = 0;
  for (const s of target.steps) {
    const { rows } = await database.pool.query<{ n: number }>(s.pending, [r.refs]);
    n += Number(rows[0]?.n);
  }
  if (!Number.isSafeInteger(n)) throw new Error('남은 행 수를 읽지 못했다');
  return n;
}

/** 파티션 하나를 떼고 지운다. 이미 없으면 아무것도 바꾸지 않고 false. 이름은 checkErasure가 '부모_pYYYYMM' 꼴만 통과시킨다 */
async function dropErasedPartition(client: PoolClient, table: string, name: string): Promise<boolean> {
  const { rows } = await client.query<{ attached: boolean; parent: boolean }>(
    `select c.relispartition as attached, exists (select 1 from pg_inherits i where i.inhrelid = c.oid and i.inhparent = $2::regclass) as parent
           from pg_class c where c.oid = to_regclass($1) and c.relkind = 'r'`,
    [name, table],
  );
  const found = rows[0];
  if (!found) return false;
  if (found.attached && !found.parent) throw new Error(`${name}은 ${table}의 파티션이 아니다`);
  if (found.attached) await client.query(`alter table ${table} detach partition ${name}`);
  await client.query(`drop table ${name}`);
  return true;
}

/**
 * 기록 하나를 다시 적용하고 바꾼 행(또는 파티션) 수를 돌려준다. 이미 지워졌으면 0이다(여러 번 돌려도 같다).
 * 한 기록이 한 트랜잭션이라 중간에 실패하면 그 기록은 통째로 되돌아간다.
 */
export async function reapplyErasure(database: Database, r: ErasureRecord): Promise<number> {
  const target = checkErasure(r);
  const client = await database.pool.connect();
  let changed = 0;
  try {
    await client.query('begin');
    for (const s of target.steps) {
      if (s.method !== 'DROP_PARTITION') {
        changed += (await client.query(s.apply, params(s.apply, r.refs, r.erasedAt))).rowCount ?? 0;
        continue;
      }
      for (const name of r.refs) {
        if (await dropErasedPartition(client, s.table, name)) changed += 1;
      }
    }
    await client.query('commit');
    return changed;
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** 붙은 DB가 그 서비스의 것인지 표 이름으로 본다. 없는 표를 돌려준다 */
export async function missingErasureTables(database: Database, service: string): Promise<string[]> {
  const targets = Object.hasOwn(ERASURE_TARGETS, service) ? Object.values(ERASURE_TARGETS[service]!) : [];
  if (targets.length === 0) throw new RangeError('다시 지울 수 있는 서비스가 아니다');
  const tables = [...new Set(targets.flatMap((t) => t.steps.map((s) => s.table)))];
  const { rows } = await database.pool.query<{ name: string }>('select t.name from unnest($1::text[]) as t(name) where to_regclass(t.name) is null', [tables]);
  return rows.map((r) => r.name);
}
