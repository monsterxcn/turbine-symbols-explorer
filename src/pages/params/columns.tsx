import { type ReactNode } from 'react'
import type { Channel, SymbolsDoc } from '../../types'
import { type ChannelGroup } from '../../lib/channelTypes'
import { ALARM_RESET_ZH, responseZh } from '../../lib/zh'
import { HardwareAddressSwap } from '../../components/HardwareAddress'
import { AlarmCategoryBadge } from '../../components/AlarmCategoryBadge'
import { FilterSummary } from '../../components/FilterSummary'
import { ParamEmpty } from '../../components/ParamEmpty'
import { valueRange, practicalMeaning } from './paramValues'

export interface TableColumn {
  key: string
  zh: string
  en: string
  render: (channel: Channel) => ReactNode
}

/** 各列的可用性：某分组的通道完全没有对应字段时整列隐藏（倍福文件字段较少） */
const COLUMN_PRESENCE: Record<string, (ch: Channel) => boolean> = {
  address: (ch) => Boolean(ch.BachmannAddress || ch.IOBachmannAddress),
  relation: (ch) => Boolean(ch.IODataType || ch.IOBachmannAddress),
  filter: (ch) => Boolean(ch.FilterType || ch.Expression),
  source: (ch) => Boolean(ch.SourceSheet || ch.SourceRow),
  meaning: (ch) => Boolean(ch.Descriptionzh_CN || ch.Descriptionen_GB || ch.DisplayNamezh_CN),
}

/** 按数据实际字段裁剪列；列坍缩时补"用途"列保证行内有可读信息 */
export function visibleColumns(group: ChannelGroup, doc: SymbolsDoc, channels: Channel[]): TableColumn[] {
  const candidates = tableColumns(group, doc)
  let columns = candidates.filter((column) => {
    const pred = COLUMN_PRESENCE[column.key]
    return !pred || channels.some(pred)
  })
  if (
    columns.length < candidates.length &&
    !columns.some((column) => column.key === 'meaning') &&
    channels.some(COLUMN_PRESENCE.meaning)
  ) {
    columns = [...columns, { key: 'meaning', zh: '用途', en: 'Purpose', render: practicalMeaning }]
  }
  return columns
}

function tableColumns(group: ChannelGroup, doc: SymbolsDoc): TableColumn[] {
  const dataType: TableColumn = {
    key: 'type', zh: '类型', en: 'Type',
    render: (channel) => channel.DataType ? <span className="pt-type">{channel.DataType}</span> : <ParamEmpty />,
  }
  const source: TableColumn = {
    key: 'source', zh: '来源', en: 'Source',
    render: (channel) => channel.SourceSheet || channel.SourceRow
      ? <span className="pt-source">{channel.SourceSheet || '—'}:{channel.SourceRow || '—'}</span>
      : <ParamEmpty />,
  }
  const initial = (zh = '初值', en = 'Initial Value'): TableColumn => ({
    key: 'value', zh, en, render: (channel) => valueRange(channel),
  })
  const meaning: TableColumn = {
    key: 'meaning', zh: '用途', en: 'Purpose', render: practicalMeaning,
  }

  switch (group) {
    case 'param':
      return [dataType, initial('初值及范围', 'Initial & Range'), meaning, source]
    case 'input':
    case 'output':
      return [
        dataType,
        initial(),
        { key: 'address', zh: '硬件地址', en: 'Hardware Address', render: (channel) => <HardwareAddressSwap address={channel.BachmannAddress} version={doc.meta.version} /> },
        source,
      ]
    case 'calcInput':
      return [
        dataType,
        initial('初值及范围', 'Initial & Range'),
        {
          key: 'relation', zh: '底层 I/O', en: 'Underlying I/O',
          render: (channel) => {
            if (!channel.IODataType && !channel.IOBachmannAddress) return <ParamEmpty />
            return (
              <span className="pt-io-relation">
                {channel.IODataType || '—'} · <HardwareAddressSwap address={channel.IOBachmannAddress} version={doc.meta.version} />
              </span>
            )
          },
        },
        source,
      ]
    case 'calcOutput':
      return [
        dataType,
        {
          key: 'io-value', zh: '底层 I/O 与初值', en: 'I/O & Initial',
          render: (channel) => {
            const values = [channel.IODataType, channel.IOInitialValue || channel.InitialValue].filter(Boolean)
            return values.length ? <span className="pt-io-relation">{values.join(' · ')}</span> : <ParamEmpty />
          },
        },
        { key: 'address', zh: '硬件地址', en: 'Hardware Address', render: (channel) => <HardwareAddressSwap address={channel.IOBachmannAddress} version={doc.meta.version} /> },
        source,
      ]
    case 'derived':
      return [
        dataType,
        initial(),
        {
          key: 'filter', zh: '滤波类型', en: 'Filter',
          render: (channel) => <FilterSummary channel={channel} doc={doc} />,
        },
        source,
      ]
    case 'alarm':
      return [
        {
          key: 'category', zh: '报警分类', en: 'Category',
          render: (channel) => <AlarmCategoryBadge category={channel.AlarmCategory} />,
        },
        {
          key: 'level', zh: '报警级别', en: 'Level',
          render: (channel) => channel.AlarmLevel ? (
            <span className={`lvl-badge lvl-${(channel.AlarmLevel || '').toLowerCase()}`} title={responseZh(channel.AlarmLevel)}>
              {channel.AlarmLevel}<i>{responseZh(channel.AlarmLevel).replace(/ \(.+\)$/, '')}</i>
            </span>
          ) : <ParamEmpty />,
        },
        {
          key: 'reset', zh: '复位方式', en: 'Reset',
          render: (channel) => channel.AlarmReset ? (
            <span className={`reset-badge reset-${(channel.AlarmReset || '').toLowerCase()}`}>
              {channel.AlarmReset}<i>{ALARM_RESET_ZH[channel.AlarmReset] || ''}</i>
            </span>
          ) : <ParamEmpty />,
        },
        source,
      ]
    case 'state':
    case 'user':
    case 'other':
    default:
      return [dataType, initial(), meaning, source]
  }
}
