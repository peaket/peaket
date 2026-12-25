// 예매 제한 사본 쓰기(purchase account.proto BookingRestrictionService, s:rst:{account}, GAT-310).
// 판 번호가 저장한 판보다 클 때만 st·until·rid·ver를 한 번에 바꾼다. 옛 판은 changed false다.
// 수명은 대기열 사본 q:rst와 같다(docs/data.md §3): ACTIVE면 until + 1일(끝이 없으면 30일), LIFTED면 30일. 같은 판이 다시 오면 수명만 다시 세운다.
// KEYS: 1 s:rst:{account} 사본 해시. ARGV: 1 상태(st), 2 제한 ID(rid), 3 기한(until, 빈 글이면 지운다), 4 판 번호(ver), 5 지금(ms).
// 돌려주는 값: 1 = 바꿨다, 0 = 저장한 판이 같거나 더 새롭다(옛 판).
export const SET_BOOKING_RESTRICTION_LUA = `
local current = redis.call('HGET', KEYS[1], 'ver')
local day = 86400000
local function expireAt(st, untilText)
  local untilMs = tonumber(untilText)
  if st == 'ACTIVE' and untilMs then return untilMs + day end
  return tonumber(ARGV[5]) + 30 * day
end
if current and tonumber(current) == tonumber(ARGV[4]) then
  redis.call('PEXPIREAT', KEYS[1], expireAt(redis.call('HGET', KEYS[1], 'st'), redis.call('HGET', KEYS[1], 'until') or ''))
end
if current and tonumber(current) >= tonumber(ARGV[4]) then return 0 end
redis.call('HSET', KEYS[1], 'st', ARGV[1], 'rid', ARGV[2], 'ver', ARGV[4])
if ARGV[3] == '' then
  redis.call('HDEL', KEYS[1], 'until')
else
  redis.call('HSET', KEYS[1], 'until', ARGV[3])
end
redis.call('PEXPIREAT', KEYS[1], expireAt(ARGV[1], ARGV[3]))
return 1
`;
