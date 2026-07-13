import type { Channel } from '../types'
import { engineeringValueInfo } from '../lib/units'
import { ParamEmpty } from './ParamEmpty'

export function EngineeringSwap({ primary, alternate, className = '' }: { primary: string; alternate?: string; className?: string }) {
  return (
    <span className={`engineering-swap ${alternate ? 'convertible' : ''} ${className}`.trim()}>
      <span className="engineering-primary">{primary}</span>
      {alternate && <span className="engineering-alternate" aria-hidden>{alternate}</span>}
    </span>
  )
}

export function EngineeringValue({ value, channel, showUnit = true }: { value?: string; channel: Channel; showUnit?: boolean }) {
  const info = engineeringValueInfo(value, channel)
  if (!info) return <ParamEmpty />
  const primary = `${info.raw}${showUnit && info.baseUnit ? ` ${info.baseUnit}` : ''}`
  const alternate = info.displayValue
    ? `${info.displayValue}${showUnit && info.displayUnit ? ` ${info.displayUnit}` : ''}`
    : undefined
  return <EngineeringSwap primary={primary} alternate={alternate} className="engineering-value" />
}
