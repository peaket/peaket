// 유보석을 켜고 끄는 Lua의 계약(ADR-0710, docs/features/reserved-seats.md §3.2, docs/data.md §3 좌석 키 표).
// 온라인 홀드·매표소와 같은 비트맵과 홀드 Hash를 쓰므로 먼저 잡은 쪽만 이긴다. 좌석마다 holdId가 다르다(유보 줄 하나가 좌석 하나).
// 만료 인덱스와 Stream에 쓰지 않는다: 유보는 시각으로 끝나지 않고 원본이 purchase DB다. 판매 정지는 보지 않는다(유보는 판매가 아니다).
//
// RESERVED_HOLD_LUA
//   KEYS 1 bitmap 2 epoch 3 secver 4 fence 5.. hold:{색인}
//   ARGV 1 키 만료 시각 ms 2 구역 채널 앞머리  3.. 좌석마다 4칸: holdId, 색인, 구역 색인, 구역 안 거리
//   {'NOT_READY'} · {'EXPIRED'} · {'CONFLICT', holdId…} · {'OK'}
// RESERVED_RELEASE_LUA
//   KEYS 1 bitmap 2 epoch 3 secver 4.. hold:{색인}
//   ARGV 1 구역 채널 앞머리  2.. 좌석마다 4칸
//   {'NOT_READY'} · {'OK', 끈 수}
import { ENSURE_EPOCH } from './hold-lua.js';
import { INT_TEXT, PUBLISH } from './walkup-hold-lua.js';

export const RESERVED_HOLD_LUA = `#!lua
${INT_TEXT}${ENSURE_EPOCH}${PUBLISH}
local n = #KEYS - 4
if n < 1 or #ARGV ~= 2 + 4 * n then return redis.error_reply('ERR PEAKET_RESERVED_HOLD_ARGS KEYS ' .. #KEYS .. ' ARGV ' .. #ARGV) end
local t = redis.call('TIME')
local nowSec = tonumber(t[1])
local us = nowSec * 1000000 + tonumber(t[2])
local now = nowSec * 1000 + math.floor(tonumber(t[2]) / 1000)
local ep = readEpoch(KEYS[2])
if not ep then return {'NOT_READY'} end
local keep = tonumber(ARGV[1])
if not keep or keep <= now then
  ensureEpoch(ep, nowSec)
  return {'EXPIRED'}
end
local free, conflicts = {}, {'CONFLICT'}
for i = 1, n do
  local at = 2 + 4 * (i - 1)
  if redis.call('BITFIELD_RO', KEYS[1], 'GET', 'u1', ARGV[at + 2])[1] == 0 then free[#free + 1] = i
  elseif redis.call('HGET', KEYS[4 + i], 'holdId') ~= ARGV[at + 1] then conflicts[#conflicts + 1] = ARGV[at + 1] end
end
local epoch = ensureEpoch(ep, nowSec)
if #conflicts > 1 then return conflicts end
if #free == 0 then return {'OK'} end
local fence = redis.call('GET', KEYS[4]) or '0'
if not string.match(fence, '^%d+$') then return redis.error_reply('ERR PEAKET_CORRUPT_KEY ' .. KEYS[4]) end
local tok = int(math.max(tonumber(fence) + 1, us))
redis.call('SET', KEYS[4], tok, 'KEEPTTL')
local order, offsets = {}, {}
for _, i in ipairs(free) do
  local at = 2 + 4 * (i - 1)
  local sec = ARGV[at + 3]
  redis.call('BITFIELD', KEYS[1], 'SET', 'u1', ARGV[at + 2], '1')
  redis.call('DEL', KEYS[4 + i])
  redis.call('HSET', KEYS[4 + i], 'holdId', ARGV[at + 1], 'owner', '', 'psid', '', 'fence', tok, 'heldAt', int(now), 'exp', int(keep), 'kind', 'RESERVED', 'ext', '0')
  redis.call('PEXPIREAT', KEYS[4 + i], int(keep))
  if not offsets[sec] then
    offsets[sec] = {}
    order[#order + 1] = sec
  end
  table.insert(offsets[sec], ARGV[at + 4])
end
publish(KEYS[3], ARGV[2], epoch, now, order, offsets, '1')
for i = 1, 4 do
  if redis.call('PEXPIRETIME', KEYS[i]) < keep then redis.call('PEXPIREAT', KEYS[i], int(keep)) end
end
return {'OK'}
`;

export const RESERVED_RELEASE_LUA = `#!lua
${INT_TEXT}${ENSURE_EPOCH}${PUBLISH}
local n = #KEYS - 3
if n < 1 or #ARGV ~= 1 + 4 * n then return redis.error_reply('ERR PEAKET_RESERVED_RELEASE_ARGS KEYS ' .. #KEYS .. ' ARGV ' .. #ARGV) end
local t = redis.call('TIME')
local nowSec = tonumber(t[1])
local now = nowSec * 1000 + math.floor(tonumber(t[2]) / 1000)
local ep = readEpoch(KEYS[2])
if not ep then return {'NOT_READY'} end
local epoch = ensureEpoch(ep, nowSec)
local order, offsets, released = {}, {}, 0
for i = 1, n do
  local at = 1 + 4 * (i - 1)
  local idx, sec = ARGV[at + 2], ARGV[at + 3]
  if redis.call('HGET', KEYS[3 + i], 'holdId') == ARGV[at + 1] and redis.call('BITFIELD_RO', KEYS[1], 'GET', 'u1', idx)[1] == 1 then
    redis.call('BITFIELD', KEYS[1], 'SET', 'u1', idx, '0')
    redis.call('DEL', KEYS[3 + i])
    released = released + 1
    if not offsets[sec] then
      offsets[sec] = {}
      order[#order + 1] = sec
    end
    table.insert(offsets[sec], ARGV[at + 4])
  end
end
publish(KEYS[3], ARGV[1], epoch, now, order, offsets, '0')
return {'OK', released}
`;
