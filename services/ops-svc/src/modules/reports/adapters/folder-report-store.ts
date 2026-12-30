// 관제 공연 리포트의 로컬 폴더 저장소(ADR-0664). S3 저장소와 같은 이름(reports/{eventId}/{stage}.md·.json)을 쓰고, JSON이 있어야 판이 있다.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { ReportStore } from '../domain/ports.js';
import type { ReportStage, ReportView, StoredReport } from '../domain/report.js';
import { reportKeyBase } from './report-key.js';

async function readOrNull(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
}

async function writeWhole(path: string, body: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(`${path}.tmp`, body, 'utf8');
  await rename(`${path}.tmp`, path);
}

export class FolderReportStore implements ReportStore {
  constructor(private readonly root: string) {}

  async get(eventId: string, stage: ReportStage): Promise<StoredReport | null> {
    const base = join(this.root, reportKeyBase(eventId, stage));
    const json = await readOrNull(`${base}.json`);
    const markdown = await readOrNull(`${base}.md`);
    if (json === null || markdown === null) return null;
    const report = JSON.parse(json) as ReportView;
    return { eventId, stage, generatedAtMs: Date.parse(report.generatedAt ?? ''), report, markdown };
  }

  async put(stored: StoredReport): Promise<void> {
    const base = join(this.root, reportKeyBase(stored.eventId, stored.stage));
    await writeWhole(`${base}.md`, stored.markdown);
    await writeWhole(`${base}.json`, JSON.stringify(stored.report));
  }
}
