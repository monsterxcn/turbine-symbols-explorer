import { useEffect, useMemo, useState } from 'react'
import { formatAddress, formatTimestamp, parseFlt, type FltRecord } from '../../../lib/converter/flt'
import {
  SIDE_LABEL,
  lookupFaultCode,
  manualFor,
  profilesFor,
  type ConverterProfile,
  type FaultCodeBook,
} from '../../../lib/converter/faultCodes'
import { loadDeviceDefinition } from '../../../lib/converter/data'
import { definitionsByAddress, differingAddresses, type DeviceDefinition } from '../../../lib/converter/devices'
import { formatMs } from '../../../lib/converter/stats'
import { faultRecordingEvidence } from '../../../lib/converter/evidence'
import { handOffToAi } from '../../../lib/diagnosis'
import { IconSparkle } from '../../../components/icons'
import { chosenProfile, rememberProfile, type RecordingFile } from './recordingSession'
import { FaultCodeCard } from './FaultCodeCard'
import { WaveformChart } from './WaveformChart'

/**
 * 本条录波用哪份 .dev 换算：
 * chosen 已确定型号（唯一候选或用户选择）；agreed 未选择型号，但各候选 .dev 在录波实际地址上定义完全一致；
 * conflict 未选择型号且候选在实际地址上定义不同，不做换算；none 没有可用的定义。
 */
type Resolution = 'chosen' | 'agreed' | 'conflict' | 'none'

interface Loaded {
  key: string
  record?: FltRecord
  error?: string
  definitionError?: string
  resolution?: Resolution
  /** 各候选 .dev 在录波实际地址上定义不同的地址 */
  differing: number[]
}

const message = (error: unknown) =>
  error instanceof Error ? `${error.message}${error.cause instanceof Error ? `（${error.cause.message}）` : ''}` : String(error)

/**
 * 按型号选择 .dev（同参考分支的多版本处理）：设备 ID 决定修订号，v2.0 同时属于两种型号；
 * 加载全部候选，逐个比较录波实际记录的地址，已选型号时用所选定义，未选型号时只在候选一致时换算。
 */
async function resolveDefinition(
  candidates: ConverterProfile[],
  profileKey: string | null,
  side: FltRecord['side'],
  addresses: number[],
): Promise<{ definition: DeviceDefinition | null; resolution: Resolution; differing: number[]; error?: string }> {
  const settled = await Promise.allSettled(candidates.map((profile) => loadDeviceDefinition(profile.key, side)))
  const failed = settled.find((result) => result.status === 'rejected')
  const error = failed ? message(failed.reason) : undefined
  const loaded = candidates.flatMap((profile, index) => {
    const result = settled[index]
    return result.status === 'fulfilled' ? [{ profile, definition: result.value }] : []
  })
  const differing = differingAddresses(loaded.map((item) => definitionsByAddress(item.definition)), addresses)
  if (profileKey) {
    const chosen = loaded.find((item) => item.profile.key === profileKey)
    return { definition: chosen?.definition ?? null, resolution: chosen ? 'chosen' : 'none', differing, error }
  }
  if (loaded.length === 0) return { definition: null, resolution: 'none', differing, error }
  // 有候选加载失败时无法证明一致，同样不换算
  if (differing.length || loaded.length < candidates.length) return { definition: null, resolution: 'conflict', differing, error }
  return { definition: loaded[0].definition, resolution: 'agreed', differing, error }
}

/** 单条录波：型号选择、故障代码与手册条目、录波参数、波形 */
interface Props {
  item: RecordingFile
  book: FaultCodeBook | null
  onBack: () => void
  onProfileChange: () => void
}

export function RecordView({ item, book, onBack, onProfileChange }: Props) {
  const header = item.header!
  const candidates = useMemo(() => profilesFor(header.device), [header.device])
  const [profileKey, setProfileKey] = useState(() => chosenProfile(header.device))
  const requestKey = `${item.id}|${profileKey ?? ''}`
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const current = loaded?.key === requestKey ? loaded : null

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const result: Loaded = { key: requestKey, differing: [] }
      try {
        const buffer = await item.file.arrayBuffer()
        const resolved = await resolveDefinition(candidates, profileKey, header.side, header.addresses)
        result.resolution = resolved.resolution
        result.differing = resolved.differing
        result.definitionError = resolved.error
        result.record = parseFlt(buffer, resolved.definition, item.file.name)
      } catch (error) {
        result.error = message(error)
      }
      if (!cancelled) setLoaded(result)
    })()
    return () => {
      cancelled = true
    }
  }, [item, profileKey, candidates, header.side, header.addresses, requestKey])

  const chooseProfile = (key: string) => {
    rememberProfile(header.device, key)
    setProfileKey(key)
    onProfileChange()
  }

  const lookup = book ? lookupFaultCode(book, header.side, header.code, profileKey) : null
  const manualKey = book && profileKey ? manualFor(book, profileKey) : null
  const record = current?.record
  const profile = candidates.find((candidate) => candidate.key === profileKey) ?? null

  /** 预留的 AI 诊断入口：把故障代码、手册条目与录波摘要带到 AI 问答 */
  const askAi = () => {
    if (!record) return
    handOffToAi({
      source: 'fault-recording',
      question: '请结合故障代码、手册说明和录波数据，分析这次变频器故障的可能原因，并给出现场排查步骤。',
      evidence: faultRecordingEvidence(record, {
        fileName: item.file.name,
        station: item.station,
        profile,
        candidates,
        lookup,
        manual: lookup ? book?.manuals[lookup.manual] : undefined,
        decoded: current?.resolution === 'chosen' || current?.resolution === 'agreed',
      }),
    })
  }
  const differing = (current?.differing ?? []).map(formatAddress).join('、')
  const otherLabels = candidates.filter((candidate) => candidate.key !== profileKey).map((candidate) => candidate.label).join('、')

  return (
    <div className="flt-view">
      <div className="flt-view-head">
        <button type="button" className="flt-back" onClick={onBack} aria-label="返回录波列表">←</button>
        <div className="flt-title">
          <h2>{item.file.name}</h2>
          <span>
            {item.station && <>{item.station} · </>}
            {SIDE_LABEL[header.side].zh} <small>{SIDE_LABEL[header.side].en}</small> · {formatTimestamp(header.timestamp)}
          </span>
        </div>
        <button
          type="button"
          className="flt-ai"
          onClick={askAi}
          disabled={!record}
          title="把故障代码、手册条目与录波摘要带到 AI 问答"
        >
          <IconSparkle size={16} />
          AI 分析
        </button>
      </div>

      <div className="flt-model">
        <span className="flt-model-label">型号</span>
        {candidates.length > 1 ? (
          <select value={profileKey ?? ''} onChange={(event) => chooseProfile(event.target.value)} aria-label="变频器型号">
            {!profileKey && <option value="" disabled>请选择现场型号</option>}
            {candidates.map((profile) => (
              <option key={profile.key} value={profile.key}>
                {profile.label}（Observer {profile.release}）
              </option>
            ))}
          </select>
        ) : candidates.length === 1 ? (
          <span className="flt-model-value">{candidates[0].label}（Observer {candidates[0].release}）</span>
        ) : (
          <span className="flt-model-value warn">未知设备 {header.device}，没有对应的设备定义</span>
        )}
        {candidates.length > 1 && (
          <span className="flt-model-note">
            {header.device} 同时属于 {candidates.length} 种型号，两者的 .dev 在部分地址上 Q 格式、类型不同；型号影响通道换算与所查手册，请按现场机型选择
          </span>
        )}
      </div>

      <FaultCodeCard side={header.side} code={header.code} lookup={lookup} book={book} manualKey={manualKey} />

      <dl className="flt-info">
        <div><dt>设备 ID</dt><dd className="mono">{header.device}</dd></div>
        <div><dt>采样长度</dt><dd>{header.points} 点{record && <> · {formatMs(record.samplePeriodMs * header.points)} ms</>}</dd></div>
        <div>
          <dt>采样周期</dt>
          <dd>{record ? `${formatMs(record.samplePeriodMs)} ms` : '—'}<small> · 分频 {header.sampleDivider}</small></dd>
        </div>
        <div>
          <dt>触发位置</dt>
          <dd>第 {header.triggerIndex} 点{record && <small> · 触发前 {formatMs(record.samplePeriodMs * header.triggerIndex)} ms</small>}</dd>
        </div>
        <div><dt>通道</dt><dd>{header.channelCount} 个</dd></div>
        {record && record.trailingBytes > 0 && <div><dt>尾部填充</dt><dd>{record.trailingBytes} 字节（已忽略）</dd></div>}
        <div className="wide"><dt>文件</dt><dd className="mono">{item.path}</dd></div>
      </dl>

      {!current ? (
        <div className="flt-loading">正在解析录波…</div>
      ) : current.error ? (
        <div className="flt-error">{current.error}</div>
      ) : record ? (
        <>
          {current.definitionError && <p className="flt-notice">设备定义加载失败：{current.definitionError}。</p>}
          {current.resolution === 'none' && (
            <p className="flt-notice">没有 {header.device} 可用的设备定义：通道以地址命名，数值为未换算的原始值。</p>
          )}
          {current.resolution === 'conflict' && (
            <p className="flt-notice">
              未选择型号：{candidates.map((candidate) => candidate.label).join('、')} 的 .dev
              {differing ? `在本录波地址 ${differing} 上定义不同` : '未能全部加载，无法核对是否一致'}，
              请先选择现场型号。选择前不做工程换算，通道以地址命名、数值为原始值。
            </p>
          )}
          {current.resolution === 'agreed' && (
            <p className="flt-notice">
              未选择型号：{candidates.length} 种型号的 .dev 在本录波的 {header.channelCount} 个通道上定义一致，已按共同定义换算；型号仍影响所查手册，请按现场机型选择。
            </p>
          )}
          {current.resolution === 'chosen' && differing && (
            <p className="flt-notice">
              注意：{otherLabels} 的 .dev 在本录波地址 {differing} 上定义不同，型号选错会导致这些通道换算错误。
            </p>
          )}
          {record.unmapped.length > 0 && (
            <p className="flt-notice">
              所用 .dev 没有唯一定义地址 {record.unmapped.map(formatAddress).join('、')}，这些通道以地址命名、显示原始值。
            </p>
          )}
          <WaveformChart key={requestKey} record={record} />
        </>
      ) : null}
    </div>
  )
}
