// 표본 배정 작업 실행 파일(BAT-197, 계획 §3.1 3; 배정 스케줄은 BOT-080 잔여, ADR-0406 결정 2·5).
// 실행 ① 회차 하나: PEAKET_DATABASE_URL=... PEAKET_ANALYTICS_CLICKHOUSE_URL=... node dist/bot-review-assign.js --event <uuid> [--kind PASSED_SAMPLE|HUMAN_BASELINE]
// 실행 ② 스케줄(CronJob deploy/jobs/bot-review-assign.yaml): ... PEAKET_BOT_SAMPLE_CLICKHOUSE_PASSWORD=... node dist/bot-review-assign.js --due
//   오픈 24시간 뒤부터 R2 전까지의 회차마다 원장을 한 번 만들고(bot_sample_writer) 두 종류 배치를 만든다.
// 결과를 JSON 한 줄로 낸다. 같은 회차·종류에 두 번 돌려도 원장·배치는 하나다.
import 'reflect-metadata';
import { createDatabase, systemClock } from '@peaket/platform';
import { AssignBotReviewSamples, ClickHouseBotSampleLedger, CLICKHOUSE_BOT_SAMPLE_WRITER, DrizzleBotReviewStore, RunDueBotReviewAssignments } from './modules/bot-review/index.js';
import type { ReviewKind } from './modules/bot-review/index.js';
import { botReviewSourceFromEnv } from './bot-review-wiring.js';

const args = process.argv.slice(2);
function argOf(name: string): string | undefined {
  const withEquals = args.find((a) => a.startsWith(`--${name}=`));
  if (withEquals) return withEquals.slice(name.length + 3);
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? args[at + 1] : undefined;
}

const due = args.includes('--due');
const eventId = argOf('event');
if (!due && !eventId) throw new Error('--event <회차 ID> 또는 --due가 필요하다');
const kindText = argOf('kind') ?? 'PASSED_SAMPLE';
if (kindText !== 'PASSED_SAMPLE' && kindText !== 'HUMAN_BASELINE') throw new Error('--kind는 PASSED_SAMPLE·HUMAN_BASELINE 가운데 하나다');
const url = process.env.PEAKET_DATABASE_URL;
if (!url) throw new Error('PEAKET_DATABASE_URL이 없다(비밀 관리에서 넣는다)');

const database = createDatabase({ url, applicationName: 'ops-svc-bot-review-assign' });
try {
  const source = botReviewSourceFromEnv(process.env);
  if (source.warning) console.warn(JSON.stringify({ level: 'warn', kind: 'bot-review-assign', msg: source.warning }));
  const assign = new AssignBotReviewSamples({
    store: new DrizzleBotReviewStore(database, systemClock),
    source: source.source,
    now: () => systemClock.now(),
  });
  if (due) {
    const chUrl = process.env.PEAKET_BOT_SAMPLE_CLICKHOUSE_URL || process.env.PEAKET_ANALYTICS_CLICKHOUSE_URL;
    if (!chUrl) throw new Error('PEAKET_ANALYTICS_CLICKHOUSE_URL이 없다(--due는 원장을 만든다)');
    const ledger = new ClickHouseBotSampleLedger({
      baseUrl: chUrl,
      user: process.env.PEAKET_BOT_SAMPLE_CLICKHOUSE_USER || CLICKHOUSE_BOT_SAMPLE_WRITER,
      password: process.env.PEAKET_BOT_SAMPLE_CLICKHOUSE_PASSWORD ?? '',
    });
    const results = await new RunDueBotReviewAssignments({ ledger, source: source.source, assign, now: () => systemClock.now() }).run();
    for (const r of results) console.log(JSON.stringify({ kind: 'bot-review-assign', mode: 'due', ...r }));
    console.log(JSON.stringify({ kind: 'bot-review-assign', mode: 'due', events: results.length }));
  } else {
    const result = await assign.run({ eventId: eventId!, reviewKind: kindText as ReviewKind });
    console.log(JSON.stringify({ kind: 'bot-review-assign', eventId, reviewKind: kindText, ...result }));
  }
} finally {
  await database.close();
}
