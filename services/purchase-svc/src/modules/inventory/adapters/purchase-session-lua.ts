// 구매 세션 Lua 계약(BUILD_ORDER PRF-136, docs/features/seat-hold.md §2 '구매 세션 열기와 확인의 첫 구현', docs/data.md §3 s:jti·s:session·s:{event:E}:stream).
// 세 스크립트 모두 첫 줄이 `#!lua`이고 allow-oom 표시가 없다(메모리 부족이면 시작 전에 거절되고 앱이 SeatStoreUnavailable reason 'oom'으로 바꾼다).
// 시각은 모두 Redis TIME을 한 번 읽은 값(밀리초)이다. 10진 글로 쓸 때는 string.format('%.0f')를 쓴다(Lua 5.1 tostring은 1.7e+12꼴로 바꾼다).
//
// ── 열기 Lua(OPEN_SESSION_LUA) ───────────────────────────────────────────────────────────────────────────────────
// KEYS: 1 재사용 차단 표지 s:jti:{jti}, 2 세션 상태 s:session:{jti} (해시 태그가 같아 한 슬롯. sessionKeys)
// ARGV: 1 계정, 2 로그인 세션, 3 회차, 4 여정 ID, 5 클라이언트 임시 공개키 글(빈 글이면 키 없음: 세션이 열린 뒤의 재요청), 6 최대 체류 ms(이 토큰의 exp), 7 첫 사용 기한 ms, 8 유휴 ms, 9 수명 여유 ms, 10 우선 구매 권리 ID(없으면 빈 글),
//       11 같은 jti로 다시 받을 수 있는 가장 늦은 입장 토큰의 exp ms(이 토큰의 exp 이상), 12 시작 사건 더하기 유예 ms(SESSION_STARTED_GRACE_MS), 13 세션 TTL ms(SESSION_TTL_MS)
// 돌려주는 값(배열의 글): ['TOKEN_EXPIRED'] · ['ENDED'] · ['MISMATCH'] · ['REPLAY', 처음 연 시각, 세션에 적힌 처음 최대 체류, '1' 또는 '0'(시작 사건을 더해야 하나: 표시 sev가 없고 연 지 ARGV 12 ms가 지났다)] · ['FIRST_USE_EXPIRED'] · ['KEY_REQUIRED'] · ['CREATED', 지금]
// 차례(OpenSessionResult의 설명과 같다):
//   1. 지금 ≥ 이 토큰의 최대 체류 → TOKEN_EXPIRED (표지 유무와 관계없이 먼저, 아무것도 쓰지 않는다)
//   2. 표지가 있으면: 세션 상태의 acct·login·event·cpk 칸이 없으면 ENDED, ARGV 1·2·3·5와 모두 같으면(ARGV 5가 빈 글이면 cpk는 견주지 않는다) REPLAY, 하나라도 다르면 MISMATCH.
//      REPLAY는 세션에 적힌 max 칸(양의 10진 정수 16자리 이하가 아니면 PEAKET_CORRUPT_KEY)이나 세션 TTL sel이 지났으면 TOKEN_EXPIRED(다시 받은 토큰의 exp가 남아 있어도 세션은 세션 TTL·최대 체류에 끝난다),
//      이 토큰의 최대 체류가 세션의 max보다 늦으면(같은 jti로 다시 받은 토큰) 표지 수명이 ARGV 11 + 여유보다 이르면 그 시각으로 늘린다(줄이지 않는다). 세션 상태는 바꾸지 않는다
//   3. 지금 > 첫 사용 기한 → FIRST_USE_EXPIRED (아무것도 쓰지 않아 jti는 쓰이지 않은 채다). 그다음 ARGV 5가 빈 글이면 KEY_REQUIRED(새로 열려면 임시 공개키가 있어야 한다. 아무것도 쓰지 않는다)
//   4. 세션 HSET(acct·login·event·jny·cpk·seq '0'·idle max(지금 + 유휴, 지금 + 세션 TTL)·started 지금·max·sel 지금 + 세션 TTL, 우선 구매면 prio) + PEXPIREAT 최대 체류 + 여유, 그다음 표지 SET(값 = 지금)
//      PXAT max(ARGV 11, 최대 체류) + 여유 → CREATED. 오류가 날 수 있는 세션 쓰기(키 형이 해시가 아니면 WRONGTYPE)를 먼저 해서, 오류가 나면 표지가 남지 않는다
//      (Lua는 오류가 나도 앞서 쓴 것을 되돌리지 않는다).
// 세션 키의 형이 해시가 아니면 WRONGTYPE 오류가 그대로 나간다(일시 장애로 숨기지 않는다).
//
// ── 일련번호 올리기 Lua(ADVANCE_SESSION_LUA) ────────────────────────────────────────────────────────────────────
// KEYS: 1 세션 상태 s:session:{jti}. ARGV: 1 새 일련번호(앞 0 없는 양의 10진 정수, 16자리 이하), 2 유휴 ms
// 돌려주는 값: 1(올렸다) 또는 0. 0은 세션 없음, 지금 ≥ 최대 체류, 지금 ≥ 세션 TTL sel, 새 번호가 마지막 번호 이하다(아무것도 쓰지 않는다).
// seq 칸이 앞 0 없는 10진 정수(16자리 이하)가 아니거나 max 칸이 양의 10진 정수(16자리 이하)가 아니면 오류 PEAKET_CORRUPT_KEY {키}를 돌려준다(아무것도 쓰지 않는다).
// 올릴 때: HSET seq 새 번호, idle max(지금 + 유휴, sel).
//
// ── 세션 시한 늘리기 Lua(SESSION_GRACE_LUA) ──────────────────────────────────────────────────────────────────────
// KEYS: 1 세션 상태 s:session:{jti}. ARGV: 1 까닭('user' 또는 'checkout'), 2 더할 ms(SESSION_GRACE_MS), 3 유휴 ms.
//   event·jny 칸이 없으면 {'GONE'}. max·sel·idle은 양의 10진 정수(16자리 이하)여야 하고 아니면 PEAKET_CORRUPT_KEY.
//   지금 ≥ max 또는 지금 ≥ sel이면 {'GONE'}(아무것도 쓰지 않는다). 까닭의 표지(user=sx, checkout=cg)가 이미 '1'이면 {'ALREADY', sel}.
//   아니면 sel = min(max, sel + ARGV 2), 표지 '1', idle = max(idle, sel)을 쓰고 {'OK', sel}.
//
// ── 홀드 기록 Lua(RECORD_HOLD_LUA, BUILD_ORDER PRF-137) ───────────────────────────────────────────────────────────
// KEYS: 1 세션 상태 s:session:{jti}. ARGV: 1 holdId, 2 좌석 ID들을 쉼표로 이은 글, 3 유휴 시한 ms(빈 글이면 바꾸지 않는다).
// 세션이 없으면 아무것도 만들지 않고 -1. 있으면 HSET h:{holdId} = ARGV 2, ARGV 3이 지금 idle 칸보다 늦으면 HSET idle = ARGV 3,
// 그다음 HSETNX fh '1'의 결과(처음이면 1, 이미 있으면 0)를 돌려준다. 수명·다른 칸은 그대로다.
//
// ── 시작 사건 기록 표시 Lua(MARK_SESSION_STARTED_LUA) ───────────────────────────────────────────────────────────
// KEYS: 1 세션 상태 s:session:{jti}. 돌려주는 값: 1(세션이 있어 sev 칸을 '1'로 썼다) 또는 0(세션이 없다, 아무것도 만들지 않는다). 수명·다른 칸은 그대로다.
//
// ── 시작 사건 더하기 Lua(APPEND_SESSION_STARTED_LUA) ───────────────────────────────────────────────────────────
// KEYS: 1 회차 Stream s:{event:E}:stream, 2 정리 색인 s:{event:E}:sessions(BUILD_ORDER PRF-138). ARGV: 1 keepUntil ms(최대 체류 + 1일), 2 jti, 3 첫 점검 시각 ms(sessionCheckAt), 4부터 XADD의 이름·값 쌍(sessionStartedFields)
// XADD key * … (MAXLEN 없음) 한 번, ZADD NX index 점검 시각 jti(이미 있으면 점수를 바꾸지 않는다: 시작 사건 재시도가 뒤로 민 점수를 되돌리지 않게), 두 키 모두 수명이 keepUntil보다 이르면(수명이 없으면 −1) PEXPIREAT keepUntil. 돌려주는 값 1.
// 홀드·만료 Lua와 같은 수명 규칙이다(더 늦은 수명은 둔다).

/** 열기 Lua 원문(위 계약). 첫 줄이 #!lua다 */
export const OPEN_SESSION_LUA = `#!lua
local function int(x)
  return string.format('%.0f', x)
end
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
local max = tonumber(ARGV[6])
if now >= max then return {'TOKEN_EXPIRED'} end
if redis.call('EXISTS', KEYS[1]) == 1 then
  local h = redis.call('HMGET', KEYS[2], 'acct', 'login', 'event', 'cpk', 'started', 'max', 'sev', 'fh', 'sel')
  if not h[1] or not h[2] or not h[3] or not h[4] then return {'ENDED'} end
  if h[1] == ARGV[1] and h[2] == ARGV[2] and h[3] == ARGV[3] and (ARGV[5] == '' or h[4] == ARGV[5]) then
    local stored = h[6] and #h[6] <= 16 and string.match(h[6], '^[1-9][0-9]*$') and tonumber(h[6])
    if not stored then return redis.error_reply('ERR PEAKET_CORRUPT_KEY ' .. KEYS[2]) end
    if now >= stored then return {'TOKEN_EXPIRED'} end
    local sel = h[9] and #h[9] <= 16 and string.match(h[9], '^[1-9][0-9]*$') and tonumber(h[9])
    if sel and now >= sel then return {'TOKEN_EXPIRED'} end
    if max > stored then
      local want = tonumber(ARGV[11]) + tonumber(ARGV[9])
      if redis.call('PEXPIRETIME', KEYS[1]) < want then redis.call('PEXPIREAT', KEYS[1], int(want)) end
    end
    local needs = h[7] ~= '1' and now - tonumber(h[5] or '0') >= tonumber(ARGV[12])
    return {'REPLAY', h[5] or '0', h[6], needs and '1' or '0'}
  end
  return {'MISMATCH'}
end
if now > tonumber(ARGV[7]) then return {'FIRST_USE_EXPIRED'} end
if ARGV[5] == '' then return {'KEY_REQUIRED'} end
local keep = int(max + tonumber(ARGV[9]))
local markerKeep = int(math.max(tonumber(ARGV[11]), max) + tonumber(ARGV[9]))
local sel = now + tonumber(ARGV[13])
local idle = math.max(now + tonumber(ARGV[8]), sel)
redis.call('HSET', KEYS[2], 'acct', ARGV[1], 'login', ARGV[2], 'event', ARGV[3], 'jny', ARGV[4], 'cpk', ARGV[5], 'seq', '0', 'idle', int(idle), 'started', int(now), 'max', ARGV[6], 'sel', int(sel))
if ARGV[10] ~= '' then redis.call('HSET', KEYS[2], 'prio', ARGV[10]) end
redis.call('PEXPIREAT', KEYS[2], keep)
redis.call('SET', KEYS[1], int(now), 'PXAT', markerKeep)
return {'CREATED', int(now)}
`;

/** 일련번호 올리기 Lua 원문(위 계약). 첫 줄이 #!lua다 */
export const ADVANCE_SESSION_LUA = `#!lua
local function int(x)
  return string.format('%.0f', x)
end
local h = redis.call('HMGET', KEYS[1], 'seq', 'max', 'fh', 'sel')
local cur = h[1]
if not cur then return 0 end
local max = h[2]
if #cur > 16 or not string.match(cur, '^[0-9]+$') or (#cur > 1 and string.sub(cur, 1, 1) == '0') then
  return redis.error_reply('ERR PEAKET_CORRUPT_KEY ' .. KEYS[1])
end
if not max or #max > 16 or not string.match(max, '^[1-9][0-9]*$') then
  return redis.error_reply('ERR PEAKET_CORRUPT_KEY ' .. KEYS[1])
end
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
if now >= tonumber(max) then return 0 end
local sel = h[4] and #h[4] <= 16 and string.match(h[4], '^[1-9][0-9]*$') and tonumber(h[4])
if sel and now >= sel then return 0 end
if not (tonumber(ARGV[1]) > tonumber(cur)) then return 0 end
local idle = now + tonumber(ARGV[2])
if sel and sel > idle then idle = sel end
redis.call('HSET', KEYS[1], 'seq', ARGV[1], 'idle', int(idle))
return 1
`;

/** 세션 시한 늘리기 Lua 원문(위 계약). 첫 줄이 #!lua다 */
export const SESSION_GRACE_LUA = `#!lua
local function int(x)
  return string.format('%.0f', x)
end
local h = redis.call('HMGET', KEYS[1], 'event', 'jny', 'max', 'sel', 'idle', 'sx', 'cg')
if not h[1] or not h[2] then return {'GONE'} end
local function num(v)
  if not v or #v > 16 or not string.match(v, '^[1-9][0-9]*$') then return nil end
  return tonumber(v)
end
local max = num(h[3])
local sel = num(h[4])
local idle = num(h[5])
if not max or not sel or not idle then return redis.error_reply('ERR PEAKET_CORRUPT_KEY ' .. KEYS[1]) end
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
if now >= max or now >= sel then return {'GONE'} end
local kind = ARGV[1]
local flag, field
if kind == 'user' then
  flag = h[6]
  field = 'sx'
elseif kind == 'checkout' then
  flag = h[7]
  field = 'cg'
else
  return redis.error_reply('ERR PEAKET_BAD_INPUT grace-kind')
end
if flag == '1' then return {'ALREADY', int(sel)} end
local nextSel = math.min(max, sel + tonumber(ARGV[2]))
if idle < nextSel then idle = nextSel end
redis.call('HSET', KEYS[1], 'sel', int(nextSel), field, '1', 'idle', int(idle))
return {'OK', int(nextSel)}
`;

/** 시작 사건 더하기 Lua 원문(위 계약, PRF-138에서 정리 색인을 더했다). 첫 줄이 #!lua다 */
export const APPEND_SESSION_STARTED_LUA = `#!lua
local fields = {}
for i = 4, #ARGV do fields[#fields + 1] = ARGV[i] end
redis.call('XADD', KEYS[1], '*', unpack(fields))
redis.call('ZADD', KEYS[2], 'NX', ARGV[3], ARGV[2])
for k = 1, 2 do
  if redis.call('PEXPIRETIME', KEYS[k]) < tonumber(ARGV[1]) then
    redis.call('PEXPIREAT', KEYS[k], ARGV[1])
  end
end
return 1
`;

/** 시작 사건 기록 표시 Lua 원문(위 계약). 첫 줄이 #!lua다 */
export const MARK_SESSION_STARTED_LUA = `#!lua
if redis.call('EXISTS', KEYS[1]) == 0 then return 0 end
redis.call('HSET', KEYS[1], 'sev', '1')
return 1
`;

/** 홀드 기록 Lua 원문(위 계약). 첫 줄이 #!lua다 */
export const RECORD_HOLD_LUA = `#!lua
if redis.call('EXISTS', KEYS[1]) == 0 then return -1 end
redis.call('HSET', KEYS[1], 'h:' .. ARGV[1], ARGV[2])
if ARGV[3] and ARGV[3] ~= '' then
  local cur = redis.call('HGET', KEYS[1], 'idle')
  local n = cur and #cur <= 16 and string.match(cur, '^[1-9][0-9]*$') and tonumber(cur)
  if not n or n < tonumber(ARGV[3]) then redis.call('HSET', KEYS[1], 'idle', ARGV[3]) end
end
return redis.call('HSETNX', KEYS[1], 'fh', '1')
`;

// ── 좌석 화면 행동 요약 표시(CLAIM_SEAT_BEHAVIOR_LUA, BUILD_ORDER BOT-055, ADR-0249 결정 6) ──
// KEYS: 1 세션 상태 s:session:{jti}. 세션이 없으면 아무것도 만들지 않고 -1. 있으면 HSETNX bs '1'의 결과(처음이면 1, 이미 있으면 0)를 돌려준다.
export const CLAIM_SEAT_BEHAVIOR_LUA = `#!lua
if redis.call('EXISTS', KEYS[1]) == 0 then return -1 end
return redis.call('HSETNX', KEYS[1], 'bs', '1')
`;

// ── 홀드 시도 세기(COUNT_HOLD_ATTEMPT_LUA, ADR-0357 결정 7, docs/data.md §3 s:session:{jti}의 hn, F-04-2) ──
// KEYS: 1 세션 상태 s:session:{jti}. 세션이 없으면 아무것도 만들지 않고 -1. 있으면 HINCRBY hn 1의 결과(올린 값)를 돌려준다.
export const COUNT_HOLD_ATTEMPT_LUA = `#!lua
if redis.call('EXISTS', KEYS[1]) == 0 then return -1 end
return redis.call('HINCRBY', KEYS[1], 'hn', 1)
`;

// ── 화면 가시성·하트비트 Lua(PRESENCE_SESSION_LUA) ───────────────────────────────────────────────────────────────
// KEYS: 1 세션 상태 s:session:{jti}. ARGV: 1 회차 ID, 2 '1'(보임) 또는 '0'(숨김), 3 화면 숨김 유예 ms(SESSION_ABSENT_GRACE_MS), 4 보이는 화면 생존 임대 ms(SESSION_PRESENCE_LEASE_MS).
//   event·jny 칸이 없으면 {'GONE'}, event가 ARGV 1과 다르면 {'MISMATCH'}. max·sel이 양의 10진 정수가 아니면 PEAKET_CORRUPT_KEY.
//   지금 ≥ max 또는 지금 ≥ sel이면 {'GONE'}(아무것도 쓰지 않는다). pay == '1'이면 away를 쓰지 않고 seen만 갱신한다.
//   보임이면 away·awayUntil을 지우고 seen = 지금, 아니면 seen = 지금·away = '1'·awayUntil = 지금 + ARGV 3을 쓴다.
//   돌려주는 값: {'LIVE', 다음 점검 시각}(보임·Paying은 min(max, sel, 지금 + ARGV 4), 숨김은 min(max, sel, awayUntil)).
export const PRESENCE_SESSION_LUA = `#!lua
local function int(x)
  return string.format('%.0f', x)
end
local function num(v)
  if not v or #v > 16 or not string.match(v, '^[1-9][0-9]*$') then return nil end
  return tonumber(v)
end
local h = redis.call('HMGET', KEYS[1], 'event', 'jny', 'max', 'sel', 'pay')
if not h[1] or not h[2] then return {'GONE'} end
if h[1] ~= ARGV[1] then return {'MISMATCH'} end
local max = num(h[3])
local sel = num(h[4])
if not max or not sel then return redis.error_reply('ERR PEAKET_CORRUPT_KEY ' .. KEYS[1]) end
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
if now >= max or now >= sel then return {'GONE'} end
if h[5] == '1' or ARGV[2] == '1' then
  redis.call('HSET', KEYS[1], 'seen', int(now))
  redis.call('HDEL', KEYS[1], 'away', 'awayUntil')
  return {'LIVE', int(math.min(max, sel, now + tonumber(ARGV[4])))}
end
local awayUntil = now + tonumber(ARGV[3])
redis.call('HSET', KEYS[1], 'seen', int(now), 'away', '1', 'awayUntil', int(awayUntil))
return {'LIVE', int(math.min(max, sel, awayUntil))}
`;

// ── 구매 세션 종료와 정리(BUILD_ORDER PRF-138, docs/features/seat-hold.md §2 '구매 세션 종료와 정리') ───────────────────────
// 모두 첫 줄이 `#!lua`이고 allow-oom 표시가 없다. 시각은 Redis TIME을 한 번 읽은 값(밀리초)이다.
//
// END_SESSION_LUA — KEYS: 1 세션 상태 s:session:{jti}. ARGV 없음.
//   event·jny 칸이 모두 있으면 DEL 하고 {'ENDED', 회차 ID, 여정 ID}. 키가 없거나 칸이 모자란 찌꺼기 해시면(있으면 지우고) {'GONE'}. 재사용 차단 표지는 건드리지 않는다.
//
// SWEEP_SESSION_LUA — KEYS: 1 세션 상태. ARGV: 1 유휴 ms(SESSION_IDLE_MS), 2 '1'이면 판매 일시정지 중(유휴로 끝내지 않는다), 3 유휴 시한 바닥 ms(''이면 없음, ADR-0365 결정 8), 4 보이는 화면 생존 임대 ms(SESSION_PRESENCE_LEASE_MS).
//   HMGET event jny max idle pay acct fh sel seen away awayUntil. event 칸이 없으면 {'GONE'}(키는 건드리지 않는다. 찌꺼기는 키 수명이 지운다). max·idle·sel이 양의 10진 정수(16자리 이하)가 아니거나 jny 칸이 없으면 pay와 관계없이 오류 PEAKET_CORRUPT_KEY {키}(아무것도 쓰지 않는다).
//   지금 ≥ max 또는 지금 ≥ sel → DEL, {'ENDED', 'MAX_STAY', 회차, 여정, 지금}.
//   판매 일시정지 유휴 시계: max 확인 뒤, ARGV 3이 있고 idle < ARGV 3이면 HSET idle ARGV 3(정지 동안 쓴 시간을 돌려준다).
//   pay == '1' 또는 ARGV 2가 '1' → {'LIVE', min(max, sel, 지금 + ARGV 1)}(Paying이면 프레즌스·유휴로 끝내지 않고 5분마다 다시 본다).
//   프레즌스: away == '1'이면 awayUntil을 검사(망가졌으면 PEAKET_CORRUPT_KEY). 지금 ≥ awayUntil → DEL, {'ENDED', 'LEFT', 회차, 여정, 지금}. 아니면 LIVE(min(max, sel, awayUntil)).
//   away가 아니고 seen 칸이 있으면 seen을 검사(망가졌으면 PEAKET_CORRUPT_KEY). 지금 ≥ seen + ARGV 4 → DEL, {'ENDED', 'LEFT', 회차, 여정, 지금}. 프레즌스 칸이 없는 기존 세션은 이 검사를 하지 않는다.
//   지금 ≥ idle → DEL, {'ENDED', 'IDLE', 회차, 여정, 지금}(새 세션은 idle이 sel 이상이라 보통 먼저 끝나지 않는다). 아니면 {'LIVE', min(max, idle, sel, 프레즌스 기한)}. LIVE는 아무것도 바꾸지 않는다.
//
// PAY_SESSION_LUA — KEYS: 1 세션 상태. ARGV: 1 '1'(Paying) 또는 '0'(Active), 2 유휴 ms.
//   세션이 없으면 0(아무것도 만들지 않는다). '1'이면 HSET pay '1', '0'이면 HDEL pay와 HSET idle max(지금 + ARGV 2, sel). 돌려주는 값 1.
//
// APPEND_SESSION_ENDED_LUA — KEYS: 1 회차 Stream s:{event:E}:stream, 2 정리 색인 s:{event:E}:sessions. ARGV: 1 keepUntil ms, 2 jti, 3부터 XADD의 이름·값 쌍(sessionEndedFields).
//   XADD stream * … 한 번, ZREM index jti, 스트림 수명이 keepUntil보다 이르면(수명이 없으면 −1) PEXPIREAT keepUntil. 돌려주는 값 1.
//
// 시작 사건 더하기 Lua(APPEND_SESSION_STARTED_LUA)는 이 단계에서 KEYS에 2 정리 색인을, ARGV에 2 jti·3 첫 점검 시각 ms를 더한다(ZADD NX index 점검 시각 jti, 색인의 수명도 같은 규칙).

// 세션 상태의 h:{holdId} 칸을 out 뒤에 holdId·좌석 글 차례로 붙인다(세션 상태는 칸이 몇 개뿐이라 HGETALL 한 번이다, BUILD_ORDER HOT-070)
const HELD_FIELDS = `
local all = redis.call('HGETALL', KEYS[1])
for i = 1, #all, 2 do
  if string.sub(all[i], 1, 2) == 'h:' then
    out[#out + 1] = string.sub(all[i], 3)
    out[#out + 1] = all[i + 1]
  end
end
`;

/** 세션 끝내기 Lua 원문(위 계약) */
export const END_SESSION_LUA = `#!lua
local h = redis.call('HMGET', KEYS[1], 'event', 'jny', 'acct')
if not h[1] or not h[2] then
  -- 세션이 아니거나(키가 없다) 칸이 모자란 찌꺼기다: 있으면 지우고 없음으로 답한다
  redis.call('DEL', KEYS[1])
  return {'GONE'}
end
local out = {'ENDED', h[1], h[2], h[3] or ''}
${HELD_FIELDS}
redis.call('DEL', KEYS[1])
return out
`;

/** 정리 점검 Lua 원문(위 계약) */
export const SWEEP_SESSION_LUA = `#!lua
local function int(x)
  return string.format('%.0f', x)
end
-- 양의 10진 정수 글(16자리 이하)인가
local function num(v)
  if not v or #v > 16 or not string.match(v, '^[1-9][0-9]*$') then return nil end
  return tonumber(v)
end
local h = redis.call('HMGET', KEYS[1], 'event', 'jny', 'max', 'idle', 'pay', 'acct', 'fh', 'sel', 'seen', 'away', 'awayUntil')
if not h[1] then return {'GONE'} end
local max = num(h[3])
local idle = num(h[4])
local sel = num(h[8])
if not max or not idle or not sel or not h[2] then return redis.error_reply('ERR PEAKET_CORRUPT_KEY ' .. KEYS[1]) end
local seen = nil
if h[9] and h[9] ~= '' then
  seen = num(h[9])
  if not seen then return redis.error_reply('ERR PEAKET_CORRUPT_KEY ' .. KEYS[1]) end
end
local away = h[10] == '1'
local awayUntil = nil
if away then
  awayUntil = num(h[11])
  if not awayUntil then return redis.error_reply('ERR PEAKET_CORRUPT_KEY ' .. KEYS[1]) end
end
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
if now >= max or now >= sel then
  local out = {'ENDED', 'MAX_STAY', h[1], h[2], int(now), h[6] or ''}
  ${HELD_FIELDS}
  redis.call('DEL', KEYS[1])
  return out
end
local floor = num(ARGV[3])
if floor and idle < floor then
  idle = floor
  redis.call('HSET', KEYS[1], 'idle', int(floor))
end
if idle < sel then
  idle = sel
  redis.call('HSET', KEYS[1], 'idle', int(sel))
end
if h[5] == '1' or ARGV[2] == '1' then return {'LIVE', int(math.min(max, sel, now + tonumber(ARGV[1])))} end
if away and now >= awayUntil then
  local out = {'ENDED', 'LEFT', h[1], h[2], int(now), h[6] or ''}
  ${HELD_FIELDS}
  redis.call('DEL', KEYS[1])
  return out
end
local leaseMs = tonumber(ARGV[4]) or 90000
local leaseUntil = seen and (seen + leaseMs) or nil
if not away and leaseUntil and now >= leaseUntil then
  local out = {'ENDED', 'LEFT', h[1], h[2], int(now), h[6] or ''}
  ${HELD_FIELDS}
  redis.call('DEL', KEYS[1])
  return out
end
if now >= idle then
  local out = {'ENDED', 'IDLE', h[1], h[2], int(now), h[6] or ''}
  ${HELD_FIELDS}
  redis.call('DEL', KEYS[1])
  return out
end
local nextAt = math.min(max, idle, sel)
if away then nextAt = math.min(nextAt, awayUntil) elseif leaseUntil then nextAt = math.min(nextAt, leaseUntil) end
return {'LIVE', int(nextAt)}
`;

/** Paying 표시 Lua 원문(위 계약) */
export const PAY_SESSION_LUA = `#!lua
if redis.call('EXISTS', KEYS[1]) == 0 then return 0 end
if ARGV[1] == '1' then
  redis.call('HSET', KEYS[1], 'pay', '1')
else
  local h = redis.call('HMGET', KEYS[1], 'sel')
  local t = redis.call('TIME')
  local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
  local idle = now + tonumber(ARGV[2])
  local sel = h[1] and #h[1] <= 16 and string.match(h[1], '^[1-9][0-9]*$') and tonumber(h[1])
  if sel and sel > idle then idle = sel end
  redis.call('HDEL', KEYS[1], 'pay')
  redis.call('HSET', KEYS[1], 'idle', string.format('%.0f', idle))
end
return 1
`;

/** 종료 사건 더하기 Lua 원문(위 계약) */
export const APPEND_SESSION_ENDED_LUA = `#!lua
local fields = {}
for i = 3, #ARGV do fields[#fields + 1] = ARGV[i] end
redis.call('XADD', KEYS[1], '*', unpack(fields))
redis.call('ZREM', KEYS[2], ARGV[2])
if redis.call('PEXPIRETIME', KEYS[1]) < tonumber(ARGV[1]) then
  redis.call('PEXPIREAT', KEYS[1], ARGV[1])
end
return 1
`;
