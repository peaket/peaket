// 수요 예측 분석 수집 파일 쓰기(docs/features/analytics.md §3.2 '운영 기록 코드', brz_ops_forecast, ADR-0416 결정 5).
// 수집 폴더의 ops-forecast/<회차>-<시각>.jsonl에 JSONEachRow로 쓴다. 마감 실행기(close-runner)가 bronze.brz_ops_forecast에 싣는다.
// 반쯤 쓴 파일을 읽지 않게 수집 폴더 뿌리의 임시 이름에 다 쓴 뒤 옮긴다(실행기는 하위 폴더만 훑는다).
// 계정·자유 텍스트는 없다. 운영 S3 수집 버킷 쓰기는 배포(F-09-8) 몫이다.
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { intakeRowOf, type ForecastRecord } from '../domain/demand-forecast.js';
import type { ForecastIntake } from '../domain/ports.js';

/** close-runner INTAKE_TARGETS의 하위 폴더 이름 */
export const FORECAST_INTAKE_DIR = 'ops-forecast';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export class FileForecastIntake implements ForecastIntake {
  constructor(private readonly root: string) {}

  async write(eventId: string, rows: readonly ForecastRecord[], atMs: number): Promise<void> {
    if (!UUID.test(eventId)) throw new Error('수집 파일 이름의 회차 ID가 UUID가 아니다');
    if (rows.length === 0) return;
    const body = rows.map((r) => JSON.stringify(intakeRowOf(r))).join('\n') + '\n';
    const name = `${eventId}-${atMs}.jsonl`;
    const dir = join(this.root, FORECAST_INTAKE_DIR);
    await mkdir(dir, { recursive: true });
    const tmp = join(this.root, `.${name}.tmp`);
    await writeFile(tmp, body, 'utf8');
    await rename(tmp, join(dir, name));
  }
}

/** 시험·local용: 쓴 파일 내용을 모은다(같은 포트) */
export class MemoryForecastIntake implements ForecastIntake {
  readonly files: { eventId: string; atMs: number; rows: Record<string, string | number>[] }[] = [];

  async write(eventId: string, rows: readonly ForecastRecord[], atMs: number): Promise<void> {
    if (rows.length === 0) return;
    this.files.push({ eventId, atMs, rows: rows.map(intakeRowOf) });
  }
}
