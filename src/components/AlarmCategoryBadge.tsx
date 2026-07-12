import { ALARM_CATEGORY_ZH } from '../lib/zh'

export function AlarmCategoryBadge({ category }: { category?: string }) {
  const value = category || '未分类'
  const label = ALARM_CATEGORY_ZH[value]?.zh || value
  return (
    <span className={`category-badge category-${value.toLowerCase()}`} title={ALARM_CATEGORY_ZH[value]?.note}>
      {value}
      {label !== value && <i>{label}</i>}
    </span>
  )
}
