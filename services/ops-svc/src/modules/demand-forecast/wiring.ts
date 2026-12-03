// 수요 예측 모듈의 환경 조립(ADR-0416). core 입력은 PEAKET_CORE_HTTP_URL, 골드 비율은 PEAKET_ANALYTICS_CLICKHOUSE_URL(an_ops_reader),
// 수집 폴더는 PEAKET_ANALYTICS_INTAKE_DIR이다. 없으면 각각 조회 503·빈 이력(기본 비율)·수집 안 함으로 시작하고 경고를 남긴다.
import { ClickHouseDemandRatio, DEMAND_RATIO_CLICKHOUSE_READER, EmptyDemandRatio } from './adapters/clickhouse-demand-ratio.js';
import { CoreOnsaleOpens } from './adapters/core-onsale-opens.js';
import { FileForecastIntake } from './adapters/file-forecast-intake.js';
import { HttpCoreDemandInputs, UnavailableDemandInputs } from './adapters/http-core-demand-inputs.js';
import type { DemandForecastWiring } from './demand-forecast.module.js';
import { HttpOnsaleScheduleSource } from '../commands/index.js';

const has = (v: string | undefined): v is string => typeof v === 'string' && v.trim() !== '';

export function demandForecastWiringFromEnv(env: Readonly<Record<string, string | undefined>>): { wiring: Required<Pick<DemandForecastWiring, 'inputs' | 'history'>> & DemandForecastWiring; warnings: string[] } {
  const warnings: string[] = [];
  const core = env.PEAKET_CORE_HTTP_URL;
  const token = has(env.PEAKET_INTERNAL_TOKEN) ? env.PEAKET_INTERNAL_TOKEN : undefined;
  const ch = env.PEAKET_ANALYTICS_CLICKHOUSE_URL;
  const intakeDir = env.PEAKET_ANALYTICS_INTAKE_DIR;
  if (!has(core)) warnings.push('PEAKET_CORE_HTTP_URL이 없어 수요 예측 조회가 503이고 다시 계산 작업이 돌지 않는다');
  if (!has(ch)) warnings.push('PEAKET_ANALYTICS_CLICKHOUSE_URL이 없어 수요 예측이 늘 기본 비율이다');
  if (!has(intakeDir)) warnings.push('PEAKET_ANALYTICS_INTAKE_DIR이 없어 T-30분 수요 예측을 분석 수집에 쓰지 않는다');
  return {
    wiring: {
      inputs: has(core) ? HttpCoreDemandInputs.fromUrl(core, token) : new UnavailableDemandInputs(),
      history: has(ch)
        ? new ClickHouseDemandRatio({
            baseUrl: ch,
            user: has(env.PEAKET_ANALYTICS_CLICKHOUSE_USER) ? env.PEAKET_ANALYTICS_CLICKHOUSE_USER : DEMAND_RATIO_CLICKHOUSE_READER,
            ...(has(env.PEAKET_ANALYTICS_CLICKHOUSE_PASSWORD) ? { password: env.PEAKET_ANALYTICS_CLICKHOUSE_PASSWORD } : {}),
          })
        : new EmptyDemandRatio(),
      ...(has(core) ? { onsale: new CoreOnsaleOpens(new HttpOnsaleScheduleSource({ baseUrl: core, ...(token ? { token } : {}), timeoutMs: 5_000 })) } : {}),
      ...(has(intakeDir) ? { intake: new FileForecastIntake(intakeDir) } : {}),
    },
    warnings,
  };
}
