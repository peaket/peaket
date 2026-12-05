// 재평가 대기 격리 Lua 원문(F-04-21-consume, OPS-250, 계획 §4.3·§4.4, docs/data.md §3).
// 격리·보정은 회차 슬롯 키만 쓴다(Redis Cluster 교차 슬롯 금지). 사람 슬롯(q:dup·q:adm)은 조회 Lua만 읽는다.
// 값은 domain/reassess.ts를 가져오지 않고 어댑터가 ARGV로 넘긴다(10분 칸·상한은 시험이 견준다).

const EXTEND = `
local function extend(key, at)
  if redis.call('PEXPIRETIME', key) < tonumber(at) then redis.call('PEXPIREAT', key, at) end
end
`;

/**
 * 빠진 번호 비트맵에서 [lo, hi] 구간의 켜진 비트 수. 비트 n은 바이트 n/8의 높은 비트부터 n%8이다.
 * 첫·마지막 바이트는 GETRANGE로 받아 가장자리를 마스킹하고, 가운데 바이트는 BITCOUNT로 센다.
 * KEYS[1]은 q:{event:E}:removed다.
 */
export const COUNT_REMOVED_BETWEEN = `
local function bitAt(s, bit)
  return math.floor(string.byte(s, 1) / (2 ^ (7 - bit))) % 2
end
local function countRemoved(lo, hi)
  if lo > hi then return 0 end
  local first = math.floor(lo / 8)
  local last = math.floor(hi / 8)
  local n = 0
  if first == last then
    local s = redis.call('GETRANGE', KEYS[1], first, first)
    if #s == 0 then return 0 end
    for bit = lo % 8, hi % 8 do n = n + bitAt(s, bit) end
    return n
  end
  local fs = redis.call('GETRANGE', KEYS[1], first, first)
  if #fs > 0 then
    for bit = lo % 8, 7 do n = n + bitAt(fs, bit) end
  end
  if last > first + 1 then n = n + redis.call('BITCOUNT', KEYS[1], first + 1, last - 1) end
  local ls = redis.call('GETRANGE', KEYS[1], last, last)
  if #ls > 0 then
    for bit = 0, hi % 8 do n = n + bitAt(ls, bit) end
  end
  return n
end
`;

// KEYS: 1 removed, 2 verify, 3 seq, 4 serving, 5 reassess, 6 reassess_meta
// ARGV: 1 seq(번호 없으면 0), 2 fieldHash, 3 eventKey, 4 reason, 5 removedExpireAtMs, 6 verifyExpireAtMs,
//       7 windowMs(600000), 8 capNum(5), 9 capDen(1000)
// returns: {result, waiting, isolations, cap, writtenVerify}
export const ISOLATE_WAITING_LUA = `${EXTEND}${COUNT_REMOVED_BETWEEN}
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
local window = tonumber(ARGV[7])
local from = string.format('%.0f', now - window)
redis.call('ZREMRANGEBYSCORE', KEYS[5], '-inf', from)
if redis.call('ZSCORE', KEYS[5], ARGV[3]) or redis.call('HEXISTS', KEYS[6], ARGV[3]) == 1 then
  return {'ALREADY_ISOLATED', '0', '0', '0', ''}
end
if redis.call('HEXISTS', KEYS[2], ARGV[2]) == 1 then
  return {'ALREADY_ISOLATED', '0', '0', '0', ''}
end
local issued = tonumber(redis.call('GET', KEYS[3]) or '0')
local serving = tonumber(redis.call('GET', KEYS[4]) or '0')
local removedInRange = countRemoved(serving + 1, issued)
local reassessVerifying = 0
for _, key in ipairs(redis.call('ZRANGEBYSCORE', KEYS[5], from, '+inf')) do
  local meta = redis.call('HGET', KEYS[6], key)
  if meta then
    local s, h = string.match(meta, '^(%d+):(.+)$')
    if s and tonumber(s) > serving then
      local v = redis.call('HGET', KEYS[2], h)
      if v and string.sub(v, 1, 10) == 'VERIFYING:' then reassessVerifying = reassessVerifying + 1 end
    end
  end
end
local waiting = issued - serving - removedInRange + reassessVerifying
if waiting < 0 then waiting = 0 end
local cap = math.floor(waiting * tonumber(ARGV[8]) / tonumber(ARGV[9]))
local isolations = redis.call('ZCARD', KEYS[5])
if isolations >= cap then
  return {'CAP_REACHED', string.format('%.0f', waiting), string.format('%.0f', isolations), string.format('%.0f', cap), ''}
end
local seq = tonumber(ARGV[1])
if seq > 0 then
  redis.call('SETBIT', KEYS[1], ARGV[1], 1)
  extend(KEYS[1], ARGV[5])
end
local verifyValue = 'VERIFYING:' .. string.format('%.0f', now) .. ':' .. ARGV[4]
redis.call('HSET', KEYS[2], ARGV[2], verifyValue)
extend(KEYS[2], ARGV[6])
redis.call('ZADD', KEYS[5], string.format('%.0f', now), ARGV[3])
redis.call('HSET', KEYS[6], ARGV[3], ARGV[1] .. ':' .. ARGV[2])
local markUntil = string.format('%.0f', now + 2 * window)
extend(KEYS[5], markUntil)
extend(KEYS[6], markUntil)
return {'ISOLATED', string.format('%.0f', waiting), string.format('%.0f', isolations + 1), string.format('%.0f', cap), verifyValue}
`;

// 사람 슬롯 읽기만 한다. KEYS: 1 q:dup, 2 q:adm. returns: {NUMBER, seq, fieldHash} | {LOBBY|BATCH, 0, tokenHash} | {NONE} | {ADMITTED}
export const LOOKUP_WAITING_LUA = `
-- 사람 슬롯: KEYS[1]=q:dup, KEYS[2]=q:adm
if redis.call('EXISTS', KEYS[2]) == 1 then return {'ADMITTED'} end
local v = redis.call('GET', KEYS[1])
if not v then return {'NONE'} end
if string.sub(v, 1, 9) == 'LEAVING:' or string.sub(v, 1, 8) == 'PENDING:' or string.sub(v, 1, 5) == 'LEFT:' then return {'NONE'} end
local s, g, rq, h = string.match(v, '^(%d+):(%d+):([^:]+):[^:]*:[^:]*:?([0-9a-f]*)$')
if s then
  if h == nil or h == '' then return {'NONE'} end
  return {'NUMBER', s, h}
end
local bh = string.match(v, '^BATCH:1:([0-9a-f]+):[^:]+:[^:]*:[^:]*$')
if bh then return {'BATCH', '0', bh} end
local lh = string.match(v, '^LOBBY:([0-9a-f]+):[^:]+$')
if lh then return {'LOBBY', '0', lh} end
return {'NONE'}
`;

// 보정: 쓴 verify 값이 그대로일 때만 지우고 eventKey 표시를 되돌린다. removed 비트는 되돌리지 않는다.
// KEYS: 1 verify, 2 reassess, 3 reassess_meta. ARGV: 1 fieldHash, 2 eventKey, 3 writtenVerify
export const COMPENSATE_ISOLATION_LUA = `
if redis.call('HGET', KEYS[1], ARGV[1]) == ARGV[3] then redis.call('HDEL', KEYS[1], ARGV[1]) end
redis.call('ZREM', KEYS[2], ARGV[2])
redis.call('HDEL', KEYS[3], ARGV[2])
return 1
`;
