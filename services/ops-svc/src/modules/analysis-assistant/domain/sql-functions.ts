// AI가 쓴 SQL에 허용하는 함수(docs/features/analytics.md §8.6.4). Claude에 주는 글에도 이 목록이 그대로 간다.
// 서버 이름이나 설정을 읽는 함수, 잠재우는 함수, 바깥을 읽는 표 함수, 지금 시각을 읽는 함수는 넣지 않는다.
export const FUNCTIONS_FOR_PROMPT = {
  집계: ['count', 'countIf', 'sum', 'sumIf', 'avg', 'avgIf', 'min', 'minIf', 'max', 'maxIf', 'uniqExact', 'uniqExactIf', 'argMin', 'argMax', 'median', 'quantile'],
  조건: ['if', 'multiIf', 'ifNull', 'nullIf', 'coalesce', 'greatest', 'least'],
  반올림: ['round', 'floor', 'ceil', 'abs', 'intDiv', 'modulo'],
  '글자 맞추기': ['concat', 'lower', 'upper', 'substring', 'toString'],
  날짜: ['toDate', 'toHour', 'toDayOfWeek', 'toStartOfHour', 'toStartOfMinute', 'toStartOfInterval', 'toMonday', 'toStartOfWeek', 'toStartOfMonth', 'dateDiff', 'addDays', 'subtractDays', 'toIntervalDay', 'toIntervalHour', 'toIntervalMinute'],
  '창 함수': ['row_number', 'rank', 'dense_rank', 'lagInFrame', 'leadInFrame', 'first_value', 'last_value'],
  '수로 바꾸기': ['toFloat64', 'toInt64', 'toUInt64', 'toInt32', 'cast'],
} as const satisfies Readonly<Record<string, readonly string[]>>;

/** 저장소가 연산자와 CASE, 형 바꾸기를 풀어 적는 이름. AI에는 알리지 않는다 */
const WRITTEN_BY_PARSER = [
  'plus', 'minus', 'multiply', 'divide', 'negate', 'equals', 'notEquals', 'less', 'greater', 'lessOrEquals', 'greaterOrEquals', 'and', 'or', 'not', 'in', 'notIn', 'exists',
  'isNull', 'isNotNull', 'like', 'notLike', 'ilike', 'notILike', 'tuple', '_CAST', 'countDistinct', 'countDistinctIf', 'caseWithExpression', 'transform', 'quantileExact', 'assumeNotNull', 'toNullable', 'any', 'first_value_respect_nulls', 'isNotDistinctFrom', 'ceiling', 'date_diff', 'nullIn', 'notNullIn', 'timestampDiff', 'dateTrunc',
];

export const ALLOWED_FUNCTIONS: ReadonlySet<string> = new Set([...Object.values(FUNCTIONS_FOR_PROMPT).flat(), ...WRITTEN_BY_PARSER].map((name) => name.toLowerCase()));
