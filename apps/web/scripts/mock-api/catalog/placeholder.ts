// 파생본 이미지 주소에 내는 자리 그림
/** 자리 그림: 너비에 따라 비율과 색을 정한다. 주소의 이름은 받지 않는다(CodeQL js/reflected-xss) */
export function placeholderSvg(width: number) {
  const w = Math.max(1, Math.min(1280, Math.round(Number(width) || 0)));
  const banner = w >= 1000;
  const h = banner ? Math.round((w * 400) / 1240) : Math.round((w * 4) / 3);
  const hue = (w * 7) % 360;
  const label = 'PEAKET';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue} 60% 38%)"/><stop offset="1" stop-color="hsl(${(hue + 50) % 360} 65% 22%)"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><text x="50%" y="${banner ? '50%' : '42%'}" fill="#fff" font-family="sans-serif" font-size="${Math.round(w / (banner ? 14 : 7))}" font-weight="700" text-anchor="middle">${label}</text></svg>`;
}
