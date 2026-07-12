import { useMemo, type ReactNode } from 'react'
import type { SymbolsDoc } from '../types'
import { buildStateConstIndex, channelKind } from '../lib/trace'
import { goto } from '../lib/router'
import { stateZh } from '../lib/zh'
import { EngineeringValue } from './EngineeringValue'
import { channelRouteSegments } from '../lib/channels'

const stateConstCache = new WeakMap<SymbolsDoc, Map<string, { machine: string; state: string }>>()

function stateConsts(doc: SymbolsDoc) {
  let idx = stateConstCache.get(doc)
  if (!idx) {
    idx = buildStateConstIndex(doc)
    stateConstCache.set(doc, idx)
  }
  return idx
}

/** 表达式中的通道引用 → 通道名（X_GetYyy() → X_Yyy） */
function refToChannel(id: string, doc: SymbolsDoc): string | null {
  const m = id.match(/^([A-Z]{1,3})_(Get|Set)([A-Za-z0-9_]+)$/)
  if (m) {
    const name = `${m[1]}_${m[3]}`
    if (doc.channelIndex.has(name)) return name
  }
  if (doc.channelIndex.has(id)) return id
  return null
}

/** 点击表达式内的引用跳转到对应页面 */
export function gotoChannel(name: string, doc: SymbolsDoc) {
  if (channelKind(name) === 'alarm') {
    const cat = doc.channelIndex.get(name)?.AlarmCategory || '未分类'
    goto('alarms', cat, name)
  } else {
    goto('params', ...channelRouteSegments(name))
  }
}

interface Props {
  code: string
  doc: SymbolsDoc
  /** 是否显示 P_ 参数默认值（默认开） */
  showParamValues?: boolean
}

/**
 * 可交互表达式：
 * - X_GetYyy() 渲染为可点击的 X_Yyy（去 Get/() ），点击跳转参数/报警页；
 * - P_ 参数附带显示默认定值（含单位）；
 * - 状态常量（如 PitchSystemPowerUp）可点击跳转状态逻辑页。
 */
export function Expr({ code, doc, showParamValues = true }: Props) {
  const nodes = useMemo<ReactNode[]>(() => {
    const out: ReactNode[] = []
    const re = /[A-Za-z_][A-Za-z0-9_]*(?:\(\))?/g
    let last = 0
    let m: RegExpExecArray | null
    let key = 0
    const consts = stateConsts(doc)
    while ((m = re.exec(code))) {
      if (m.index > last) out.push(code.slice(last, m.index))
      last = m.index + m[0].length
      const token = m[0]
      const id = token.endsWith('()') ? token.slice(0, -2) : token
      const chName = refToChannel(id, doc)
      if (chName) {
        const kind = channelKind(chName)
        const ch = doc.channelIndex.get(chName)!
        const zh = ch.DisplayNamezh_CN || ch.Descriptionzh_CN || ''
        out.push(
          <button
            key={key++}
            className={`expr-link k-${kind}`}
            title={`${zh ? `${zh} · ` : ''}${ch.Descriptionen_GB || chName}${ch.DataType ? ` (${ch.DataType})` : ''}`}
            onClick={() => gotoChannel(chName, doc)}
          >
            {chName}
          </button>,
        )
        if (kind === 'param' && showParamValues && ch.InitialValue) {
          out.push(
            <span key={key++} className="expr-val">
              (=<EngineeringValue value={ch.InitialValue} channel={ch} />)
            </span>,
          )
        }
        continue
      }
      const st = consts.get(id)
      if (st) {
        out.push(
          <button
            key={key++}
            className="expr-link k-stateconst"
            title={`${stateZh(st.state) || st.state} · ${st.machine} 状态机`}
            onClick={() => goto('states', st.machine, st.state)}
          >
            {token}
          </button>,
        )
        continue
      }
      out.push(token)
    }
    if (last < code.length) out.push(code.slice(last))
    return out
  }, [code, doc, showParamValues])

  return <>{nodes}</>
}
