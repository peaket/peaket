// 증거 묶음에서 만드는 기관 제출 파일(CSV). 모양은 법정 자료 제출 파일(compliance authority-submission)과 같은 규칙이다:
// UTF-8 BOM, 모든 칸 큰따옴표, CRLF, 수식 첫 글자 정화, 머리 줄 → 구역마다 이름·칸 이름·행, 시각은 KST ISO 8601.
// 연결 값과 행동 요약, 결제 수단 값 칸은 영장이 있을 때만 둔다(ADR-0173 결정 6).
import { AUTHORITY_USE_LIMIT_NOTICE, csvCell } from '../../compliance/index.js';
import { sha256Hex, type DataRequestScope, type EvidenceRow } from '../domain/fraud-evidence.js';
import type { EvidenceSubmissionBuilder } from '../domain/ports.js';

const kst = (ms: number): string => `${new Date(ms + 9 * 3_600_000).toISOString().slice(0, -1)}+09:00`;

type Column = readonly [label: string, key: string];
interface Section {
  readonly name: string;
  readonly table: string;
  readonly columns: readonly Column[];
  readonly warrantColumns?: readonly Column[];
  /** 이 항목이 승인됐을 때 싣는다. 없으면 영장이 있을 때만 싣는다 */
  readonly item?: DataRequestScope['items'][number];
}

const SECTIONS: readonly Section[] = [
  {
    name: '구매·판매 내역',
    table: 'inv_step',
    item: 'PURCHASE',
    columns: [['단계', 'step'], ['주문 ID', 'order_id'], ['표 ID', 'ticket_id'], ['좌석 ID', 'seat_ids'], ['결과', 'result']],
    warrantColumns: [['결제 수단 참조', 'payment_method_ref'], ['카드 앞자리', 'card_bin']],
  },
  {
    name: '접속기록',
    table: 'inv_request',
    item: 'ACCESS_LOG',
    columns: [['접속 IP', 'ip'], ['기기 참조', 'device_ref']],
    warrantColumns: [['망 번호', 'asn'], ['TLS 지문', 'ja4'], ['끝단 봇 표시', 'edge_bot_labels']],
  },
  { name: '연결 값', table: 'inv_link', columns: [['종류', 'kind'], ['값', 'value']] },
  {
    name: '화면 행동 요약',
    table: 'inv_behavior',
    columns: [['화면', 'screen'], ['잰 시간(ms)', 'window_ms'], ['포인터 움직임', 'pointer_moves'], ['포인터 흩어짐', 'pointer_entropy'], ['입력 간격 평균(ms)', 'input_interval_mean_ms'], ['입력 간격 편차(ms)', 'input_interval_std_ms']],
  },
];

const text = (v: unknown): string => (v === null || v === undefined ? '' : Array.isArray(v) ? v.join(' ') : String(v));

export class EvidenceSubmissionCsv implements EvidenceSubmissionBuilder {
  constructor(private readonly now: () => number) {}

  async build(i: Parameters<EvidenceSubmissionBuilder['build']>[0]): Promise<{ mediaType: string; bytes: Uint8Array; sha256: string; rows: number }> {
    const { scope } = i;
    const lines: (readonly string[])[] = [
      ['PEAKET 부정 예매 조사 기록 제출 자료', ''],
      ['요청 ID', scope.dataRequestId],
      ['회차 ID', scope.eventId],
      ['기간', `${scope.fromMs > 0 ? kst(scope.fromMs) : '지정 없음'} ~ ${kst(scope.toMs)}`],
      ['만든 시각', kst(this.now())],
      ['이용 제한·안전조치 요청', AUTHORITY_USE_LIMIT_NOTICE],
      [],
    ];
    let written = 0;
    for (const section of SECTIONS) {
      if (!(section.item ? scope.items.includes(section.item) : scope.warrant)) continue;
      const columns = [...section.columns, ...(scope.warrant ? (section.warrantColumns ?? []) : [])];
      const rows = i.rows.filter((r: EvidenceRow) => r.table === section.table);
      lines.push(['구역', section.name, '행 수', String(rows.length)], ['계정 ID', '시각', ...columns.map(([label]) => label)]);
      for (const row of rows) lines.push([row.accountId, kst(row.tsMs), ...columns.map(([, key]) => text(row.values[key]))]);
      lines.push([]);
      written += rows.length;
    }
    if (scope.items.includes('POST')) {
      lines.push(['구역', '게시물 수집본', '행 수', String(i.posts.length)], ['주소', '게시 시각', '수집 시각', '적힌 좌석', '캡처 SHA-256']);
      for (const p of i.posts) lines.push([p.url, p.postedAtMs === null ? '' : kst(p.postedAtMs), kst(p.capturedAtMs), p.claimedSeats ?? '', p.captureSha256]);
      lines.push([]);
    }
    const bytes = Buffer.from(`\ufeff${lines.map((cells) => cells.map(csvCell).join(',')).join('\r\n')}\r\n`, 'utf8');
    // 부르는 쪽이 고른 행 수와 견준다. 여기서 모르는 표의 행이 빠지면 그 비교가 막는다
    return { mediaType: 'text/csv', bytes, sha256: sha256Hex(bytes), rows: written };
  }
}
