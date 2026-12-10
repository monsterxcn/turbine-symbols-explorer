/** 录波通道的数值统计与格式化（波形视图与 AI 诊断上下文共用） */
import type { FltChannel } from './flt'

/** 与 Observer 一致的数值显示：整数原样，大数 6 位有效数字，其余最多 3 位小数 */
export function formatSample(value: number | undefined | null): string {
  if (value === undefined || value === null || !Number.isFinite(value)) return ''
  if (Number.isInteger(value)) return String(value)
  const abs = Math.abs(value)
  if (abs >= 100000) return Number(value.toPrecision(6)).toString()
  if (abs >= 1) return value.toFixed(3).replace(/\.?0+$/, '')
  return Number(value.toPrecision(6)).toString()
}

export interface ChannelStats {
  min: number
  max: number
  mean: number
  /** 触发点处的值 */
  atTrigger: number
  /** 触发前的平均值（触发点为 0 时为 NaN） */
  preMean: number
  /** 触发后（含触发点）的最小 / 最大值 */
  postMin: number
  postMax: number
  /** 数字量：所有跳变的采样点 */
  transitions: number[]
}

export function channelStats(channel: FltChannel, triggerIndex: number): ChannelStats {
  const s = channel.samples
  const n = s.length
  const trigger = Math.min(Math.max(0, triggerIndex), n - 1)
  let min = Infinity
  let max = -Infinity
  let sum = 0
  let preSum = 0
  let postMin = Infinity
  let postMax = -Infinity
  const transitions: number[] = []
  for (let i = 0; i < n; i++) {
    const v = s[i]
    if (v < min) min = v
    if (v > max) max = v
    sum += v
    if (i < trigger) preSum += v
    else {
      if (v < postMin) postMin = v
      if (v > postMax) postMax = v
    }
    if (channel.kind === 'digital' && i > 0 && v !== s[i - 1]) transitions.push(i)
  }
  return {
    min,
    max,
    mean: sum / n,
    atTrigger: s[trigger],
    preMean: trigger > 0 ? preSum / trigger : Number.NaN,
    postMin,
    postMax,
    transitions,
  }
}

/** 最接近 span / targetTicks 的 1/2/5 序列刻度步长（不小于 1 个采样点） */
export function niceStep(span: number, targetTicks: number): number {
  if (!(span > 0) || !Number.isFinite(span)) return 1
  const raw = span / Math.max(1, targetTicks)
  const power = 10 ** Math.floor(Math.log10(raw))
  const unit = raw / power
  const nice = unit < 1.5 ? 1 : unit < 3.5 ? 2 : unit < 7.5 ? 5 : 10
  return Math.max(1, nice * power)
}
