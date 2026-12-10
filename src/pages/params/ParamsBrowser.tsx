import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { SymbolsDoc } from '../../types'
import { CHANNEL_GROUPS, channelDisplayNameZh, channelsInGroup, channelZh } from '../../lib/channels'
import { channelGroupPrefix, channelRouteSegments, type ChannelGroup } from '../../lib/channelTypes'
import { goto } from '../../lib/router'
import { IconSearch } from '../../components/icons'
import { ParamEmpty } from '../../components/ParamEmpty'
import { channelAliasText, normalizeSearchText } from '../../lib/translations'
import { visibleColumns } from './columns'
import { rowActivation } from '../../lib/a11y'

interface ParamsListState {
  filter: string
  scrollTop: number
  scrollLeft: number
  returnHighlight?: string
}

const paramsListState = new Map<string, ParamsListState>()

function listStateKey(doc: SymbolsDoc, group: ChannelGroup): string {
  return `${doc.meta.version}:${channelGroupPrefix(group)}`
}

export function ParamsBrowser({ doc, group }: { doc: SymbolsDoc; group: ChannelGroup }) {
  const stateKey = listStateKey(doc, group)
  const initialState = paramsListState.get(stateKey)
  const [filter, setFilter] = useState(initialState?.filter || '')
  const [highlightedName, setHighlightedName] = useState(initialState?.returnHighlight || '')
  const scrollRef = useRef<HTMLDivElement>(null)
  const channels = useMemo(() => channelsInGroup(doc, group), [doc, group])
  const meta = CHANNEL_GROUPS.find((item) => item.key === group)!
  const columns = useMemo(() => visibleColumns(group, doc, channels), [group, doc, channels])
  const visible = useMemo(() => {
    const query = normalizeSearchText(filter)
    if (!query) return channels
    return channels.filter((channel) => {
      const zh = channelZh(channel)
      return normalizeSearchText([
        channel.Name || '',
        channel.DisplayNameen_GB || '',
        channel.Descriptionen_GB || '',
        zh,
        channelDisplayNameZh(channel),
        channel.DisplayLocationen_GB || channel.DisplayLocation || '',
        channelAliasText(channel),
        channel.DataType || '',
      ].join(' ')).includes(query)
    })
  }, [channels, filter])

  const saveListState = () => {
    const scroll = scrollRef.current
    const current = paramsListState.get(stateKey)
    paramsListState.set(stateKey, {
      filter,
      scrollTop: scroll?.scrollTop || 0,
      scrollLeft: scroll?.scrollLeft || 0,
      returnHighlight: current?.returnHighlight,
    })
  }

  useLayoutEffect(() => {
    const saved = paramsListState.get(stateKey)
    const scroll = scrollRef.current
    if (!saved || !scroll) return
    scroll.scrollTop = saved.scrollTop
    scroll.scrollLeft = saved.scrollLeft
    if (saved.returnHighlight) {
      paramsListState.set(stateKey, { ...saved, returnHighlight: undefined })
    }
  }, [stateKey, visible.length])

  useEffect(() => {
    if (!highlightedName) return
    const timer = window.setTimeout(() => setHighlightedName(''), 1800)
    return () => window.clearTimeout(timer)
  }, [highlightedName])

  const updateFilter = (value: string) => {
    setFilter(value)
    const scroll = scrollRef.current
    paramsListState.set(stateKey, {
      filter: value,
      scrollTop: scroll?.scrollTop || 0,
      scrollLeft: scroll?.scrollLeft || 0,
      returnHighlight: paramsListState.get(stateKey)?.returnHighlight,
    })
  }

  const openChannel = (name: string) => {
    saveListState()
    const saved = paramsListState.get(stateKey)
    if (saved) paramsListState.set(stateKey, { ...saved, returnHighlight: name })
    goto('params', ...channelRouteSegments(name))
  }

  return (
    <div className="param-browser">
      <div className="param-toolbar">
        <div className="param-filter">
          <IconSearch size={15} />
          <input
            value={filter}
            onChange={(event) => updateFilter(event.target.value)}
            placeholder={`在 ${channels.length} 个${meta.zh}中筛选…`}
            aria-label={`筛选${meta.zh}`}
          />
        </div>
        <span className="param-count">{visible.length} / {channels.length} 个</span>
      </div>
      <div className="param-table-wrap" ref={scrollRef} onScroll={saveListState}>
        <table className="param-table">
          <thead>
            <tr>
              <th>变量 <span className="en">Channel</span></th>
              {columns.map((column) => <th key={column.key}>{column.zh} <span className="en">{column.en}</span></th>)}
            </tr>
          </thead>
          <tbody>
            {visible.map((channel) => {
              const name = channel.Name || ''
              return (
                <tr
                  key={name}
                  className={highlightedName === name ? 'recently-viewed' : ''}
                  {...rowActivation(() => openChannel(name))}
                >
                  <td>
                    <div className="pt-display" title={channel.DisplayNameen_GB || channel.Descriptionen_GB || undefined}>
                      {channelDisplayNameZh(channel) || <ParamEmpty />}
                    </div>
                    <div className="pt-name">{name}</div>
                  </td>
                  {columns.map((column) => <td key={column.key} className={`param-col-${column.key}`}>{column.render(channel)}</td>)}
                </tr>
              )
            })}
            {visible.length === 0 && (
              <tr><td colSpan={columns.length + 1} className="pt-empty">没有匹配 “{filter}” 的变量</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
