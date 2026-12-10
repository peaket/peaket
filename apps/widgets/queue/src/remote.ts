// 대기열 팀 원격의 노출 모듈('./widgets', Module Federation, ADR-0100 결정 6, ADR-0360). 호스트가 위젯 정보를 읽고 load로 위젯을 늦게 싣는다.
// 실제 값으로 잇는 위젯은 원천이 지금 있는 '입장 비율·빈자리' 하나다. 나머지 넷(진입 처리량·파일·CDN·대기 순서)은
// 서버 위젯 키가 없어 대시보드가 '원천 없음' 카드로 그린다(SCR-029, model/live-widgets.ts). 원천 기능이 키를 더할 때 여기에 더한다(ADR-0360 결정 9).
// 한 앱 빌드는 같은 파일을 작업 공간 패키지(@peaket/widget-queue/remote)로 묶는다.
import { CONTRACT_MAJOR, defineWidget, type MessageKey, type Permission, type WidgetManifest } from '@peaket/console-contract';

const OPS_READ = 'ops:read' as Permission;

export const widgets: readonly WidgetManifest[] = [
  defineWidget({
    name: 'queue-admission-rate',
    contractMajor: CONTRACT_MAJOR,
    title: '입장 비율·빈자리' as MessageKey,
    permissions: [OPS_READ],
    refresh: 'subscription',
    load: () => import(/* webpackChunkName: "w-queue-admission-rate" */ './AdmissionRateRemote'),
  }),
];
