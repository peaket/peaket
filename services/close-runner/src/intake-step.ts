// 마감 앞의 수집 단계: 환경에서 수집 자리를 고르고, 결과를 셋으로 가른다(docs/features/analytics.md §3.2·§4.2, ADR-0526).
import { type ClickHouse, clickHouseHttp } from './clickhouse.js';
import { folderIntake, type IntakeSource, loadIntake } from './intake.js';
import { s3Intake } from './s3-intake.js';

type Env = Readonly<Record<string, string | undefined>>;

/**
 * 수집 자리: PEAKET_CLOSE_INTAKE_BUCKET(운영)이나 PEAKET_CLOSE_INTAKE_DIR(local) 가운데 하나.
 * local·ci 밖에서 버킷이 없으면 설정 오류다(수집 없이 마감이 조용히 돌지 않게).
 * 브론즈에 쓰는 사용자(an_intake)가 마감 사용자(an_transform)와 다르므로, 따로 주면 그 자격으로 싣는다(analytics §11).
 */
export function intakeFromEnv(env: Env): { source?: IntakeSource; ch?: ClickHouse; error?: string } {
  const bucket = env.PEAKET_CLOSE_INTAKE_BUCKET?.trim();
  const dir = env.PEAKET_CLOSE_INTAKE_DIR?.trim();
  if (bucket && dir) return { error: 'PEAKET_CLOSE_INTAKE_BUCKET과 PEAKET_CLOSE_INTAKE_DIR을 함께 줄 수 없다' };
  if (!bucket && env.PEAKET_ENV !== undefined && env.PEAKET_ENV !== 'local' && env.PEAKET_ENV !== 'ci') return { error: 'PEAKET_CLOSE_INTAKE_BUCKET이 없다' };
  const user = env.PEAKET_CLOSE_INTAKE_CLICKHOUSE_USER;
  const password = env.PEAKET_CLOSE_INTAKE_CLICKHOUSE_PASSWORD;
  if (Boolean(user) !== Boolean(password)) return { error: 'PEAKET_CLOSE_INTAKE_CLICKHOUSE_USER와 _PASSWORD는 함께 준다' };
  const scheme = env.PEAKET_ANALYTICS_CLICKHOUSE_SECURE === 'true' ? 'https' : 'http';
  const ch =
    user && password
      ? clickHouseHttp({ url: `${scheme}://${env.PEAKET_ANALYTICS_CLICKHOUSE_HOST}:${env.PEAKET_ANALYTICS_CLICKHOUSE_PORT ?? '8123'}`, user, password })
      : undefined;
  const endpoint = env.PEAKET_CLOSE_INTAKE_S3_ENDPOINT?.trim();
  const source = bucket
    ? s3Intake({ bucket, ...(env.AWS_REGION ? { region: env.AWS_REGION } : {}), ...(endpoint ? { endpoint } : {}) })
    : dir
      ? folderIntake(dir)
      : undefined;
  return { ...(source ? { source } : {}), ...(ch ? { ch } : {}) };
}

/**
 * 수집을 한 번 돌린다. REJECTED는 싣지 않은 파일이 있다는 뜻(마감은 이어 가되 실행을 실패로 알린다),
 * UNAVAILABLE은 수집 자리나 ClickHouse를 읽지 못했다는 뜻(마감을 시작하지 않는다)이다.
 */
export async function runIntake(ch: ClickHouse, source: IntakeSource, log: (event: Record<string, unknown>) => void): Promise<'OK' | 'REJECTED' | 'UNAVAILABLE'> {
  try {
    const out = await loadIntake(ch, source);
    for (const o of out) log({ kind: 'intake', ...o });
    return out.some((o) => o.result === 'REJECTED') ? 'REJECTED' : 'OK';
  } catch (e) {
    // 오류 글에는 주소가 들 수 있어 이름만 남긴다
    log({ kind: 'intake-unavailable', error: e instanceof Error ? e.name : 'unknown', message: '수집 자리를 읽지 못해 이번 실행의 마감을 시작하지 않는다' });
    return 'UNAVAILABLE';
  }
}
