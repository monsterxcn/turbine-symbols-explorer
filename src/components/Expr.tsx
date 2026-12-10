import { useMemo, type ReactNode } from 'react'
import type { SymbolsDoc } from '../types'
import { channelKind } from '../lib/channelTypes'
import { resolveChannelRef, stateConstIndex } from '../lib/channelRefs'
import { goto } from '../lib/router'
import { stateZh } from '../lib/zh'
import { gotoChannel } from '../lib/channelNavigation'
import { EngineeringValue } from './EngineeringValue'
import { channelZh } from '../lib/channels'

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
    const consts = stateConstIndex(doc)
    while ((m = re.exec(code))) {
      if (m.index > last) out.push(code.slice(last, m.index))
      last = m.index + m[0].length
      const token = m[0]
      const id = token.endsWith('()') ? token.slice(0, -2) : token
      const chName = resolveChannelRef(id, doc)
      if (chName) {
        const kind = channelKind(chName)
        const ch = doc.channelIndex.get(chName)!
        const zh = channelZh(ch)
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
