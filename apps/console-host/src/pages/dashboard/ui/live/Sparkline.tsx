// 숫자 옆의 작은 추세선. 축과 값이 없는 그림이라 낭독기에는 숨긴다(값은 옆의 숫자와 아래 그래프가 말한다).
const WIDTH = 100;
const HEIGHT = 28;

/** 빈 값에서 선을 끊는다. 그릴 점이 둘보다 적으면 null */
function pathOf(values: readonly (number | null)[]): string | null {
  const known = values.filter((v) => v !== null);
  if (known.length < 2) return null;
  const min = Math.min(...known);
  const span = Math.max(...known) - min || 1;
  let isPenDown = false;
  return values
    .flatMap((v, i) => {
      if (v === null) {
        isPenDown = false;
        return [];
      }
      const x = (i / (values.length - 1)) * WIDTH;
      const y = HEIGHT - 2 - ((v - min) / span) * (HEIGHT - 4);
      const command = isPenDown ? 'L' : 'M';
      isPenDown = true;
      return [`${command}${x.toFixed(1)} ${y.toFixed(1)}`];
    })
    .join('');
}

export function Sparkline({ values }: { values: readonly (number | null)[] }) {
  const path = pathOf(values);
  if (!path) return null;
  return (
    <svg className="dash-spark" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden="true">
      <path d={path} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
