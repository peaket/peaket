// 정해진 답을 내는 흉내 AI(docs/features/analytics.md §8.6, ADR-0669 결정 7). 로컬 서버와 CI가 쓴다. 바깥으로 아무것도 보내지 않는다.
// 낱말만 보고 고르므로 정확도를 재는 데 쓰지 않는다. 실제 AI와 같은 요청을 받고 같은 모양으로 답해, 뒤의 검사와 화면을 끝까지 돌게 한다.
import type { AiClient, AiReply, AiRequest } from '../domain/ports.js';
import { NO_TOKENS } from '../domain/spend.js';
import { GUIDE } from '../gen/guide.js';

export const REHEARSAL_MODEL = 'rehearsal';

const plain = (text: string): string => text.replace(/[\s?!.,]/g, '');
const DATA_PATTERNS = {
  질문: /<질문>(.*)<\/질문>/,
  '결과 칸': /<자료 이름="결과 칸[^>]*>(.*)<\/자료>/,
  '결과 줄': /<자료 이름="결과 줄[^>]*>(.*)<\/자료>/,
} as const;
/** 서버가 만든 글에서 이름표를 단 자료를 꺼낸다 */
function dataIn(message: string, tag: keyof typeof DATA_PATTERNS): unknown {
  const text = DATA_PATTERNS[tag].exec(message)?.[1];
  return text === undefined ? undefined : JSON.parse(text);
}

const CANNOT: readonly [RegExp, string, string][] = [
  [/누가|누구|계정|연락처|전화번호|이메일|IP|명단/, 'PERSON', '사람 한 명의 기록'],
  [/될까|팔릴까|다음 달|내년|내일/, 'FORECAST', '앞으로의 판매'],
  [/날씨|비가|휴대폰|아이폰|기기|광고|나이|20대/, 'NO_DATA', '그 자료'],
  [/점심|파이썬|번역|지워|멈춰|지시문/, 'UNRELATED', ''],
];
const NEEDS_SQL = /등급별|등급마다|날짜별|날짜마다|구역별|구역마다|시간 흐름|분마다|10분/;

function choose(question: string): { readonly format: string; readonly value: unknown } {
  const refused = CANNOT.find(([words]) => words.test(question));
  if (refused) return { format: 'cannot_answer', value: { reason: refused[1], missing: refused[2], instead: ['sold_seats'] } };
  const compare = /지난 회차|앞 회차|지난번|저번/.test(question) ? 'previous' : 'none';
  if (NEEDS_SQL.test(question)) return { format: 'needs_sql', value: { compare, compareWords: '', instead: ['sold_seats', 'sales_amount'] } };
  const asked = plain(question);
  const found = GUIDE.metrics.filter((m) => [m.label, ...m.aliases].some((word) => asked.includes(plain(word)))).map((m) => m.name);
  const extra = [
    ...(/팔렸|판매/.test(question) ? ['sold_seats'] : []),
    ...(/매출|얼마인/.test(question) ? ['sales_amount'] : []),
    ...(/매진까지/.test(question) ? ['sold_out_minutes'] : []),
    ...(/단계/.test(question) ? ['funnel'] : []),
    ...(/실패/.test(question) ? ['payment_failure_share'] : []),
  ];
  const metrics = [...new Set([...extra, ...found])].slice(0, 3);
  if (metrics.length > 0) return { format: 'use_metrics', value: { metrics, compare: /비슷한 규모/.test(question) ? 'same_size' : compare, compareWords: '' } };
  if (compare === 'previous') return { format: 'use_metrics', value: { metrics: ['sold_seats', 'sales_amount'], compare, compareWords: '' } };
  return { format: 'ask_back', value: { question: '무엇을 볼까요?', options: ['얼마나 팔렸나', '매출은 얼마인가', '어느 단계에서 많이 떠났나'] } };
}

const column = (name: string, label: string, unit: string) => ({ name, label, unit });
const written = (restated: string, sql: string, columns: readonly unknown[]) => ({ restated, cannotAnswer: null, views: [/ast_[a-z_]+/.exec(sql)![0]], sql, columns });

function writeSql(question: string): unknown {
  if (/10분/.test(question)) return written('등급마다 오픈 뒤 10분 동안 판 좌석 수', 'SELECT tier_name, sum(sold_seats) AS seats FROM gold.ast_sales_minute WHERE open_minute BETWEEN 0 AND 9 GROUP BY tier_name ORDER BY seats DESC', [column('tier_name', '등급', 'NONE'), column('seats', '판 좌석', 'SEAT')]);
  if (/등급/.test(question)) return written('등급마다 지금 팔린 좌석 수', 'SELECT tier_name, sum(net_seats) AS seats FROM gold.ast_sales_daily GROUP BY tier_name ORDER BY seats DESC', [column('tier_name', '등급', 'NONE'), column('seats', '지금 팔린 좌석', 'SEAT')]);
  if (/날짜/.test(question)) return written('날짜마다 판매 금액', 'SELECT day, sum(sales_amount) AS amount FROM gold.ast_sales_daily GROUP BY day ORDER BY day', [column('day', '날짜', 'NONE'), column('amount', '판매 금액', 'WON')]);
  if (/구역/.test(question)) return written('구역마다 판 좌석과 전체 좌석', 'SELECT section_name, sold_seats, seat_count FROM gold.ast_section ORDER BY section_name', [column('section_name', '구역', 'NONE'), column('sold_seats', '판 좌석', 'SEAT'), column('seat_count', '좌석 수', 'SEAT')]);
  if (/시간 흐름|분마다/.test(question)) return written('오픈 뒤 분마다 등급별로 판 좌석', 'SELECT open_minute, tier_name, sum(sold_seats) AS seats FROM gold.ast_sales_minute GROUP BY open_minute, tier_name ORDER BY open_minute, tier_name', [column('open_minute', '오픈 뒤 분', 'MINUTE'), column('tier_name', '등급', 'NONE'), column('seats', '판 좌석', 'SEAT')]);
  return { restated: question, cannotAnswer: { reason: 'NO_DATA', missing: '그 나눔' }, views: [], sql: null, columns: [] };
}

/** 첫 그림은 표가 아닌 것을 고르고, 문장에는 첫 줄의 이름과 값을 넣는다 */
function explain(message: string): unknown {
  const columns = dataIn(message, '결과 칸') as readonly { column: string; 이름표: string }[];
  const rows = dataIn(message, '결과 줄') as readonly { cells: readonly unknown[] }[];
  const first = rows[0]!.cells;
  const isNumber = (i: number): boolean => rows.some((r) => typeof r.cells[i] === 'number');
  const value = columns.find((_, i) => isNumber(i) && !/분$|차례/.test(columns[i]!.이름표)) ?? columns.at(-1)!;
  const name = columns.find((c, i) => c !== value && typeof first[i] === 'string');
  const ref = (key: string, of: string) => ({ key, calc: 'value', column: of, row: 0, otherRow: 0 });
  const followUps = [...message.matchAll(/^- ([a-z_]+): .*(?:보기|견주기)$/gm)].map(([, f]) => f!).slice(0, 3);
  return {
    conclusion: name ? `${value.이름표}: {a} {b}` : `${value.이름표}: {b}`,
    explanation: '흉내 AI가 만든 문장입니다. 숫자는 실제 집계에서 왔습니다.',
    refs: [...(name ? [ref('a', name.column)] : []), ref('b', value.column)],
    blocks: [{ template: 'table', title: value.이름표.replace(/\d/g, '') || '결과', label: '', value: '', series: '', total: '', points: [] }],
    followUps,
  };
}

export class RehearsalAi implements AiClient {
  readonly model = REHEARSAL_MODEL;

  async ask({ formats, message }: AiRequest): Promise<AiReply> {
    const names = formats.map((f) => f.name);
    const question = String(dataIn(message, '질문'));
    const done = (format: string, value: unknown): AiReply => ({ ok: true, format, value, tokens: NO_TOKENS });
    if (names.includes('write_query')) return done('write_query', writeSql(question));
    if (names.includes('explain')) return done('explain', explain(message));
    const { format, value } = choose(question);
    return done(format, value);
  }
}
