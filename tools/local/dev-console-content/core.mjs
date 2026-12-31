// core DB: 파트너사·계약·판매자 정보 변경, 아티스트·공연·공연장 배치·회차, 검색, 문의, 후기·신고, 명단 내려받기 기록, 알림 배달, 굿즈 반품.
// 배경 작업: 판정이 끝난 판매자 정보 변경은 감사 전송을 마친 것으로 둔다(audit_sent_at). 알림 작업(notification_job)·이미지 작업·outbox에는 쓰지 않는다.
// 답변한 문의는 14일 뒤 저절로 닫힌다(제품의 원래 동작이다).
import { DAY, HOUR, MIN, array, between, iso, json, kstDate, literal, sha256Hex, table, uid } from './lib.mjs';

const SECTIONS = [
  { key: 'A', name: 'A구역', gate: '동문', x: 75 },
  { key: 'B', name: 'B구역', gate: '서문', x: 725 },
];
const ROWS = 6;
const PER_ROW = 10;

function partnerTables(w) {
  const promoters = w.promoters.map((p) => ({
    id: p.id,
    legal_name: p.name,
    representative: p.rep,
    address: p.city,
    phone: p.n === 8 ? null : `02-0000-10${String(p.n).padStart(2, '0')}`,
    email: `${p.key}@example.test`,
    business_reg_no: p.n === 7 || p.n === 8 ? null : `000-00-${String(10000 + p.n).slice(-5)}`,
    mail_order_report_no: p.exempt || p.n === 8 ? null : `제2026-예시구-${String(100 + p.n).padStart(4, '0')}호`,
    verified_at: p.verified ? iso(w.now - (85 - p.n * 5) * DAY) : null,
    exemption_basis: p.exempt ?? null,
    commission_rate_bp: p.rate,
  }));
  const contracts = w.promoters.flatMap((p) => {
    const since = w.now - (90 - p.n * 5) * DAY;
    const changed = p.n <= 3 ? w.now - (30 - p.n * 4) * DAY : null;
    const row = (n, rate, from, to) => ({
      id: uid('contract', `${p.key}-${n}`),
      promoter_id: p.id,
      commission_rate_bp: rate,
      guarantee_rate_bp: p.guarantee,
      guarantee_kind: p.n % 3 === 0 ? 'PERFORMANCE_BOND' : 'DEPOSIT',
      valid_during: `["${iso(from)}",${to === null ? '' : `"${iso(to)}"`})`,
      approval_id: n === 2 ? uid('approval', `contract-done-${p.key}`) : null,
      created_at: iso(from),
      created_by: w.staff.sujin,
    });
    return changed === null ? [row(1, p.rate, since, null)] : [row(1, p.rate + 200, since, changed), row(2, p.rate, changed, null)];
  });
  const change = (key, promoter, items, status, hours, extra = {}) => ({
    id: uid('seller-change', key),
    promoter_id: w.promoterOf.get(promoter).id,
    changes: json({ items: items.map(([field, newValue]) => ({ field, newValue })), evidenceRef: `더미 근거 서류: ${extra.evidence ?? '사업자등록증 사본(2026년 발급)'}` }),
    status,
    requested_at: iso(w.now - hours * HOUR),
    decided_at: status === 'IN_REVIEW' ? null : iso(w.now - (hours - 20) * HOUR),
    decided_by: status === 'IN_REVIEW' ? null : w.staff.minho,
    decision_reason: extra.reason ?? null,
    decision_reason_category: extra.category ?? null,
    audit_sent_at: status === 'IN_REVIEW' ? null : iso(w.now - (hours - 20) * HOUR + 1000),
  });
  const changes = [
    change('1', 'saebyeok', [['businessRegNo', '000-00-20006'], ['representative', '차은별']], 'IN_REVIEW', 5),
    change('2', 'motungi', [['address', '서울특별시 예시구 모퉁이길 1'], ['businessRegNo', '000-00-20007']], 'IN_REVIEW', 29),
    change('3', 'hanbit', [['phone', '02-0000-2022']], 'APPLIED', 140, { reason: '대표 번호가 바뀐 사실을 통화로 확인했습니다' }),
    change('4', 'dalbit', [['businessRegNo', '000-00-20008']], 'REJECTED', 200, { reason: '제출한 서류의 상호가 등록된 상호와 다릅니다', category: 'EVIDENCE_MISMATCH' }),
  ];
  return [table('promoter', promoters), table('promoter_contract', contracts), table('seller_profile_change', changes)];
}

function catalogTables(w, refs) {
  const placeId = (name) => {
    const id = refs.places.get(name);
    if (!id) throw new Error(`공연장 ${name}이 없다. 로컬 서버를 한 번 띄워 기본 공연 데이터를 먼저 만든다`);
    return id;
  };
  const venueOf = (e) => refs.layoutVenueId(e.productionId);
  const reviewed = (e) => e.review === 'APPROVED' || e.review === 'SUSPENDED';
  const productions = w.events.map((e) => ({
    id: e.productionId,
    promoter_id: e.promoter.id,
    place_id: e.place ? placeId(e.place) : null,
    requested_place: e.requestedPlace ? json(e.requestedPlace) : null,
    title: e.title,
    genre: e.genre,
    age_rating: e.key === 'rejected-1' ? null : e.genre === '뮤지컬' && e.key === 'dodam-kids' ? '전체 관람가' : '만 7세 이상',
    running_minutes: e.minutes,
    description: `${e.title}의 소개 글입니다. ${e.promoter.name}가 준비한 ${e.genre} 무대이며, 관제 콘솔을 살펴보려고 넣은 더미 공연입니다.`,
    sale_review: e.review,
    sale_submitted_at: e.review === 'DRAFT' ? null : iso(e.submittedHours ? w.now - e.submittedHours * HOUR : e.openAt - 6 * DAY),
    sale_approved_at: reviewed(e) ? iso(e.openAt - 4 * DAY) : null,
    rejection_reason: e.rejection ?? null,
    created_at: iso(Math.min(w.now - 5 * DAY, e.openAt - 12 * DAY)),
    kopis_fields: json({ producer: e.promoter.name, notice: '공연 시작 뒤에는 정해진 시간에만 들어갈 수 있습니다.' }),
    sale_policy: json([]),
    accessible_seating_check: json(e.key === 'rejected-2' ? { confirmed: false, totalSeats: 120, requiredSeats: 4, wheelchairSeats: 1, locationCheckSeats: 0, onlineWheelchairSeats: 1 } : { confirmed: true, totalSeats: 120, requiredSeats: 4, wheelchairSeats: 4, locationCheckSeats: 0, onlineWheelchairSeats: 4 }),
    suspended_at: e.suspension ? iso(w.now - 30 * HOUR) : null,
    suspension_reason_code: e.suspension?.code ?? null,
    suspension_reason: e.suspension?.reason ?? null,
    suspension_open_event_ids: e.suspension ? json([e.id]) : null,
    youth_harmless_declared_at: iso(w.now - 6 * DAY),
  }));
  const venues = w.events.map((e) => ({ id: venueOf(e), kind: 'LAYOUT', promoter_id: e.promoter.id, name: `${e.place ?? e.requestedPlace.name} 배치`, canvas_width: 1400, canvas_height: 900, stage_shapes: json([]), layout_version: 1, version_seq: 1, published_version: 1, published: false }));
  const sections = w.events.flatMap((e) =>
    SECTIONS.map((s, i) => ({
      venue_id: venueOf(e),
      section_key: s.key,
      promoter_id: e.promoter.id,
      sort_order: i,
      seat_index_from: i * ROWS * PER_ROW,
      seat_index_to: (i + 1) * ROWS * PER_ROW - 1,
      name: s.name,
      level: '1',
      shape: json([[s.x, 95], [s.x + 600, 95], [s.x + 600, 700], [s.x, 700]]),
      label_x: s.x + 25,
      label_y: 80,
      default_tier: 'R',
      gate_zone: s.gate,
    })),
  );
  // 매진 공연은 팔린 자리만 판매 대상으로 둔다. 나머지를 열어 두면 대시보드가 '매진인데 남은 좌석 94'를 보인다
  const soldSeats = new Set(w.orders.filter((o) => o.sold).flatMap((o) => o.items.map((x) => x.seatId)));
  const seats = w.events.flatMap((e) =>
    SECTIONS.flatMap((s, si) =>
      Array.from({ length: ROWS * PER_ROW }, (_, i) => {
        const row = Math.floor(i / PER_ROW) + 1;
        const no = (i % PER_ROW) + 1;
        return {
          venue_id: venueOf(e),
          seat_key: uid('seat', `${e.key}-${s.key}-${row}-${no}`),
          section_key: s.key,
          promoter_id: e.promoter.id,
          seat_index: si * ROWS * PER_ROW + i,
          row_label: String(row),
          number: no,
          tier_id: s.key === 'A' && row === 1 ? 'VIP' : 'R',
          unavailable: e.sale === 'SOLD_OUT' && !soldSeats.has(uid('seat', `${e.key}-${s.key}-${row}-${no}`)),
          wheelchair: row === ROWS && no <= (e.key === 'rejected-2' ? (s.key === 'A' ? 1 : 0) : 2),
          gate_zone: s.gate,
          x: s.x + 40 + no * 50,
          y: 100 + row * 80,
        };
      }),
    ),
  );
  const tiers = w.events.flatMap((e) =>
    [['VIP', 'VIP석', e.price + 22000], ['R', 'R석', e.price]].map(([tier, name, price], i) => ({ venue_id: venueOf(e), tier_id: tier, promoter_id: e.promoter.id, name, price, display_order: i })),
  );
  const events = w.events.map((e) => ({
    id: e.id,
    production_id: e.productionId,
    promoter_id: e.promoter.id,
    venue_id: venueOf(e),
    open_at: iso(e.openAt),
    entry_opens_at: iso(e.entryOpensAt),
    starts_at: iso(e.startsAt),
    ends_at: iso(e.endsAt),
    entry_closed_at: e.endsAt < w.now ? iso(e.endsAt + 3 * HOUR) : null,
    status: e.status,
    scale: reviewed(e) ? 'SMALL' : null,
    commission_rate_bp: reviewed(e) ? e.promoter.rate : null,
    pg_primary: reviewed(e) ? (e.n % 2 === 0 ? 'PORTONE' : 'TOSS') : null,
  }));
  const configs = w.events.filter(reviewed).map((e) => ({
    event_id: e.id,
    production_id: e.productionId,
    promoter_id: e.promoter.id,
    rev: 1,
    payload: json({
      rev: 1, scale: 'SMALL', title: e.title, eventId: e.id, endsAtMs: e.endsAt, eligGates: [], eligLists: [], openBatch: true, opensAtMs: e.openAt, promoterId: e.promoter.id, salePolicy: [], startsAtMs: e.startsAt,
      lobbyMinutes: 10, lobbyShuffle: true, productionId: e.productionId, saleEndsAtMs: e.saleEndsAt, layoutVersion: 1, entryOpensAtMs: e.entryOpensAt, perPersonLimit: 4, reentryAllowed: false, seatAssignment: 'PICK',
      entryClosedAtMs: e.endsAt < w.now ? e.endsAt + 3 * HOUR : null, commissionRateBp: e.promoter.rate,
    }),
    updated_at: iso(e.openAt - 4 * DAY),
  }));
  const states = w.events.filter(reviewed).map((e) => ({ event_id: e.id, production_id: e.productionId, status: e.sale ?? 'ENDED', version: 1, changed_at: iso(Math.min(w.now, e.openAt)), updated_at: iso(w.now) }));
  const docs = w.events
    .filter((e) => e.review === 'APPROVED')
    .map((e) => ({
      production_id: e.productionId,
      representative_event_id: e.id,
      title: e.title,
      genre: e.genre,
      place_id: placeId(e.place),
      place_name: e.place,
      artist_ids: json(e.artists.map((a) => a.id)),
      artists: json(e.artists.map((a) => a.name)),
      aliases: array([]),
      period_start: kstDate(e.startsAt),
      period_end: kstDate(e.endsAt),
      next_open_at: e.sale === 'UPCOMING' ? iso(e.openAt) : null,
      next_open_event_id: e.sale === 'UPCOMING' ? e.id : null,
      sale_status: e.sale,
      sale_ends_at: iso(e.saleEndsAt),
      min_price: e.price,
      interest: between(`interest-${e.key}`, 5, 120),
      poster_image_id: e.poster ? uid('image', `${e.key}-poster`) : null,
      poster_alt: e.poster ? `${e.title} 포스터` : null,
      updated_version: refs.searchVersion + e.n,
    }));
  const images = w.events
    .filter((e) => e.poster)
    .map((e) => ({ id: uid('image', `${e.key}-poster`), production_id: e.productionId, promoter_id: e.promoter.id, kind: 'POSTER', alt: `${e.title} 포스터`, display_order: 0, width: 1280, height: 1706, created_at: iso(w.now - 5 * DAY), updated_at: iso(w.now - 5 * DAY) }));
  const alias = (kind, target, name, source, removed = false) => ({ id: uid('alias', `${kind}-${name}`), target_kind: kind, target_id: target, alias: name, source, created_by: source === 'PARTNER' ? w.promoters[0].adminId : w.staff.minho, reason: source === 'OPERATOR' ? '검색 결과가 없던 말을 이어 붙임' : null, removed_at: removed ? iso(w.now - 3 * DAY) : null });
  const artist = (name) => w.artists.find((a) => a.name === name).id;
  const production = (key) => w.eventOf.get(key).productionId;
  const aliases = [
    alias('ARTIST', artist('달무리'), 'dalmuri', 'OPERATOR'),
    alias('ARTIST', artist('달무리'), '달무리밴드', 'PARTNER'),
    alias('ARTIST', artist('파란 우산'), '파우', 'OPERATOR'),
    alias('ARTIST', artist('유성우'), 'meteor', 'OPERATOR', true),
    alias('PRODUCTION', production('byeolmuri-fest'), '별페', 'PARTNER'),
    alias('PRODUCTION', production('byeolmuri-fest'), '별무리페스타', 'OPERATOR'),
    alias('PRODUCTION', production('dodam-kids'), '숲속우체통', 'PARTNER'),
    alias('PRODUCTION', production('motungi-reading'), '편지들', 'OPERATOR'),
  ];
  return [
    table('artist', w.artists.map((a) => ({ id: a.id, name: a.name, created_by: w.staff.minho, created_at: iso(w.now - 80 * DAY) }))),
    table('venue', venues),
    table('section', sections, ['venue_id', 'section_key']),
    table('seat', seats, ['venue_id', 'seat_key']),
    table('price_tier', tiers, ['venue_id', 'tier_id']),
    table('production', productions),
    table('production_artist', w.events.flatMap((e) => e.artists.map((a, i) => ({ production_id: e.productionId, artist_id: a.id, sort_order: i }))), ['production_id', 'artist_id']),
    table('production_image', images),
    table('event', events),
    table('event_sale_config', configs, 'event_id'),
    table('event_sale_state', states, 'event_id'),
    table('search_document', docs, 'production_id'),
    table('search_alias', aliases),
  ];
}

/** 팬이 쓴 문의와 대화. case 단계는 ops의 cs_case와 짝을 이룬다(ops.mjs가 같은 열쇠로 건을 만든다) */
export const INQUIRIES = Object.freeze([
  { key: 'q1', kind: 'INQUIRY', category: 'BOOKING_PAYMENT', order: 'byeolmuri-fest-3', hoursAgo: 5, status: 'RECEIVED', title: '결제는 됐는데 예매 내역이 안 보여요', talk: [['FAN', '어제 저녁에 별무리 페스티벌 표를 결제했습니다. 카드 승인 문자는 왔는데 예매 내역에 바로 나타나지 않았어요. 정상으로 처리된 건지 확인 부탁드립니다.']] },
  { key: 'q2', kind: 'INQUIRY', category: 'CANCEL_REFUND', order: 'byeolmuri-fest-5', hoursAgo: 30, status: 'IN_PROGRESS', title: '취소 수수료가 얼마인지 궁금합니다', talk: [['FAN', '두 장 가운데 한 장만 취소하려고 합니다. 지금 취소하면 수수료가 얼마나 드나요?'], ['PROGRESS', '안녕하세요, 피켓 고객센터입니다. 예매하신 날짜와 공연일을 확인하고 있습니다. 오늘 안에 금액을 안내해 드리겠습니다.'], ['FAN', '네, 확인되면 알려 주세요. 가능하면 오늘 밤 안에 취소하고 싶습니다.']] },
  { key: 'q3', kind: 'INQUIRY', category: 'TRANSFER', order: 'byeolmuri-fest-7', hoursAgo: 52, status: 'ANSWERED', title: '친구에게 표를 넘기려면 어떻게 하나요', talk: [['FAN', '같이 가기로 한 친구에게 제 이름으로 산 표 한 장을 넘기고 싶습니다. 방법을 알려 주세요.'], ['ANSWER', '안녕하세요. 예매 내역에서 표를 고르고 [양도하기]를 누른 뒤 친구의 회원 코드를 넣으시면 됩니다. 친구가 3일 안에 받으면 양도가 끝납니다.']] },
  { key: 'q4', kind: 'INQUIRY', category: 'ENTRY', order: 'dalmuri-2', hoursAgo: 80, status: 'IN_PROGRESS', title: '입장할 때 QR이 안 떠서 늦게 들어갔어요', talk: [['FAN', '공연장 앞에서 QR 화면이 계속 돌기만 했습니다. 결국 안내 데스크에서 확인받고 10분 늦게 들어갔어요. 앞부분을 못 봤는데 보상이 되나요?'], ['PROGRESS', '불편을 드려 죄송합니다. 그날의 입장 기록과 기기 오류 기록을 확인하고 있습니다.']] },
  { key: 'q5', kind: 'INQUIRY', category: 'ACCOUNT', hoursAgo: 100, status: 'RECEIVED', title: '휴대폰 번호가 바뀌었는데 어떻게 고치나요', talk: [['FAN', '번호를 바꾼 뒤로 본인확인에서 예전 번호로 문자가 갑니다. 계정의 번호를 새 번호로 고치고 싶어요.']] },
  { key: 'q6', kind: 'INQUIRY', category: 'AUTOMATED_DECISION', hoursAgo: 20, status: 'RECEIVED', title: '대기 중에 추가 확인이 나온 까닭을 알려 주세요', talk: [['FAN', '예매 대기 중에 사람인지 확인하는 단계가 두 번이나 나왔습니다. 왜 저에게만 나왔는지 설명해 주세요.']] },
  { key: 'q7', kind: 'INQUIRY', category: 'MERCH', hoursAgo: 12, status: 'IN_PROGRESS', title: '응원봉 배송이 언제 되나요', talk: [['FAN', '지난주에 주문한 응원봉이 아직 배송 준비 중입니다. 공연 전에 받을 수 있을까요?'], ['PROGRESS', '판매자에게 출고 날짜를 물어보았습니다. 답을 받는 대로 안내해 드리겠습니다.']] },
  { key: 'q8', kind: 'INQUIRY', category: 'RESALE_POST_REPORT', hoursAgo: 28, status: 'RECEIVED', title: '웃돈 붙여 파는 글을 신고합니다', talk: [['FAN', '중고 거래 게시판에 별무리 페스티벌 표를 두 배 가격에 파는 글이 올라왔습니다. 주소는 https://market.example.test/post/1184 입니다.']] },
  { key: 'q9', kind: 'INQUIRY', category: 'MODERATION_APPEAL', hoursAgo: 44, status: 'ANSWERED', title: '제 후기가 가려진 이유를 모르겠습니다', talk: [['FAN', '달무리 콘서트 후기가 갑자기 안 보입니다. 욕설도 없었는데 왜 가려졌나요?'], ['ANSWER', '신고가 들어와 확인하는 동안 잠시 가렸습니다. 확인 결과 문제가 없어 다시 보이게 했습니다.']] },
  { key: 'q10', kind: 'INQUIRY', category: 'OTHER', hoursAgo: 240, status: 'CLOSED', title: '공연장에 물품 보관함이 있나요', talk: [['FAN', '지방에서 올라가서 짐이 많습니다. 공연장에 짐을 맡길 곳이 있는지 궁금해요.'], ['ANSWER', '피켓 홀 1층 안내 데스크 옆에 무료 보관함이 있습니다. 공연이 끝난 뒤 30분까지 쓸 수 있습니다.']] },
  { key: 'q11', kind: 'DISPUTE', category: 'SELLER_DISPUTE', order: 'saebyeok-postpone-2', hoursAgo: 60, status: 'IN_PROGRESS', title: '연기된 공연의 환불을 판매자가 거절했어요', talk: [['FAN', '공연이 20일이나 미뤄졌는데 판매자가 환불해 줄 수 없다고 합니다. 저는 그날 갈 수 없습니다.'], ['PROGRESS', '연기 안내와 환불 조건을 판매자에게 다시 확인하고 있습니다. 3영업일 안에 진행 상황을 알려 드리겠습니다.']] },
  { key: 'q12', kind: 'DISPUTE', category: 'SELLER_DISPUTE', order: 'dawn-three-3', hoursAgo: 400, status: 'ANSWERED', title: '좌석 설명과 실제 자리가 달랐습니다', talk: [['FAN', '시야 제한이 없다고 했는데 기둥에 가려 무대 왼쪽이 거의 안 보였습니다. 부분 환불을 요청합니다.'], ['ANSWER', '판매자가 좌석 설명의 잘못을 인정해 표 값의 30%를 돌려 드리기로 했습니다.']] },
  { key: 'q13', kind: 'MINOR_CONTRACT_CANCEL', category: 'MINOR_CONTRACT_CANCEL', order: 'byeolmuri-fest-9', hoursAgo: 26, status: 'IN_PROGRESS', title: '아이가 부모 몰래 표를 샀습니다', talk: [['FAN', '중학생 아이가 제 허락 없이 페스티벌 표 두 장을 샀습니다. 법정대리인으로서 계약을 취소하고 싶습니다.'], ['PROGRESS', '법정대리인임을 확인하는 서류를 안내해 드렸습니다. 확인되면 바로 취소 절차를 밟겠습니다.']] },
]);
export const inquiryIdOf = (q) => uid('inquiry', q.key);
export const inquiryFan = (w, q) => (q.order ? w.orders.find((o) => o.key === q.order).fan : w.fans[(Number(q.key.slice(1)) * 2) % 20]);

function supportTables(w) {
  const month = `${w.today.slice(2, 4)}${w.today.slice(5, 7)}`;
  const at = (q) => w.now - q.hoursAgo * HOUR;
  const step = (q) => Math.min(6 * HOUR, (q.hoursAgo * HOUR) / (q.talk.length + 1));
  const inquiries = INQUIRIES.map((q, i) => {
    const last = at(q) + (q.talk.length - 1) * step(q);
    const closedAt = q.status === 'CLOSED' ? last + DAY : null;
    return {
      id: inquiryIdOf(q),
      number: `Q-${month}-${String(901 + i).padStart(4, '0')}`,
      account_id: inquiryFan(w, q).id,
      category: q.category,
      order_ref: q.order ? w.orders.find((o) => o.key === q.order).id : null,
      title: q.title,
      status: q.status,
      case_id: uid('case', `inquiry-${q.key}`),
      created_at: iso(at(q)),
      answered_at: q.status === 'ANSWERED' || q.status === 'CLOSED' ? iso(q.status === 'ANSWERED' ? Math.max(last, w.now - 40 * HOUR) : last) : null,
      closed_at: closedAt === null ? null : iso(closedAt),
      purge_at: closedAt === null ? null : iso(closedAt + 3 * 365 * DAY),
    };
  });
  const messages = INQUIRIES.flatMap((q) =>
    q.talk.map(([who, body], i) => ({
      id: uid('inquiry-message', `${q.key}-${i}`),
      inquiry_id: inquiryIdOf(q),
      author_kind: who === 'FAN' ? 'FAN' : 'AGENT',
      kind: who === 'FAN' ? 'MESSAGE' : who,
      body,
      created_at: iso(at(q) + i * step(q)),
    })),
  );
  // 이용 제한 소명. ops의 APPEAL 건과 소명 확인 승인 업무가 가리킨다
  const appeals = [{ id: appealIdOf('restriction'), account_id: w.fans[16].id, kind: 'RESTRICTION', target_id: uid('restriction', 'lifted'), body: '회사 단체 관람을 맡아 여러 번 예매하고 취소했습니다. 인원이 계속 바뀌어 어쩔 수 없었습니다. 참석자 명단을 낼 수 있습니다.', case_id: uid('case', 'appeal-restriction'), submitted_at: iso(w.now - 26 * HOUR) }];
  return [table('inquiry', inquiries), table('inquiry_message', messages), table('appeal', appeals)];
}

export const appealIdOf = (key) => uid('appeal', key);

/** 후기. reported는 ops의 게시물 신고·권리 침해 건과 짝을 이룬다 */
export const REVIEWS = Object.freeze([
  { key: 'r1', order: 'dalmuri-1', rating: 5, body: '첫 단독 콘서트인데 음향이 정말 좋았어요. 앵콜까지 꽉 채운 두 시간이었습니다.' },
  { key: 'r2', order: 'dalmuri-2', rating: 4, body: '공연은 좋았는데 입장 줄이 길어 조금 늦게 들어갔습니다.' },
  { key: 'r3', order: 'dalmuri-5', rating: 1, body: '표 남는 사람 있나요? 두 배로 삽니다. 연락 주세요.', reported: [['SCALPING', '웃돈 거래를 권하는 글입니다'], ['SPAM', '여러 공연에 같은 글을 올립니다']] },
  { key: 'r4', order: 'dalmuri-8', rating: 2, body: '옆자리 관객 사진을 찍어 올린 글입니다. (더미 후기)', reported: [['ILLEGAL_FILMING', '허락 없이 찍은 사진이 있습니다']] },
  { key: 'r5', order: 'dalmuri-11', rating: 3, body: '무대 사진과 가사 전문을 옮겨 적은 글입니다. (더미 후기)', reported: [['RIGHTS', '제가 찍은 사진을 허락 없이 올렸습니다']], hidden: true },
  { key: 'r6', order: 'dawn-three-1', rating: 5, body: '배우들 호흡이 좋아서 시간 가는 줄 몰랐습니다.' },
  { key: 'r7', order: 'dawn-three-4', rating: 1, body: '특정 배우를 깎아내리는 표현이 이어지는 글입니다. (더미 후기)', reported: [['ABUSE', '배우를 비하합니다']] },
  { key: 'r8', order: 'hanbit-jazz-1', rating: 5, body: '작은 극장이라 연주가 코앞에서 들렸어요. 다음에도 꼭 갈 겁니다.' },
]);
export const reviewIdOf = (key) => uid('review', key);

function reviewTables(w) {
  const orderOf = (key) => w.orders.find((o) => o.key === key);
  const reviews = REVIEWS.map((r, i) => {
    const o = orderOf(r.order);
    const at = Math.min(w.now - 3 * HOUR, o.event.endsAt + (i + 1) * 9 * HOUR);
    return {
      id: reviewIdOf(r.key), event_id: o.event.id, account_id: o.fan.id, basis_order_id: o.id, rating: r.rating, body: r.body, status: r.hidden ? 'HIDDEN' : 'VISIBLE',
      content_fingerprint: sha256Hex(`review:${r.key}`), author_display: `${o.fan.nickname?.slice(0, 2) ?? '팬'}**`, created_at: iso(at), updated_at: iso(at),
    };
  });
  const reports = REVIEWS.flatMap((r) =>
    (r.reported ?? []).map(([category, detail], i) => {
      const at = w.now - (30 - i * 7 - Number(r.key.slice(1))) * HOUR;
      return {
        id: uid('report', `${r.key}-${i}`), target_id: reviewIdOf(r.key), reporter_account_id: w.fans[20 + i + Number(r.key.slice(1))].id, category, detail, rights_holder: category === 'RIGHTS',
        notify_channel: 'EMAIL', status: 'IN_REVIEW', case_id: uid('case', `review-${r.key}`), created_at: iso(at), purge_at: iso(at + 3 * 365 * DAY),
      };
    }),
  );
  return [table('review', reviews), table('content_report', reports)];
}

/** 명단 내려받기(파트너)와 알림 배달. 내려받기 기록의 관제 쪽 짝은 ops의 admin_data_access다 */
export const EXPORTS = Object.freeze(
  [
    ['dalmuri', '현장 종이 명단 준비', 'PDF', 10], ['dalmuri', '현장 문의 대응용 명단', 'XLSX', 9.6], ['dalmuri', '공연 뒤 정산 대조', 'CSV', 7], ['dawn-three', '현장 종이 명단 준비', 'PDF', 21],
    ['dawn-three', '좌석 안내 문자 준비', 'XLSX', 22], ['hanbit-jazz', '현장 종이 명단 준비', 'PDF', 35], ['byeolmuri-fest', '입장 동선별 인원 확인', 'XLSX', 3], ['byeolmuri-fest', '굿즈 수량 예상', 'CSV', 1.2],
    ['sorimaru-newyear', '취소 안내 대상 확인', 'XLSX', 5], ['onnuri-gala', '취소 안내 대상 확인', 'XLSX', 12], ['dodam-kids', '단체 관람 확인', 'CSV', 2], ['dalbit-folk', '좌석 확인', 'PDF', 0.6],
  ].map(([event, reason, format, daysAgo], i) => ({ key: `export-${i + 1}`, event, reason, format, daysAgo })),
);
export const exportIdOf = (x) => uid('export', x.key);
export const exportCount = (w, x) => w.orders.filter((o) => o.event.key === x.event && o.sold).length;

function recordTables(w) {
  const exports = EXPORTS.map((x) => {
    const e = w.eventOf.get(x.event);
    const at = w.anchor - x.daysAgo * DAY;
    return { x, base: { promoter_id: e.promoter.id, event_id: e.id, actor_account_id: e.promoter.adminId, actor_display_name: e.promoter.adminName, actor_role: 'partner_admin', reason: x.reason, format: x.format, count: exportCount(w, x), created_at: iso(at) }, at };
  });
  const kinds = [['BOOKING_CONFIRMED', 'ALIMTALK'], ['BOOKING_CONFIRMED', 'EMAIL'], ['EVENT_CANCELLED', 'EMAIL'], ['EVENT_CANCELLED', 'SMS'], ['TRANSFER_OFFERED', 'EMAIL']];
  // 배달 표는 달마다 파티션이 있고 지난달 것은 정리됐다. 이번 달 안의 시각만 쓴다
  const monthStart = Date.parse(`${w.today.slice(0, 7)}-01T00:00:00+09:00`);
  const deliveries = Array.from({ length: 18 }, (_, i) => {
    const o = w.orders.filter((x) => x.sold && x.event.startsAt > w.now)[i * 2];
    const [kind, channel] = kinds[i % kinds.length];
    const bad = DELIVERY_FAILURES[i];
    const at = Math.max(monthStart + (i + 1) * HOUR, w.now - (i * 11 + 2) * HOUR);
    const providerStatus = bad ? bad.providerStatus : 'DELIVERED';
    return {
      dedup_key: `console-dummy:${kind}:${o.id}:${channel}`, sent_at: iso(at), kind, target_id: o.id, account_id: o.fan.id, channel, requested_channel: channel, status: bad ? bad.status : 'SENT', provider_message_id: `console-dummy-${i + 1}`,
      created_at: iso(at - MIN), template_version: 'v1', delivery_id: deliveryIdOf(i), provider_status: providerStatus, provider_result_code: bad?.code ?? null, provider_updated_at: iso(at + MIN),
    };
  });
  return [
    table('attendee_export', exports.map(({ x, base, at }) => ({ id: exportIdOf(x), ...base, result: 'COMPLETED', expires_at: iso(at + 30 * DAY) }))),
    table('attendee_export_audit', exports.map(({ x, base, at }) => ({ id: uid('export-audit', x.key), export_id: exportIdOf(x), ...base, retain_until: iso(at + 2 * 365 * DAY), source_ip: '127.0.0.1' }))),
    table('notification_delivery', deliveries, ['dedup_key'], { unique: true }),
  ];
}
export const deliveryIdOf = (i) => uid('delivery', String(i));
/** 닿지 않은 알림(ops의 NOTIFICATION_UNDELIVERED 건이 가리킨다) */
export const DELIVERY_FAILURES = Object.freeze({ 1: { status: 'FAILED', providerStatus: 'BOUNCED', code: '550' }, 4: { status: 'DEAD', providerStatus: 'FAILED', code: 'TIMEOUT' }, 8: { status: 'FAILED', providerStatus: 'COMPLAINED', code: 'COMPLAINT' } });

/** 굿즈 반품 셋(CS 처리함의 반품 지연·분쟁·보상 건이 가리킨다). 상품은 기본 더미 상품을 쓰고 결제사는 흉내 서버라 정산에 들지 않는다 */
export const RETURNS = Object.freeze([
  { key: 'ret-1', status: 'RETURN_REQUESTED', reason: 'CHANGE_OF_MIND', days: 6 },
  { key: 'ret-2', status: 'DISPUTED', reason: 'DEFECT_OR_MISMATCH', days: 8 },
  { key: 'ret-3', status: 'RETURN_RECEIVED', reason: 'DEFECT_OR_MISMATCH', days: 11 },
]);
export const returnItemId = (r) => uid('merch-item', r.key);

function merchTables(w, refs) {
  if (!refs.product) return [];
  const p = refs.product;
  const orders = RETURNS.map((r, i) => {
    const fan = w.fans[i + 4];
    const at = w.now - (r.days + 9) * DAY;
    return {
      id: uid('merch-order', r.key), promoter_id: p.promoterId, status: 'PAID', pg: 'SIMULATOR', pg_store: 'STANDARD', shipping_fee: 3000, ordered_at: iso(at), paid_at: iso(at + MIN), account_id: fan.id, fulfillment: 'DELIVERY',
      amount: p.price + 3000, payment_id: uid('merch-payment', r.key), consent_version: '2026-10-30', recipient_name: fan.name, recipient_phone: fan.phone, delivery_address: `서울특별시 예시구 더미로 ${i + 1}`,
      order_number: `M${kstDate(at).slice(2).replaceAll('-', '')}9${String(8001 + i)}`,
    };
  });
  const items = RETURNS.map((r) => {
    const requested = w.now - r.days * DAY;
    return {
      id: returnItemId(r), order_id: uid('merch-order', r.key), promoter_id: p.promoterId, product_id: p.id, product_name: p.name, quantity: 1, unit_amount: p.price, commission_rate_bp: 1000, status: r.status, fulfillment: 'DELIVERY',
      shipped_at: iso(requested - 5 * DAY), delivered_at: iso(requested - 3 * DAY), tracking_no: `00000000${r.key.slice(-1)}`, return_reason: r.reason, return_tracking_no: `00000001${r.key.slice(-1)}`, return_requested_at: iso(requested),
      return_received_at: r.status === 'RETURN_REQUESTED' ? null : iso(requested + 3 * DAY), return_case_at: iso(requested + 4 * DAY), reject_reason: r.status === 'DISPUTED' ? JSON.stringify({ reasonCode: 'DAMAGED_BY_BUYER', evidence: '받은 상품에 사용한 흔적이 있습니다', rejectedAt: iso(requested + 4 * DAY) }) : null,
    };
  });
  return [table('merch_order', orders), table('merch_order_item', items)];
}

const ZERO_QUERIES = [['달무리 밴드 앵콜', 41], ['별페 라인업', 33], ['파란우산 팬싸', 27], ['숲속 우체통 뮤지컬', 19], ['유성우 콘서트 예매', 16], ['dalmuri live', 12], ['소리마루 합창', 8], ['새벽세시 막공', 5]];
/** 결과가 없던 검색어. 열쇠가 (주, 검색어)라 다음 주에 다시 돌려도 늘지 않게 검색어로 본다 */
export function zeroQuerySql(w) {
  const day = new Date(`${w.today}T00:00:00Z`);
  const monday = new Date(day.getTime() - ((day.getUTCDay() + 6) % 7) * DAY).toISOString().slice(0, 10);
  return ZERO_QUERIES.map(([q, hits], i) => {
    // 화면은 지난 한 주를 보여 준다. 하나만 이번 주에 둔다
    const week = i === 7 ? monday : new Date(Date.parse(`${monday}T00:00:00Z`) - 7 * DAY).toISOString().slice(0, 10);
    return `insert into search_zero_query (week_start, query, hits, updated_at) select ${literal(week)}, ${literal(q)}, ${hits}, ${literal(iso(w.now))} where not exists (select 1 from search_zero_query where query = ${literal(q)});`;
  }).join('\n');
}
const zeroQueryCleanSql = () => `delete from search_zero_query where query in (${ZERO_QUERIES.map(([q]) => literal(q)).join(', ')});`;

export function coreTables(w, refs) {
  return [...partnerTables(w), ...catalogTables(w, refs), ...supportTables(w), ...reviewTables(w), ...recordTables(w), ...merchTables(w, refs)];
}

/** 공연·아티스트를 넣을 때 트리거와 검색 정비 작업이 만든 행 */
export function coreCleanSql(w) {
  const productions = w.events.map((e) => literal(e.productionId)).join(', ');
  return `${zeroQueryCleanSql()}
delete from production_revision where production_id in (${productions});
delete from search_term where target_id in (${productions}, ${w.artists.map((a) => literal(a.id)).join(', ')});`;
}
