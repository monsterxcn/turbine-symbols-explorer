/** 把一条故障录波整理为 AI 诊断证据（lib/diagnosis.ts） */
import type { DiagnosisEvidence } from '../diagnosis'
import { formatFaultCode, formatTimestamp, type FltRecord } from './flt'
import { SIDE_LABEL, type ConverterProfile, type FaultLookup, type ManualInfo } from './faultCodes'
import { channelStats, formatMs, formatSample } from './stats'

interface Context {
  fileName: string
  station?: string
  profile?: ConverterProfile | null
  /** 录波设备 ID 对应的全部候选型号 */
  candidates?: ConverterProfile[]
  lookup: FaultLookup | null
  manual?: ManualInfo
  /** 是否已按 .dev 换算为工程值 */
  decoded: boolean
}

/** 故障代码、手册条目与录波摘要（每通道触发前后的统计、数字量跳变） */
export function faultRecordingEvidence(record: FltRecord, context: Context): DiagnosisEvidence[] {
  const side = SIDE_LABEL[record.side]
  const code = `${formatFaultCode(record.code)}（十进制 ${record.code}）`
  const evidence: DiagnosisEvidence[] = [
    {
      kind: 'fault-code',
      title: `${side.zh} ${formatFaultCode(record.code)}`,
      text: [
        `龙源变频器 ${side.zh}（${side.en}）报故障代码 ${code}。`,
        context.profile
          ? `型号：${context.profile.label}（Observer ${context.profile.release}）。`
          : context.candidates && context.candidates.length > 1
            ? `型号未确认：设备 ID ${record.device} 同时属于 ${context.candidates.map((profile) => profile.label).join('、')}。`
            : `型号未知，录波设备 ID ${record.device}。`,
        '说明：以下资料来自检修工具的变频器故障录波，与 symbols 主控程序表没有直接的变量对应关系。',
      ].join('\n'),
    },
  ]

  if (context.lookup) {
    const manual = context.manual
    evidence.push({
      kind: 'manual',
      title: manual?.title ?? context.lookup.manual,
      text: [
        `故障名称：${context.lookup.name}`,
        `排查建议：${context.lookup.advice}`,
        manual ? `出处：《${manual.title}》${manual.revision}` : '',
        context.lookup.exact ? '' : '注意：当前型号对应的手册未收录此代码，此条目来自其他型号的手册，仅供参考。',
      ].filter(Boolean).join('\n'),
    })
  } else {
    evidence.push({ kind: 'manual', title: '未收录', text: '三份故障排查手册中都没有此故障代码。' })
  }

  const trigger = record.triggerIndex
  const period = record.samplePeriodMs
  const relative = (index: number) => `${index >= trigger ? '+' : ''}${formatMs((index - trigger) * period)} ms`
  const lines = [
    `文件：${context.fileName}${context.station ? `（站号 ${context.station}）` : ''}`,
    `录波时间 ${formatTimestamp(record.timestamp)}；设备 ID ${record.device}；${record.points} 点，采样周期 ${formatMs(period)} ms（分频 ${record.sampleDivider}）；` +
      `触发点为第 ${trigger} 点（触发前 ${formatMs(trigger * period)} ms，触发后 ${formatMs((record.points - 1 - trigger) * period)} ms）。`,
    context.decoded
      ? '数值已按设备定义（.dev）的类型与 Q 格式换算为工程值。'
      : '未按设备定义换算：通道以地址命名，数值为录波槽内的原始值，不能直接当作物理量。',
    '通道（单位；触发前均值 / 触发点值 / 触发后最小~最大 / 全程最小~最大）：',
  ]
  for (const channel of record.channels) {
    const s = channelStats(channel, trigger)
    const name = channel.name && channel.name !== channel.label ? `${channel.label}（${channel.name}）` : channel.label
    if (channel.kind === 'digital') {
      const first = s.transitions[0]
      lines.push(
        `- [开关量] ${name}：触发点值 ${s.atTrigger}，跳变 ${s.transitions.length} 次${first !== undefined ? `，首次在相对触发点 ${relative(first)}` : ''}`,
      )
      continue
    }
    const unit = channel.unit ? ` [${channel.unit}]` : ''
    lines.push(
      `- ${name}${unit}：${formatSample(s.preMean) || '—'} / ${formatSample(s.atTrigger)} / ${formatSample(s.postMin)}~${formatSample(s.postMax)} / ${formatSample(s.min)}~${formatSample(s.max)}`,
    )
  }
  evidence.push({ kind: 'recording', title: context.fileName, text: lines.join('\n') })
  return evidence
}
