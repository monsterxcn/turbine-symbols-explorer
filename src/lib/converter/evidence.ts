/** 把一条故障录波整理为 AI 诊断证据（lib/diagnosis.ts） */
import type { DiagnosisEvidence } from '../diagnosis'
import { formatFaultCode, formatTimestamp, type FltRecord } from './flt'
import { SIDE_LABEL, type ConverterProfile, type FaultLookup, type ManualInfo } from './faultCodes'
import { channelStats, formatSample } from './stats'

interface Context {
  fileName: string
  station?: string
  profile?: ConverterProfile | null
  lookup: FaultLookup | null
  manual?: ManualInfo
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
        context.profile ? `型号：${context.profile.label}（Observer ${context.profile.release}）。` : `型号未知，录波设备名 ${record.device}。`,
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
  const lines = [
    `文件：${context.fileName}${context.station ? `（站号 ${context.station}）` : ''}`,
    `录波时间 ${formatTimestamp(record.timestamp)}；设备 ${record.device}；${record.width} 位；${record.points} 点；触发点为第 ${trigger} 点；采样分频 ${record.sampleDivider}（时间轴以采样点计）。`,
    '模拟量（单位；触发前均值 / 触发点值 / 触发后最小~最大 / 全程最小~最大）：',
  ]
  for (const channel of record.channels) {
    const s = channelStats(channel, trigger)
    const name = channel.name && channel.name !== channel.label ? `${channel.label}（${channel.name}）` : channel.label
    if (channel.kind === 'digital') {
      const first = s.transitions[0]
      lines.push(
        `- [数字量] ${name}：触发点值 ${s.atTrigger}，跳变 ${s.transitions.length} 次${first !== undefined ? `，首次在相对触发点 ${first - trigger >= 0 ? '+' : ''}${first - trigger} 点` : ''}`,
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
