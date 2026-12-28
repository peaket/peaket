// 옵션 칸의 글과 계약의 옵션 목록을 서로 바꾼다. 한 줄에 옵션 하나이고 '이름: 값, 값' 모양이다.
// 상한은 @peaket/validation/product-types와 같고 서버가 다시 검사한다(ADR-0300 결정 1).
export interface ProductOption {
  name: string;
  values: string[];
}

const OPTIONS_MAX = 10;
const NAME_MAX = 30;
const VALUES_MAX = 50;
const VALUE_MAX = 50;
const chars = (s: string): number => [...s].length;

export function parseOptions(text: string): { options: ProductOption[]; error?: string } {
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const options: ProductOption[] = [];
  for (const line of lines) {
    const at = line.search(/[:：]/);
    const name = at < 0 ? '' : line.slice(0, at).trim();
    const values = (at < 0 ? '' : line.slice(at + 1))
      .split(',')
      .map((v) => v.trim())
      .filter(Boolean);
    if (name === '' || values.length === 0) return { options: [], error: `'${line}'을 '이름: 값, 값' 모양으로 적어 주세요` };
    if (chars(name) > NAME_MAX) return { options: [], error: `옵션 이름은 ${NAME_MAX}자까지입니다` };
    if (values.length > VALUES_MAX || values.some((v) => chars(v) > VALUE_MAX)) return { options: [], error: `'${name}'의 값은 ${VALUES_MAX}개까지, 하나에 ${VALUE_MAX}자까지입니다` };
    if (new Set(values).size !== values.length) return { options: [], error: `'${name}'에 같은 값이 두 번 있습니다` };
    if (options.some((o) => o.name === name)) return { options: [], error: `'${name}' 옵션이 두 번 있습니다` };
    options.push({ name, values });
  }
  if (options.length > OPTIONS_MAX) return { options: [], error: `옵션은 ${OPTIONS_MAX}개까지입니다` };
  return { options };
}

/** 저장된 옵션을 칸의 글로. 모양을 모르는 값은 비운다 */
export function optionsText(value: unknown): string {
  if (!Array.isArray(value)) return '';
  return value
    .filter((o): o is ProductOption => typeof o?.name === 'string' && Array.isArray(o.values))
    .map((o) => `${o.name}: ${o.values.join(', ')}`)
    .join('\n');
}
