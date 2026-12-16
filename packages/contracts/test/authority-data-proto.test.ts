// 수사기관 자료 추출 원천 계약(proto 넷)의 이름·번호·형 시험(묶음 F-03-8-canon, 계획 docs/review/plans/F-03-8-canon.md §4.1·§5 ①②③).
// 기대 값은 계획 §4.1 '공개 이름' 표(감독 결정 C-1~C-6 반영)에서 옮겼다. 원천 .proto를 protoDescriptors()로 읽고(생성물을 import하지 않는다 —
// 기준 트리에서 없는 내보내기를 import하면 파일 전체가 깨진다), protobufjs로 이름을 모두 풀어 형의 전체 이름으로 견준다.
// 고정 대기·가짜 부품이 없는 정적 시험이다.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import protobuf from 'protobufjs';
import { expect, test } from 'vitest';
import { protoDescriptors } from '../scripts/proto-descriptors.mjs';

type Owner = 'identity' | 'purchase' | 'payment' | 'core';
const OWNERS: readonly Owner[] = ['identity', 'purchase', 'payment', 'core'];
const REL = (o: Owner) => `peaket/${o}/v1/authority_data.proto`;
const EXPORT_NAME: Record<Owner, string> = {
  identity: 'identityV1Authoritydata',
  purchase: 'purchaseV1Authoritydata',
  payment: 'paymentV1Authoritydata',
  core: 'coreV1Authoritydata',
};
const GEN_INDEX = fileURLToPath(new URL('../src/gen/proto/index.ts', import.meta.url));

const TS = 'google.protobuf.Timestamp';
const MONEY = 'peaket.common.v1.Money';

/** [필드 이름, 번호, 형(스칼라 이름이나 전체 이름), repeated] */
type FieldSpec = readonly [name: string, id: number, type: string, repeated: boolean];

/** 계획 §4.1 '메서드' 표(이 차례) */
const METHODS: Record<Owner, string[]> = {
  identity: ['ResolveAuthoritySubjects', 'CountAuthorityRows', 'ExtractAuthorityRows'],
  purchase: ['ResolveAuthoritySubjects', 'CountAuthorityRows', 'ExtractAuthorityRows'],
  payment: ['CountAuthorityRows', 'ExtractAuthorityRows'],
  core: ['CountAuthorityRows', 'ExtractAuthorityRows'],
};

/** 계획 §4.1 'enum' 표: AuthorityDataItem은 그 파일이 맡는 값만(번호는 ops-svc 항목 차례), ACCESS_LOGS(3)는 어디에도 없다 */
const DATA_ITEMS: Record<Owner, Record<string, number>> = {
  identity: { AUTHORITY_DATA_ITEM_UNSPECIFIED: 0, AUTHORITY_DATA_ITEM_SUBSCRIBER_INFO: 5 },
  purchase: { AUTHORITY_DATA_ITEM_UNSPECIFIED: 0, AUTHORITY_DATA_ITEM_BOOKINGS: 1, AUTHORITY_DATA_ITEM_BUYER_INFO: 2 },
  payment: { AUTHORITY_DATA_ITEM_UNSPECIFIED: 0, AUTHORITY_DATA_ITEM_BUYER_INFO: 2 },
  core: { AUTHORITY_DATA_ITEM_UNSPECIFIED: 0, AUTHORITY_DATA_ITEM_POSTS: 4 },
};
const SUBJECT_KINDS = {
  AUTHORITY_SUBJECT_KIND_UNSPECIFIED: 0,
  AUTHORITY_SUBJECT_KIND_ACCOUNT_ID: 1,
  AUTHORITY_SUBJECT_KIND_ORDER_NUMBER: 2,
  AUTHORITY_SUBJECT_KIND_PHONE: 3,
  AUTHORITY_SUBJECT_KIND_EMAIL: 4,
};

/** AuthorityRow의 oneof row 칸(칸 번호 = 항목 번호) */
const ROW_ONEOF: Record<Owner, FieldSpec[]> = {
  identity: [['subscriber_info', 5, 'SubscriberInfoRow', false]],
  purchase: [
    ['booking', 1, 'BookingRow', false],
    ['buyer', 2, 'BuyerRow', false],
  ],
  payment: [['payment_meta', 2, 'PaymentMetaRow', false]],
  core: [['post', 4, 'PostRow', false]],
};

/** 행 메시지(계획 §4.1 '메시지' 표). 형 이름이 같은 패키지 것이면 짧은 이름으로 적고 아래 full()이 패키지를 붙인다 */
const ROW_MESSAGES: Record<Owner, Record<string, FieldSpec[]>> = {
  identity: {
    SubscriberInfoRow: [
      ['account_id', 1, 'string', false],
      ['phone', 2, 'string', false],
      ['email', 3, 'string', false],
      ['joined_at', 4, TS, false],
      ['saved_booker_name', 5, 'string', false],
    ],
  },
  purchase: {
    BookingRow: [
      ['account_id', 1, 'string', false],
      ['order_id', 2, 'string', false],
      ['booking_no', 3, 'string', false],
      ['event_id', 4, 'string', false],
      ['status', 5, 'string', false],
      ['amount', 6, MONEY, false],
      ['ordered_at', 7, TS, false],
    ],
    BuyerRow: [
      ['account_id', 1, 'string', false],
      ['order_id', 2, 'string', false],
      ['booking_no', 3, 'string', false],
      ['buyer_name', 4, 'string', false],
      ['buyer_phone', 5, 'string', false],
      ['retained', 6, 'bool', false],
    ],
  },
  payment: {
    PaymentMetaRow: [
      ['order_id', 1, 'string', false],
      ['method', 2, 'string', false],
      ['amount', 3, MONEY, false],
      ['status', 4, 'string', false],
      ['approved_at', 5, TS, false],
    ],
  },
  core: {
    PostRow: [
      ['account_id', 1, 'string', false],
      ['review_id', 2, 'string', false],
      ['event_id', 3, 'string', false],
      ['body', 4, 'string', false],
      ['status', 5, 'string', false],
      ['created_at', 6, TS, false],
    ],
  },
};

/** 그 파일의 메시지 전부(이름 → 필드). payment만 요청의 2번이 order_ids다(감독에게 6) */
function expectedMessages(o: Owner): Record<string, FieldSpec[]> {
  const ids: FieldSpec = o === 'payment' ? ['order_ids', 2, 'string', true] : ['account_ids', 2, 'string', true];
  const count: FieldSpec[] = [
    ['data_request_id', 1, 'string', false],
    ids,
    ['item', 3, 'AuthorityDataItem', false],
    ['period_from', 4, TS, false],
    ['period_to', 5, TS, false],
  ];
  const resolve: Record<string, FieldSpec[]> =
    o === 'identity' || o === 'purchase'
      ? {
          ResolveAuthoritySubjectsRequest: [
            ['data_request_id', 1, 'string', false],
            ['subjects', 2, 'AuthoritySubject', true],
          ],
          AuthoritySubject: [
            ['kind', 1, 'AuthoritySubjectKind', false],
            ['value', 2, 'string', false],
          ],
          ResolveAuthoritySubjectsResponse: [['subjects', 1, 'ResolvedAuthoritySubject', true]],
          ResolvedAuthoritySubject: [
            ['subject_index', 1, 'int32', false],
            ['account_ids', 2, 'string', true],
          ],
        }
      : {};
  return {
    ...resolve,
    CountAuthorityRowsRequest: count,
    CountAuthorityRowsResponse: [['row_count', 1, 'int64', false]],
    ExtractAuthorityRowsRequest: [...count, ['cursor', 6, 'string', false]],
    ExtractAuthorityRowsResponse: [
      ['rows', 1, 'AuthorityRow', true],
      ['next_cursor', 2, 'string', false],
    ],
    AuthorityRow: ROW_ONEOF[o],
    ...ROW_MESSAGES[o],
  };
}
const expectedEnums = (o: Owner): Record<string, Record<string, number>> =>
  o === 'identity' || o === 'purchase' ? { AuthorityDataItem: DATA_ITEMS[o], AuthoritySubjectKind: SUBJECT_KINDS } : { AuthorityDataItem: DATA_ITEMS[o] };

const SCALARS = new Set(['string', 'bool', 'int32', 'int64', 'uint32', 'uint64', 'sint32', 'sint64', 'fixed32', 'fixed64', 'sfixed32', 'sfixed64', 'double', 'float', 'bytes']);
const pkg = (o: Owner) => `peaket.${o}.v1`;
const full = (o: Owner, t: string) => (SCALARS.has(t) || t.includes('.') ? t : `${pkg(o)}.${t}`);
const noDot = (n: string) => n.replace(/^\./, '');

/** 원천 proto 하나를 설명자로 읽어 이름을 모두 푼 Root(없으면 실패) */
function loadRoot(o: Owner): protobuf.Root {
  const d = protoDescriptors().find((x) => x.rel === REL(o));
  expect(d, `${REL(o)}가 설명자 목록에 없다`).not.toBeUndefined();
  const root = protobuf.Root.fromJSON(d!.json as protobuf.INamespace);
  root.resolveAll();
  return root;
}
/** 필드를 [이름, 번호, 형 전체 이름, repeated]로(번호 차례) */
const fieldSpecs = (t: protobuf.Type): FieldSpec[] =>
  t.fieldsArray
    .map((f): FieldSpec => [f.name, f.id, f.resolvedType ? noDot(f.resolvedType.fullName) : f.type, f.repeated])
    .sort((a, b) => a[1] - b[1]);
/** 패키지 안의 모든 메시지(안에 둔 것까지) */
function allTypes(ns: protobuf.NamespaceBase): protobuf.Type[] {
  const out: protobuf.Type[] = [];
  for (const n of ns.nestedArray) {
    if (n instanceof protobuf.Type) out.push(n);
    if (n instanceof protobuf.Namespace || n instanceof protobuf.Type) out.push(...allTypes(n));
  }
  return out;
}

test('F-03-8-canon ① proto 넷이 설명자가 되고 이름이 규칙대로다', () => {
  const all = protoDescriptors();
  const byRel = new Map(all.map((d) => [d.rel, d.name]));
  for (const o of OWNERS) expect(byRel.get(REL(o)), `${REL(o)}의 내보내는 이름`).toBe(EXPORT_NAME[o]);
  // 생성물 모음 파일이 넷을 내보낸다(파일 글로 본다. 생성기 파일 이름 꼴: 경로의 /를 -로)
  const index = readFileSync(GEN_INDEX, 'utf8');
  for (const o of OWNERS) {
    expect(index, `index.ts가 ${EXPORT_NAME[o]}를 내보내지 않는다`).toContain(`export { ${EXPORT_NAME[o]} } from './peaket-${o}-v1-authority_data.js';`);
  }
});

test('F-03-8-canon ② 서비스·메서드·요청 응답 형과 enum 번호가 계약 표와 같다', () => {
  for (const o of OWNERS) {
    const root = loadRoot(o);
    const ns = root.lookup(pkg(o));
    expect(ns, `${pkg(o)} 패키지`).toBeInstanceOf(protobuf.Namespace);
    const pkgNs = ns as protobuf.Namespace;

    // 패키지 맨 위 이름: 서비스 하나와 계획 표의 메시지·enum만
    const want = [...Object.keys(expectedMessages(o)), ...Object.keys(expectedEnums(o)), 'AuthorityDataService'].sort();
    expect(
      pkgNs.nestedArray.map((n) => n.name).sort(),
      `${REL(o)} 맨 위 이름`,
    ).toEqual(want);

    // 서비스: 이름 끝 Service(STANDARD), 메서드 차례, <메서드>Request·<메서드>Response, 흐름 없음
    const svc = root.lookupService(`${pkg(o)}.AuthorityDataService`);
    expect(svc.name.endsWith('Service')).toBe(true);
    expect(Object.keys(svc.methods), `${o} 메서드 차례`).toEqual(METHODS[o]);
    for (const m of METHODS[o]) {
      const md = svc.methods[m]!;
      expect({ req: md.requestType, res: md.responseType, rs: !!md.requestStream, ss: !!md.responseStream }, `${o} ${m}`).toEqual({
        req: `${m}Request`,
        res: `${m}Response`,
        rs: false,
        ss: false,
      });
      expect(noDot(md.resolvedRequestType!.fullName)).toBe(`${pkg(o)}.${m}Request`);
      expect(noDot(md.resolvedResponseType!.fullName)).toBe(`${pkg(o)}.${m}Response`);
    }

    // 메시지: 필드 이름·번호·형·repeated가 표와 정확히 같다(더한 칸도 없다)
    for (const [name, fields] of Object.entries(expectedMessages(o))) {
      const t = root.lookupType(`${pkg(o)}.${name}`);
      const wantFields = fields.map(([n, id, ty, rep]): FieldSpec => [n, id, full(o, ty), rep]).sort((a, b) => a[1] - b[1]);
      expect(fieldSpecs(t), `${o} ${name}`).toEqual(wantFields);
    }

    // AuthorityRow는 oneof row 하나이고 칸 번호가 항목 번호와 같다
    const row = root.lookupType(`${pkg(o)}.AuthorityRow`);
    expect(Object.keys(row.oneofs ?? {}), `${o} AuthorityRow oneof`).toEqual(['row']);
    expect(row.oneofs!.row!.oneof, `${o} AuthorityRow.row 칸`).toEqual(ROW_ONEOF[o].map(([n]) => n));
    const items = DATA_ITEMS[o];
    for (const [n, id] of ROW_ONEOF[o]) {
      const itemName = Object.entries(items).find(([, v]) => v === id)?.[0];
      expect(itemName, `${o} AuthorityRow.${n}(${id})에 맞는 항목 값`).toMatch(/^AUTHORITY_DATA_ITEM_(?!UNSPECIFIED)/);
    }

    // payment는 주문 ID로 묻는다(계정 ID 칸이 없다, 감독에게 6)
    for (const req of ['CountAuthorityRowsRequest', 'ExtractAuthorityRowsRequest']) {
      const names = root.lookupType(`${pkg(o)}.${req}`).fieldsArray.map((f) => f.name);
      if (o === 'payment') expect(names, `payment ${req}`).toEqual(expect.arrayContaining(['order_ids']));
      expect(names.includes('account_ids'), `${o} ${req}의 account_ids`).toBe(o !== 'payment');
      expect(names.includes('order_ids'), `${o} ${req}의 order_ids`).toBe(o === 'payment');
    }

    // enum: 값·번호가 표와 같고, 0번은 <ENUM>_UNSPECIFIED, 모든 값이 <ENUM>_ 앞머리(STANDARD)
    for (const [name, values] of Object.entries(expectedEnums(o))) {
      const e = root.lookupEnum(`${pkg(o)}.${name}`);
      expect(e.values, `${o} ${name}`).toEqual(values);
      const prefix = name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toUpperCase();
      expect(e.valuesById[0], `${o} ${name} 0번`).toBe(`${prefix}_UNSPECIFIED`);
      for (const v of Object.keys(e.values)) expect(v.startsWith(`${prefix}_`), `${o} ${name}.${v} 앞머리`).toBe(true);
    }
    // 접속기록(3)은 ops-svc가 접속기록 DB에서 직접 읽으므로 어느 파일에도 없다
    expect(Object.values(root.lookupEnum(`${pkg(o)}.AuthorityDataItem`).values)).not.toContain(3);
  }
});

/** 영장 없이 내지 않는 칸·결제 비밀 칸(계획 §4.1 '금지 칸', §5 ③). 이름을 _로 나눈 마디와 견준다 */
const FORBIDDEN_SEGMENTS = ['card', 'bin', 'token', 'secret', 'password', 'ci', 'resident', 'risk', 'score', 'bot', 'label', 'ja4', 'tls', 'graph', 'investigator', 'opinion'];
/** 둘 이상의 마디로 된 금지 꼴(이어진 마디) */
const FORBIDDEN_RUNS = [['virtual', 'account'], ['pg', 'payment'], ['payment', 'key']];
/**
 * 필드 이름에서 금지된 마디를 찾는다. 이름을 _로 나눠 마디 단위로 견주므로 'account_ids'의 일부가 'ci'에 걸리지 않는다.
 * 이어진 금지 꼴(virtual_account 등)은 붙어 있는 마디들을 차례로 견준다.
 */
function forbiddenHit(name: string): string | undefined {
  const seg = name.toLowerCase().split('_');
  const one = seg.find((s) => FORBIDDEN_SEGMENTS.includes(s));
  if (one) return one;
  const run = FORBIDDEN_RUNS.find((r) => seg.some((_, i) => r.every((x, j) => seg[i + j] === x)));
  return run?.join('_');
}

test('F-03-8-canon ③ 넷의 어느 메시지에도 영장 없이 내지 않는 칸·결제 비밀 칸이 없다', () => {
  // 금지 꼴 견주기 자체가 마디 단위로 도는지(account_ids의 ids가 ci에 걸리지 않고, card_bin·virtual_account_no·pg_payment_key는 걸린다)
  expect(['account_ids', 'order_ids', 'subject_index', 'booking_no'].map(forbiddenHit)).toEqual([undefined, undefined, undefined, undefined]);
  expect(['card_bin', 'virtual_account_no', 'pg_payment_key', 'ci_hmac', 'risk_score', 'ja4'].map(forbiddenHit)).toEqual(['card', 'virtual_account', 'pg_payment', 'ci', 'risk', 'ja4']);

  const read: string[] = [];
  const hits: string[] = [];
  for (const o of OWNERS) {
    const root = loadRoot(o);
    for (const t of allTypes(root.lookup(pkg(o)) as protobuf.Namespace)) {
      for (const f of t.fieldsArray) {
        read.push(f.name);
        const h = forbiddenHit(f.name);
        if (h) hits.push(`${o} ${t.name}.${f.name}(${h})`);
      }
    }
  }
  // 빈 읽기로 통과하지 않게: 표의 칸이 실제로 읽혔다
  expect(read.length).toBeGreaterThan(0);
  expect(read).toEqual(expect.arrayContaining(['buyer_phone', 'saved_booker_name', 'approved_at', 'body', 'retained', 'joined_at']));
  expect(hits).toEqual([]);
});
