// 접속기록 DB 사용자 SQL(data/clickhouse/access-log/*.sql)의 비밀번호 자리를 시험 값으로 바꾸는 도우미(F-03-8-ops 계획 §5.2·감독에게 11).
// 운영은 envsubst로 ${PEAKET_AL_<이름>_PASSWORD} 자리를 채운다. 시험이 자리 하나를 빠뜨리면 그 글자 그대로가 비밀번호가 되어
// 시험은 통과하지만 뜻이 틀린다. 그래서 모든 자리를 바꾸고, 값을 받지 못한 자리가 남거나 파일에 없는 이름을 주면 던진다.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..', '..', '..');
export const ACCESS_LOG_SQL_DIR = join(ROOT, 'data', 'clickhouse', 'access-log');

const PLACEHOLDER = /\$\{(PEAKET_AL_[A-Z0-9_]+_PASSWORD)\}/g;

/**
 * file(예 '002_users.sql')을 읽어 비밀번호 자리를 passwords(설정 이름 → 시험 값)로 모두 바꾼다.
 * 값이 없는 자리가 남거나, passwords에 파일에 없는 이름이 있으면 던진다(오타로 자리를 빠뜨리지 않게).
 */
export function accessLogSqlWithPasswords(file: string, passwords: Readonly<Record<string, string>>): string {
  const sql = readFileSync(join(ACCESS_LOG_SQL_DIR, file), 'utf8');
  const names = new Set([...sql.matchAll(PLACEHOLDER)].map((m) => m[1]!));
  const unknown = Object.keys(passwords).filter((k) => !names.has(k));
  if (unknown.length > 0) throw new Error(`${file}에 없는 비밀번호 자리: ${unknown.join(', ')}`);
  const missing = [...names].filter((n) => passwords[n] === undefined || passwords[n] === '');
  if (missing.length > 0) throw new Error(`${file}의 비밀번호 자리에 시험 값이 없다: ${missing.join(', ')}`);
  const out = sql.replace(PLACEHOLDER, (_whole, name: string) => passwords[name]!);
  if (/\$\{[A-Z0-9_]+\}/.test(out)) throw new Error(`${file}에 바꾸지 않은 자리가 남았다`);
  return out;
}
