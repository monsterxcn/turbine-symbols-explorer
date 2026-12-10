import { useEffect, useState } from 'react'
import { formatTimestamp, parseFlt, type FltRecord } from '../../../lib/converter/flt'
import {
  SIDE_LABEL,
  lookupFaultCode,
  manualFor,
  profilesFor,
  type FaultCodeBook,
} from '../../../lib/converter/faultCodes'
import { loadDeviceDefinition } from '../../../lib/converter/data'
import { faultRecordingEvidence } from '../../../lib/converter/evidence'
import { handOffToAi } from '../../../lib/diagnosis'
import { IconSparkle } from '../../../components/icons'
import { chosenProfile, rememberProfile, type RecordingFile } from './recordingSession'
import { FaultCodeCard } from './FaultCodeCard'
import { WaveformChart } from './WaveformChart'

interface Loaded {
  key: string
  record?: FltRecord
  error?: string
  definitionError?: string
}

const message = (error: unknown) =>
  error instanceof Error ? `${error.message}${error.cause instanceof Error ? `（${error.cause.message}）` : ''}` : String(error)

/** 单条录波：型号选择、故障代码与手册条目、录波参数、波形 */
interface Props {
  item: RecordingFile
  book: FaultCodeBook | null
  onBack: () => void
  onProfileChange: () => void
}

export function RecordView({ item, book, onBack, onProfileChange }: Props) {
  const header = item.header!
  const candidates = profilesFor(header.device)
  const [profileKey, setProfileKey] = useState(() => chosenProfile(header.device))
  const requestKey = `${item.id}|${profileKey ?? ''}`
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const current = loaded?.key === requestKey ? loaded : null

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const result: Loaded = { key: requestKey }
      try {
        const buffer = await item.file.arrayBuffer()
        let definition = null
        if (profileKey) {
          try {
            definition = await loadDeviceDefinition(profileKey, header.side)
          } catch (error) {
            result.definitionError = message(error)
          }
        }
        result.record = parseFlt(buffer, definition, item.file.name)
      } catch (error) {
        result.error = message(error)
      }
      if (!cancelled) setLoaded(result)
    })()
    return () => {
      cancelled = true
    }
  }, [item, profileKey, header.side, requestKey])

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
        lookup,
        manual: lookup ? book?.manuals[lookup.manual] : undefined,
      }),
    })
  }
  const fallbackChannels = record?.channels.filter((channel) => channel.declaredType === 'float' && channel.decoding === 'int32') ?? []
  const missingDefinition = record && (!profileKey || current?.definitionError)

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
            {header.device.includes('_') ? `${header.device} 同时属于 ${candidates.length} 种型号` : '录波只记录了侧别'}，型号影响通道定义与所查手册，请按现场机型选择
          </span>
        )}
      </div>

      <FaultCodeCard side={header.side} code={header.code} lookup={lookup} book={book} manualKey={manualKey} />

      <dl className="flt-info">
        <div><dt>设备</dt><dd className="mono">{header.device}</dd></div>
        <div><dt>位宽</dt><dd>{header.width} 位</dd></div>
        <div><dt>采样长度</dt><dd>{header.points} 点</dd></div>
        <div><dt>触发位置</dt><dd>第 {header.triggerIndex} 点</dd></div>
        <div><dt>采样分频</dt><dd>{header.sampleDivider}</dd></div>
        <div><dt>通道</dt><dd>模拟量 {header.analogCount} · 数字量 {header.digitalCount}</dd></div>
        <div className="wide"><dt>文件</dt><dd className="mono">{item.path}</dd></div>
      </dl>

      {!current ? (
        <div className="flt-loading">正在解析录波…</div>
      ) : current.error ? (
        <div className="flt-error">{current.error}</div>
      ) : record ? (
        <>
          {missingDefinition && (
            <p className="flt-notice">
              {current.definitionError ? `设备定义加载失败：${current.definitionError}。` : ''}
              未使用设备定义解码：通道以地址命名，数值按原始整数显示。
            </p>
          )}
          {fallbackChannels.length > 0 && (
            <p className="flt-notice">
              设备定义声明为浮点、但本录波按整数保存的通道已按整数解码：{fallbackChannels.map((channel) => channel.label).join('、')}
            </p>
          )}
          <WaveformChart key={requestKey} record={record} />
        </>
      ) : null}
    </div>
  )
}
