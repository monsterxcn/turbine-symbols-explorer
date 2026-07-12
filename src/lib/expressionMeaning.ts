import type { Channel, SymbolsDoc } from '../types'
import { baseEngineeringUnit, displayEngineeringUnit } from './units'
import { channelGroup, channelZh } from './channels'

const GROUP_ZH = {
  param: '参数', input: '原始输入', output: '物理输出', calcInput: '运算输入',
  calcOutput: '逻辑输出', derived: '中间变量', state: '状态变量', user: '用户命令',
  alarm: '报警变量', other: '变量',
}

function refsOf(code: string, doc: SymbolsDoc): string[] {
  const refs = new Set<string>()
  const re = /\b([A-Z]{1,3})_(?:Get|Set)?([A-Za-z0-9_]+)(?:\(\))?/g
  let match: RegExpExecArray | null
  while ((match = re.exec(code))) {
    const name = `${match[1]}_${match[2]}`
    if (doc.channelIndex.has(name)) refs.add(name)
  }
  return [...refs]
}

function refLabel(name: string, doc: SymbolsDoc): string {
  const channel = doc.channelIndex.get(name)
  if (!channel) return name
  const zh = channelZh(channel)
  return `${zh ? `${zh}` : ''}${GROUP_ZH[channelGroup(name)]} ${name}`
}

function numberText(value: string): string {
  return value.replace(/[fF]$/, '').replace(/\.0+$/, '')
}

function arithmeticSteps(code: string, channel: Channel): string[] {
  const indexed: Array<{ index: number; text: string }> = []
  const casts = [...code.matchAll(/\((float|double|int|short|long|bool)\)/g)]
  const uniqueCasts = [...new Set(casts.map((match) => match[1]))]
  if (casts.length) indexed.push({ index: casts[0].index, text: `转为 ${uniqueCasts.join(' / ')} 类型` })

  const speedConversion = /\*\s*2(?:\.0[fF]?)?\s*\*\s*GH_PI\s*\/\s*60(?:\.0[fF]?)?/g.exec(code)
  const degreeConversion = /\*\s*GH_PI\s*\/\s*180(?:\.0[fF]?)?|\/\s*180(?:\.0[fF]?)?\s*\*\s*3\.1415\d*/g.exec(code)
  const radianConversion = /\*\s*180(?:\.0[fF]?)?\s*\/\s*GH_PI/g.exec(code)
  if (speedConversion) indexed.push({ index: speedConversion.index, text: '按 2π/60 将每分钟转速换算为弧度每秒' })
  else if (degreeConversion) indexed.push({ index: degreeConversion.index, text: '按 π/180 将角度换算为弧度' })
  else if (radianConversion) indexed.push({ index: radianConversion.index, text: '按 180/π 将弧度换算为角度' })

  const divisions = [...code.matchAll(/\/\s*(-?\d+(?:\.\d+)?[fF]?)/g)]
    .map((match) => numberText(match[1]))
    .filter((value) => !['60', '180'].includes(value))
  for (const value of [...new Set(divisions)]) {
    const match = new RegExp(`/\\s*${value.replace('.', '\\.')}[fF]?`).exec(code)
    if (match) indexed.push({ index: match.index, text: `除以 ${value}` })
  }

  const multipliers = [...code.matchAll(/\*\s*(-?\d+(?:\.\d+)?[fF]?)/g)]
    .map((match) => numberText(match[1]))
    .filter((value) => !['2', '180'].includes(value))
  for (const value of [...new Set(multipliers)]) {
    const match = new RegExp(`\\*\\s*${value.replace('.', '\\.')}[fF]?`).exec(code)
    if (!match) continue
    if (value === '100000' && baseEngineeringUnit(channel) === 'Pa') indexed.push({ index: match.index, text: '乘以 100000 换算为帕' })
    else indexed.push({ index: match.index, text: `乘以 ${value}` })
  }
  if (/\?/.test(code) && /:/.test(code)) indexed.push({ index: code.indexOf('?'), text: '根据条件判断选择对应的计算分支' })
  return indexed.sort((a, b) => a.index - b.index).map((step) => step.text)
}

export function describeExpressionEffect(
  key: 'Expression' | 'CalibrationExpression' | 'OCalibrationExpression' | 'AlarmCondition',
  code: string,
  channel: Channel,
  doc: SymbolsDoc,
): string {
  const refs = refsOf(code, doc)
  const target = channelZh(channel) || channel.Name || '当前变量'
  const source = refs.length
    ? refs.map((name) => refLabel(name, doc)).join('、')
    : '表达式中的常量'
  const steps = arithmeticSteps(code, channel)
  const operation = steps.length ? `，${steps.join('，再')}` : ''
  const unit = baseEngineeringUnit(channel) || displayEngineeringUnit(channel.DisplayUnits)

  if (key === 'AlarmCondition') {
    return `判断 ${source} 的当前值及逻辑关系；表达式成立并满足稳定时间后，使报警 ${channel.Name} 生效。`
  }
  if (key === 'OCalibrationExpression') {
    return `取 ${source}${operation}，生成写入底层物理输出的值${unit ? `（${unit}）` : ''}。`
  }
  const verb = key === 'CalibrationExpression' ? '换算' : '计算'
  return `读取 ${source}${operation}，${verb}得到${target} ${channel.Name} 的值${unit ? `（${unit}）` : ''}。`
}
