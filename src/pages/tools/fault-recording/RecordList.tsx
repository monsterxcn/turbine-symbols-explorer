import { useMemo, useState } from 'react'
import type { ConverterSide } from '../../../lib/converter/flt'
import { formatFaultCode, formatTimestamp } from '../../../lib/converter/flt'
import { SIDE_LABEL, lookupFaultCode, type FaultCodeBook } from '../../../lib/converter/faultCodes'
import { chosenProfile, type RecordingFile } from './recordingSession'

interface Props {
  files: RecordingFile[]
  selectedId: string | null
  book: FaultCodeBook | null
  /** 型号选择变化时递增，使列表中的手册条目随之刷新 */
  modelVersion: number
  onSelect: (id: string) => void
  onAddFiles: () => void
  onAddFolder: () => void
  onClear: () => void
}

type SideFilter = 'all' | ConverterSide

/** 已打开的录波列表：按侧别与关键字（代码、故障名、站号、路径）筛选 */
export function RecordList({ files, selectedId, book, modelVersion, onSelect, onAddFiles, onAddFolder, onClear }: Props) {
  const [side, setSide] = useState<SideFilter>('all')
  const [query, setQuery] = useState('')

  const rows = useMemo(() => {
    void modelVersion
    const profiles = new Map<string, string | null>()
    const profileOf = (device: string) => {
      if (!profiles.has(device)) profiles.set(device, chosenProfile(device))
      return profiles.get(device)!
    }
    return files.map((item) => {
      const header = item.header
      const lookup = header && book ? lookupFaultCode(book, header.side, header.code, profileOf(header.device)) : null
      return { item, lookup }
    })
  }, [files, book, modelVersion])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase().replace(/^0x0*/, '')
    return rows.filter(({ item, lookup }) => {
      if (side !== 'all' && item.header?.side !== side) return false
      if (!q) return true
      const code = item.header ? item.header.code.toString(16) : ''
      return (
        code === q ||
        code.padStart(4, '0').includes(q) ||
        (lookup?.name.toLowerCase().includes(q) ?? false) ||
        item.path.toLowerCase().includes(q)
      )
    })
  }, [rows, side, query])

  const counts = { afe: 0, inu: 0 }
  for (const item of files) if (item.header) counts[item.header.side]++

  return (
    <div className="flt-list">
      <div className="flt-list-tools">
        <button type="button" onClick={onAddFiles}>添加文件</button>
        <button type="button" onClick={onAddFolder}>添加文件夹</button>
        <button type="button" className="quiet" onClick={onClear}>清空</button>
      </div>
      <div className="flt-list-filter">
        <div className="seg" role="group" aria-label="按侧别筛选">
          {(['all', 'afe', 'inu'] as const).map((key) => (
            <button key={key} type="button" aria-pressed={side === key} onClick={() => setSide(key)}>
              {key === 'all' ? `全部 ${files.length}` : `${SIDE_LABEL[key].zh} ${counts[key]}`}
            </button>
          ))}
        </div>
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="故障代码 / 名称 / 站号"
          aria-label="筛选录波"
        />
      </div>
      <div className="flt-items" role="list">
        {visible.map(({ item, lookup }) => (
          <button
            key={item.id}
            type="button"
            role="listitem"
            className={`flt-item ${item.id === selectedId ? 'active' : ''} ${item.error ? 'bad' : ''}`}
            aria-current={item.id === selectedId ? 'true' : undefined}
            onClick={() => onSelect(item.id)}
          >
            {item.header ? (
              <>
                <span className="fi-line">
                  <span className={`fi-side s-${item.header.side}`}>{SIDE_LABEL[item.header.side].zh}</span>
                  <span className="fi-code">{formatFaultCode(item.header.code)}</span>
                  <span className="fi-name">{lookup?.name ?? (book ? '手册未收录' : '')}</span>
                </span>
                <span className="fi-meta">
                  {formatTimestamp(item.header.timestamp)}
                  {item.station && ` · ${item.station}`}
                </span>
              </>
            ) : (
              <>
                <span className="fi-line"><span className="fi-name">{item.file.name}</span></span>
                <span className="fi-meta err">{item.error}</span>
              </>
            )}
          </button>
        ))}
        {visible.length === 0 && <p className="flt-list-empty">没有匹配的录波</p>}
      </div>
    </div>
  )
}
