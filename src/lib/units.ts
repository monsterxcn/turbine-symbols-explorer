import type { Channel } from '../types'

interface UnitRule {
  base: string
  display: string
  convert: (value: number) => number
}

const identity = (value: number) => value
const RAD_TO_DEG = 180 / Math.PI
const RADS_TO_RPM = 60 / (2 * Math.PI)

const UNIT_RULES: Record<string, UnitRule> = {
  kW: { base: 'W', display: 'kW', convert: (value) => value / 1_000 },
  'kW/s': { base: 'W/s', display: 'kW/s', convert: (value) => value / 1_000 },
  kvar: { base: 'var', display: 'kvar', convert: (value) => value / 1_000 },
  'kV.A': { base: 'V.A', display: 'kV.A', convert: (value) => value / 1_000 },
  bar: { base: 'Pa', display: 'bar', convert: (value) => value / 100_000 },
  rpm: { base: 'rad/s', display: 'rpm', convert: (value) => value * RADS_TO_RPM },
  'rpm/s': { base: 'rad/s/s', display: 'rpm/s', convert: (value) => value * RADS_TO_RPM },
  deg: { base: 'rad', display: 'deg', convert: (value) => value * RAD_TO_DEG },
  'deg/s': { base: 'rad/s', display: 'deg/s', convert: (value) => value * RAD_TO_DEG },
  'deg/s/s': { base: 'rad/s/s', display: 'deg/s/s', convert: (value) => value * RAD_TO_DEG },
  degC: { base: '℃', display: '℃', convert: identity },
}

const BASE_UNITS = new Set([
  's', 'm', 'm/s', 'm/s/s', 'rad', 'rad/s', 'V', 'A', 'N.m', 'Nm', 'N.m/s',
  'N.m.s/rad', 'N.m/rad', 'N.m.s.s/rad', 'N.m.s.s/rad/rad', '1/s', '1/day',
  'rad/W', 'rad/W/s', 'w', 'amp',
])

function frequencyRule(channel: Channel): UnitRule | undefined {
  if (channel.DisplayUnits !== 'Hz') return undefined
  const context = `${channel.Descriptionen_GB || ''} ${channel.CalibrationExpression || ''}`
  if (/rad\/s|GH_PI/i.test(context)) {
    return { base: 'rad/s', display: 'Hz', convert: (value) => value / (2 * Math.PI) }
  }
  return { base: 'Hz', display: 'Hz', convert: identity }
}

export function engineeringUnitRule(channel: Channel): UnitRule | undefined {
  return frequencyRule(channel) || UNIT_RULES[channel.DisplayUnits || '']
}

export function baseEngineeringUnit(channel: Channel): string {
  return engineeringUnitRule(channel)?.base || (BASE_UNITS.has(channel.DisplayUnits || '') ? channel.DisplayUnits : '')
}

export function displayEngineeringUnit(unit: string | undefined): string {
  return unit === 'degC' ? '℃' : unit || ''
}

function evaluateNumeric(raw: string): number | null {
  const normalized = raw
    .replace(/GH_PI/g, String(Math.PI))
    .replace(/(?<=\d)[fF]\b/g, '')
    .replace(/\s+/g, '')
  if (!normalized || !/^[\d.eE+\-*/()]+$/.test(normalized)) return null

  const values: number[] = []
  const operators: string[] = []
  const precedence: Record<string, number> = { '+': 1, '-': 1, '*': 2, '/': 2 }
  const apply = () => {
    const operator = operators.pop()
    const right = values.pop()
    const left = values.pop()
    if (!operator || left === undefined || right === undefined) return false
    values.push(operator === '+' ? left + right : operator === '-' ? left - right : operator === '*' ? left * right : left / right)
    return true
  }

  const tokens = normalized.match(/(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|[()+*/-]/g)
  if (!tokens || tokens.join('') !== normalized) return null
  let expectValue = true
  for (const token of tokens) {
    if (/^(?:\d|\.)/.test(token)) {
      values.push(Number(token))
      expectValue = false
    } else if (token === '(') {
      operators.push(token)
      expectValue = true
    } else if (token === ')') {
      while (operators.at(-1) !== '(') if (!apply()) return null
      if (operators.pop() !== '(') return null
      expectValue = false
    } else {
      if (expectValue && (token === '+' || token === '-')) values.push(0)
      while (operators.at(-1) && operators.at(-1) !== '(' && precedence[operators.at(-1)!] >= precedence[token]) {
        if (!apply()) return null
      }
      operators.push(token)
      expectValue = true
    }
  }
  while (operators.length) if (!apply()) return null
  return values.length === 1 && Number.isFinite(values[0]) ? values[0] : null
}

function formatNumber(value: number): string {
  if (value === 0) return '0'
  const magnitude = Math.abs(value)
  if (magnitude >= 1_000_000 || magnitude < 0.001) return value.toPrecision(6).replace(/\.0+(?=e|$)/, '')
  return Number(value.toPrecision(7)).toString()
}

export interface EngineeringValueInfo {
  raw: string
  baseUnit: string
  display?: string
  displayValue?: string
  displayUnit?: string
}

export function engineeringValueInfo(raw: string | undefined, channel: Channel): EngineeringValueInfo | null {
  if (!raw) return null
  const rule = engineeringUnitRule(channel)
  const baseUnit = baseEngineeringUnit(channel)
  const numeric = evaluateNumeric(raw)
  if (!rule || numeric === null || (rule.base === rule.display && rule.convert === identity)) {
    return { raw, baseUnit }
  }
  return {
    raw,
    baseUnit,
    display: `${formatNumber(rule.convert(numeric))} ${rule.display}`,
    displayValue: formatNumber(rule.convert(numeric)),
    displayUnit: rule.display,
  }
}

export function engineeringValueText(raw: string | undefined, channel: Channel): string {
  const info = engineeringValueInfo(raw, channel)
  if (!info) return '—'
  return `${info.raw}${info.baseUnit ? ` ${info.baseUnit}` : ''}`
}
