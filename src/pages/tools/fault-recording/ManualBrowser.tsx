import { useMemo, useState } from 'react'
import type { ConverterSide } from '../../../lib/converter/flt'
import { formatFaultCode } from '../../../lib/converter/flt'
import {
  CONVERTER_PROFILES,
  SIDE_LABEL,
  manualEntries,
  parseCodeInput,
  type FaultCodeBook,
} from '../../../lib/converter/faultCodes'

const MANUAL_ORDER = ['new', 'p2', 'p3']

/** 故障排查手册查询：按手册与侧别浏览，按代码（十六进制 / 十进制）或关键字检索 */
export function ManualBrowser({ book }: { book: FaultCodeBook | null }) {
  const [manual, setManual] = useState('new')
  const [side, setSide] = useState<ConverterSide>('inu')
  const [query, setQuery] = useState('')
  const [radix, setRadix] = useState<16 | 10>(16)

  const code = parseCodeInput(query, radix)
  const keyword = query.trim().toLowerCase()
  const entries = useMemo(() => (book ? manualEntries(book, manual, side) : []), [book, manual, side])
  const visible = keyword
    ? entries.filter(
        (entry) =>
          entry.decimal === code ||
          entry.name.toLowerCase().includes(keyword) ||
          entry.advice.toLowerCase().includes(keyword),
      )
    : entries

  /** 同一代码在其他手册 / 另一侧的条目，便于型号不确定时对照 */
  const elsewhere = useMemo(() => {
    if (!book || code === null) return []
    const result: { manual: string; side: ConverterSide; name: string }[] = []
    for (const key of MANUAL_ORDER) {
      for (const s of ['afe', 'inu'] as const) {
        if (key === manual && s === side) continue
        const entry = book.codes[key]?.[s]?.[String(code)]
        if (entry) result.push({ manual: key, side: s, name: entry.name })
      }
    }
    return result
  }, [book, code, manual, side])

  if (!book) return <div className="flt-loading">正在加载故障排查手册…</div>
  const info = book.manuals[manual]
  const profiles = CONVERTER_PROFILES.filter((profile) => book.profiles[profile.key] === manual)
  const numeric = /^\d+$/.test(query.trim())

  return (
    <div className="manual">
      <div className="manual-pick">
        <div className="manual-tabs" role="group" aria-label="选择手册">
          {MANUAL_ORDER.filter((key) => book.manuals[key]).map((key) => (
            <button key={key} type="button" aria-pressed={manual === key} onClick={() => setManual(key)}>
              {book.manuals[key].title}
            </button>
          ))}
        </div>
        {info && (
          <p className="manual-info">
            {info.revision} · {info.note}
            {profiles.length > 0 && <> 适用型号：{profiles.map((profile) => profile.label).join('、')}。</>}
            <small>原件：{info.file}</small>
          </p>
        )}
      </div>

      <div className="manual-search">
        <div className="seg" role="group" aria-label="侧别">
          {(['afe', 'inu'] as const).map((key) => (
            <button key={key} type="button" aria-pressed={side === key} onClick={() => setSide(key)}>
              {SIDE_LABEL[key].zh} <small>{key.toUpperCase()}</small>
            </button>
          ))}
        </div>
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="故障代码（如 0x0081、81、129）或关键字"
          aria-label="查询故障代码或关键字"
        />
        {numeric && (
          <div className="seg" role="group" aria-label="纯数字按何种进制解释">
            <button type="button" aria-pressed={radix === 16} onClick={() => setRadix(16)}>按十六进制</button>
            <button type="button" aria-pressed={radix === 10} onClick={() => setRadix(10)}>按十进制</button>
          </div>
        )}
      </div>

      {code !== null && (
        <p className="manual-hint">
          代码 {formatFaultCode(code)}（十进制 {code}）
          {elsewhere.length > 0 &&
            ` · 其他手册 / 另一侧：${elsewhere.map((item) => `${book.manuals[item.manual]?.title ?? item.manual} ${SIDE_LABEL[item.side].zh}「${item.name}」`).join('；')}`}
        </p>
      )}

      <div className="manual-table-wrap">
        <table className="manual-table">
          <thead>
            <tr>
              <th>代码 <span className="en">Code</span></th>
              <th>故障名称 <span className="en">Fault</span></th>
              <th>排查建议 <span className="en">Advice</span></th>
            </tr>
          </thead>
          <tbody>
            {visible.map((entry) => (
              <tr key={entry.decimal} className={entry.decimal === code ? 'match' : ''}>
                <td className="mc-code">
                  {formatFaultCode(entry.decimal)}
                  <small>{entry.decimal}</small>
                </td>
                <td className="mc-name">{entry.name}</td>
                <td className="mc-advice">{entry.advice}</td>
              </tr>
            ))}
            {visible.length === 0 && (
              <tr>
                <td colSpan={3} className="manual-empty">本手册{SIDE_LABEL[side].zh}没有匹配“{query}”的条目</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
