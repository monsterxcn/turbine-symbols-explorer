const DIGIT_ZH: Record<string, string> = { 一: '1', 二: '2', 三: '3' }

/**
 * Normalize common SCADA and maintenance terminology for indexing and queries.
 * This intentionally affects search only; the corrected SCADA wording remains
 * the display value and the original wording remains in the alias list.
 */
export function normalizeSearchText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[轴桨]叶?([一二三])/g, (_, digit: string) => `轴${DIGIT_ZH[digit]}`)
    .replace(/桨叶?([123])/g, '轴$1')
    .replaceAll('半刹', '半泄')
    .replaceAll('软起', '软启')
    .replaceAll('变流器', '变频器')
    .replace(/(?:变频器)?转子侧(?:变频器)?/g, '机侧变频器')
    .replace(/变频器机侧/g, '机侧变频器')
    .replace(/变频器网侧/g, '网侧变频器')
    .replace(/\s+/g, ' ')
    .trim()
}
