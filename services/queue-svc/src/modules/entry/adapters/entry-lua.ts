// 진입 3단계와 묶음의 Lua 원문(docs/features/queue-admission.md §3·'묶음의 첫 구현', docs/data.md §3). 문자열만 두고 아무것도 가져오지 않는다.
// 운영 어댑터(redis-entry-store.ts)와 성능 측정 도구(loadtest/poc/run.mjs가 이 파일을 읽어 측정 이미지의 lua/ 폴더에 쓴다)가 같은 원문을 쓰게 하려는 것이다.
// 이름은 명세 specs/queue.qnt의 동작 이름이다.
// 측정 도구가 이 파일을 그대로 읽으므로 값은 domain/queue.ts를 가져오지 않고 아래에 옮겨 둔다(시험이 견준다).
export const ARRIVAL_SLOT_MS = 100;
export const ARRIVAL_CLOSE_AFTER_MS = 20_000;
export const ARRIVAL_FUTURE_MS = 5_000;
export const ARRIVAL_WINDOW_SLOTS = 100;
export const ARRIVAL_CARVE_MAX = 100_000;
export const ARRIVAL_QUIET_SIZE = 100;
export const ARRIVAL_FAR_SIZE = 10;
export const ARRIVAL_NEAR_SLOTS = 10;
export const ARRIVAL_QUIET_USED_MAX = 20;
export const ARRIVAL_CARVE_WINDOW_MS = 300;
export const ARRIVAL_CARVE_WINDOW_MAX = 150_000;

// 회차 키의 수명은 부를 때마다 더 늦은 쪽으로만 늘린다(회차 연기로 판매 종료가 늦춰져도 옛 일정에 사라지지 않게. 당기지는 않는다).
// 수명이 없는 키(-1, 예: RB-05의 INCRBY로 먼저 생긴 카운터)에도 건다. 없는 키(-2)는 PEXPIREAT이 아무 일도 하지 않는다
const EXTEND = `
local function extend(key, at)
  if redis.call('PEXPIRETIME', key) < tonumber(at) then redis.call('PEXPIREAT', key, at) end
end
`;
// 지금 노드 표지(ADR-0181): 클러스터 모드는 '{CLUSTER MYID}:{설정 세대 cluster_my_epoch}'. 설정 세대는 승격마다 클러스터 전체에서 더 큰 값으로 바뀌므로
// 옛 주 노드가 다시 주 노드가 돼도 표지가 다르다. 단일 노드(로컬·CI, 'cluster support disabled')만 'standalone'이고, 다른 오류(권한 등)는
// 보호가 조용히 꺼지지 않게 스크립트를 실패시킨다
const NODE_ID = `
local function myId()
  local id = redis.pcall('CLUSTER', 'MYID')
  if type(id) == 'table' and id.err then
    if string.find(id.err, 'cluster support disabled', 1, true) then return 'standalone' end
    error('PEAKET_NODE_ID ' .. id.err)
  end
  return id
end
-- CLUSTER INFO는 슬롯 16,384개를 세므로 진입 ②는 회차마다 1초에 한 번만 부른다(세대 키의 chk = 마지막으로 설정 세대까지 견준 초)
local function valueOf(id)
  if id == 'standalone' then return id end
  return id .. ':' .. (string.match(redis.call('CLUSTER', 'INFO'), 'cluster_my_epoch:(%d+)') or '0')
end
local function nodeId()
  return valueOf(myId())
end
`;
// 사람 슬롯 값 읽기: 번호 기록 {번호}:{세대}:{요청 ID}:{jny}:{vr}:{대기표 해시}, 묶음 기록 BATCH:1:{토큰 해시}:{요청 ID}:{jny}:{vr}.
// 맨 뒤 대기표 해시는 대기 취소가 soon·verify의 칸을 찾는 값이다(ADR-0233). 해시가 없는 옛 값도 같은 패턴으로 읽는다
const RECORDED = `'^(%d+):(%d+):([^:]+):([^:]*):([^:]*):?[0-9a-f]*$'`;
const BATCHED = `'^BATCH:1:([0-9a-f]+):([^:]+):([^:]*):([^:]*)$'`;
// 다른 요청의 취소 끝 표지(LEFT:{요청 ID})는 빈 키와 같다(ADR-0233). 같은 요청의 표지는 그대로 두어 늦게 온 기록이 취소를 되살리지 못하게 한다
const OTHER_LEFT_IS_EMPTY = (rq: string) => `
if v and string.sub(v, 1, 5) == 'LEFT:' and v ~= 'LEFT:' .. ${rq} then v = nil end`;

// ① enterPreempt: 입장 키가 있으면 거절, 없으면 PENDING:{요청 ID}로 선점(같은 요청은 이어서, 기록이 끝났으면 그 기록).
// 대기 취소 표지(ADR-0233): LEFT:{요청 ID}·LEAVING:{요청 ID}:…가 이 요청의 것이면 LEFT(새 번호를 주지 않는다). LEFT가 다른 요청의 것이면 빈 키로 본다(다시 참가). LEAVING이 다른 요청의 것이면 BUSY
export const PREEMPT_LUA = `
if redis.call('EXISTS', KEYS[2]) == 1 then return {'ADMITTED'} end
local v = redis.call('GET', KEYS[1])
if v then
  local gone = string.match(v, '^LEFT:([^:]+)$')
  if gone then
    if gone == ARGV[1] then return {'LEFT'} end
    v = nil
  else
    local leaving = string.match(v, '^LEAVING:([^:]+):')
    if leaving == ARGV[1] then return {'LEFT'} end
    if leaving then return {'BUSY'} end
  end
end
if not v then
  redis.call('SET', KEYS[1], 'PENDING:' .. ARGV[1], 'PX', ARGV[2])
  return {'PROCEED'}
end
if v == 'PENDING:' .. ARGV[1] then return {'PROCEED'} end
local bh, brq, bjny, bvr = string.match(v, ${BATCHED})
if bh then
  if brq == ARGV[1] then return {'BATCH', bh, bjny, bvr} end
  return {'BUSY'}
end
local s, g, rq, jny, vr = string.match(v, ${RECORDED})
if s and rq == ARGV[1] then return {'RECORDED', s, g, jny, vr} end
return {'BUSY'}
`;

// ②가 번호를 주지 않았으면(서버 시각으로 오픈 전, 묶음 구간의 오픈 뒤 발급 토큰) 내 선점을 푼다. 남기면 새 요청 ID로 다시 온 같은 사람이 선점 수명 동안 409를 받는다
export const RELEASE_LUA = `
if redis.call('GET', KEYS[1]) == 'PENDING:' .. ARGV[1] then redis.call('DEL', KEYS[1]) return 1 end
return 0
`;

// ② enterNumber(파드별 묶음, ADR-0179): 서버 시각(TIME)으로 구간을 보고, 로비 표시 → 묶음(구간 안이면 요청마다 묶음 대상은 SADD, 오픈 뒤 발급 토큰은 WAIT)
// → 닫힘 표시 → 번호를 받을 요청 수만큼 INCRBY해 묶음 안 순서대로 나눠 준다. 표시 값은 {첫 번호}:{크기}:{세대}이고 HSETNX라 리더와 겹쳐도
// 몫마다 한 번만 전진한다(중간-028). 참가자 목록(토큰 해시)은 판매 종료까지만 둔다.
// 맨 앞에서 세대 키(KEYS[6])의 주 노드 ID를 지금 노드 ID와 견준다. 없으면 쓰고, 다르면 장애 전환 뒤 RB-05 전이라 아무것도 쓰지 않는다(ADR-0181).
// RB-05가 건너뛰었지만 복제 확인 전(pend)이어도 쓰지 않는다(ADR-0186).
// 오픈 뒤 번호를 내기 전에 notice의 회차 판매 상태를 본다: SOLD_OUT·ENDED면 아무것도 쓰지 않는다(확인과 번호 내기가 한 Lua라 매진 판이 선 뒤에는 번호가 나가지 않는다, HOT-010, ADR-0214).
// KEYS: 1 seq, 2 skipped, 3 batch_done, 4 batch_members:1, 5 lobby_members, 6 epoch, 7 notice, (진입 Degraded면 8 arr_slots),
//       그 뒤 판매 자격 창이면 명단 키마다 (eligv, elig)(ADR-0265 결정 2)
// ARGV: 1 회차 키 수명, 2 오픈 시각, 3 묶음 구간 끝, 4 로비 셔플, 5 묶음, 6 참가자 목록 수명, 7 요청 수 n, 그 뒤 요청마다 (묶음 대상 여부, 토큰 해시).
// 돌려주는 값: 장애 전환 뒤 RB-05 전이면 {'RB05'}, 서버 시각으로 오픈 전이면 {'EARLY'}, 매진·판매 종료면 {'SOLD_OUT'}·{'ENDED'}, 아니면 {'OK', 세대, 요청마다 (종류, 값)}. 종류 N = 번호(값), B = 묶음에 넣음, W = 기다림(값 = Retry-After 초), E = 자격 없음(값 = D 명단 밖·M 사본 없음, 번호·묶음 자리를 쓰지 않는다)
// 진입 Degraded(ADR-0223 결정 6): 요청 인수 뒤에 ARGV[8 + 2n] = 칸의 첫 크기, 그 뒤 요청마다 칸 번호(없으면 빈 글). 둘 다 없으면(측정 도구, 쿠키 없는 묶음) 예전과 같다.
// 판매 자격(ADR-0265 결정 2·5): 요청 인수 뒤에 'E', 명단 키 수 m, 명단 키 이름 m개, 요청마다 계정 ID n개, 칸이 있는지('1'/'0')가 오고,
// 그 뒤에 진입 Degraded 칸 인수가 온다. 'E'가 없으면(옛 측정 도구) 자격 대조를 하지 않는다. 대조는 계정 ID로만 하고, 창 밖·명단 없음이면 사본을 읽지 않는다.
// 쿠키가 있는 요청의 종류: S = 칸 안의 번호, L = 칸이 닫혔거나 없어 카운터 끝, O = 구간이 차서 카운터 끝(값은 모두 번호).
// 세대가 바뀌면(장애 전환) lost_upto를 적어 옛 칸을 쓰지 않는다. 칸의 used를 잃었을 수 있어 그 칸에서 번호를 다시 주면 이미 나간 번호를 새 세대로 다시 내게 되고, 그 번호가 빠진 번호가 되면 다른 사람의 번호까지 빠진 번호가 된다.
// 한 Lua에서 떼는 양은 ARRIVAL_CARVE_MAX까지이고, 서버 시각을 ARRIVAL_CARVE_WINDOW_MS로 나눈 시간 창 하나에서 떼는 양은 ARRIVAL_CARVE_WINDOW_MAX까지다(ADR-0243. 복제 지연 안에 잃는 번호가 RB-05의 건너뛰기 안에 들게 한다).
// 처음 열 때와 쉬었다 다시 열 때는 그 칸보다 앞의 아직 닫히지 않은 칸을 작은 크기(바로 앞 ARRIVAL_NEAR_SLOTS칸은 ARRIVAL_QUIET_SIZE, 그보다 앞은 ARRIVAL_FAR_SIZE)로 함께 뗀다(ADR-0724. 먼저 왔지만 늦게 다시 요청한 사람이 제 칸의 번호를 받게 한다).
// 한가할 때(직전 100칸 가운데 가장 많이 쓴 칸의 번호 수 + 이 호출의 쿠키 요청 수 < ARRIVAL_QUIET_USED_MAX)는 아무도 오지 않은 사이 칸도 작게 뗀다. 첫 크기로 떼면 한도에 걸려 칸을 얻지 못한다.
// 창의 몫이 남았으면 한 호출의 첫 칸은 남은 몫까지 줄여서라도 뗀다. 몫이 없으면 떼지 않고 그 쿠키는 카운터 끝의 번호를 받는다(L). 다음 창에서 이어 뗀다
export const NUMBER_BATCH_LUA = `${EXTEND}${NODE_ID}
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
local sec = tostring(math.floor(now / 1000))
local id = myId()
local ep = redis.call('HMGET', KEYS[6], 'node', 'chk', 'pend')
local held = ep[1]
-- RB-05가 건너뛰었지만 그 쓰기를 붙은 복제본이 받았는지 아직 확인하지 않았다(ADR-0186). 무엇이든 쓰기 전에 본다
if ep[3] then return {'RB05'} end
if not held then
  redis.call('HSET', KEYS[6], 'node', valueOf(id), 'chk', sec)
  extend(KEYS[6], ARGV[1])
elseif not (id ~= 'standalone' and ep[2] == sec and string.sub(held, 1, #id + 1) == id .. ':') then
  -- 이번 초에 아직 설정 세대까지 견주지 않았거나 노드 ID가 다르다
  if held ~= valueOf(id) then return {'RB05'} end
  if id ~= 'standalone' then redis.call('HSET', KEYS[6], 'chk', sec) end
end
if now < tonumber(ARGV[2]) then return {'EARLY'} end
local sale = redis.call('HGET', KEYS[7], 'saleState')
if sale == 'SOLD_OUT' or sale == 'ENDED' then return {sale} end
local gen = redis.call('LLEN', KEYS[2]) + 1
local n = tonumber(ARGV[7])
-- 판매 자격 대조(ADR-0265 결정 2·5): 번호·묶음 자리를 쓰기 전에 요청마다 계정 ID로 본다. 표지가 없는 명단이 하나라도 있고 어느 사본에도 없으면 M, 명단 밖이면 D다
local denied = {}
local gateAt = 8 + 2 * n
local gate = ARGV[gateAt] == 'E'
local m = 0
local arrAt = gateAt
local hasArr = KEYS[8] ~= nil
if gate then
  m = tonumber(ARGV[gateAt + 1]) or 0
  arrAt = gateAt + 2 + m + n
  hasArr = ARGV[arrAt] == '1'
end
if gate then
  local kb = #KEYS - 2 * m + 1
  for i = 1, n do
    local acct = ARGV[gateAt + 2 + m + i - 1]
    local allowed = false
    local missing = false
    for j = 1, m do
      local marker = KEYS[kb + 2 * (j - 1)]
      local set = KEYS[kb + 2 * (j - 1) + 1]
      if redis.call('EXISTS', marker) == 0 then
        missing = true
      elseif redis.call('SISMEMBER', set, acct) == 1 then
        allowed = true
        break
      end
    end
    if not allowed then denied[i] = missing and 'M' or 'D' end
  end
end
local out = {'OK', gen}
if ARGV[4] == '1' and redis.call('HEXISTS', KEYS[3], 'lobby') == 0 then
  local size = redis.call('SCARD', KEYS[5])
  local first = tonumber(redis.call('GET', KEYS[1]) or '0') + 1
  redis.call('HSETNX', KEYS[3], 'lobby', first .. ':' .. size .. ':' .. gen)
  if size > 0 then redis.call('INCRBY', KEYS[1], size) end
end
if ARGV[5] == '1' then
  local closeAt = tonumber(ARGV[3])
  local closed = redis.call('HEXISTS', KEYS[3], '1') == 1
  if not closed and now < closeAt then
    local added = false
    for i = 1, n do
      if denied[i] then
        out[#out + 1] = 'E'
        out[#out + 1] = denied[i]
      elseif ARGV[6 + 2 * i] == '1' then
        redis.call('SADD', KEYS[4], ARGV[7 + 2 * i])
        added = true
        out[#out + 1] = 'B'
        out[#out + 1] = 0
      else
        out[#out + 1] = 'W'
        out[#out + 1] = math.ceil((closeAt - now) / 1000)
      end
    end
    if added then
      extend(KEYS[4], ARGV[6])
      extend(KEYS[3], ARGV[1])
    end
    return out
  end
  if not closed then
    local size = redis.call('SCARD', KEYS[4])
    local first = tonumber(redis.call('GET', KEYS[1]) or '0') + 1
    redis.call('HSETNX', KEYS[3], '1', first .. ':' .. size .. ':' .. gen)
    if size > 0 then redis.call('INCRBY', KEYS[1], size) end
  end
end
local arr = hasArr and KEYS[8] or nil
local slotAt = gate and (arrAt + 1) or gateAt
local initial = arr and tonumber(ARGV[slotAt])
local kinds = {}
local values = {}
local tail = 0
if not initial then
  for i = 1, n do
    if denied[i] then
      kinds[i] = 'E'
      values[i] = denied[i]
    else
      tail = tail + 1
      kinds[i] = 'N'
    end
  end
else
  local a = redis.call('HMGET', arr, 'next', 'gen', 'closed_upto', 'first', 'lost_upto', 'cw', 'cn')
  local nxt, agen, closed, first, lost = tonumber(a[1]), tonumber(a[2]), tonumber(a[3]) or -1, tonumber(a[4]), tonumber(a[5]) or -1
  -- 칸 떼기 시간 창(ADR-0243): cw = 창 번호, cn = 그 창에서 지금까지 뗀 번호 수. 창이 바뀌면 0부터 센다
  local cw = math.floor(now / ${ARRIVAL_CARVE_WINDOW_MS})
  local cn = 0
  if tonumber(a[6]) == cw then cn = tonumber(a[7]) or 0 end
  if nxt and not first then first = nxt end
  if agen and agen ~= gen then
    if nxt and nxt - 1 > lost then lost = nxt - 1 end
    redis.call('HSET', arr, 'gen', gen, 'lost_upto', lost)
  end
  local carved = 0
  local asked = 0
  for i = 1, n do
    if not denied[i] and tonumber(ARGV[slotAt + i]) then asked = asked + 1 end
  end
  -- j칸 바로 앞 100칸이 쓴 번호의 최댓값
  local function usedPeakBefore(j)
    local flds = {}
    for m = j - ${ARRIVAL_WINDOW_SLOTS}, j - 1 do flds[#flds + 1] = m .. ':used' end
    local mx = 0
    for _, v in ipairs(redis.call('HMGET', arr, unpack(flds))) do
      local x = tonumber(v)
      if x and x > mx then mx = x end
    end
    return mx
  end
  -- 아직 닫히지 않은 가장 앞 칸. 이보다 앞 칸의 쿠키는 아래에서 어차피 늦은 요청이다
  local oldestOpen = math.max(math.floor((now - ${ARRIVAL_CLOSE_AFTER_MS}) / ${ARRIVAL_SLOT_MS}), closed + 1, lost + 1)
  -- from~to칸을 같은 크기로 한 번에 뗀다
  local function carveEven(from, to, size)
    if from > to then return end
    local total = (to - from + 1) * size
    local base = redis.call('INCRBY', KEYS[1], total) - total + 1
    local fields = {}
    for s = from, to do
      for _, v in ipairs({s .. ':base', base, s .. ':size', size, s .. ':used', 0}) do fields[#fields + 1] = v end
      base = base + size
    end
    redis.call('HSET', arr, unpack(fields))
    carved = carved + total
    cn = cn + total
  end
  -- k칸까지 차례로 뗀다. 처음 100칸은 첫 크기, 그 뒤는 직전 100칸이 쓴 번호 최댓값 × 1.5. 직전 칸이 모두 비면 닫힌 빈 칸을 건너뛰고 k를 새 첫 칸으로 삼아 첫 크기로 다시 뗀다.
  -- 처음 열 때와 다시 열 때는 k보다 앞의 열린 칸을 작은 크기로 먼저 뗀다(ADR-0724)
  local function carve(k)
    local fresh = not nxt
    if fresh then
      nxt = math.min(oldestOpen, k)
      first = k
      redis.call('HSETNX', arr, 'closed_upto', nxt - 1)
      redis.call('HSET', arr, 'next', nxt, 'first', first, 'gen', gen)
    end
    if k < nxt then return end
    local j = nxt
    local quiet = k > j and not fresh and usedPeakBefore(j) + asked < ${ARRIVAL_QUIET_USED_MAX}
    while j <= k and carved < ${ARRIVAL_CARVE_MAX} and cn < ${ARRIVAL_CARVE_WINDOW_MAX} do
      local desired = initial
      local reopen = fresh
      fresh = false
      if j - first >= ${ARRIVAL_WINDOW_SLOTS} then
        desired = math.ceil(usedPeakBefore(j) * 1.5)
        if desired == 0 then
          desired = initial
          reopen = true
        end
      end
      if reopen then
        local from = math.min(math.max(j, oldestOpen), k)
        local near = math.max(from, k - ${ARRIVAL_NEAR_SLOTS})
        local nearSize, farSize = math.min(${ARRIVAL_QUIET_SIZE}, initial), math.min(${ARRIVAL_FAR_SIZE}, initial)
        -- 앞 칸까지 함께 뗄 몫이 이 창에 없으면 아무것도 옮기지 않고 다음 창이 다시 연다
        if cn > 0 and (near - from) * farSize + (k - near) * nearSize + desired > math.min(${ARRIVAL_CARVE_MAX} - carved, ${ARRIVAL_CARVE_WINDOW_MAX} - cn) then break end
        -- 건너뛰는 칸은 모두 닫힌 칸이다. 이 범위에는 칸 기록이 없어 리더가 훑지 않는다(그 앞 칸의 기록은 남아 있을 수 있다)
        if from > j then redis.call('HSET', arr, 'gap_from', j, 'gap_to', from - 1) end
        -- 첫 칸을 옮기기 전에 닫힘 표시가 없으면 옛 첫 칸 앞으로 적는다. 리더의 닫기는 표시가 없으면 first - 1부터 닫으므로, 옮긴 뒤에는 옛 칸을 영영 닫지 못한다
        redis.call('HSETNX', arr, 'closed_upto', first - 1)
        carveEven(from, near - 1, farSize)
        carveEven(near, k - 1, nearSize)
        j = k
        first = k
        redis.call('HSET', arr, 'first', first)
      end
      if quiet and j < k then desired = math.min(desired, ${ARRIVAL_QUIET_SIZE}) end
      -- 이 호출과 이 시간 창의 남은 몫. 이 창에서 이미 뗐는데 남은 몫보다 크면 칸을 자르지 않고 멈춘다(작게 잘린 칸은 일찍 차서 넘침이 는다). 다음 호출이나 다음 창이 온전한 크기로 뗀다. 새 창의 첫 칸만 호출 상한까지 줄인다
      local room = math.min(${ARRIVAL_CARVE_MAX} - carved, ${ARRIVAL_CARVE_WINDOW_MAX} - cn)
      if cn > 0 and desired > room and not reopen then break end
      local size = math.min(desired, room)
      local s = tonumber(redis.call('GET', KEYS[1]) or '0')
      redis.call('HSET', arr, j .. ':base', s + 1, j .. ':size', size, j .. ':used', 0)
      redis.call('INCRBY', KEYS[1], size)
      carved = carved + size
      cn = cn + size
      j = j + 1
    end
    nxt = j
    redis.call('HSET', arr, 'next', nxt)
  end
  for i = 1, n do
    local slot = tonumber(ARGV[slotAt + i])
    if denied[i] then
      kinds[i] = 'E'
      values[i] = denied[i]
    elseif not slot then
      tail = tail + 1
      kinds[i] = 'N'
    elseif slot <= closed or slot <= lost or slot * ${ARRIVAL_SLOT_MS} > now + ${ARRIVAL_FUTURE_MS} or (slot + 1) * ${ARRIVAL_SLOT_MS} + ${ARRIVAL_CLOSE_AFTER_MS} <= now then
      tail = tail + 1
      kinds[i] = 'L'
    else
      carve(slot)
      local f = redis.call('HMGET', arr, slot .. ':base', slot .. ':size', slot .. ':used')
      if not f[1] then
        tail = tail + 1
        kinds[i] = 'L'
      elseif tonumber(f[3]) >= tonumber(f[2]) then
        tail = tail + 1
        kinds[i] = 'O'
      else
        kinds[i] = 'S'
        values[i] = tonumber(f[1]) + tonumber(f[3])
        redis.call('HINCRBY', arr, slot .. ':used', 1)
      end
    end
  end
  if carved > 0 then redis.call('HSET', arr, 'cw', cw, 'cn', cn) end
  extend(arr, ARGV[6])
end
local last = 0
if tail > 0 then last = redis.call('INCRBY', KEYS[1], tail) end
local at = last - tail
for i = 1, n do
  if kinds[i] == 'S' then
    out[#out + 1] = 'S'
    out[#out + 1] = values[i]
  elseif kinds[i] == 'E' then
    out[#out + 1] = 'E'
    out[#out + 1] = values[i]
  else
    at = at + 1
    out[#out + 1] = kinds[i] or 'N'
    out[#out + 1] = at
  end
end
extend(KEYS[1], ARGV[1])
extend(KEYS[3], ARGV[1])
return out
`;

// 도착 시각 쿠키의 요청 ID를 잡는다(ADR-0223 결정 5). 비었으면 진입 요청 ID로 잡고, 이미 같은 진입 요청이면 받아 준다. 돌려주는 값: 1 받음, 0 다른 진입 요청이 썼다. KEYS: 1 q:arr:{요청 ID}:E, ARGV: 1 진입 요청 ID, 2 수명 밀리초
export const CLAIM_ARRIVAL_LUA = `
if redis.call('SET', KEYS[1], ARGV[1], 'NX', 'PX', ARGV[2]) then return 1 end
if redis.call('GET', KEYS[1]) == ARGV[1] then return 1 end
return 0
`;

// RB-05(docs/infra.md, ADR-0181): 세대 키가 지금 노드 표지와 같으면(다른 파드가 먼저 했다) 아무것도 하지 않는다. 다르면 서버 시각으로 오픈 전이고
// 카운터가 없으면 세대 키만 바꾸고(번호가 나간 적이 없다), 아니면 K만큼 INCRBY하고 {시작}:{끝}:{그때까지의 세대} 한 줄을 skipped에 더한 뒤 세대 키를 바꾼다.
// K = 바탕 값 + (오픈이 지났는데 로비 표시가 없으면 로비 인원) + (구간 끝이 지났는데 묶음 표시가 없으면 묶음 인원). 잃은 표시의 몫까지 덮는다.
// 세대 키를 바꿀 때 pend(확인 전)를 함께 쓰고, 진입 ②는 그 표시가 지워질 때까지 번호를 내지 않는다. 그래서 RB-05의 쓰기와 그 뒤 번호를 다음 장애 전환이
// 함께 잃지 않아, 설정 세대가 오른 수만큼 곱하지 않는다(ADR-0186. 처음의 곱하기는 첫 장애 전환에서 설정 세대가 3 이상 오르면 덮지 못했다).
// 이미 지금 노드 표지인데 pend가 남았으면 PENDING이다.
// KEYS: 1 seq, 2 skipped, 3 epoch, 4 batch_done, 5 batch_members:1, 6 lobby_members
// ARGV: 1 회차 키 수명, 2 skipped 수명, 3 바탕 값, 4 오픈 시각, 5 묶음 구간 끝, 6 로비 셔플, 7 묶음
// 돌려주는 값: {'DONE'}, {'PENDING'} 또는 {'SKIPPED', 시작, 끝, 새 세대}
export const RB05_LUA = `${EXTEND}${NODE_ID}
local node = nodeId()
local ep = redis.call('HMGET', KEYS[3], 'node', 'pend')
local held = ep[1]
if held == node then
  -- 다른 파드가 먼저 건너뛰었다. 그 건너뛰기를 붙은 복제본이 받았는지 아직 확인하지 않았으면 PENDING(부른 쪽이 확인한다)
  if ep[2] then return {'PENDING'} end
  return {'DONE'}
end
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
if now < tonumber(ARGV[4]) and redis.call('EXISTS', KEYS[1]) == 0 then
  redis.call('HSET', KEYS[3], 'node', node)
  extend(KEYS[3], ARGV[1])
  return {'DONE'}
end
local k = tonumber(ARGV[3])
if ARGV[6] == '1' and redis.call('HEXISTS', KEYS[4], 'lobby') == 0 then k = k + redis.call('SCARD', KEYS[6]) end
if ARGV[7] == '1' and now >= tonumber(ARGV[5]) and redis.call('HEXISTS', KEYS[4], '1') == 0 then k = k + redis.call('SCARD', KEYS[5]) end
local seq = tonumber(redis.call('GET', KEYS[1]) or '0')
local gen = redis.call('LLEN', KEYS[2]) + 1
redis.call('RPUSH', KEYS[2], (seq + 1) .. ':' .. (seq + k) .. ':' .. gen)
redis.call('INCRBY', KEYS[1], k)
redis.call('HSET', KEYS[3], 'node', node, 'pend', '1')
extend(KEYS[1], ARGV[1])
extend(KEYS[2], ARGV[2])
extend(KEYS[3], ARGV[1])
return {'SKIPPED', seq + 1, seq + k, gen + 1}
`;

// RB-05 복제 확인(ADR-0186): 부른 쪽이 연결 표지(CLIENT INFO) → 표시 Lua → INFO replication(붙은 온라인 복제본 수 n) → 같은 연결로 WAIT n
// → 연결 표지를 다시 견줌 → 지우기 Lua 순서로 돈다. 표시 Lua는 세대 키가 지금 노드 표지이고 pend가 있을 때만 wait에 서버 시각을 써, 이 연결의
// 쓰기가 그 노드의 복제 흐름에서 RB-05 쓰기 뒤에 오게 한다(WAIT는 이 연결이 쓴 것까지만 센다). 지우기 Lua는 표시한 그 노드에서, 세대 키가 아직
// 그 노드 표지일 때만 pend·wait을 지운다(사이에 다른 노드로 바뀌었으면 그 노드의 RB-05는 확인하지 않았다). KEYS: 1 epoch, 지우기 ARGV: 1 표시가 돌려준 노드 표지
// 돌려주는 값: 표시는 노드 표지(확인할 것이 있음)·0, 지우기는 지운 칸 수
export const RB05_MARK_LUA = `${NODE_ID}
local me = nodeId()
if redis.call('HGET', KEYS[1], 'node') ~= me or not redis.call('HGET', KEYS[1], 'pend') then return 0 end
local t = redis.call('TIME')
redis.call('HSET', KEYS[1], 'wait', tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000))
return me
`;
export const RB05_CLEAR_LUA = `${NODE_ID}
local me = nodeId()
if me ~= ARGV[1] or redis.call('HGET', KEYS[1], 'node') ~= me then return 0 end
return redis.call('HDEL', KEYS[1], 'pend', 'wait')
`;

// 회차 일정 사본 읽기(redis-event-schedules.ts, ADR-0181): HGETALL과 함께 세대 키를 맞춘다. 사본이 있으면 세대 키가 없을 때 지금 노드 ID를 쓰고,
// 서버 시각으로 오픈 전이고 카운터가 없는데 다르면 그 자리에서 바꾼다(번호가 나간 적이 없다. 오픈 시각이 오픈 뒤에 늦춰진 회차는 카운터가 있어 바꾸지 않는다).
// 그 밖에 다른 것은 진입 ②와 RB-05가 맡는다. 세대 키 수명은 순번 카운터와 같은 판매 종료 + 1일 = 공연 시작 시각이다. KEYS: 1 cfg, 2 epoch, 3 seq
export const SCHEDULE_LUA = `${EXTEND}${NODE_ID}
local cfg = redis.call('HGETALL', KEYS[1])
if #cfg == 0 then return cfg end
local opens, starts
for i = 1, #cfg, 2 do
  if cfg[i] == 'opensAtMs' then opens = tonumber(cfg[i + 1]) elseif cfg[i] == 'startsAtMs' then starts = tonumber(cfg[i + 1]) end
end
if opens and starts then
  local node = nodeId()
  local held = redis.call('HGET', KEYS[2], 'node')
  local t = redis.call('TIME')
  local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
  if not held or (held ~= node and now < opens and redis.call('EXISTS', KEYS[3]) == 0) then redis.call('HSET', KEYS[2], 'node', node) end
  extend(KEYS[2], starts)
end
return cfg
`;

// ③ enterRecord: 입장 키가 있으면 거절(FND-130이 넘긴 것). 값이 내 PENDING이거나 비었을 때만 {번호}:{세대}:{요청 ID}:{jny}:{vr}로 기록, 수명은 판매 종료.
// 같은 요청의 다른 기록이 있으면(같은 요청이 동시에 두 번) 먼저 기록된 값을, 같은 요청이 구간 안에서 먼저 묶음에 들었으면 그 토큰 해시를 돌려준다.
// OPS-190 원장은 q:dup(pid 해시 태그)와 슬롯이 달라 이 Lua에 넣지 않는다. RedisCluster는 한 스크립트의 키가 같은 슬롯이어야 하므로 별도 원장 Lua가 쓴다(ADR-0398)
export const RECORD_LUA = `
if redis.call('EXISTS', KEYS[2]) == 1 then return {'ADMITTED'} end
local v = redis.call('GET', KEYS[1])${OTHER_LEFT_IS_EMPTY('ARGV[1]')}
if v and v ~= 'PENDING:' .. ARGV[1] then
  local s, g, rq, jny, vr = string.match(v, ${RECORDED})
  if s and rq == ARGV[1] then return {'SAME', s, g, jny, vr} end
  local bh, brq = string.match(v, ${BATCHED})
  if bh and brq == ARGV[1] then return {'BATCH', bh} end
  return {'TAKEN'}
end
local tail = ''
if ARGV[7] and ARGV[7] ~= '' then tail = ':' .. ARGV[7] end
redis.call('SET', KEYS[1], ARGV[2] .. ':' .. ARGV[3] .. ':' .. ARGV[1] .. ':' .. ARGV[5] .. ':' .. ARGV[6] .. tail, 'PXAT', ARGV[4])
return {'RECORDED'}
`;

// ③ enterBatchRecord(OPEN[14]): 선점 값을 판매 종료까지 남는 묶음 기록으로 바꾼다. 입장 키도 본다. 기록된 토큰 해시를 돌려준다
// (같은 요청이 다른 토큰으로 먼저 기록했으면 그 해시라, 202의 결과 파일 경로가 사람 슬롯의 기록과 같다). 같은 요청이 구간 끝을 걸쳐
// 와서 먼저 번호를 기록했으면 그 기록을 돌려준다(SAME). OPS-190 원장은 pid 해시 태그와 슬롯이 달라 별도 원장 Lua가 쓴다(ADR-0398).
export const BATCH_RECORD_LUA = `
if redis.call('EXISTS', KEYS[2]) == 1 then return {'ADMITTED'} end
local v = redis.call('GET', KEYS[1])${OTHER_LEFT_IS_EMPTY('ARGV[1]')}
if v and v ~= 'PENDING:' .. ARGV[1] then
  local bh, brq = string.match(v, ${BATCHED})
  if bh and brq == ARGV[1] then return {'BATCHED', bh} end
  local s, g, rq, jny, vr = string.match(v, ${RECORDED})
  if s and rq == ARGV[1] then return {'SAME', s, g, jny, vr} end
  return {'TAKEN'}
end
redis.call('SET', KEYS[1], 'BATCH:1:' .. ARGV[2] .. ':' .. ARGV[1] .. ':' .. ARGV[3] .. ':' .. ARGV[4], 'PXAT', ARGV[5])
return {'BATCHED', ARGV[2]}
`;

// 결과 키가 없을 때 회차 슬롯에서 본다: 게시 전(PENDING), 참가자(MEMBER, 결과 키를 잃음), 참가자 목록에 없음(MISSING, SADD를 잃음)
export const BATCH_STATE_LUA = `
if redis.call('HEXISTS', KEYS[1], 'pub:1') == 0 then return 'PENDING' end
if redis.call('SISMEMBER', KEYS[2], ARGV[1]) == 1 then return 'MEMBER' end
return 'MISSING'
`;

// 다시 쓰기 청하기: admission-ctrl이 같은 입력으로 결과를 다시 쓰고 지운다. 값은 처음 청한 서버 시각이다
export const REQUEST_REPAIR_LUA = `
local t = redis.call('TIME')
redis.call('HSETNX', KEYS[1], 'repair:1', tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000))
return 1
`;

// 게시 뒤 같은 요청의 묶음 기록을 번호 기록으로 바꾼다. 이미 바뀌었으면(같은 요청의 동시 재시도) 그 기록을 돌려준다.
// OPS-190 원장의 번호 승격은 별도 원장 Lua가 한다(pid 해시 태그와 슬롯이 다르다, ADR-0398).
export const CONVERT_LUA = `
local v = redis.call('GET', KEYS[1])
if not v then return {'GONE'} end
local bh, brq, bjny, bvr = string.match(v, ${BATCHED})
if bh and brq == ARGV[1] and bh == ARGV[2] then
  local tail = ''
  if ARGV[6] and ARGV[6] ~= '' then tail = ':' .. ARGV[6] end
  redis.call('SET', KEYS[1], ARGV[3] .. ':' .. ARGV[4] .. ':' .. ARGV[1] .. ':' .. bjny .. ':' .. bvr .. tail, 'PXAT', ARGV[5])
  return {'RECORDED', ARGV[3], ARGV[4], bjny, bvr}
end
local s, g, rq, jny, vr = string.match(v, ${RECORDED})
if s and rq == ARGV[1] then return {'RECORDED', s, g, jny, vr} end
return {'GONE'}
`;

// batchMissing: 결과에 없는 같은 요청의 묶음 기록을 지운다
export const DROP_BATCH_LUA = `
local v = redis.call('GET', KEYS[1])
if not v then return 0 end
local bh, brq = string.match(v, ${BATCHED})
if bh and brq == ARGV[1] and bh == ARGV[2] then redis.call('DEL', KEYS[1]) return 1 end
return 0
`;

// pid 키 전환(docs/features/queue-admission.md §3 'pid 키 전환 기간'의 첫 구현, BUILD_ORDER BOT-025): 두 pid의 사람 키는 해시 슬롯이 달라
// 한 Lua로 묶지 못한다. 앞 키에서 이 요청의 값(번호 기록·묶음 기록)과 수명을 읽고(READ_OWN), 다른 키가 비었거나 이 요청의 값일 때만 옮겨 쓴다(MIRROR).
// 다른 요청의 값이 있으면 TAKEN, 입장 키가 있으면 ADMITTED다. 옮기지 못하면 앞 키의 이 요청 값을 지운다(DROP_OWN, 선점도 지운다)
export const READ_OWN_LUA = `
local v = redis.call('GET', KEYS[1])
if not v then return {} end
local s, g, rq = string.match(v, ${RECORDED})
local bh, brq = string.match(v, ${BATCHED})
if (s and rq == ARGV[1]) or (bh and brq == ARGV[1]) then return {v, redis.call('PEXPIRETIME', KEYS[1])} end
return {}
`;

export const MIRROR_LUA = `
if redis.call('EXISTS', KEYS[2]) == 1 then return 'ADMITTED' end
local v = redis.call('GET', KEYS[1])${OTHER_LEFT_IS_EMPTY('ARGV[3]')}
if v and v ~= 'PENDING:' .. ARGV[3] then
  local s, g, rq = string.match(v, ${RECORDED})
  local bh, brq = string.match(v, ${BATCHED})
  if not ((s and rq == ARGV[3]) or (bh and brq == ARGV[3])) then return 'TAKEN' end
end
if tonumber(ARGV[2]) > 0 then
  redis.call('SET', KEYS[1], ARGV[1], 'PXAT', ARGV[2])
else
  redis.call('SET', KEYS[1], ARGV[1])
end
return 'COPIED'
`;

export const DROP_OWN_LUA = `
local v = redis.call('GET', KEYS[1])
if not v then return 0 end
local own = v == 'PENDING:' .. ARGV[1]
if not own then
  local s, g, rq = string.match(v, ${RECORDED})
  local bh, brq = string.match(v, ${BATCHED})
  own = (s and rq == ARGV[1]) or (bh and brq == ARGV[1])
end
if own then redis.call('DEL', KEYS[1]) return 1 end
return 0
`;

// 번호를 아무도 갖지 못했을 때(기록 실패·pid 키 충돌) 빠진 번호 비트맵에 그 번호를 켜고 수명을 늦은 쪽으로만 늘린다. KEYS: 1 removed. ARGV: 1 번호, 2 비트맵 수명
export const MARK_REMOVED_LUA = `${EXTEND}
redis.call('SETBIT', KEYS[1], ARGV[1], 1)
extend(KEYS[1], ARGV[2])
return 1
`;

// 빠진 번호 비트맵은 회차 일정 사본처럼(판매 종료 + 1일), q:{event:E}:verify는 q:dup처럼(판매 종료) 지운다(docs/data.md §3)
// 로비 참가 ③(ADR-0231 결정 3): 서버 시각과 로비 표시를 같은 Lua에서 본 뒤 참가자에 넣는다. 표시가 선 뒤에는 넣지 않아 고정한 목록이 바뀌지 않는다(Q-T52⑤).
// 추가 검증이면 verify에 VERIFYING 값을 쓴다(이미 있으면 그대로).
// KEYS: 1 batch_done, 2 lobby_members, 3 verify. ARGV: 1 오픈 시각, 2 로비 개방 시각, 3 토큰 해시, 4 참가자 목록 수명, 5 verify 값(없으면 빈 글자), 6 verify 수명
export const ADD_LOBBY_MEMBER_LUA = `${EXTEND}
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
if now >= tonumber(ARGV[1]) or redis.call('HEXISTS', KEYS[1], 'lobby') == 1 then return 'CLOSED' end
if now < tonumber(ARGV[2]) then return 'NOT_OPEN' end
redis.call('SADD', KEYS[2], ARGV[3])
extend(KEYS[2], ARGV[4])
if ARGV[5] ~= '' then
  redis.call('HSETNX', KEYS[3], ARGV[3], ARGV[5])
  extend(KEYS[3], ARGV[6])
end
return 'ADDED'
`;
// 로비 창 보기(읽기만, ADR-0231 결정 3): 공시 기록을 만들거나 위험 판정을 부르기 전에 서버 시각으로 창을 본다.
// 판매 자격(ADR-0265 결정 2·5): 창 안이면 같은 Lua에서 고른 명단 키의 표지·구성원을 계정 ID로 대조한다. 표지가 없는 명단이 하나라도 있고 그 계정이 어느 사본에도 없으면
// COPY_MISSING(없는 명단 키를 함께 돌려준다), 명단 밖이면 DENIED다. 구성원 0명인 명단은 표지만 있으므로 DENIED다.
// KEYS: 1 batch_done, 그 뒤 명단 키마다 (eligv, elig). ARGV: 1 오픈 시각, 2 로비 개방 시각, 3 계정 ID(없으면 대조하지 않음), 그 뒤 명단 키 이름(KEYS와 같은 차례)
export const LOBBY_WINDOW_LUA = `
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
if now >= tonumber(ARGV[1]) or redis.call('HEXISTS', KEYS[1], 'lobby') == 1 then return {'CLOSED'} end
if now < tonumber(ARGV[2]) then return {'NOT_OPEN'} end
if ARGV[3] then
  local allowed = false
  local missing = {}
  for i = 2, #KEYS, 2 do
    if redis.call('EXISTS', KEYS[i]) == 0 then
      missing[#missing + 1] = ARGV[3 + math.floor(i / 2)]
    elseif redis.call('SISMEMBER', KEYS[i + 1], ARGV[3]) == 1 then
      allowed = true
    end
  end
  if allowed then return {'OPEN'} end
  local out = {'COPY_MISSING'}
  for _, k in ipairs(missing) do out[#out + 1] = k end
  if #missing == 0 then out[1] = 'DENIED' end
  return out
end
return {'OPEN'}
`;
// 되돌리기: 표시가 선 뒤에는 고정한 목록을 바꾸지 않는다(§3 '표시가 선 뒤에는'). 대신 주인 없는 자리임을 verify에 ORPHAN으로 적어 게시 때 빠진 번호가 되게 한다(추가 검증 값이 있으면 그대로 둔다. 그 값도 게시 때 빠진 번호가 된다).
// KEYS: 1 batch_done, 2 lobby_members, 3 verify. ARGV: 1 토큰 해시, 2 verify 수명(판매 종료)
export const REMOVE_LOBBY_MEMBER_LUA = `${EXTEND}
if redis.call('HEXISTS', KEYS[1], 'lobby') == 1 then
  local t = redis.call('TIME')
  redis.call('HSETNX', KEYS[3], ARGV[1], 'ORPHAN:' .. string.format('%.0f', tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)))
  extend(KEYS[3], ARGV[2])
  return 0
end
redis.call('SREM', KEYS[2], ARGV[1])
redis.call('HDEL', KEYS[3], ARGV[1])
return 1
`;
// 로비 참가 ④: q:dup이 내 PENDING이거나 비었을 때만 LOBBY 기록으로 바꾼다. OPS-190 원장은 별도 원장 Lua가 쓴다(ADR-0398).
// KEYS: 1 q:dup, 2 q:adm. ARGV: 1 새 값, 2 요청 ID, 3 수명(판매 종료)
export const RECORD_LOBBY_LUA = `
if redis.call('EXISTS', KEYS[2]) == 1 then return 'ADMITTED' end
local v = redis.call('GET', KEYS[1])${OTHER_LEFT_IS_EMPTY('ARGV[2]')}
if v and v ~= 'PENDING:' .. ARGV[2] then return 'TAKEN' end
redis.call('SET', KEYS[1], ARGV[1], 'PXAT', ARGV[3])
return 'RECORDED'
`;
// 로비 참가 ④의 되돌리기: 값이 이 요청의 LOBBY 기록일 때만 지운다. KEYS: 1 q:dup. ARGV: 1 지울 값
export const DROP_LOBBY_LUA = `
if redis.call('GET', KEYS[1]) == ARGV[1] then redis.call('DEL', KEYS[1]) return 1 end
return 0
`;

// OPS-190 사람별 대기 원장 쓰기(ADR-0398). q:dup(pid 해시 태그)와 슬롯이 달라 진입 Lua와 분리한다.
// KEYS: 1 entryidx, 2 entrymeta. ARGV: 1 queueEntryId, 2 entrymeta 값, 3 인덱스 점수(번호, 로비는 0), 4 만료
export const ENTER_LEDGER_LUA = `
redis.call('HSET', KEYS[2], ARGV[1], ARGV[2])
redis.call('ZADD', KEYS[1], ARGV[3], ARGV[1])
redis.call('PEXPIREAT', KEYS[1], ARGV[4])
redis.call('PEXPIREAT', KEYS[2], ARGV[4])
return 1
`;

// 묶음→번호 승격(ADR-0398): entrymeta의 세 번째 칸(번호)만 새 번호로 바꾸고, 인덱스 점수와 두 키의 수명을 함께 옮긴다. 값이 깨졌으면 아무것도 하지 않는다
// KEYS: 1 entryidx, 2 entrymeta. ARGV: 1 queueEntryId, 2 번호, 3 만료
export const PROMOTE_LEDGER_LUA = `
local m = redis.call('HGET', KEYS[2], ARGV[1])
if m then
  local a, b, c, d, e, f, g = string.match(m, '^([^|]*)|([^|]*)|([^|]*)|([^|]*)|([^|]*)|([^|]*)|([^|]*)$')
  if a then
    redis.call('HSET', KEYS[2], ARGV[1], a .. '|' .. b .. '|' .. ARGV[2] .. '|' .. d .. '|' .. e .. '|' .. f .. '|' .. g)
    redis.call('ZADD', KEYS[1], ARGV[2], ARGV[1])
    redis.call('PEXPIREAT', KEYS[1], ARGV[3])
    redis.call('PEXPIREAT', KEYS[2], ARGV[3])
  end
end
return 1
`;
// 대기 취소의 번호 돌리기(명세 leave, ADR-0233): 빠진 번호 비트 켜기와 곧 입장 대기열에서 빼기가 한 Lua다. 입장 Lua는 비트를 먼저 보므로 이 뒤에는 곧 입장에 다시 들지 않는다.
// VERIFYING·PASSED를 지워 취소한 대기표가 입장 확정에서 추가 검증 중이나 통과로 읽히지 않게 한다(BLOCKED·ORPHAN은 둔다).
// KEYS: 1 removed, 2 verify, 3 soon, 4 soon_at, 5 soon_first. ARGV: 1 번호, 2 해시(없으면 빈 글자), 3 비트맵 수명
export const LEAVE_NUMBER_LUA = `${EXTEND}
redis.call('SETBIT', KEYS[1], ARGV[1], 1)
extend(KEYS[1], ARGV[3])
if ARGV[2] ~= '' then
  local v = redis.call('HGET', KEYS[2], ARGV[2])
  if v and (string.sub(v, 1, 10) == 'VERIFYING:' or string.sub(v, 1, 7) == 'PASSED:') then redis.call('HDEL', KEYS[2], ARGV[2]) end
  redis.call('ZREM', KEYS[3], ARGV[2])
  redis.call('ZREM', KEYS[4], ARGV[2])
  redis.call('HDEL', KEYS[5], ARGV[2])
end
return 1
`;
// 로비·묶음 참가의 취소(ADR-0233): 표시가 서기 전이면 목록에서 빼고, 선 뒤면 목록을 바꾸지 않고 ORPHAN을 적는다. 게시는 결과 키를 쓴 뒤 ORPHAN을 읽고, 취소는 ORPHAN을 쓴 뒤 결과 키를 읽는다.
// BLOCKED는 §7의 차단 사유라 덮지 않는다(게시가 BLOCKED도 돌린다). ORPHAN을 적으면 batch_done의 orphan:{구간}을 함께 써서, 게시가 묶음의 해시를 다 읽지 않고도 ORPHAN이 있는지 안다.
// KEYS: 1 batch_done, 2 목록, 3 verify. ARGV: 1 표시 칸(lobby·1), 2 토큰 해시, 3 verify 수명, 4 창 끝(0이면 보지 않는다). 돌려주는 값: REMOVED·FIXED·CLOSED
export const LEAVE_MEMBER_LUA = `${EXTEND}
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
local fixed = redis.call('HEXISTS', KEYS[1], ARGV[1]) == 1
if tonumber(ARGV[4]) > 0 and (fixed or now >= tonumber(ARGV[4])) then return 'CLOSED' end
if not fixed then
  redis.call('SREM', KEYS[2], ARGV[2])
  redis.call('HDEL', KEYS[3], ARGV[2])
  return 'REMOVED'
end
local v = redis.call('HGET', KEYS[3], ARGV[2])
if not v or (string.sub(v, 1, 7) ~= 'ORPHAN:' and string.sub(v, 1, 8) ~= 'BLOCKED:') then
  redis.call('HSET', KEYS[3], ARGV[2], 'ORPHAN:' .. string.format('%.0f', now))
  extend(KEYS[3], ARGV[3])
end
redis.call('HSET', KEYS[1], 'orphan:' .. ARGV[1], '1')
return 'FIXED'
`;
// 사람 키 바꾸기(ADR-0233): 값이 ARGV[1]일 때만 ARGV[2]로 바꾸고 수명은 그대로 둔다. KEYS: 1 q:dup
export const SWAP_HELD_LUA = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  redis.call('SET', KEYS[1], ARGV[2], 'KEEPTTL')
  return 1
end
return 0
`;
// 셔플 공시 기록 쓰기(ADR-0231 결정 6): 구간의 칸이 비어 있을 때만 쓰고 수명을 늘린다. 공시 시각은 파드 시계가 아니라 Redis 시각이다. 지금 값을 돌려준다.
// KEYS: 1 shuffle. ARGV: 1 구간, 2 커밋, 3 라운드, 4 봉인 시드, 5 체인, 6 알고리즘 판, 7 수명
export const WRITE_COMMIT_LUA = `${EXTEND}
local g = ARGV[1]
if redis.call('HEXISTS', KEYS[1], 'commit:' .. g) == 0 then
  local t = redis.call('TIME')
  local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
  redis.call('HSET', KEYS[1], 'commit:' .. g, ARGV[2], 'round:' .. g, ARGV[3], 'sealed:' .. g, ARGV[4], 'at:' .. g, string.format('%.0f', now), 'chain', ARGV[5], 'algo', ARGV[6])
  extend(KEYS[1], ARGV[7])
end
return redis.call('HMGET', KEYS[1], 'commit:' .. g, 'round:' .. g, 'sealed:' .. g, 'at:' .. g)
`;
// 고위험 진입: 빠진 번호 비트를 켜고 verify에 VERIFYING 값을 HSETNX로 쓴다(이미 있으면 그대로).
// KEYS: 1 removed, 2 verify. ARGV: 1 번호, 2 대기표 해시, 3 verify 값, 4 비트맵 수명, 5 verify 수명
export const MARK_VERIFYING_LUA = `${EXTEND}
redis.call('SETBIT', KEYS[1], ARGV[1], 1)
redis.call('HSETNX', KEYS[2], ARGV[2], ARGV[3])
extend(KEYS[1], ARGV[4])
extend(KEYS[2], ARGV[5])
return 1
`;

/**
 * 탈퇴 계정의 사람 키 만료 당기기(docs/features/queue-admission.md §3 '탈퇴 계정의 사람 키', BUILD_ORDER BOT-037).
 * KEYS = 한 pid의 q:dup·q:adm(회차마다, 해시 태그가 pid라 한 슬롯), ARGV[1] = 기한(밀리초 Unix 시각).
 * LT라 이미 더 일찍 지워질 키는 그대로이고, 없는 키는 만들지 않는다. 기한이 지났으면 바로 지워진다. 만료를 건 키 수를 돌려준다
 */
export const EXPIRE_BY_LUA = `
local n = 0
for i = 1, #KEYS do
  n = n + redis.call('PEXPIREAT', KEYS[i], ARGV[1], 'LT')
end
return n
`;
