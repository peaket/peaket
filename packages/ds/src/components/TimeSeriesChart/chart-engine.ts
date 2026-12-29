// Chart.js에서 쓰는 부품만 가져와 등록한다. 이 파일은 늦게 싣는다(chart-lib.ts의 loadChart). 이름으로 가져와야 안 쓰는 그래프 종류가 묶음에서 빠진다.
import { BarController, BarElement, CategoryScale, Chart, Decimation, Filler, LinearScale, LineController, LineElement, PointElement, Tooltip } from 'chart.js';

Chart.register(LineController, BarController, LineElement, BarElement, PointElement, LinearScale, CategoryScale, Filler, Tooltip, Decimation);

export { Chart };
