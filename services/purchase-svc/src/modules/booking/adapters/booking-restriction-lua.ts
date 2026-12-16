// 예매 제한 사본 쓰기(purchase account.proto BookingRestrictionService, s:rst:{account}, GAT-310).
// 판 번호가 저장한 판보다 클 때만 st·until·rid·ver를 한 번에 바꾼다. 옛 판은 changed false다.
// KEYS: 1 s:rst:{account} 사본 해시. ARGV: 1 상태(st), 2 제한 ID(rid), 3 기한(until, 빈 글이면 지운다), 4 판 번호(ver).
// 돌려주는 값: 1 = 바꿨다, 0 = 저장한 판이 같거나 더 새롭다(옛 판).
export const SET_BOOKING_RESTRICTION_LUA = `
local current = redis.call('HGET', KEYS[1], 'ver')
if current and tonumber(current) >= tonumber(ARGV[4]) then return 0 end
redis.call('HSET', KEYS[1], 'st', ARGV[1], 'rid', ARGV[2], 'ver', ARGV[4])
if ARGV[3] == '' then
  redis.call('HDEL', KEYS[1], 'until')
else
  redis.call('HSET', KEYS[1], 'until', ARGV[3])
end
return 1
`;
