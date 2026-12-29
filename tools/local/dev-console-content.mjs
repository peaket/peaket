#!/usr/bin/env node
// 로컬 관제 콘솔의 모든 화면을 눈으로 볼 수 있게 자세한 더미 데이터를 넣는다. 로컬 전용이다.
// 쓰는 법(로컬 서버 폴더에서, 서버를 켠 채로):
//   node tools/local/dev-console-content.mjs             넣는다. 몇 번 돌려도 행이 늘지 않는다
//   node tools/local/dev-console-content.mjs --dry-run   끝까지 넣어 본 뒤 모두 되돌린다
//   node tools/local/dev-console-content.mjs --clean     이 스크립트가 넣은 것만 지운다(감사 사슬에 든 명령·접속기록은 남긴다)
//   다른 폴더에서 돌리려면 --server-root <로컬 서버 폴더>
// - 이미 있는 행은 고치지 않는다. 시각을 '지금' 기준으로 다시 맞추려면 --clean 뒤에 다시 넣는다.
// - 이름·전화·이메일은 모두 지어낸 것이고, 손으로 정한 ID는 'dc5eed'(회차는 'e00000NN-5eed')로 시작한다.
// - 배경 작업이 집어 가지 않게 하려고 넣지 않은 것은 dev-console-content/의 파일마다 머리에 적었다.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { HOUR, MIN, SERVICES, assertLocalContainer, countRows, dbNameOf, deleteSql, foreignKeys, insertSql, isLocalDemoUrl, psql, query, uid, withoutExisting } from './dev-console-content/lib.mjs';
import { buildWorld } from './dev-console-content/world.mjs';
import { identityTables } from './dev-console-content/identity.mjs';
import { coreCleanSql, coreTables, zeroQuerySql } from './dev-console-content/core.mjs';
import { purchaseTables } from './dev-console-content/purchase.mjs';
import { paymentTables } from './dev-console-content/payment.mjs';
import { ticketCleanSql, ticketTables } from './dev-console-content/ticket.mjs';
import { opsCaseTables, payoutMirrorCleanSql } from './dev-console-content/ops-cases.mjs';
import { opsSafetyTables } from './dev-console-content/ops-safety.mjs';
import { ANCHOR, STORIES, opsNoticeTables } from './dev-console-content/ops-notices.mjs';
import { applyOpsChain } from './dev-console-content/ops-chain.mjs';
import { removePosters, writePosters } from './dev-console-content/images.mjs';
import { cleanQueueHistory, cleanRealtimeTables, writeQueueHistory, writeRealtimeTables } from './dev-console-content/live-stores.mjs';

const USAGE = '쓰는 법: node tools/local/dev-console-content.mjs [--dry-run | --clean] [--server-root <로컬 서버 폴더>]';

/** @returns {{ ok: true, mode: 'apply' | 'dry-run' | 'clean', serverRoot: string | undefined } | { ok: false, message: string }} */
export function parseArgs(argv) {
  let mode = 'apply';
  let serverRoot;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--dry-run' || argv[i] === '--clean') {
      if (mode !== 'apply') return { ok: false, message: USAGE };
      mode = argv[i].slice(2);
    } else if (argv[i] === '--server-root' && argv[i + 1] !== undefined) serverRoot = argv[(i += 1)];
    else return { ok: false, message: USAGE };
  }
  return { ok: true, mode, serverRoot };
}

/** 로컬 서버가 쓰는 ops DB 주소. 이 PC의 peaket_demo_ops가 아니면 던진다 */
function opsDatabaseUrl(serverRoot) {
  const file = join(serverRoot, '.cache', 'peaket-dev', 'env', 'ops.json');
  if (!existsSync(file)) throw new Error(`${serverRoot}에 로컬 서버 설정이 없다. 로컬 서버를 한 번 띄웠던 폴더를 --server-root로 준다`);
  const parsed = JSON.parse(readFileSync(file, 'utf8'));
  const env = parsed.env ?? parsed;
  if (!isLocalDemoUrl(env.PEAKET_DATABASE_URL) || !env.PEAKET_DATABASE_URL.endsWith(`/${dbNameOf('ops')}`)) throw new Error('ops DB 주소가 이 PC의 로컬 개발 DB가 아니다');
  return { url: env.PEAKET_DATABASE_URL, env };
}

const STAFF_EMAILS = { minho: 'minho', sujin: 'sujin', jun: 'jun', daeun: 'daeun', second: 'second' };
function readStaff() {
  const ids = new Map(query('identity', "select email, id from admin_account where email like '%@peaket.test'"));
  return Object.fromEntries(
    Object.entries(STAFF_EMAILS).map(([key, name]) => {
      const id = ids.get(`${name}@peaket.test`);
      if (!id) throw new Error(`관제 시험 계정 ${name}이 없다. 로컬 서버를 한 번 띄워 기본 데이터를 먼저 만든다`);
      return [key, id];
    }),
  );
}

/** 이미 있는 데이터에서 가져다 쓰는 값(공연장, 홈 구성, 알림 템플릿 카탈로그 …) */
async function readRefs(serverRoot, opsEnv) {
  const dist = (service, ...parts) => import(pathToFileURL(join(serverRoot, 'services', service, 'dist', 'modules', ...parts)).href);
  const one = (sql) => JSON.parse(query('core', sql)[0]?.[0] ?? 'null');
  const [{ layoutVenueId }, { CodeNotificationTemplateCatalog }, { contentSha256Of, templateCodeOf }] = await Promise.all([
    dist('core-svc', 'catalog', 'domain', 'seatmap-layout.js'),
    dist('ops-svc', 'notice-templates', 'adapters', 'notification-template-catalog.js'),
    dist('ops-svc', 'notice-templates', 'domain', 'notification-template.js'),
  ]);
  const templates = CodeNotificationTemplateCatalog.fromEnv(opsEnv).list();
  return {
    layoutVenueId,
    places: new Map(query('core', 'select name, id from place')),
    searchVersion: Number(query('core', 'select coalesce(max(updated_version), 0) from search_document')[0][0]),
    product: one("select json_build_object('id', id, 'name', name, 'price', price, 'promoterId', promoter_id) from product where id = 'd0000001-0000-4000-8000-000000000001'"),
    home: {
      banners: one("select coalesce(json_agg(json_build_object('id', id, 'productionId', production_id, 'imageId', split_part(image_key, '/', 2), 'alt', alt_text, 'title', title, 'subtitle', subtitle, 'from', display_from, 'until', display_until) order by sort_order), '[]') from home_banner"),
      themes: one("select coalesce(json_agg(json_build_object('id', t.id, 'name', t.name, 'from', t.display_from, 'until', t.display_until, 'productionIds', (select coalesce(json_agg(i.production_id order by i.sort_order), '[]') from home_theme_item i where i.theme_id = t.id)) order by t.sort_order), '[]') from home_theme t"),
    },
    templates: templates.map((def) => ({ def, code: templateCodeOf(def.kind, def.locale, def.version), hash: contentSha256Of(def) })),
    existingTemplateCodes: new Set(query('ops', "select template_code from notification_template where id::text not like 'dc5eed%'").map(([c]) => c)),
  };
}

/** 앞서 넣은 명령이 사슬에 남아 있으면 그때의 기준 시각, 없으면 지금 */
function anchorMs(nowMs) {
  const [row] = query('ops', `select extract(epoch from created_at) * 1000 from ops_command where id = '${uid('command', ANCHOR.command)}'`);
  return row ? Number(row[0]) - ANCHOR.minute * MIN + STORIES.payment.hoursAgo * HOUR : nowMs;
}

const tablesOf = (w, refs) => ({
  identity: identityTables(w),
  core: coreTables(w, refs),
  purchase: purchaseTables(w),
  payment: paymentTables(w),
  ticket: ticketTables(w),
  ops: [...opsCaseTables(w), ...opsSafetyTables(w), ...opsNoticeTables(w, refs)],
});

function insertAll(service, tables, extraSql, commit) {
  const names = [...new Set(tables.map((t) => t.name))];
  const before = countRows(service, names);
  const sql = tables.map((t) => withoutExisting(service, t)).filter((t) => t.rows.length > 0).map(insertSql).join('\n');
  // 되돌릴 때도 커밋 때 도는 제약 트리거까지 확인한다
  psql(service, `begin;\n${sql}\n${extraSql}\nset constraints all immediate;\n${commit ? 'commit' : 'rollback'};`);
  const after = countRows(service, names);
  return names.map((name) => ({ name, planned: tables.filter((t) => t.name === name).reduce((s, t) => s + t.rows.length, 0), added: after.get(name) - before.get(name), total: after.get(name) }));
}

async function apply(w, refs, { serverRoot, ops, commit }) {
  const tables = tablesOf(w, refs);
  for (const service of SERVICES) {
    const rows = insertAll(service, tables[service], service === 'core' ? zeroQuerySql(w) : '', commit);
    console.log(`${service}: ${rows.map((r) => `${r.name} ${r.planned}${commit ? `(+${r.added})` : ''}`).join(', ')}`);
  }
  const recordedIds = new Set(query('ops', "select id from admin_data_access where id::text like 'dc5eed%'").map(([id]) => id));
  const chain = await applyOpsChain(w, { serverRoot, databaseUrl: ops.url, recordedIds, commit });
  console.log(`감사 사슬: 명령 +${chain.commands}, 접속기록 +${chain.accesses}, 명령 상태 ${JSON.stringify(chain.states)}`);
  if (commit) console.log(`포스터 파일 +${await writePosters(w, serverRoot)}, 실시간 집계 +${writeRealtimeTables(w)}, 대기 참여 이력 +${writeQueueHistory(w)}`);
  console.log(commit ? '넣었다' : '끝까지 넣어 본 뒤 되돌렸다. DB는 그대로다');
}

/**
 * 넣은 행과 그 행을 가리키는 행만 지운다. 공연 표시 이력·부정 거래 사건 기록처럼 지우지 못하게 막는 트리거가 있는 표도 더미 행은 지워야 하므로,
 * 이 트랜잭션에서만 트리거를 끈다. 외래키 검사도 함께 꺼지므로 가리키는 행을 먼저 찾아 지운다(deleteSql)
 */
function clean(w, refs, { serverRoot }) {
  const tables = tablesOf(w, refs);
  // 홈 구성은 소유자가 화면에서 고쳤을 수 있다(판이 오른다). 처음 넣은 판 그대로일 때만 지운다
  const extra = { core: coreCleanSql(w), ticket: ticketCleanSql(w), ops: `${payoutMirrorCleanSql()}\ndelete from demand_forecast where event_id::text like 'e00000__-5eed-%';\ndelete from home_layout where version = 1 and updated_by = '${w.staff.minho}';` };
  for (const service of [...SERVICES].reverse()) {
    const children = foreignKeys(service);
    const rows = tables[service].filter((t) => t.name !== 'home_layout').reverse().map((t) => deleteSql(t, children)).join('\n');
    psql(service, `begin;\nset local session_replication_role = replica;\n${rows}\n${extra[service] ?? ''}\ncommit;`);
    console.log(`${service}: 지웠다`);
  }
  removePosters(w, serverRoot);
  cleanRealtimeTables(w);
  cleanQueueHistory(w);
  console.log('감사 사슬에 든 운영 명령과 접속기록은 남겼다(지우면 사슬 검증이 변조로 본다)');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.ok) {
    console.error(args.message);
    process.exitCode = 2;
    return;
  }
  const serverRoot = resolve(args.serverRoot ?? join(dirname(fileURLToPath(import.meta.url)), '..', '..'));
  assertLocalContainer();
  const ops = opsDatabaseUrl(serverRoot);
  const refs = await readRefs(serverRoot, ops.env);
  const nowMs = Date.now();
  const w = buildWorld(nowMs, readStaff(), anchorMs(nowMs));
  if (args.mode === 'clean') clean(w, refs, { serverRoot });
  else await apply(w, refs, { serverRoot, ops, commit: args.mode === 'apply' });
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch((e) => {
    console.error(`더미 데이터를 넣지 못했다: ${e instanceof Error ? e.message : String(e)}`);
    process.exitCode = 1;
  });
}
