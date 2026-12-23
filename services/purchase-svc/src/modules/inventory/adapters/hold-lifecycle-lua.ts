// 홀드 다시 읽기·해제·연장·좌석 바꾸기·주문 표시, 구매 세션의 홀드 좌석 목록 읽기·닫기, 결제 정지 옮기기·되돌리기 Lua의 계약(docs/features/seat-hold.md §5 '해제·연장·다시 읽기와 결제 정지 멈춤의 첫 구현',
// §3 '구매 세션의 홀드 좌석 목록과 첫 홀드 표시', docs/data.md §3, ADR-0254·0512, BUILD_ORDER HOT-070).
// 규칙은 hold-lua.ts와 같다: 첫 줄 `#!lua`, 키는 모두 KEYS(회차 해시 태그 하나의 슬롯), Redis TIME 한 번, 큰 정수는 string.format('%.0f'), 검사를 모두 마친 뒤에만 쓴다.
// 세대 확인 ensureEpoch는 쓰기 앞에서 돈다(ADR-0210). 형이 틀린 키는 쓰지 않고 'ERR PEAKET_CORRUPT_KEY {키}'다.
//
// HELD_SEATS_LUA(no-writes): KEYS 1 epoch 2 holds:{구매 세션}. ARGV 1 holdId
//   → {'OK', 목록 글} | {'NOT_FOUND'}(h:{holdId} 칸이 없음) | {'NOT_READY'}(세대 키의 epoch 칸이 없음. 목록은 보지 않는다)
//   앱이 목록 holds:{구매 세션}(칸은 hold-lua.ts KEYS 11)에서 홀드 하나의 좌석을 찾는 읽기다. 목록은 세대 키와 같은 슬롯이라, 슬롯을 통째로 잃으면 함께 사라지고 다시 만들기가 끝나야 돌아온다.
//   둘을 따로 읽으면 그 틈에 살아 있는 홀드를 없다고 읽을 수 있어 한 번에 본다(ADR-0512 결정 5). 세션 끝 표시 end는 보지 않는다. 키·인자 수가 다르면 'ERR PEAKET_BAD_INPUT …'.
//
// 목록 대조(다시 읽기·해제·연장·결제 화면 진입·바꾸기, ADR-0512 결정 3): 이 Lua들의 좌석 KEYS는 앱이 목록에서 먼저 읽은 좌석이다(HELD_SEATS_LUA. 세션 끝과 예매 제한의 해제는 닫기 Lua와 HGETALL로 그 세션의 목록을 통째로 읽는다). 읽은 뒤 같은 세션의 다른 요청이 목록을 바꿨으면 여기 없는 좌석이 남을 수 있으므로, 좌석을 보기 전에 h:{holdId}의 지금 글을 앱이 읽은 목록 글(ARGV)과 견준다:
//   칸이 없음 → {'NOT_FOUND'}, 글이 다름 → {'LIST_CHANGED'}(쓰지 않는다. 앱이 목록부터 다시 읽어 부른다).
//   세션 끝 표시 end는 바꾸기만 본다(닫은 뒤에도 그 세션의 홀드를 읽고 풀어야 한다).
//
// HOLD_READ_LUA(no-writes): KEYS 1 epoch 2 holds:{구매 세션} 3.. hold:{좌석}. ARGV 1 holdId 2 owner 3 psid 4 앱이 읽은 목록 글
//   → {'OK', 만료 글, '1'|'0'(연장했나), 토큰 글, '1'|'0'(시간이 멈췄나)} | {'NOT_FOUND'} | {'LIST_CHANGED'} | {'NOT_READY'}
//   좌석마다 holdId·owner·psid·kind(FAN)가 같아야 한다. pin이면 시각을 보지 않는다. rem이 있으면(멈춤) 만료 = 지금 + rem, 아니면 exp이고 지났으면 NOT_FOUND. 만료는 좌석 가운데 가장 이른 값이다.
//
// HOLD_RELEASE_LUA: KEYS 1 bitmap 2 expiry 3 quota:{account} 4 stream 5 epoch 6 secver 7 rel:{account} 8 ordered 9 paused 10 holds:{구매 세션} 11.. hold:{좌석}
//   ARGV 1 account 2 holdId 3 psid 4 다시 잡기 대기 ms 5 keepUntil ms 6 구역 채널 앞머리 7 앱이 읽은 목록 글 8 + 6(i − 1) ..: 좌석 i의 6칸(hold-lua.ts와 같다)
//        맨 끝(선택) '1' = leavePinned(묶인 좌석은 두고 나머지를 푼다). 그 밖의 값이나 개수는 'ERR PEAKET_RELEASE_ARGS …'
//   → {'OK', 푼 수} | {'NOT_FOUND'} | {'LIST_CHANGED'} | {'PINNED'} | {'NOT_READY'}. 시간이 지났어도 Hash가 있으면 푼다. 풀면서 목록의 h:{holdId}도 지운다.
//   하나라도 묶였으면(pin) 홀드 전체가 PINNED다(사용자의 해제). leavePinned면(세션 끝·예매 제한) 묶이지 않은 좌석만 풀고 목록에는 묶인 좌석만 앱이 읽은 차례로 남긴다.
//   주문 확인과 바꾸기가 겹쳐 일부만 묶인 홀드를 통째로 건너뛰면 나머지가 만료까지 남기 때문이다. 이때 PINNED는 풀 좌석이 없고 묶인 좌석만 있다는 뜻이다.
//
// HOLD_EXTEND_LUA: KEYS 1 expiry 2 epoch 3 holds:{구매 세션} 4.. hold:{좌석}. ARGV 1 account 2 holdId 3 psid 4 연장 ms 5 앱이 읽은 목록 글
//   → {'OK', 새 만료 글, 토큰 글} | {'NOT_FOUND'} | {'LIST_CHANGED'} | {'ALREADY'} | {'PINNED'} | {'NOT_READY'}. 목록에는 쓰지 않는다.
//
// HOLD_GRACE_LUA: 같은 KEYS·ARGV. 1회 연장 표지(ext)를 보고 쓰지 않고 만료만 더한다(결제 화면 진입 3분).
//   → {'OK', 새 만료 글, 토큰 글} | {'NOT_FOUND'} | {'LIST_CHANGED'} | {'PINNED'} | {'NOT_READY'}
//
// HOLD_AMEND_LUA: 아래 원문 앞에 적는다.
//
// CLOSE_SESSION_HOLDS_LUA: KEYS 1 holds:{구매 세션}. ARGV 1 끝 표시를 남길 시간 ms
//   → holdId, 좌석 글, holdId, 좌석 글 …의 평평한 배열(h: 칸이 없으면 빈 배열. 망가진 칸도 그대로 주고 거르는 것은 앱이다).
//   목록을 읽고 end 1을 쓴 뒤 수명을 지금 + ARGV 1로 다시 건다(더 늦었어도 줄인다). h: 칸은 지우지 않는다: 이어서 푸는 해제 Lua가 견준다.
//   세대 키는 보지 않는다(회차를 다시 만드는 중에 끝난 세션도 닫는다). 인자가 틀리면 'ERR PEAKET_CLOSE_ARGS …'.
//
// HOLD_MARK_ORDERED_LUA: KEYS 1 ordered 2 epoch 3.. hold:{좌석}. ARGV 1 account 2 holdId 3 psid 4 maxStay ms 5 keepUntil ms 6.. 좌석 색인
//   → {'OK', 넣은 수} | {'NOT_FOUND'} | {'NOT_READY'}. 소유가 하나라도 다르면 아무것도 쓰지 않는다. pin이면 넣지 않는다.
//
// HOLD_FREEZE_LUA: KEYS 1 ordered 2 expiry 3 paused 4 epoch 5.. hold:{좌석}. ARGV 1 정지 시작 ms 2 keepUntil ms 3.. 좌석 색인
//   → {'OK', 옮긴 수, 뺀 수, 망가진 수} | {'NOT_READY'}. 좌석마다 Hash·ordAt·maxStay·exp를 보고 옮기거나 ordered에서만 뺀다(큰 집합을 훑지 않는다).
//
// HOLD_THAW_LUA: KEYS 1 paused 2 expiry 3 ordered 4 epoch 5.. hold:{좌석}. ARGV 1 keepUntil ms 2.. 좌석 색인
//   → {'OK', 되돌린 수, 뺀 수, 망가진 수} | {'NOT_READY'}
import { ENSURE_EPOCH } from './hold-lua.js';

/** 안전한 정수의 끝(2^53 − 1). 토큰이 이보다 크면 쓰지 않는다 */
const MAX_SAFE = '9007199254740991';

const INT_TEXT = `
local function int(x)
  return string.format('%.0f', x)
end
`;
const EXTEND = `
local function extend(key, ms)
  if redis.call('PEXPIRETIME', key) < ms then redis.call('PEXPIREAT', key, int(ms)) end
end
`;
const GUARDS = `
local function corrupt(key)
  return redis.error_reply('ERR PEAKET_CORRUPT_KEY ' .. key)
end
local function typed(key, want)
  local ty = redis.call('TYPE', key).ok
  return ty == 'none' or ty == want
end
local function canon(v)
  return v == '0' or (#v <= 18 and string.match(v, '^[1-9]%d*$') ~= nil)
end
local function msOf(v)
  if not v or #v > 16 or not string.match(v, '^[0-9]+$') or (#v > 1 and string.sub(v, 1, 1) == '0') then return nil end
  return tonumber(v)
end
`;
/** 목록 대조 도우미(위 계약의 '목록 대조'). 형은 부르는 Lua가 먼저 본다 */
const LIST_STOP = `
-- 목록의 지금 글이 앱이 읽은 글과 같으면 nil, 아니면 돌려줄 거절
local function listStop(key, holdId, seen)
  local text = redis.call('HGET', key, 'h:' .. holdId)
  if not text then return {'NOT_FOUND'} end
  if text ~= seen then return {'LIST_CHANGED'} end
  return nil
end
`;

/** 목록에서 홀드 하나의 좌석을 찾는 Lua(위 계약). 첫 줄이 `#!lua flags=no-writes`다 */
export const HELD_SEATS_LUA = `#!lua flags=no-writes
${GUARDS}
if #KEYS ~= 2 or #ARGV ~= 1 then return redis.error_reply('ERR PEAKET_BAD_INPUT held-seats KEYS ' .. #KEYS .. ' ARGV ' .. #ARGV) end
if not redis.call('HGET', KEYS[1], 'epoch') then return {'NOT_READY'} end
if not typed(KEYS[2], 'hash') then return corrupt(KEYS[2]) end
local text = redis.call('HGET', KEYS[2], 'h:' .. ARGV[1])
if not text then return {'NOT_FOUND'} end
return {'OK', text}
`;

/** 홀드 다시 읽기 Lua(위 계약). 첫 줄이 `#!lua flags=no-writes`다 */
export const HOLD_READ_LUA = `#!lua flags=no-writes
${INT_TEXT}${GUARDS}${LIST_STOP}
if #KEYS < 3 or #ARGV ~= 4 then return redis.error_reply('ERR PEAKET_BAD_INPUT hold-read seats') end
if not redis.call('HGET', KEYS[1], 'epoch') then return {'NOT_READY'} end
if not typed(KEYS[2], 'hash') then return corrupt(KEYS[2]) end
local stop = listStop(KEYS[2], ARGV[1], ARGV[4])
if stop then return stop end
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
local earliest = nil
local extended = '0'
local fence = nil
local fenceNum = 0
local frozen = '0'
for i = 3, #KEYS do
  if not typed(KEYS[i], 'hash') then return corrupt(KEYS[i]) end
  local h = redis.call('HMGET', KEYS[i], 'holdId', 'owner', 'psid', 'exp', 'ext', 'fence', 'pin', 'rem', 'kind')
  if not h[1] or h[1] ~= ARGV[1] or h[2] ~= ARGV[2] or h[3] ~= ARGV[3] or h[9] ~= 'FAN' then return {'NOT_FOUND'} end
  local exp = msOf(h[4])
  if not exp or not h[6] or not string.match(h[6], '^[1-9]%d*$') then return corrupt(KEYS[i]) end
  local at = exp
  if h[8] then
    local rem = msOf(h[8])
    if not rem then return corrupt(KEYS[i]) end
    at = now + rem
    frozen = '1'
  elseif h[7] == '1' then
    -- 결제 접수 뒤 묶인 홀드: 지난 exp로 화면이 만료 처리하지 않게 앞 시각으로 답한다(표시만, 만료 인덱스에 없다)
    at = math.max(exp, now + 60000)
    frozen = '1'
  elseif exp <= now then
    return {'NOT_FOUND'}
  end
  if earliest == nil or at < earliest then earliest = at end
  if h[5] and h[5] ~= '0' then extended = '1' end
  local fn = tonumber(h[6])
  if fn > fenceNum then fenceNum = fn; fence = h[6] end
end
return {'OK', int(earliest), extended, fence, frozen}
`;

/** 홀드 해제 Lua(위 계약) */
export const HOLD_RELEASE_LUA = `#!lua
${INT_TEXT}${EXTEND}${GUARDS}${LIST_STOP}${ENSURE_EPOCH}
local n = #KEYS - 10
local leavePinned = #ARGV == 8 + 6 * n and ARGV[#ARGV] == '1'
if n < 1 or (#ARGV ~= 7 + 6 * n and not leavePinned) then
  return redis.error_reply('ERR PEAKET_RELEASE_ARGS KEYS ' .. #KEYS .. ' ARGV ' .. #ARGV)
end
local function at(i, k)
  return ARGV[7 + 6 * (i - 1) + k]
end
local t = redis.call('TIME')
local nowSec = tonumber(t[1])
local now = nowSec * 1000 + math.floor(tonumber(t[2]) / 1000)
local ep = readEpoch(KEYS[5])
if not ep then return {'NOT_READY'} end
local function decided(r)
  ensureEpoch(ep, nowSec)
  return r
end
local keep = tonumber(ARGV[5])
if not keep or keep <= now then return redis.error_reply('ERR PEAKET_KEEP_UNTIL_PAST keepUntil ' .. ARGV[5] .. ' now ' .. int(now)) end
for _, kt in ipairs({{KEYS[1], 'string'}, {KEYS[2], 'zset'}, {KEYS[4], 'stream'}, {KEYS[6], 'hash'}, {KEYS[7], 'zset'}, {KEYS[8], 'zset'}, {KEYS[9], 'zset'}, {KEYS[10], 'hash'}}) do
  if not typed(kt[1], kt[2]) then return corrupt(kt[1]) end
end
for i = 1, n do
  if not typed(KEYS[10 + i], 'hash') then return corrupt(KEYS[10 + i]) end
end
local stop = listStop(KEYS[10], ARGV[2], ARGV[7])
if stop then return decided(stop) end
local idx = {}
local probe = {}
for i = 1, n do
  idx[i] = at(i, 1)
  probe[#probe + 1] = 'GET'
  probe[#probe + 1] = 'u1'
  probe[#probe + 1] = idx[i]
end
local bits = redis.call('BITFIELD_RO', KEYS[1], unpack(probe))
local freed = {}
local hashes = {}
-- 묶인 좌석의 ID(목록에 적힌 차례)
local pinned = {}
for i = 1, n do
  if bits[i] == 1 then
    local h = redis.call('HMGET', KEYS[10 + i], 'holdId', 'owner', 'psid', 'fence', 'exp', 'kind', 'pin')
    if h[1] == ARGV[2] and h[2] == ARGV[1] and h[3] == ARGV[3] and h[6] == 'FAN' then
      if h[7] == '1' then
        pinned[#pinned + 1] = at(i, 4)
      else
        freed[#freed + 1] = i
        hashes[i] = h
      end
    end
  end
end
local k = #freed
if #pinned > 0 and (k == 0 or not leavePinned) then return decided({'PINNED'}) end
if k == 0 then return decided({'NOT_FOUND'}) end
local heldText = redis.call('GET', KEYS[3]) or '0'
if not canon(heldText) then return corrupt(KEYS[3]) end
local sections = {}
local seen = {}
for _, i in ipairs(freed) do
  local sec = at(i, 2)
  if not seen[sec] then
    seen[sec] = true
    sections[#sections + 1] = sec
  end
end
local secNow = redis.call('HMGET', KEYS[6], unpack(sections))
for j = 1, #sections do
  if secNow[j] and not canon(secNow[j]) then return corrupt(KEYS[6]) end
end
local seatEpoch = ensureEpoch(ep, nowSec)
local clear = {}
local dels = {}
local members = {}
for _, i in ipairs(freed) do
  clear[#clear + 1] = 'SET'
  clear[#clear + 1] = 'u1'
  clear[#clear + 1] = idx[i]
  clear[#clear + 1] = '0'
  dels[#dels + 1] = KEYS[10 + i]
  members[#members + 1] = idx[i]
end
redis.call('BITFIELD', KEYS[1], unpack(clear))
redis.call('DEL', unpack(dels))
if #pinned > 0 then
  redis.call('HSET', KEYS[10], 'h:' .. ARGV[2], table.concat(pinned, ','))
else
  redis.call('HDEL', KEYS[10], 'h:' .. ARGV[2])
end
redis.call('ZREM', KEYS[2], unpack(members))
redis.call('ZREM', KEYS[8], unpack(members))
redis.call('ZREM', KEYS[9], unpack(members))
local left = tonumber(heldText) - k
if left <= 0 then
  redis.call('DEL', KEYS[3])
else
  redis.call('SET', KEYS[3], int(left), 'KEEPTTL')
end
-- 방금 놓은 좌석(지난 점수 지우기 → 지금 + 대기 → 수명 = 대기)
local relScore = int(now + tonumber(ARGV[4]))
redis.call('ZREMRANGEBYSCORE', KEYS[7], '-inf', int(now))
local z = {}
for _, i in ipairs(freed) do
  z[#z + 1] = relScore
  z[#z + 1] = idx[i]
end
redis.call('ZADD', KEYS[7], unpack(z))
redis.call('PEXPIRE', KEYS[7], ARGV[4])
local version = {}
local deltas = {}
for _, sec in ipairs(sections) do
  version[sec] = redis.call('HINCRBY', KEYS[6], sec, 1)
  deltas[sec] = {}
end
for _, i in ipairs(freed) do
  local d = deltas[at(i, 2)]
  d[#d + 1] = at(i, 3) .. ':0'
end
local nowText = int(now)
for _, i in ipairs(freed) do
  local h = hashes[i]
  redis.call('XADD', KEYS[4], '*',
    'type', 'RELEASED', 'seatIdx', idx[i], 'seatId', at(i, 4), 'tierId', at(i, 5), 'sectionId', at(i, 6),
    'holdId', h[1], 'holdKind', h[6], 'purchaseSessionId', h[3] or '', 'accountId', h[2],
    'fencingToken', h[4] or '', 'sectionVersion', int(version[at(i, 2)]), 'seatEpoch', seatEpoch,
    'occurredAtMs', nowText, 'expiresAtMs', h[5] or '')
end
for _, sec in ipairs(sections) do
  redis.call('SPUBLISH', ARGV[6] .. sec, '1 ' .. seatEpoch .. ' ' .. sec .. ' ' .. int(version[sec]) .. ' ' .. nowText .. ' ' .. table.concat(deltas[sec], ' '))
end
extend(KEYS[4], keep)
extend(KEYS[6], keep)
return {'OK', k}
`;

/** 홀드 1회 연장 Lua(위 계약) */
export const HOLD_EXTEND_LUA = `#!lua
${INT_TEXT}${GUARDS}${LIST_STOP}${ENSURE_EPOCH}
local n = #KEYS - 3
if n < 1 or #ARGV ~= 5 then return redis.error_reply('ERR PEAKET_EXTEND_ARGS') end
local t = redis.call('TIME')
local nowSec = tonumber(t[1])
local now = nowSec * 1000 + math.floor(tonumber(t[2]) / 1000)
local ep = readEpoch(KEYS[2])
if not ep then return {'NOT_READY'} end
if not typed(KEYS[1], 'zset') then return corrupt(KEYS[1]) end
if not typed(KEYS[3], 'hash') then return corrupt(KEYS[3]) end
local stop = listStop(KEYS[3], ARGV[2], ARGV[5])
if stop then return stop end
local add = tonumber(ARGV[4])
local fence = nil
local fenceNum = 0
local pinned = false
local used = false
local members = {}
local rems = {}
local exps = {}
for i = 1, n do
  local hk = KEYS[3 + i]
  if not typed(hk, 'hash') then return corrupt(hk) end
  local h = redis.call('HMGET', hk, 'holdId', 'owner', 'psid', 'exp', 'ext', 'fence', 'pin', 'rem', 'kind')
  if not h[1] or h[1] ~= ARGV[2] or h[2] ~= ARGV[1] or h[3] ~= ARGV[3] or h[9] ~= 'FAN' then return {'NOT_FOUND'} end
  local exp = msOf(h[4])
  if not exp then return corrupt(hk) end
  if h[7] == '1' then pinned = true end
  if h[5] and h[5] ~= '0' then used = true end
  if h[8] then
    local rem = msOf(h[8])
    if not rem then return corrupt(hk) end
    rems[i] = rem
  elseif exp <= now and h[7] ~= '1' then
    return {'NOT_FOUND'}
  end
  exps[i] = exp
  local fn = tonumber(h[6]) or 0
  if fn > fenceNum then fenceNum = fn; fence = h[6] end
  members[i] = string.match(hk, '(%d+)$')
end
local function decided(r)
  ensureEpoch(ep, nowSec)
  return r
end
if pinned then return decided({'PINNED'}) end
if used then return decided({'ALREADY'}) end
ensureEpoch(ep, nowSec)
-- 좌석마다 갈라 처리한다: 멈춘 좌석은 남은 시간에, 안 멈춘 좌석은 만료 시각에 더한다(섞인 홀드의 안 멈춘 좌석이 먼저 풀리지 않게, ADR-0254)
local soonest = nil
local liveEarliest = nil
for i = 1, n do
  if rems[i] == nil then
    local e = exps[i]
    if liveEarliest == nil or e < liveEarliest then liveEarliest = e end
  end
end
local pairs_ = {}
local nextText = nil
if liveEarliest ~= nil then
  local nextExp = liveEarliest + add
  nextText = int(nextExp)
  soonest = nextExp
end
for i = 1, n do
  if rems[i] ~= nil then
    local v = rems[i] + add
    redis.call('HSET', KEYS[3 + i], 'rem', int(v), 'ext', '1')
    if soonest == nil or now + v < soonest then soonest = now + v end
  else
    redis.call('HSET', KEYS[3 + i], 'exp', nextText, 'ext', '1')
    pairs_[#pairs_ + 1] = nextText
    pairs_[#pairs_ + 1] = members[i]
  end
end
if #pairs_ > 0 then redis.call('ZADD', KEYS[1], 'XX', unpack(pairs_)) end
return {'OK', int(soonest), fence}
`;

/** 결제 화면 진입 홀드 3분 연장 Lua: HOLD_EXTEND_LUA에서 ext 확인·표시만 뺀다 */
export const HOLD_GRACE_LUA = `#!lua
${INT_TEXT}${GUARDS}${LIST_STOP}${ENSURE_EPOCH}
local n = #KEYS - 3
if n < 1 or #ARGV ~= 5 then return redis.error_reply('ERR PEAKET_GRACE_ARGS') end
local t = redis.call('TIME')
local nowSec = tonumber(t[1])
local now = nowSec * 1000 + math.floor(tonumber(t[2]) / 1000)
local ep = readEpoch(KEYS[2])
if not ep then return {'NOT_READY'} end
if not typed(KEYS[1], 'zset') then return corrupt(KEYS[1]) end
if not typed(KEYS[3], 'hash') then return corrupt(KEYS[3]) end
local stop = listStop(KEYS[3], ARGV[2], ARGV[5])
if stop then return stop end
local add = tonumber(ARGV[4])
local fence = nil
local fenceNum = 0
local pinned = false
local members = {}
local rems = {}
local exps = {}
for i = 1, n do
  local hk = KEYS[3 + i]
  if not typed(hk, 'hash') then return corrupt(hk) end
  local h = redis.call('HMGET', hk, 'holdId', 'owner', 'psid', 'exp', 'ext', 'fence', 'pin', 'rem', 'kind')
  if not h[1] or h[1] ~= ARGV[2] or h[2] ~= ARGV[1] or h[3] ~= ARGV[3] or h[9] ~= 'FAN' then return {'NOT_FOUND'} end
  local exp = msOf(h[4])
  if not exp then return corrupt(hk) end
  if h[7] == '1' then pinned = true end
  if h[8] then
    local rem = msOf(h[8])
    if not rem then return corrupt(hk) end
    rems[i] = rem
  elseif exp <= now and h[7] ~= '1' then
    return {'NOT_FOUND'}
  end
  exps[i] = exp
  local fn = tonumber(h[6]) or 0
  if fn > fenceNum then fenceNum = fn; fence = h[6] end
  members[i] = string.match(hk, '(%d+)$')
end
local function decided(r)
  ensureEpoch(ep, nowSec)
  return r
end
if pinned then return decided({'PINNED'}) end
ensureEpoch(ep, nowSec)
local soonest = nil
local liveEarliest = nil
for i = 1, n do
  if rems[i] == nil then
    local e = exps[i]
    if liveEarliest == nil or e < liveEarliest then liveEarliest = e end
  end
end
local pairs_ = {}
local nextText = nil
if liveEarliest ~= nil then
  local nextExp = liveEarliest + add
  nextText = int(nextExp)
  soonest = nextExp
end
for i = 1, n do
  if rems[i] ~= nil then
    local v = rems[i] + add
    redis.call('HSET', KEYS[3 + i], 'rem', int(v))
    if soonest == nil or now + v < soonest then soonest = now + v end
  else
    redis.call('HSET', KEYS[3 + i], 'exp', nextText)
    pairs_[#pairs_ + 1] = nextText
    pairs_[#pairs_ + 1] = members[i]
  end
end
if #pairs_ > 0 then redis.call('ZADD', KEYS[1], 'XX', unpack(pairs_)) end
return {'OK', int(soonest), fence}
`;

/** 구매 세션의 홀드 좌석 목록 닫기 Lua(위 계약) */
export const CLOSE_SESSION_HOLDS_LUA = `#!lua
${GUARDS}
if #KEYS ~= 1 or #ARGV ~= 1 or not string.match(ARGV[1], '^[1-9]%d*$') then
  return redis.error_reply('ERR PEAKET_CLOSE_ARGS KEYS ' .. #KEYS .. ' ARGV ' .. #ARGV)
end
if not typed(KEYS[1], 'hash') then return corrupt(KEYS[1]) end
local fields = redis.call('HGETALL', KEYS[1])
local holds = {}
for i = 1, #fields, 2 do
  if string.sub(fields[i], 1, 2) == 'h:' then
    holds[#holds + 1] = string.sub(fields[i], 3)
    holds[#holds + 1] = fields[i + 1]
  end
end
redis.call('HSET', KEYS[1], 'end', '1')
redis.call('PEXPIRE', KEYS[1], ARGV[1])
return holds
`;

/** 주문 표시 Lua(위 계약) */
export const HOLD_MARK_ORDERED_LUA = `#!lua
${INT_TEXT}${EXTEND}${GUARDS}
local n = #KEYS - 2
if n < 1 or #ARGV ~= 5 + n then return redis.error_reply('ERR PEAKET_MARK_ARGS') end
if not redis.call('HGET', KEYS[2], 'epoch') then return {'NOT_READY'} end
if not typed(KEYS[1], 'zset') then return corrupt(KEYS[1]) end
local t = redis.call('TIME')
local now = int(tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000))
local pinned = false
for i = 1, n do
  if not typed(KEYS[2 + i], 'hash') then return corrupt(KEYS[2 + i]) end
  local h = redis.call('HMGET', KEYS[2 + i], 'holdId', 'owner', 'psid', 'pin')
  if h[1] ~= ARGV[2] or h[2] ~= ARGV[1] or h[3] ~= ARGV[3] then return {'NOT_FOUND'} end
  if h[4] == '1' then pinned = true end
end
if pinned then return {'OK', 0} end
local added = 0
for i = 1, n do
  redis.call('HSETNX', KEYS[2 + i], 'ordAt', now)
  redis.call('HSETNX', KEYS[2 + i], 'maxStay', ARGV[4])
  added = added + redis.call('ZADD', KEYS[1], 'NX', redis.call('HGET', KEYS[2 + i], 'ordAt'), ARGV[5 + i])
end
extend(KEYS[1], tonumber(ARGV[5]))
return {'OK', added}
`;

/** 결제 정지 옮기기 Lua(위 계약) */
export const HOLD_FREEZE_LUA = `#!lua
${INT_TEXT}${EXTEND}${GUARDS}
local n = #KEYS - 4
if n < 1 or #ARGV ~= 2 + n then return redis.error_reply('ERR PEAKET_FREEZE_ARGS') end
if not redis.call('HGET', KEYS[4], 'epoch') then return {'NOT_READY'} end
for _, kt in ipairs({{KEYS[1], 'zset'}, {KEYS[2], 'zset'}, {KEYS[3], 'zset'}}) do
  if not typed(kt[1], kt[2]) then return corrupt(kt[1]) end
end
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
local since = tonumber(ARGV[1])
local moved, dropped, bad = 0, 0, 0
for i = 1, n do
  local m = ARGV[2 + i]
  local hk = KEYS[4 + i]
  local ty = redis.call('TYPE', hk).ok
  if ty == 'none' then
    redis.call('ZREM', KEYS[1], m)
    dropped = dropped + 1
  elseif ty ~= 'hash' then
    redis.call('ZREM', KEYS[1], m)
    bad = bad + 1
  else
    local h = redis.call('HMGET', hk, 'exp', 'ordAt', 'maxStay', 'pin', 'rem', 'thawAt')
    local exp, ordAt, maxStay = msOf(h[1]), msOf(h[2]), msOf(h[3])
    local thawAt = msOf(h[6]) or 0
    if not exp or not ordAt or not maxStay then
      redis.call('ZREM', KEYS[1], m)
      bad = bad + 1
    elseif h[4] == '1' or h[5] or maxStay <= now or not redis.call('ZSCORE', KEYS[2], m) then
      redis.call('ZREM', KEYS[1], m)
      dropped = dropped + 1
    else
      -- 같은 정지 안에서 되돌렸다 다시 멈추면 되돌린 뒤부터만 센다(남은 시간이 부풀지 않게, ADR-0254)
      local rem = exp - math.max(since, ordAt, thawAt)
      if rem <= 0 then
        redis.call('ZREM', KEYS[1], m)
        dropped = dropped + 1
      else
        redis.call('ZREM', KEYS[1], m)
        redis.call('ZREM', KEYS[2], m)
        redis.call('ZADD', KEYS[3], int(maxStay), m)
        redis.call('HSET', hk, 'rem', int(rem))
        moved = moved + 1
      end
    end
  end
end
if moved > 0 then extend(KEYS[3], tonumber(ARGV[2])) end
return {'OK', moved, dropped, bad}
`;

/** 결제 정지 되돌리기 Lua(위 계약). 최대 체류에 닿은 홀드의 회수에도 쓴다 */
export const HOLD_THAW_LUA = `#!lua
${INT_TEXT}${EXTEND}${GUARDS}
local n = #KEYS - 4
if n < 1 or #ARGV ~= 1 + n then return redis.error_reply('ERR PEAKET_THAW_ARGS') end
if not redis.call('HGET', KEYS[4], 'epoch') then return {'NOT_READY'} end
for _, kt in ipairs({{KEYS[1], 'zset'}, {KEYS[2], 'zset'}, {KEYS[3], 'zset'}}) do
  if not typed(kt[1], kt[2]) then return corrupt(kt[1]) end
end
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
local moved, dropped, bad = 0, 0, 0
local keep = tonumber(ARGV[1])
local reordered = false
for i = 1, n do
  local m = ARGV[1 + i]
  local hk = KEYS[4 + i]
  local ty = redis.call('TYPE', hk).ok
  redis.call('ZREM', KEYS[1], m)
  if ty == 'none' then
    dropped = dropped + 1
  elseif ty ~= 'hash' then
    bad = bad + 1
  else
    local h = redis.call('HMGET', hk, 'rem', 'maxStay', 'ordAt', 'pin')
    if h[4] == '1' then
      redis.call('HDEL', hk, 'rem')
      dropped = dropped + 1
    else
      local rem = msOf(h[1])
      local maxStay = msOf(h[2])
      local nextExp = now
      if rem then
        nextExp = now + rem
      else
        bad = bad + 1
      end
      if maxStay and maxStay < nextExp then nextExp = maxStay end
      local text = int(nextExp)
      redis.call('HSET', hk, 'exp', text, 'thawAt', int(now))
      redis.call('HDEL', hk, 'rem')
      redis.call('ZADD', KEYS[2], text, m)
      if rem then moved = moved + 1 end
      if nextExp > now and h[3] then
        redis.call('ZADD', KEYS[3], 'NX', h[3], m)
        reordered = true
      end
    end
  end
end
if reordered then extend(KEYS[3], keep) end
return {'OK', moved, dropped, bad}
`;

/**
 * 홀드 좌석 추가·제거 Lua(클릭 즉시 홀드/해제, docs/features/seat-hold.md §3 '홀드 좌석 변경').
 * KEYS: 1 bitmap 2 expiry 3 quota:{account} 4 stream 5 epoch 6 secver 7 rel:{account} 8 fence 9 ctl 10 holds:{구매 세션} 11.. hold:{좌석 색인}(앱이 읽은 목록의 좌석 + 더할 좌석)
 * ARGV: 1 account 2 psid 3 holdId 4 keepUntil 5 reholdWaitMs 6 구역 채널 앞머리 7 1인 한도 8 앱이 읽은 목록 글,
 *       9 + 8*(i−1)..: 좌석 i의 좌석 색인, 구역 색인, 구역 안 거리, 좌석 ID, 등급 ID, 구역 ID, add('1'|''), remove('1'|'')
 * 반환: {'OK', 만료 글, 토큰 글} | {'EMPTY'} | {'NOT_FOUND'} | {'PINNED'} | {'PAUSED'} | {'NOT_READY'}
 *       | {'SESSION_ENDED'} | {'LIST_CHANGED'} | {'CONFLICT', seatId} | {'REHOLD_WAIT', availableAtMs, seatId...} | {'QUOTA_EXCEEDED'}
 * 정지(PAUSED)와 키 형 검사 뒤, 좌석을 보기 전에 목록을 본다: end가 있으면 SESSION_ENDED, 그다음 머리 계약의 '목록 대조'다.
 * 모든 검사를 마친 뒤에만 쓴다. add/remove 가운데 이미 홀드에 든 좌석은 no-op 이다.
 * 쓰면 목록의 h:{holdId}도 이 홀드가 정말 잡고 있는 남은 좌석 + 더한 좌석(ARGV 차례)으로 함께 바꾼다. 목록에만 남아 있던(이미 풀린) 좌석은 떨어진다.
 * 바뀐 좌석이 없으면 쓰지 않는다. 다만 목록의 좌석 수가 지금 잡은 좌석 수와 다르면 목록 칸만 지금 잡은 좌석으로 고쳐 쓴다(좌석·사건·보유 수·수명은 그대로).
 */
export const HOLD_AMEND_LUA = `#!lua
${INT_TEXT}${EXTEND}${GUARDS}${LIST_STOP}${ENSURE_EPOCH}
local n = #KEYS - 10
if n < 1 or #ARGV ~= 8 + 8 * n then
  return redis.error_reply('ERR PEAKET_AMEND_ARGS KEYS ' .. #KEYS .. ' ARGV ' .. #ARGV)
end
local function at(i, k)
  return ARGV[8 + 8 * (i - 1) + k]
end
local t = redis.call('TIME')
local nowSec = tonumber(t[1])
local us = nowSec * 1000000 + tonumber(t[2])
local now = nowSec * 1000 + math.floor(tonumber(t[2]) / 1000)
local ep = readEpoch(KEYS[5])
if not ep then return {'NOT_READY'} end
local function decided(r)
  ensureEpoch(ep, nowSec)
  return r
end
local keep = tonumber(ARGV[4])
if not keep or keep <= now then
  return redis.error_reply('ERR PEAKET_KEEP_UNTIL_PAST keepUntil ' .. ARGV[4] .. ' now ' .. int(now))
end
local ctl = redis.call('HMGET', KEYS[9], 'paused', 'allPaused', 'suspended')
if ctl[1] == '1' or ctl[2] == '1' or ctl[3] == '1' then return decided({'PAUSED'}) end
for _, kt in ipairs({{KEYS[1], 'string'}, {KEYS[2], 'zset'}, {KEYS[4], 'stream'}, {KEYS[6], 'hash'}, {KEYS[7], 'zset'}, {KEYS[9], 'hash'}, {KEYS[10], 'hash'}}) do
  if not typed(kt[1], kt[2]) then return corrupt(kt[1]) end
end
for i = 1, n do
  if not typed(KEYS[10 + i], 'hash') then return corrupt(KEYS[10 + i]) end
  if at(i, 7) == '1' and at(i, 8) == '1' then return redis.error_reply('ERR PEAKET_AMEND_ARGS add-remove-same') end
end
-- 끝난 구매 세션(닫힌 목록)은 좌석을 더하지도 빼지도 않는다
if redis.call('HEXISTS', KEYS[10], 'end') == 1 then return decided({'SESSION_ENDED'}) end
local stop = listStop(KEYS[10], ARGV[3], ARGV[8])
if stop then return decided(stop) end
local heldText = redis.call('GET', KEYS[3])
if heldText and not canon(heldText) then return corrupt(KEYS[3]) end
if not heldText then heldText = '0' end
local fenceText = redis.call('GET', KEYS[8])
if fenceText and not string.match(fenceText, '^%d+$') then return corrupt(KEYS[8]) end
if not fenceText then fenceText = '0' end

local idx = {}
local probe = {}
for i = 1, n do
  idx[i] = at(i, 1)
  probe[#probe + 1] = 'GET'
  probe[#probe + 1] = 'u1'
  probe[#probe + 1] = idx[i]
end
local bits = redis.call('BITFIELD_RO', KEYS[1], unpack(probe))

local owned = {}
local toAdd = {}
local toRemove = {}
local addAt = {}
local removeAt = {}
local mineExp = {}
local mineFence = {}
local rep = nil
local pinned = false
local conflict = nil
local waits = {}
local latestWait = 0

for i = 1, n do
  local hk = KEYS[10 + i]
  local add = at(i, 7) == '1'
  local rem = at(i, 8) == '1'
  if bits[i] == 1 then
    local h = redis.call('HMGET', hk, 'holdId', 'owner', 'psid', 'kind', 'fence', 'heldAt', 'exp', 'ext', 'lim', 'pin', 'rem', 'ordAt')
    if h[1] == ARGV[3] and h[2] == ARGV[1] and h[3] == ARGV[2] and h[4] == 'FAN' then
      local heldAt = msOf(h[6])
      local exp = msOf(h[7])
      if not heldAt or not exp or not h[5] or not string.match(h[5], '^[1-9]%d*$') then return corrupt(hk) end
      if h[9] and not canon(h[9]) then return corrupt(hk) end
      if h[10] == '1' or h[11] or h[12] then pinned = true end
      if not rep then rep = { heldAt = h[6], exp = h[7], ext = h[8] or '0', lim = h[9], fence = h[5] } end
      owned[#owned + 1] = i
      mineExp[i] = exp
      mineFence[i] = h[5]
      if rem then
        removeAt[i] = true
        toRemove[#toRemove + 1] = i
      end
    elseif add and not conflict then
      conflict = at(i, 4)
    end
  elseif add then
    local s = redis.call('ZSCORE', KEYS[7], idx[i])
    if s and tonumber(s) > now then
      waits[#waits + 1] = at(i, 4)
      if tonumber(s) > latestWait then latestWait = tonumber(s) end
    else
      addAt[i] = true
      toAdd[#toAdd + 1] = i
    end
  end
end

if #owned == 0 or not rep then return decided({'NOT_FOUND'}) end
if pinned then return decided({'PINNED'}) end
if conflict then return decided({'CONFLICT', conflict}) end
if #waits > 0 then
  local r = {'REHOLD_WAIT', int(latestWait)}
  for _, s in ipairs(waits) do r[#r + 1] = s end
  return decided(r)
end
if tonumber(rep.exp) <= now then return decided({'NOT_FOUND'}) end

local remaining = #owned - #toRemove + #toAdd
if remaining <= 0 then return decided({'EMPTY'}) end
local held = tonumber(heldText)
if held < #owned then return corrupt(KEYS[3]) end
local effective = tonumber(ARGV[7])
if rep.lim then
  local lim = tonumber(rep.lim)
  if lim < effective then effective = lim end
end
if held - #toRemove + #toAdd > effective then return decided({'QUOTA_EXCEEDED'}) end

local earliest = nil
for _, i in ipairs(owned) do
  if not removeAt[i] then
    local v = mineExp[i]
    if earliest == nil or v < earliest then earliest = v end
  end
end
if #toAdd > 0 then
  local v = tonumber(rep.exp)
  if earliest == nil or v < earliest then earliest = v end
end
if earliest == nil then return decided({'EMPTY'}) end

-- 바꾼 뒤의 목록 글: 이 홀드가 정말 잡고 있는 남은 좌석 + 더한 좌석(ARGV 차례)
local keptIds = {}
for i = 1, n do
  if addAt[i] or (mineExp[i] and not removeAt[i]) then keptIds[#keptIds + 1] = at(i, 4) end
end
local listField = 'h:' .. ARGV[3]
local listText = table.concat(keptIds, ',')

if #toAdd == 0 and #toRemove == 0 then
  local maxFence = 0
  for _, i in ipairs(owned) do
    local f = tonumber(mineFence[i])
    if f > maxFence then maxFence = f end
  end
  ensureEpoch(ep, nowSec)
  -- 이미 풀린 좌석이 목록에 남아 있으면 목록 칸만 바로잡는다
  local _, commas = string.gsub(ARGV[8], ',', '')
  if commas + 1 ~= #keptIds then redis.call('HSET', KEYS[10], listField, listText) end
  return {'OK', int(earliest), int(maxFence)}
end

local sections = {}
local seenSec = {}
for i = 1, n do
  if addAt[i] or removeAt[i] then
    local sec = at(i, 2)
    if not seenSec[sec] then
      seenSec[sec] = true
      sections[#sections + 1] = sec
    end
  end
end
local secNow = redis.call('HMGET', KEYS[6], unpack(sections))
for k = 1, #sections do
  if secNow[k] and not canon(secNow[k]) then return corrupt(KEYS[6]) end
end

local maxFence = 0
for _, i in ipairs(owned) do
  local f = tonumber(mineFence[i])
  if f > maxFence then maxFence = f end
end

local tokText = nil
if #toAdd > 0 then
  local tok = math.max(tonumber(fenceText) + 1, us)
  if tok > ${MAX_SAFE} then return redis.error_reply('ERR PEAKET_FENCE_OVERFLOW ' .. int(tok)) end
  tokText = int(tok)
end

local seatEpoch = ensureEpoch(ep, nowSec)
local nowText = int(now)
local keepText = int(keep)
local limText = rep.lim or int(ARGV[7])
local totalAfter = held - #toRemove + #toAdd

if #toAdd > 0 then redis.call('SET', KEYS[8], tokText, 'KEEPTTL') end
if totalAfter <= 0 then
  redis.call('DEL', KEYS[3])
elseif redis.call('EXISTS', KEYS[3]) == 1 then
  redis.call('SET', KEYS[3], int(totalAfter), 'KEEPTTL')
else
  redis.call('SET', KEYS[3], int(totalAfter))
end

local bitOps = {}
for _, i in ipairs(toAdd) do
  bitOps[#bitOps + 1] = 'SET'
  bitOps[#bitOps + 1] = 'u1'
  bitOps[#bitOps + 1] = idx[i]
  bitOps[#bitOps + 1] = '1'
end
for _, i in ipairs(toRemove) do
  bitOps[#bitOps + 1] = 'SET'
  bitOps[#bitOps + 1] = 'u1'
  bitOps[#bitOps + 1] = idx[i]
  bitOps[#bitOps + 1] = '0'
end
redis.call('BITFIELD', KEYS[1], unpack(bitOps))

local delKeys = {}
local zremMembers = {}
for _, i in ipairs(toRemove) do
  delKeys[#delKeys + 1] = KEYS[10 + i]
  zremMembers[#zremMembers + 1] = idx[i]
end
if #delKeys > 0 then
  redis.call('DEL', unpack(delKeys))
  redis.call('ZREM', KEYS[2], unpack(zremMembers))
end
for _, i in ipairs(toAdd) do
  local hk = KEYS[10 + i]
  redis.call('DEL', hk)
  redis.call('HSET', hk, 'holdId', ARGV[3], 'owner', ARGV[1], 'psid', ARGV[2], 'fence', tokText, 'heldAt', rep.heldAt, 'exp', rep.exp, 'kind', 'FAN', 'ext', rep.ext, 'lim', limText)
  redis.call('PEXPIREAT', hk, keepText)
end
local addZ = {}
for _, i in ipairs(toAdd) do
  addZ[#addZ + 1] = rep.exp
  addZ[#addZ + 1] = idx[i]
end
if #addZ > 0 then redis.call('ZADD', KEYS[2], unpack(addZ)) end
redis.call('HSET', KEYS[10], listField, listText)

if #toRemove > 0 then
  local relScore = int(now + tonumber(ARGV[5]))
  redis.call('ZREMRANGEBYSCORE', KEYS[7], '-inf', int(now))
  local relPairs = {}
  for _, i in ipairs(toRemove) do
    relPairs[#relPairs + 1] = relScore
    relPairs[#relPairs + 1] = idx[i]
  end
  redis.call('ZADD', KEYS[7], unpack(relPairs))
  redis.call('PEXPIRE', KEYS[7], ARGV[5])
end

local version = {}
local deltas = {}
for _, sec in ipairs(sections) do
  version[sec] = redis.call('HINCRBY', KEYS[6], sec, 1)
  deltas[sec] = {}
end
for i = 1, n do
  if addAt[i] then
    deltas[at(i, 2)][#deltas[at(i, 2)] + 1] = at(i, 3) .. ':1'
  elseif removeAt[i] then
    deltas[at(i, 2)][#deltas[at(i, 2)] + 1] = at(i, 3) .. ':0'
  end
end

for _, i in ipairs(toAdd) do
  redis.call('XADD', KEYS[4], '*',
    'type', 'HELD', 'seatIdx', idx[i], 'seatId', at(i, 4), 'tierId', at(i, 5), 'sectionId', at(i, 6),
    'holdId', ARGV[3], 'holdKind', 'FAN', 'purchaseSessionId', ARGV[2], 'accountId', ARGV[1],
    'fencingToken', tokText, 'sectionVersion', int(version[at(i, 2)]), 'seatEpoch', seatEpoch,
    'occurredAtMs', rep.heldAt, 'expiresAtMs', rep.exp, 'holdLimit', limText)
end
for _, i in ipairs(toRemove) do
  redis.call('XADD', KEYS[4], '*',
    'type', 'RELEASED', 'seatIdx', idx[i], 'seatId', at(i, 4), 'tierId', at(i, 5), 'sectionId', at(i, 6),
    'holdId', ARGV[3], 'holdKind', 'FAN', 'purchaseSessionId', ARGV[2], 'accountId', ARGV[1],
    'fencingToken', mineFence[i], 'sectionVersion', int(version[at(i, 2)]), 'seatEpoch', seatEpoch,
    'occurredAtMs', nowText, 'expiresAtMs', int(mineExp[i]))
end
for _, sec in ipairs(sections) do
  redis.call('SPUBLISH', ARGV[6] .. sec, '1 ' .. seatEpoch .. ' ' .. sec .. ' ' .. int(version[sec]) .. ' ' .. nowText .. ' ' .. table.concat(deltas[sec], ' '))
end

for _, i in ipairs(owned) do
  if not removeAt[i] then redis.call('PEXPIREAT', KEYS[10 + i], keepText) end
end
for _, k in ipairs({KEYS[1], KEYS[2], KEYS[3], KEYS[4], KEYS[5], KEYS[6], KEYS[8]}) do extend(k, keep) end

local responseTok = maxFence
if #toAdd > 0 then
  responseTok = tonumber(tokText)
else
  responseTok = 0
  for _, i in ipairs(owned) do
    if not removeAt[i] then
      local f = tonumber(mineFence[i])
      if f > responseTok then responseTok = f end
    end
  end
end
return {'OK', int(earliest), int(responseTok)}
`;
