// 원격 위젯 '입장 비율·빈자리'(Module Federation 노출, ADR-0100 결정 6, ADR-0360).
// 접힘(collapsed)이면 머리 한 줄만 그리고 구독은 그대로 둔다(핵심 숫자가 계속 바뀐다, ADR-0091 결정 3). 접기 손잡이는 호스트가 맡는다(onCollapsedChange).
import type { WidgetProps } from '@peaket/console-contract';
import { AdmissionRateWidget } from './AdmissionRateWidget';
import { ADMISSION_RATE_KEY, admissionRateTextOf, freshnessOf, isUnavailable, type AdmissionRateValue } from './admission-rate-value';
import { LoadFailed, Loading, Unavailable } from './Unavailable';
import { useWidgetValue } from './use-widget-value';

const TITLE = '입장 비율·빈자리';

export default function AdmissionRateRemote(props: WidgetProps) {
  const { collapsed, detailHref, onCollapsedChange } = props;
  const { value, isFailed, reload, nowMs } = useWidgetValue<AdmissionRateValue>(ADMISSION_RATE_KEY, props);
  if (isFailed) return <LoadFailed title={TITLE} detailHref={detailHref} onRetry={reload} />;
  if (!value) return <Loading title={TITLE} />;
  if (isUnavailable(value)) return <Unavailable title={TITLE} detailHref={detailHref} at={value.at} onRetry={reload} />;
  return <AdmissionRateWidget data={admissionRateTextOf(value)} detailHref={detailHref} freshness={freshnessOf(value.at, nowMs)} collapsed={collapsed} {...(onCollapsedChange ? { onCollapsedChange } : {})} />;
}
