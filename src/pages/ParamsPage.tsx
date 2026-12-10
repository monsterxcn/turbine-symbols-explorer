import { useMemo } from 'react'
import type { SymbolsDoc } from '../types'
import { CHANNEL_GROUPS, channelsInGroup } from '../lib/channels'
import { channelGroupPrefix, channelPrefixGroup, type ChannelGroup } from '../lib/channelTypes'
import { goto } from '../lib/router'
import { DockingMenu } from '../components/DockingMenu'
import { ParamsBrowser } from './params/ParamsBrowser'
import { ChannelDetail } from './params/ChannelDetail'
import { TablesBrowser } from './params/TablesBrowser'

interface Props {
  doc: SymbolsDoc
  /** 路由参数：[group?] 或 [channelName?] */
  params: string[]
}

export function ParamsPage({ doc, params }: Props) {
  const first = params[0]
  const showTables = first === 'Tables'
  const prefixGroup = first && !showTables ? channelPrefixGroup(first) : undefined
  const group = prefixGroup || null
  const routeName = prefixGroup && params[1]
    ? doc.channelIndex.has(params[1])
      ? params[1]
      : `${channelGroupPrefix(prefixGroup)}_${params[1].replace(new RegExp(`^${channelGroupPrefix(prefixGroup)}_`, 'i'), '')}`
    : undefined
  const channelName = routeName || (!group && first ? first : undefined)
  const channel = channelName ? doc.channelIndex.get(channelName) : undefined
  const showingDetail = Boolean(channel)

  const menuItems = useMemo(() => {
    const items = CHANNEL_GROUPS.map((meta) => ({
      key: meta.key as string,
      zh: meta.zh,
      en: meta.en,
      desc: meta.note,
      meta: `${channelsInGroup(doc, meta.key).length} 个 · ${meta.prefixes}`,
    })).filter((item) => !item.meta.startsWith('0 个'))
    if (doc.tables.length > 0) {
      items.push({
        key: 'tables',
        zh: '滤波调度表',
        en: 'Tables',
        desc: '滤波器与调度表的分行参数配置',
        meta: `${doc.tables.length} 张 · F_ / T_`,
      })
    }
    return items
  }, [doc])

  return (
    <div className="page page-params">
      {!first && (
        <>
          <div className="page-head">
            <h1 className="ph-zh">参数变量</h1>
            <span className="ph-en">Parameters &amp; Variables</span>
            <span className="ph-extra">{doc.meta.version}</span>
          </div>
          <div className="select-hint">
            按通道前缀和用途浏览参数、输入输出及程序变量
            <span className="sh-en">Browse channels by prefix and function</span>
          </div>
        </>
      )}

      {!showingDetail && (
        <DockingMenu
          items={menuItems}
          selected={showTables ? 'tables' : group}
          onSelect={(key) =>
            key === 'tables'
              ? goto('params', 'Tables')
              : goto('params', channelGroupPrefix(key as ChannelGroup))
          }
        />
      )}

      {showTables && <TablesBrowser doc={doc} />}
      {group && !showingDetail && <ParamsBrowser key={`${doc.meta.version}:${group}`} doc={doc} group={group} />}
      {channelName && channel && <ChannelDetail doc={doc} name={channelName} channel={channel} />}
      {first && !channel && !showTables && (!group || params[1]) && (
        <div className="center-note">当前文件中未找到变量 “{channelName || params.join('/')}”。</div>
      )}
    </div>
  )
}
