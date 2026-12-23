// -*- mode: Bluespec; -*-
// 입장·양도 규칙 모델 검사(BUILD_ORDER GAT-060, docs/verification.md §2.1 `entry` 행).
// 근거: ADR-0051 결정 6~10·13, docs/features/offline-gate.md §5(입장 중 소유권 동결)·§6.3·§6.4·§6.5(변경분·현장 판정·업로드)·
//       §7.1(서버 판정 표)·§7.3(입장 기록 마감), docs/features/transfer-refund.md §3.1(허용 조건·동결의 끝)·§4(양도 흐름).
// 이 파일은 정본이 아니다. 정본을 읽고 정본이 정한 것만 작은 모델로 옮긴 것이다. 둘이 다르면 정본이 이긴다.
//
// 모형으로 줄인 것
// - 티켓 1장. 서버는 판정마다 그 티켓 행(또는 티켓 단위 잠금)을 잡으므로 티켓끼리는 서로 영향을 주지 않는다.
// - 계정 2명: 1 = 결제자, 2 = 받는 사람. 재양도는 없으므로 셋째 사람은 새 경우를 만들지 않는다.
// - 시간은 사건의 순서로만 둔다: 입장 시작(entry_opens_at) → 공연 시작(starts_at) → 입장 기록 마감(entry_close).
//   '공연 시작 + 50시간'(마감을 모를 때의 동결 끝)은 fallbackPasses 한 걸음이고, 마감 뒤에만 온다는 전제(FALLBACK_AFTER_CLOSE)를 둔다.
//   이 전제는 공연 길이가 24시간 이하일 때 선다(마감은 늦어도 ends_at + 2시간 + 24시간, offline-gate §7.3).
// - 스캔 번호는 보정 시각의 순서다(작을수록 이르다). 시계가 어긋난 기기('시각 불확실')는 보지 않는다.
// - 거부된 스캔은 입장이 아니라서 기록하지 않는다. 책임자 예외 통과·확인 스캔·구역·서명·세션은 뺐다(서버 시험이 본다).
// - 키는 부스 재발급까지 한 걸음(registerKey)으로 두고 언제든 열어 둔다(정본보다 넓다). 티켓을 끝내는 취소도 언제든 일어난다.
// - 기기 분실로 올라오지 않는 기록은 약속의 범위 밖이다(offline-gate §7.1 '올라오지 않은 기록은 찾지 못한다').
module entry {
  // ---- 범위(검사 모듈이 정한다) ----
  const SCANNERS: Set[int]
  const MAX_SCANS: int         // 통과한 스캔 기록 수의 상한
  const MAX_KEYS: int          // 등록할 수 있는 입장용 휴대폰 키 수
  const REENTRY: bool          // 회차의 재입장 허용
  // ---- 설계 장치(하나씩 바꾸면 반례가 나오는지 본다, V-T1) ----
  const FREEZE: str               // 동결의 시작: "OPENS"(정본, 입장 시작) | "SHOW"(공연 시작) | "NONE"(동결 없음)
  const FALLBACK_AFTER_CLOSE: bool // '공연 시작 + 50시간'은 입장 기록 마감 뒤에 온다는 전제
  const FLAG_DUP: bool            // 서버가 '중복 입장' 표시를 단다(§7.1 첫 줄)
  const DEMOTE: bool              // 늦게 올라온 더 이른 기록이 앞 기록을 중복으로 내린다(C1-03)
  const CANCEL_BY_SCAN_TIME: bool // '취소 뒤 입장'을 올라온 때가 아니라 찍은 시각으로 가른다(C1-04)
  const KEY_REJECT: bool          // 서버가 올라온 통과 기록을 '지금 폐기된 키'라는 까닭으로 표시 없이 버린다(§7.1 표·O-T7과 어긋난다)
  const ORDER_JUDGE: bool         // 재입장 허용 회차를 보정 시각 순으로 이웃한 기록과 견준다(끄면 가장 늦은 기록하고만 견준다)
  const LATE_UPLOAD: bool         // 마감 뒤에 올라온 기록도 받는다(§7.3)

  type Ticket = { holder: int, offered: bool, ended: bool, key: int, issued: int }
  type Phase = { opened: bool, shown: bool, closed: bool, fallback: bool }
  // 스캐너가 아는 것: 유효 키, 끝난 티켓인지, 마지막 입장 상태("NONE"|"IN"|"OUT")와 그 스캔 번호
  type View = { key: int, ended: bool, last: str, lastAt: int }
  type Scan = { dir: str, key: int, up: bool, afterCancel: bool }

  var ticket: Ticket
  var phase: Phase
  var views: int -> View
  var scans: int -> Scan        // 1..made만 찍은 기록이다
  var made: int
  var normal: Set[int]          // 서버가 정상 통과로 둔 기록
  var flagged: Set[int]         // 이상 표시가 붙은 기록
  var holderAtOpen: int         // 입장 시작 때의 보유자(불변식 ①만 본다. 어느 동작도 이 값으로 판정하지 않는다)

  val vars = (ticket, phase, views, scans, made, normal, flagged, holderAtOpen)
  val IDS = 1.to(MAX_SCANS)
  pure def maxOf(s: Set[int]): int = s.fold(0, (a, b) => if (a > b) a else b)
  pure def minOf(s: Set[int]): int = s.fold(99, (a, b) => if (a < b) a else b)

  action init = all {
    ticket' = { holder: 1, offered: false, ended: false, key: 0, issued: 0 },
    phase' = { opened: false, shown: false, closed: false, fallback: false },
    views' = SCANNERS.mapBy(_ => { key: 0, ended: false, last: "NONE", lastAt: 0 }),
    scans' = IDS.mapBy(_ => { dir: "NONE", key: 0, up: false, afterCancel: false }),
    made' = 0,
    normal' = Set(),
    flagged' = Set(),
    holderAtOpen' = 0,
  }

  action keepGate = all { views' = views, scans' = scans, made' = made, normal' = normal, flagged' = flagged }

  // ---- 소유권(transfer-refund §3.1·§4) ----
  // 서버가 아는 입장 기록: 정상으로 남은 들어감 기록이 있는가
  val entryRecorded = normal.exists(i => scans.get(i).dir == "IN")
  // 수락·새 요청·회수는 입장 시작 전에만 된다(마감 뒤에도 되지 않는다)
  val beforeEntry = FREEZE == "NONE" or not(phase.opened)
  // 돌려주기의 동결: 입장 시작부터 입장 기록 마감까지. 마감을 모르면 공연 시작 + 50시간까지
  val returnFrozen = and {
    or { FREEZE == "OPENS" and phase.opened, FREEZE == "SHOW" and phase.shown },
    not(phase.closed), not(phase.fallback),
  }

  // 보유자를 바꾸면 옛 보유자의 키를 폐기한다. 새 보유자는 등록 버튼으로 새 키를 만든다
  action moveTo(p: int): bool = all {
    ticket' = ticket.with("holder", p).with("offered", false).with("key", 0),
    phase' = phase, holderAtOpen' = holderAtOpen, keepGate,
  }

  action offer = all {
    ticket.holder == 1, not(ticket.ended), not(ticket.offered), beforeEntry,
    ticket' = ticket.with("offered", true),
    phase' = phase, holderAtOpen' = holderAtOpen, keepGate,
  }

  action accept = all { ticket.offered, not(ticket.ended), beforeEntry, moveTo(2) }

  // 거절·철회·기한 만료: 티켓은 보낸 사람에게 그대로 있고, 다시 요청할 수 있다
  action endOffer = all {
    ticket.offered,
    ticket' = ticket.with("offered", false),
    phase' = phase, holderAtOpen' = holderAtOpen, keepGate,
  }

  // 돌려주기: 받은 보유자 → 결제자. 입장 기록이 있으면 마감 뒤에도 되지 않는다
  action returnTicket = all {
    ticket.holder == 2, not(ticket.ended), not(returnFrozen), not(entryRecorded),
    moveTo(1),
  }

  // 양도 회수(승인 업무): 입장 시작 전이고 입장 기록이 없을 때만
  action reclaim = all {
    ticket.holder == 2, not(ticket.ended), beforeEntry, not(entryRecorded),
    moveTo(1),
  }

  // 회차 취소·예매 취소·운영자 취소: 진행 중 요청을 거두고 키를 폐기한다. 보유자는 바꾸지 않는다
  action cancelTicket = all {
    not(ticket.ended),
    ticket' = ticket.with("ended", true).with("offered", false).with("key", 0),
    phase' = phase, holderAtOpen' = holderAtOpen, keepGate,
  }

  // 지금 보유자가 휴대폰을 등록한다(첫 등록·재발급·부스). 앞 키는 폐기된다
  action registerKey = all {
    not(ticket.ended), ticket.issued < MAX_KEYS,
    ticket' = ticket.with("key", ticket.issued + 1).with("issued", ticket.issued + 1),
    phase' = phase, holderAtOpen' = holderAtOpen, keepGate,
  }

  // ---- 시각 ----
  action openEntry = all {
    not(phase.opened),
    phase' = phase.with("opened", true),
    holderAtOpen' = ticket.holder,
    ticket' = ticket, keepGate,
  }

  action startShow = all {
    phase.opened, not(phase.shown),
    phase' = phase.with("shown", true),
    ticket' = ticket, holderAtOpen' = holderAtOpen, keepGate,
  }

  action closeEntry = all {
    phase.shown, not(phase.closed),
    phase' = phase.with("closed", true),
    ticket' = ticket, holderAtOpen' = holderAtOpen, keepGate,
  }

  action fallbackPasses = all {
    phase.shown, not(phase.fallback), phase.closed or not(FALLBACK_AFTER_CLOSE),
    phase' = phase.with("fallback", true),
    ticket' = ticket, holderAtOpen' = holderAtOpen, keepGate,
  }

  // ---- 스캐너(offline-gate §6.3·§6.4) ----
  // 변경분 받기: 유효 키·티켓 상태와 서버가 아는 입장 상태. 이 기기의 더 늦은 기록은 남긴다. 받지 않는 동안이 오프라인이다
  action sync(s: int): bool = {
    val at = maxOf(normal)
    val mine = views.get(s)
    all {
      not(phase.closed),
      views' = views.set(s, {
        key: ticket.key, ended: ticket.ended,
        last: if (at > mine.lastAt) scans.get(at).dir else mine.last,
        lastAt: if (at > mine.lastAt) at else mine.lastAt,
      }),
      ticket' = ticket, phase' = phase, scans' = scans, made' = made, normal' = normal, flagged' = flagged, holderAtOpen' = holderAtOpen,
    }
  }

  // 현장 판정: 이 기기가 아는 것만으로 통과시킨 기록 하나를 남긴다. 화면을 보이는 사람은 누구든 될 수 있다(옛 키 포함)
  action scan(s: int, dir: str): bool = {
    val v = views.get(s)
    val id = made + 1
    all {
      phase.opened, not(phase.closed), made < MAX_SCANS,
      v.key != 0, not(v.ended),
      if (dir == "IN") (if (REENTRY) v.last != "IN" else v.last == "NONE")
      else (REENTRY and v.last == "IN"),
      made' = id,
      scans' = scans.set(id, { dir: dir, key: v.key, up: false, afterCancel: ticket.ended }),
      views' = views.set(s, v.with("last", dir).with("lastAt", id)),
      ticket' = ticket, phase' = phase, normal' = normal, flagged' = flagged, holderAtOpen' = holderAtOpen,
    }
  }

  // ---- 업로드와 서버 판정(offline-gate §6.5·§7.1) ----
  // 기록은 아무 순서로나 올라온다. 마감 뒤에 와도 받는다
  action upload(i: int): bool = {
    val r = scans.get(i)
    val cancelled = if (CANCEL_BY_SCAN_TIME) r.afterCancel else ticket.ended
    val dropped = KEY_REJECT and r.key != ticket.key
    // 재입장 불허: 보정 시각이 가장 이른 들어감만 정상이다
    val earlier = normal.exists(j => j < i)
    val later = normal.filter(j => j > i)
    // 재입장 허용: 보정 시각 순으로 이웃한 기록과 견준다. 사이에 끼어든 들어감은 바로 뒤의 들어감도 어긋나게 만든다
    val prev = maxOf(if (ORDER_JUDGE) normal.filter(j => j < i) else normal)
    val after = minOf(normal.filter(j => j > i))
    val noExit = Set(i).filter(_ => r.dir == "IN" and prev != 0 and scans.get(prev).dir == "IN")
      .union(normal.filter(j => ORDER_JUDGE and j == after and r.dir == "IN" and scans.get(j).dir == "IN"))
    all {
      i <= made, not(r.up), LATE_UPLOAD or not(phase.closed),
      scans' = scans.set(i, r.with("up", true)),
      normal' =
        if (cancelled or dropped) normal
        else if (REENTRY) normal.union(Set(i))
        else if (earlier) normal
        else if (DEMOTE) normal.exclude(later).union(Set(i))
        else normal.union(Set(i)),
      flagged' =
        if (cancelled) flagged.union(Set(i).filter(_ => r.dir == "IN"))
        else if (dropped) flagged
        else if (REENTRY) flagged.union(noExit)
        else if (not(FLAG_DUP)) flagged
        else if (earlier) flagged.union(Set(i))
        else if (DEMOTE) flagged.union(later)
        else flagged,
      ticket' = ticket, phase' = phase, views' = views, made' = made, holderAtOpen' = holderAtOpen,
    }
  }

  // 한 걸음: 검사기는 이 동작으로 모든 순서를 만든다
  action step = {
    nondet s = SCANNERS.oneOf()
    nondet i = IDS.oneOf()
    any {
      offer, accept, endOffer, returnTicket, reclaim, cancelTicket, registerKey,
      openEntry, startShow, closeEntry, fallbackPasses,
      sync(s), scan(s, "IN"), scan(s, "OUT"), upload(i),
    }
  }

  // ---- 불변식 ----
  def uploaded(i: int): bool = scans.get(i).up
  def isIn(i: int): bool = scans.get(i).dir == "IN"
  val upIns = IDS.filter(i => uploaded(i) and isIn(i))
  // ① 입장 시작부터 입장 기록 마감까지 소유권 이전 0
  val inv_noFrozenTransfer = (phase.opened and not(phase.closed)) implies ticket.holder == holderAtOpen
  // ② 재입장 불허: 올라온 통과(IN) 기록이 둘 이상이면 가장 이른 것 말고는 모두 이상 표시가 붙는다.
  //    취소 뒤에 찍은 기록은 하나뿐이어도 표시가 붙는다('취소 뒤 입장')
  val inv_secondInFlagged = REENTRY or upIns.forall(i => upIns.exists(j => j < i) implies flagged.contains(i))
  // ③ 재입장 불허: 취소 전에 찍은 기록 가운데 가장 이른 것은 정상으로 남고 표시가 붙지 않는다(올라온 순서와 상관없다)
  val inv_earliestInNormal = REENTRY or {
    val valid = upIns.filter(i => not(scans.get(i).afterCancel))
    valid.forall(i => valid.forall(j => i <= j) implies (normal.contains(i) and not(flagged.contains(i))))
  }
  // ④ 재입장 허용: 올라온 기록을 보정 시각 순으로 놓아 IN 바로 앞이 IN이면 뒤의 것에 이상 표시가 붙는다
  val inv_missingExitFlagged = not(REENTRY) or upIns.forall(i => {
    val prev = maxOf(IDS.filter(j => j < i and uploaded(j)))
    (prev != 0 and isIn(prev)) implies flagged.contains(i)
  })

  // ---- 닿는지 보기(검사 목록의 불변식이 아니다. 깨져야 그 상황에 닿은 것이다) ----
  val goal_noTwoUploadedIns = upIns.size() < 2
  val goal_noReturnAfterClose = not(phase.closed and holderAtOpen == 2 and ticket.holder == 1)
  val goal_noOldKeyEntry = IDS.forall(i => not(uploaded(i) and scans.get(i).key != ticket.key and not(ticket.ended)))

  // ---- 진행성 ----
  // 업로드가 멈추지 않으면 찍은 기록은 모두 결국 서버 판정 표에 들어간다(마감 뒤 도착 포함)
  temporal liveness = IDS.forall(i => always(i <= made implies eventually(uploaded(i))))
  temporal fairness = IDS.forall(i => weakFair(upload(i), vars))
  temporal fairLiveness = fairness implies liveness
}

// ---- 검사 모듈(specs/specs.json이 고른다) ----
// 지켜짐(전수): 스캐너 3대, 통과 기록 3건, 키 3개, 재입장 불허.
// 재입장 불허 회차에서는 한 기기가 같은 티켓을 두 번 통과시키지 않으므로 기록 3건에는 스캐너 3대가 필요하다
module entry_hold {
  import entry(SCANNERS = Set(1, 2, 3), MAX_SCANS = 3, MAX_KEYS = 3, REENTRY = false, FREEZE = "OPENS", FALLBACK_AFTER_CLOSE = true,
               FLAG_DUP = true, DEMOTE = true, CANCEL_BY_SCAN_TIME = true, KEY_REJECT = false, ORDER_JUDGE = true, LATE_UPLOAD = true).*
}

// 지켜짐(전수): 스캐너 2대, 통과 기록 3건, 키 3개, 재입장 허용
module entry_reentry {
  import entry(SCANNERS = Set(1, 2), MAX_SCANS = 3, MAX_KEYS = 3, REENTRY = true, FREEZE = "OPENS", FALLBACK_AFTER_CLOSE = true,
               FLAG_DUP = true, DEMOTE = true, CANCEL_BY_SCAN_TIME = true, KEY_REJECT = false, ORDER_JUDGE = true, LATE_UPLOAD = true).*
}

// 지켜짐(시뮬레이션): 스캐너 3대, 통과 기록 5건, 키 4개
module entry_full {
  import entry(SCANNERS = Set(1, 2, 3), MAX_SCANS = 5, MAX_KEYS = 4, REENTRY = false, FREEZE = "OPENS", FALLBACK_AFTER_CLOSE = true,
               FLAG_DUP = true, DEMOTE = true, CANCEL_BY_SCAN_TIME = true, KEY_REJECT = false, ORDER_JUDGE = true, LATE_UPLOAD = true).*
}
module entry_full_reentry {
  import entry(SCANNERS = Set(1, 2, 3), MAX_SCANS = 5, MAX_KEYS = 4, REENTRY = true, FREEZE = "OPENS", FALLBACK_AFTER_CLOSE = true,
               FLAG_DUP = true, DEMOTE = true, CANCEL_BY_SCAN_TIME = true, KEY_REJECT = false, ORDER_JUDGE = true, LATE_UPLOAD = true).*
}

// 진행성: 스캐너 2대, 통과 기록 2건, 키 1개
module entry_live {
  import entry(SCANNERS = Set(1, 2), MAX_SCANS = 2, MAX_KEYS = 1, REENTRY = false, FREEZE = "OPENS", FALLBACK_AFTER_CLOSE = true,
               FLAG_DUP = true, DEMOTE = true, CANCEL_BY_SCAN_TIME = true, KEY_REJECT = false, ORDER_JUDGE = true, LATE_UPLOAD = true).*
}

// 반례 ①: 동결이 없으면 입장 중에 수락·돌려주기·회수가 된다
module entry_no_freeze {
  import entry(SCANNERS = Set(1), MAX_SCANS = 1, MAX_KEYS = 1, REENTRY = false, FREEZE = "NONE", FALLBACK_AFTER_CLOSE = true,
               FLAG_DUP = true, DEMOTE = true, CANCEL_BY_SCAN_TIME = true, KEY_REJECT = false, ORDER_JUDGE = true, LATE_UPLOAD = true).*
}

// 반례 ①: 동결을 입장 시작이 아니라 공연 시작부터 걸면 그 사이에 돌려주기가 된다
module entry_freeze_from_show {
  import entry(SCANNERS = Set(1), MAX_SCANS = 1, MAX_KEYS = 1, REENTRY = false, FREEZE = "SHOW", FALLBACK_AFTER_CLOSE = true,
               FLAG_DUP = true, DEMOTE = true, CANCEL_BY_SCAN_TIME = true, KEY_REJECT = false, ORDER_JUDGE = true, LATE_UPLOAD = true).*
}

// 반례 ①: '공연 시작 + 50시간'이 마감보다 먼저 오면 마감 전에 동결이 풀린다
module entry_early_fallback {
  import entry(SCANNERS = Set(1), MAX_SCANS = 1, MAX_KEYS = 1, REENTRY = false, FREEZE = "OPENS", FALLBACK_AFTER_CLOSE = false,
               FLAG_DUP = true, DEMOTE = true, CANCEL_BY_SCAN_TIME = true, KEY_REJECT = false, ORDER_JUDGE = true, LATE_UPLOAD = true).*
}

// 반례 ②: 중복 표시를 끈다
module entry_no_flag {
  import entry(SCANNERS = Set(1, 2), MAX_SCANS = 2, MAX_KEYS = 1, REENTRY = false, FREEZE = "OPENS", FALLBACK_AFTER_CLOSE = true,
               FLAG_DUP = false, DEMOTE = true, CANCEL_BY_SCAN_TIME = true, KEY_REJECT = false, ORDER_JUDGE = true, LATE_UPLOAD = true).*
}

// 반례 ②: 늦게 올라온 더 이른 기록이 앞 기록을 내리지 않는다
module entry_no_demote {
  import entry(SCANNERS = Set(1, 2), MAX_SCANS = 2, MAX_KEYS = 1, REENTRY = false, FREEZE = "OPENS", FALLBACK_AFTER_CLOSE = true,
               FLAG_DUP = true, DEMOTE = false, CANCEL_BY_SCAN_TIME = true, KEY_REJECT = false, ORDER_JUDGE = true, LATE_UPLOAD = true).*
}

// 반례 ②: 지금 폐기된 키로 통과한 기록을 표시 없이 버린다
module entry_key_reject {
  import entry(SCANNERS = Set(1, 2), MAX_SCANS = 2, MAX_KEYS = 2, REENTRY = false, FREEZE = "OPENS", FALLBACK_AFTER_CLOSE = true,
               FLAG_DUP = true, DEMOTE = true, CANCEL_BY_SCAN_TIME = true, KEY_REJECT = true, ORDER_JUDGE = true, LATE_UPLOAD = true).*
}

// 반례 ③: 취소 뒤인지를 올라온 때로 가르면 취소 전에 들어간 기록이 정상이 아니게 된다
module entry_cancel_by_upload {
  import entry(SCANNERS = Set(1), MAX_SCANS = 1, MAX_KEYS = 1, REENTRY = false, FREEZE = "OPENS", FALLBACK_AFTER_CLOSE = true,
               FLAG_DUP = true, DEMOTE = true, CANCEL_BY_SCAN_TIME = false, KEY_REJECT = false, ORDER_JUDGE = true, LATE_UPLOAD = true).*
}

// 반례 ④: 재입장 허용 회차에서 가장 늦은 기록하고만 견주면, 늦게 올라온 가운데 기록의 IN 다음 IN을 놓친다
module entry_latest_only {
  import entry(SCANNERS = Set(1, 2), MAX_SCANS = 3, MAX_KEYS = 1, REENTRY = true, FREEZE = "OPENS", FALLBACK_AFTER_CLOSE = true,
               FLAG_DUP = true, DEMOTE = true, CANCEL_BY_SCAN_TIME = true, KEY_REJECT = false, ORDER_JUDGE = false, LATE_UPLOAD = true).*
}

// 진행성 반례: 마감 뒤에 올라온 기록을 받지 않으면 그 기록은 끝내 판정 표에 들어가지 않는다
module entry_live_no_late {
  import entry(SCANNERS = Set(1, 2), MAX_SCANS = 2, MAX_KEYS = 1, REENTRY = false, FREEZE = "OPENS", FALLBACK_AFTER_CLOSE = true,
               FLAG_DUP = true, DEMOTE = true, CANCEL_BY_SCAN_TIME = true, KEY_REJECT = false, ORDER_JUDGE = true, LATE_UPLOAD = false).*
}
