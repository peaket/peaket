// AI에 주는 설명의 모양(docs/features/analytics.md §8.6.6). 값은 원본(dbt 지표 사전과 뷰 설명)에서 만든 gen/guide.ts에 있다.
import type { Unit } from './units.js';

export interface GuideMetric {
  readonly name: string;
  readonly label: string;
  readonly unit: Unit;
  readonly period: string;
  readonly aliases: readonly string[];
  readonly explain: string;
  /** 원천이 없는 지표는 0이 아니라 '아직 셀 수 없습니다'로 보인다 */
  readonly hasSource: boolean;
}

/** 회차마다 달라 질문할 때 서버가 주는 이름 목록 */
export type NameList = 'event' | 'production' | 'tier' | 'section';

export interface GuideColumn {
  readonly name: string;
  readonly label: string;
  readonly unit: Unit;
  readonly description: string;
  readonly names?: NameList;
  readonly values?: readonly string[];
}

export interface GuideView {
  readonly name: string;
  readonly description: string;
  readonly columns: readonly GuideColumn[];
}

export interface ChoiceExample {
  readonly ask: string;
  readonly tool: 'use_metrics' | 'needs_sql' | 'ask_back' | 'cannot_answer';
  readonly metrics?: readonly string[];
  readonly compare?: string;
  readonly compareWords?: string;
  readonly instead?: readonly string[];
  readonly question?: string;
  readonly options?: readonly string[];
  readonly reason?: string;
  readonly missing?: string;
}

export interface SqlExample {
  readonly ask: string;
  readonly restated: string;
  readonly sql?: string;
  readonly columns?: readonly { readonly name: string; readonly label: string; readonly unit: Unit }[];
  readonly cannotAnswer?: string;
  readonly missing?: string;
}

export interface AssistantGuide {
  readonly metrics: readonly GuideMetric[];
  readonly views: readonly GuideView[];
  readonly choiceExamples: readonly ChoiceExample[];
  readonly sqlExamples: readonly SqlExample[];
}
