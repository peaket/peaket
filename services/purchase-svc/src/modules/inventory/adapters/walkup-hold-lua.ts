// 매표소가 잡는 좌석의 Lua 계약(ADR-0648, docs/features/box-office.md §4.1, docs/data.md §3 좌석 키 표).
// 온라인 홀드와 같은 비트맵·홀드 Hash를 쓰므로 먼저 잡은 쪽만 이긴다. 남의 홀드를 푸는 길은 없다.
//
// 온라인 홀드와 다른 것
// - 만료 인덱스(expiry)에 넣지 않는다. 판매 종료 뒤에는 만료 반복이 그 회차를 보지 않을 수 있어(retire-seat-events) 매표 실행기가 walkup_sale의 시각으로 푼다.
// - Stream에 HELD를 쓰지 않는다. 매표소의 기록은 purchase DB walkup_sale_event가 원본이다.
// - 구매 세션·1인 한도·멱등 기록을 쓰지 않는다(계정이 없다).
//
// WALKUP_HOLD_LUA
//   KEYS 1 bitmap 2 epoch 3 ctl 4 secver 5 fence 6.. hold:{색인}(좌석 차례)
//   ARGV 1 판매 ID(holdId) 2 담당자 계정 3 키 만료 시각 ms(keepUntil) 4 만료 시각 ms(exp) 5 구역 채널 앞머리  6.. 좌석마다 3칸: 색인, 구역 색인, 구역 안 거리
//   검사 차례: 세대 키 없음 → {'NOT_READY'} · 이미 이 판매가 모두 잡음 → {'OK'} · keepUntil이나 exp가 지남 → {'EXPIRED'} · 판매 정지·중지 → {'PAUSED'} · 잡힌 좌석 → {'CONFLICT', 색인}
//   모두 지나면 비트, 홀드 Hash(kind WALKUP), 구역 일련번호, 델타를 한 번에 쓰고 {'OK'}
//
// WALKUP_RELEASE_LUA
//   KEYS 1 bitmap 2 epoch 3 secver 4.. hold:{색인}
//   ARGV 1 판매 ID 2 구역 채널 앞머리 3 홀드 기록이 없어도 풀어도 되는가('1'·'0')  4.. 좌석마다 3칸
//   이 판매가 잡은 좌석만 푼다. 기록이 없는 좌석은 3이 '1'일 때만 푼다: 방금까지 seat_sale의 활성 행이 이 판매의 것이었으면(부르는 쪽이 DB에서 확인하고 지운 뒤다)
//   다시 만들기(RB-06)가 비트만 되살린 것이고, 비트가 켜진 동안 다른 쪽은 잡지 못하므로 남의 좌석일 수 없다. 돌려주는 값 {'OK', 푼 수} 또는 {'NOT_READY'}
import { ENSURE_EPOCH } from './hold-lua.js';

export const INT_TEXT = `
local function int(x)
  return string.format('%.0f', x)
end
`;

/** 바뀐 구역마다 일련번호를 올리고 델타를 보낸다(온라인 홀드 델타와 같은 모양: '1 {세대} {구역} {번호} {시각} {거리}:{상태} …') */
export const PUBLISH = `
local function publish(secverKey, prefix, epoch, now, order, offsets, state)
  for _, sec in ipairs(order) do
    local version = redis.call('HINCRBY', secverKey, sec, 1)
    local parts = {}
    for _, off in ipairs(offsets[sec]) do parts[#parts + 1] = off .. ':' .. state end
    redis.call('SPUBLISH', prefix .. sec, '1 ' .. epoch .. ' ' .. sec .. ' ' .. int(version) .. ' ' .. int(now) .. ' ' .. table.concat(parts, ' '))
  end
end
`;

export const WALKUP_HOLD_LUA = `#!lua
${INT_TEXT}${ENSURE_EPOCH}${PUBLISH}
local n = #KEYS - 5
if n < 1 or #ARGV ~= 5 + 3 * n then return redis.error_reply('ERR PEAKET_WALKUP_HOLD_ARGS KEYS ' .. #KEYS .. ' ARGV ' .. #ARGV) end
local t = redis.call('TIME')
local nowSec = tonumber(t[1])
local us = nowSec * 1000000 + tonumber(t[2])
local now = nowSec * 1000 + math.floor(tonumber(t[2]) / 1000)
local ep = readEpoch(KEYS[2])
if not ep then return {'NOT_READY'} end
local function decided(r)
  ensureEpoch(ep, nowSec)
  return r
end
local owned = 0
for i = 1, n do
  if redis.call('HGET', KEYS[5 + i], 'holdId') == ARGV[1] then owned = owned + 1 end
end
if owned == n then return decided({'OK'}) end
local keep = tonumber(ARGV[3])
local exp = tonumber(ARGV[4])
if not keep or not exp or keep <= now or exp <= now then return decided({'EXPIRED'}) end
for _, v in ipairs(redis.call('HMGET', KEYS[3], 'paused', 'suspended', 'allPaused')) do
  if v == '1' then return decided({'PAUSED'}) end
end
for i = 1, n do
  local idx = ARGV[5 + 3 * (i - 1) + 1]
  if redis.call('BITFIELD_RO', KEYS[1], 'GET', 'u1', idx)[1] == 1 then return decided({'CONFLICT', idx}) end
end
local fence = redis.call('GET', KEYS[5]) or '0'
if not string.match(fence, '^%d+$') then return redis.error_reply('ERR PEAKET_CORRUPT_KEY ' .. KEYS[5]) end
local tok = int(math.max(tonumber(fence) + 1, us))
local epoch = ensureEpoch(ep, nowSec)
redis.call('SET', KEYS[5], tok, 'KEEPTTL')
local order, offsets = {}, {}
for i = 1, n do
  local at = 5 + 3 * (i - 1)
  local idx, sec, off = ARGV[at + 1], ARGV[at + 2], ARGV[at + 3]
  redis.call('BITFIELD', KEYS[1], 'SET', 'u1', idx, '1')
  redis.call('DEL', KEYS[5 + i])
  redis.call('HSET', KEYS[5 + i], 'holdId', ARGV[1], 'owner', ARGV[2], 'psid', '', 'fence', tok, 'heldAt', int(now), 'exp', int(exp), 'kind', 'WALKUP', 'ext', '0')
  redis.call('PEXPIREAT', KEYS[5 + i], int(keep))
  if not offsets[sec] then
    offsets[sec] = {}
    order[#order + 1] = sec
  end
  table.insert(offsets[sec], off)
end
publish(KEYS[4], ARGV[5], epoch, now, order, offsets, '1')
for _, k in ipairs({KEYS[1], KEYS[2], KEYS[4], KEYS[5]}) do
  if redis.call('PEXPIRETIME', k) < keep then redis.call('PEXPIREAT', k, int(keep)) end
end
return {'OK'}
`;

export const WALKUP_RELEASE_LUA = `#!lua
${INT_TEXT}${ENSURE_EPOCH}${PUBLISH}
local n = #KEYS - 3
if n < 1 or #ARGV ~= 3 + 3 * n then return redis.error_reply('ERR PEAKET_WALKUP_RELEASE_ARGS KEYS ' .. #KEYS .. ' ARGV ' .. #ARGV) end
local t = redis.call('TIME')
local nowSec = tonumber(t[1])
local now = nowSec * 1000 + math.floor(tonumber(t[2]) / 1000)
local ep = readEpoch(KEYS[2])
if not ep then return {'NOT_READY'} end
local epoch = ensureEpoch(ep, nowSec)
local order, offsets, released = {}, {}, 0
for i = 1, n do
  local at = 3 + 3 * (i - 1)
  local idx, sec, off = ARGV[at + 1], ARGV[at + 2], ARGV[at + 3]
  local holdId = redis.call('HGET', KEYS[3 + i], 'holdId')
  local mine = holdId == ARGV[1] or (not holdId and ARGV[3] == '1')
  if mine and redis.call('BITFIELD_RO', KEYS[1], 'GET', 'u1', idx)[1] == 1 then
    redis.call('BITFIELD', KEYS[1], 'SET', 'u1', idx, '0')
    redis.call('DEL', KEYS[3 + i])
    released = released + 1
    if not offsets[sec] then
      offsets[sec] = {}
      order[#order + 1] = sec
    end
    table.insert(offsets[sec], off)
  end
end
publish(KEYS[3], ARGV[2], epoch, now, order, offsets, '0')
return {'OK', released}
`;
