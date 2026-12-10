import { type ReactNode } from 'react'
import type { Channel, SymbolsDoc } from '../../types'
import { channelDescription } from '../../lib/channels'
import { formatCode } from '../../lib/format'
import { Expr } from '../../components/Expr'
import { EngineeringSwap } from '../../components/EngineeringValue'
import { baseEngineeringUnit, engineeringValueInfo } from '../../lib/units'
import { ParamEmpty } from '../../components/ParamEmpty'

/** 参数列表与变量详情共用的取值渲染：表达式代码块、初值范围（含工程单位切换）、用途说明 */
export function expressionValue(code: string, doc: SymbolsDoc): ReactNode {
  return (
    <pre className="code-block param-code">
      <Expr code={formatCode(code)} doc={doc} />
    </pre>
  )
}

export function valueRange(channel: Channel, initialField = 'InitialValue'): ReactNode {
  const initial = engineeringValueInfo(channel[initialField], channel)
  const minimum = engineeringValueInfo(channel.Min || undefined, channel)
  const maximum = engineeringValueInfo(channel.Max || undefined, channel)
  const unit = baseEngineeringUnit(channel)
  const hasRange = Boolean(channel.Min || channel.Max)
  if (!initial && !hasRange) return <ParamEmpty />
  const primary = `${initial?.raw || '—'}${hasRange ? ` · ${minimum?.raw || '?'} ~ ${maximum?.raw || '?'}` : ''}${unit ? ` ${unit}` : ''}`
  const displayUnit = initial?.displayUnit || minimum?.displayUnit || maximum?.displayUnit
  const hasConversion = Boolean(initial?.displayValue || minimum?.displayValue || maximum?.displayValue)
  const alternate = hasConversion
    ? `${initial?.displayValue || initial?.raw || '—'}${hasRange ? ` · ${minimum?.displayValue || minimum?.raw || '?'} ~ ${maximum?.displayValue || maximum?.raw || '?'}` : ''}${displayUnit ? ` ${displayUnit}` : ''}`
    : undefined
  return <EngineeringSwap primary={primary} alternate={alternate} className="pt-value-range" />
}

export function practicalMeaning(channel: Channel): ReactNode {
  const description = channelDescription(channel)
  const meaning = description.zh || description.en || ''
  const normalize = (value: string) => value.trim().replace(/[\s_\-/]+/g, '').toLowerCase()
  const firstColumnName = channel.DisplayNameen_GB || channel.Descriptionen_GB || ''
  const rawDescriptionDuplicatesName = Boolean(
    channel.Descriptionen_GB &&
    [firstColumnName, channel.DisplayNameen_GB, channel.Name]
      .filter(Boolean)
      .some((value) => normalize(value!) === normalize(channel.Descriptionen_GB!)),
  )
  const explicitZhMeaning = channel.Descriptionzh_CN || channel.DisplayNamezh_CN || ''
  const names = [firstColumnName, channel.DisplayNameen_GB, channel.Name]
    .filter(Boolean)
    .map((value) => normalize(value!))
  if (
    !meaning ||
    names.includes(normalize(meaning)) ||
    (rawDescriptionDuplicatesName && !explicitZhMeaning)
  ) return <ParamEmpty />
  return (
    <span className="pt-meaning" title={description.en || undefined}>
      {meaning}
    </span>
  )
}
