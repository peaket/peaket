// 원격 위젯 '결제사'(Module Federation 노출, ADR-0100 결정 6, ADR-0360).
// 접힘(collapsed)이면 머리 한 줄만 그리고 구독은 그대로 둔다(핵심 숫자가 계속 바뀐다, ADR-0091 결정 3). 접기 손잡이는 호스트가 맡는다(onCollapsedChange).
import type { WidgetProps } from '@peaket/console-contract';
import { PgStatusWidget } from './PgStatusWidget';
import { PG_STATUS_KEY, pgStatusTextOf, freshnessOf, isUnavailable, type PgStatusValue } from './pg-status-value';
import { LoadFailed, Loading, Unavailable } from './Unavailable';
import { useWidgetValue } from './use-widget-value';

const TITLE = '결제사';

export default function PgStatusRemote(props: WidgetProps) {
  const { collapsed, detailHref, onCollapsedChange } = props;
  const { value, isFailed, reload, nowMs } = useWidgetValue<PgStatusValue>(PG_STATUS_KEY, props);
  if (isFailed) return <LoadFailed title={TITLE} detailHref={detailHref} onRetry={reload} />;
  if (!value) return <Loading title={TITLE} />;
  if (isUnavailable(value)) return <Unavailable title={TITLE} detailHref={detailHref} at={value.at} onRetry={reload} />;
  return <PgStatusWidget data={pgStatusTextOf(value)} detailHref={detailHref} freshness={freshnessOf(value.at, nowMs)} collapsed={collapsed} {...(onCollapsedChange ? { onCollapsedChange } : {})} />;
}
