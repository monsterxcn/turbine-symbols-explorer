import { useMemo, useState, type ReactNode } from 'react'
import type { Channel, SymbolsDoc } from '../types'
import {
  CHANNEL_GROUPS,
  channelDescription,
  channelGroup,
  channelGroupPrefix,
  channelPrefixGroup,
  channelRouteSegments,
  channelsInGroup,
  channelZh,
  describeFilter,
  type ChannelGroup,
} from '../lib/channels'
import { buildAlarmImpact, buildTrace } from '../lib/trace'
import { ALARM_CATEGORY_ZH, ALARM_RESET_ZH, responseZh } from '../lib/zh'
import { formatCode } from '../lib/format'
import { goto } from '../lib/router'
import { DockingMenu } from '../components/DockingMenu'
import { Expr } from '../components/Expr'
import { TraceTree } from '../components/TraceTree'
import { ImpactTree } from '../components/ImpactTree'
import { IconSearch } from '../components/icons'
import { EngineeringSwap, EngineeringValue } from '../components/EngineeringValue'
import { AlarmCategoryBadge } from '../components/AlarmCategoryBadge'
import { FilterSummary } from '../components/FilterSummary'
import { baseEngineeringUnit, displayEngineeringUnit, engineeringValueInfo } from '../lib/units'
import { describeExpressionEffect } from '../lib/expressionMeaning'

interface Props {
  doc: SymbolsDoc
  /** 路由参数：[group?] 或 [channelName?] */
  params: string[]
}

interface DetailRow {
  key: string
  label: string
  en?: string
  value: ReactNode
  meaning: ReactNode
}

const RESET_CONDITION_ZH: Record<string, string> = {
  N: '控制器重启时保留当前值',
  C: '控制器冷启动时恢复初始值',
  W: '控制器热启动时恢复初始值',
}

function expressionValue(code: string, doc: SymbolsDoc): ReactNode {
  return (
    <pre className="code-block param-code">
      <Expr code={formatCode(code)} doc={doc} />
    </pre>
  )
}

function valueRange(channel: Channel, initialField = 'InitialValue'): ReactNode {
  const initial = engineeringValueInfo(channel[initialField], channel)
  const minimum = engineeringValueInfo(channel.Min || undefined, channel)
  const maximum = engineeringValueInfo(channel.Max || undefined, channel)
  const unit = baseEngineeringUnit(channel)
  const hasRange = Boolean(channel.Min || channel.Max)
  const primary = `${initial?.raw || '-'}${hasRange ? ` · ${minimum?.raw || '?'} ~ ${maximum?.raw || '?'}` : ''}${unit ? ` ${unit}` : ''}`
  const displayUnit = initial?.displayUnit || minimum?.displayUnit || maximum?.displayUnit
  const hasConversion = Boolean(initial?.displayValue || minimum?.displayValue || maximum?.displayValue)
  const alternate = hasConversion
    ? `${initial?.displayValue || initial?.raw || '-'}${hasRange ? ` · ${minimum?.displayValue || minimum?.raw || '?'} ~ ${maximum?.displayValue || maximum?.raw || '?'}` : ''}${displayUnit ? ` ${displayUnit}` : ''}`
    : undefined
  return <EngineeringSwap primary={primary} alternate={alternate} className="pt-value-range" />
}

function practicalMeaning(channel: Channel): ReactNode {
  const description = channelDescription(channel)
  const meaning = description.zh || description.en || ''
  const normalize = (value: string) => value.trim().replace(/[\s_\-/]+/g, '').toLowerCase()
  const firstColumnName = channel.DisplayNameen_GB || channel.Descriptionen_GB || ''
  const rawDescriptionDuplicatesName = Boolean(
    channel.Descriptionen_GB &&
    [firstColumnName, channel.DisplayNameen_GB, channel.Name]
      .filter(Boolean)
      .some((value) => normalize(value!) === normalize(channel.Descriptionen_GB!)),
  )
  const explicitZhMeaning = channel.Descriptionzh_CN || channel.DisplayNamezh_CN || ''
  const names = [firstColumnName, channel.DisplayNameen_GB, channel.DisplayNamezh_CN, channel.Name]
    .filter(Boolean)
    .map((value) => normalize(value!))
  if (
    !meaning ||
    names.includes(normalize(meaning)) ||
    (rawDescriptionDuplicatesName && !explicitZhMeaning)
  ) return <span className="param-empty">-</span>
  return (
    <span className="pt-meaning" title={description.en || undefined}>
      {meaning}
    </span>
  )
}

interface TableColumn {
  key: string
  zh: string
  en: string
  render: (channel: Channel) => ReactNode
}

function tableColumns(group: ChannelGroup, doc: SymbolsDoc): TableColumn[] {
  const dataType: TableColumn = {
    key: 'type', zh: '类型', en: 'Type',
    render: (channel) => <span className="pt-type">{channel.DataType || '-'}</span>,
  }
  const source: TableColumn = {
    key: 'source', zh: '来源', en: 'Source',
    render: (channel) => <span className="pt-source">{channel.SourceSheet || '-'}:{channel.SourceRow || '-'}</span>,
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
        { key: 'address', zh: '硬件地址', en: 'Hardware Address', render: (channel) => <span>{channel.BachmannAddress || '-'}</span> },
        source,
      ]
    case 'calcInput':
      return [
        dataType,
        initial('初值及范围', 'Initial & Range'),
        {
          key: 'relation', zh: '底层 I/O', en: 'Underlying I/O',
          render: (channel) => {
            const relation = channel.IODataType || channel.IOBachmannAddress
              ? `${channel.IODataType || '-'} · ${channel.IOBachmannAddress || '-'}`
              : '-'
            return <span className="pt-io-relation">{relation}</span>
          },
        },
        source,
      ]
    case 'calcOutput':
      return [
        dataType,
        {
          key: 'io-value', zh: '底层 I/O 与初值', en: 'I/O & Initial',
          render: (channel) => (
            <span className="pt-io-relation">
              {[channel.IODataType, channel.IOInitialValue || channel.InitialValue].filter(Boolean).join(' · ')}
            </span>
          ),
        },
        { key: 'address', zh: '硬件地址', en: 'Hardware Address', render: (channel) => <span>{channel.IOBachmannAddress || '-'}</span> },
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
          render: (channel) => (
            <span className={`lvl-badge lvl-${(channel.AlarmLevel || '').toLowerCase()}`} title={responseZh(channel.AlarmLevel)}>
              {channel.AlarmLevel || '-'}<i>{channel.AlarmLevel ? responseZh(channel.AlarmLevel).replace(/ \(.+\)$/, '') : ''}</i>
            </span>
          ),
        },
        {
          key: 'reset', zh: '复位方式', en: 'Reset',
          render: (channel) => (
            <span className={`reset-badge reset-${(channel.AlarmReset || '').toLowerCase()}`}>
              {channel.AlarmReset || '-'}<i>{ALARM_RESET_ZH[channel.AlarmReset] || ''}</i>
            </span>
          ),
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

function detailRows(channel: Channel, doc: SymbolsDoc): DetailRow[] {
  const rows: DetailRow[] = []
  const push = (key: string, label: string, value: ReactNode, meaning: ReactNode, en?: string) =>
    rows.push({ key, label, en, value, meaning })
  push('DataType', '数据类型', <span className="pt-type">{channel.DataType || '-'}</span>, `当前变量按 ${channel.DataType || '未指定'} 类型存储和参与运算`, 'Data Type')
  push(
    'InitialValue',
    channel.Name?.startsWith('P_') ? '默认定值' : '初始值',
    <EngineeringValue value={channel.InitialValue} channel={channel} />,
    channel.Name?.startsWith('P_')
      ? `程序表默认将 ${channel.Name} 设为 ${channel.InitialValue || '-'}；现场定值可在权限允许时修改`
      : `控制器启动或按复位条件重置时，将 ${channel.Name} 初始化为 ${channel.InitialValue || '-'}`,
    'Initial Value',
  )
  if (channel.Min || channel.Max) {
    push(
      'Range',
      '允许范围',
      <><EngineeringValue value={channel.Min || '?'} channel={channel} /> ~ <EngineeringValue value={channel.Max || '?'} channel={channel} /></>,
      `将 ${channel.Name} 的允许取值限制在 ${channel.Min || '?'} 到 ${channel.Max || '?'} 之间`,
      'Min / Max',
    )
  }
  if (channel.DisplayUnits) push('DisplayUnits', '显示单位', displayEngineeringUnit(channel.DisplayUnits), `HMI 将 ${channel.Name} 换算并显示为 ${displayEngineeringUnit(channel.DisplayUnits)}`, 'Display Units')
  if (channel.BachmannAddress || channel.IOBachmannAddress) {
    push(
      'Address',
      '巴赫曼地址',
      channel.BachmannAddress || channel.IOBachmannAddress,
      channel.BachmannAddress
        ? `${channel.Name} 直接读取或写入巴赫曼硬件通道 ${channel.BachmannAddress}`
        : `${channel.Name} 由底层 I/O 通道 ${channel.IOBachmannAddress} 提供或输出`,
      'Bachmann Address',
    )
  }
  if (channel.IODataType) push('IODataType', '底层 I/O 类型', channel.IODataType, `底层硬件值先按 ${channel.IODataType} 类型读写，再参与当前变量的换算`, 'IO Data Type')
  if (channel.IOInitialValue) push('IOInitialValue', '底层 I/O 初始值', channel.IOInitialValue, `底层 I/O 初始化时先写入或采用 ${channel.IOInitialValue}`, 'IO Initial Value')

  const expressions: Array<['Expression' | 'CalibrationExpression' | 'OCalibrationExpression' | 'AlarmCondition', string, string | undefined]> = [
    ['Expression', '变量表达式', channel.Expression],
    ['CalibrationExpression', '换算表达式', channel.CalibrationExpression],
    ['OCalibrationExpression', '输出表达式', channel.OCalibrationExpression],
    ['AlarmCondition', '报警条件', channel.AlarmCondition],
  ]
  for (const [key, label, code] of expressions) {
    if (!code) continue
    push(key, label, expressionValue(code, doc), describeExpressionEffect(key, code, channel, doc), key)
  }

  if (channel.FilterType) {
    push(
      'FilterType',
      '滤波类型',
      <FilterSummary channel={channel} doc={doc} />,
      describeFilter(channel.FilterType),
      'Filter Type',
    )
  }
  if (channel.TimeParameter) {
    push(
      'TimeParameter',
      '时间参数',
      expressionValue(channel.TimeParameter, doc),
      `将 ${channel.TimeParameter} 作为 ${channel.FilterType || '滤波器'} 的时间窗口或保持时间`,
      'Time Parameter',
    )
  }
  if (channel.StateFilter) push('StateFilter', '状态过滤器', channel.StateFilter, '限定报警或逻辑仅在指定状态集合内生效', 'State Filter')
  if (channel.SettlingTime) push('SettlingTime', '稳定时间', `${channel.SettlingTime} s`, '报警条件需要连续成立的时间，防止瞬时抖动触发', 'Settling Time')
  if (channel.AlarmLevel) push('AlarmLevel', '报警等级', responseZh(channel.AlarmLevel), '报警生效后控制器执行的响应等级', 'Alarm Level')
  if (channel.AlarmReset) push('AlarmReset', '报警复位', `${ALARM_RESET_ZH[channel.AlarmReset] || channel.AlarmReset} (${channel.AlarmReset})`, '报警消除后采用自动复位或等待人工复位', 'Alarm Reset')
  if (channel.AlarmCategory) push('AlarmCategory', '报警分类', <AlarmCategoryBadge category={channel.AlarmCategory} />, ALARM_CATEGORY_ZH[channel.AlarmCategory]?.note || 'Symbols 中定义的报警类别', 'Alarm Category')
  if (channel.ResetCondition) push('ResetCondition', '通道复位条件', `${RESET_CONDITION_ZH[channel.ResetCondition] || channel.ResetCondition} (${channel.ResetCondition})`, '决定控制器重启时是否恢复该变量的初始值', 'Reset Condition')
  if (channel.CalibrationCategory) push('CalibrationCategory', '换算分类', channel.CalibrationCategory, '程序表对标定和换算逻辑的分组标识', 'Calibration Category')
  if (channel.Subsystem) push('Subsystem', '所属子系统', channel.Subsystem, '该变量在程序逻辑中所属的功能子系统', 'Subsystem')
  if (channel.SCADAType) push('SCADAType', 'SCADA 类型', channel.SCADAType, '变量发布到 SCADA 时采用的数据或权限类型', 'SCADA Type')
  if (channel.HMIGroup) push('HMIGroup', 'HMI 分组', channel.HMIGroup, '变量在本地人机界面中的功能分组', 'HMI Group')
  if (channel.DisplayLocationen_GB || channel.DisplayLocation) push('DisplayLocation', '显示位置', channel.DisplayLocationen_GB || channel.DisplayLocation, '变量在 HMI 或参数界面中的菜单位置', 'Display Location')
  if (channel.DisplayViewLevel) push('DisplayViewLevel', '查看权限', channel.DisplayViewLevel, '查看该参数所需的权限等级', 'View Level')
  if (channel.DisplayChangeLevel) push('DisplayChangeLevel', '修改权限', channel.DisplayChangeLevel, '修改该参数所需的权限等级', 'Change Level')
  if (channel.LoggingConfig) push('LoggingConfig', '记录配置', channel.LoggingConfig, '控制器或数据记录系统对该变量的采集配置', 'Logging')
  if (channel.IsAutogenerated) push('IsAutogenerated', '自动生成', channel.IsAutogenerated, '该通道是否由程序表工具根据其他配置自动生成', 'Autogenerated')
  if (channel.SourceSheet || channel.SourceRow) push('Source', '源表 / 源行', `${channel.SourceSheet || '-'} / 第 ${channel.SourceRow || '-'} 行`, '回到原始程序表定位该通道定义的位置', 'Source')
  return rows
}

function ParamsBrowser({ doc, group }: { doc: SymbolsDoc; group: ChannelGroup }) {
  const [filter, setFilter] = useState('')
  const channels = useMemo(() => channelsInGroup(doc, group), [doc, group])
  const meta = CHANNEL_GROUPS.find((item) => item.key === group)!
  const columns = useMemo(() => tableColumns(group, doc), [group, doc])
  const visible = useMemo(() => {
    const query = filter.trim().toLowerCase()
    if (!query) return channels
    return channels.filter((channel) => {
      const zh = channelZh(channel)
      return (
        (channel.Name || '').toLowerCase().includes(query) ||
        (channel.DisplayNameen_GB || '').toLowerCase().includes(query) ||
        (channel.Descriptionen_GB || '').toLowerCase().includes(query) ||
        zh.includes(filter.trim()) ||
        (channel.DataType || '').toLowerCase() === query
      )
    })
  }, [channels, filter])

  return (
    <div className="param-browser">
      <div className="param-toolbar">
        <div className="param-filter">
          <IconSearch size={15} />
          <input
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder={`在 ${channels.length} 个${meta.zh}中筛选…`}
            aria-label={`筛选${meta.zh}`}
          />
        </div>
        <span className="param-count">{visible.length} / {channels.length} 个</span>
      </div>
      <div className="param-table-wrap">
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
                <tr key={name} onClick={() => goto('params', ...channelRouteSegments(name))}>
                  <td>
                    <div className="pt-display">{channel.DisplayNameen_GB || channel.Descriptionen_GB || '-'}</div>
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

function ChannelDetail({ doc, name, channel }: { doc: SymbolsDoc; name: string; channel: Channel }) {
  const group = channelGroup(name)
  const meta = CHANNEL_GROUPS.find((item) => item.key === group)!
  const description = channelDescription(channel)
  const rows = useMemo(() => detailRows(channel, doc), [channel, doc])
  const alarmTrace = useMemo(() => (group === 'alarm' ? buildTrace(doc, name) : null), [doc, group, name])
  const impact = useMemo(() => (group === 'input' ? buildAlarmImpact(doc, name) : null), [doc, group, name])

  return (
    <div className="param-detail-wrap">
      <div className="param-detail-head">
        <button className="param-back" onClick={() => goto('params', channelGroupPrefix(group))} aria-label={`返回${meta.zh}列表`}>
          ←
        </button>
        <span className={`tt-kind k-${group === 'input' || group === 'output' ? 'raw' : group === 'calcInput' || group === 'calcOutput' ? 'calc' : group}`}>
          {meta.zh}
        </span>
        <div className="param-title">
          <h2>{name}</h2>
          {channelZh(channel) && <span>{channelZh(channel)}</span>}
        </div>
      </div>

      {(description.zh || description.en) && (
        <section className="param-description">
          <h3>描述 <span>Description</span></h3>
          {description.zh && <p className="zh">{description.zh}</p>}
          {description.en && <p>{description.en}</p>}
        </section>
      )}

      <div className="param-property-wrap">
        <table className="param-property-table">
          <thead><tr><th>属性</th><th>值</th><th>值的含义</th></tr></thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key}>
                <th><span>{row.label}</span>{row.en && <small>{row.en}</small>}</th>
                <td>{row.value}</td>
                <td className="meaning">{row.meaning}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {alarmTrace && (
        <section className="param-relation-section">
          <h3>信号溯源 <span>Signal Trace</span></h3>
          <TraceTree root={alarmTrace} doc={doc} />
        </section>
      )}
      {impact && (
        <section className="param-relation-section impact-section">
          <h3>报警影响路径 <span>Alarm Impact Paths</span></h3>
          <p className="relation-note">仅展示从该原始输入出发、最终能够到达报警的因果路径；其他与报警条件并列但不由该输入产生的变量不会混入树中。</p>
          <ImpactTree root={impact} doc={doc} />
        </section>
      )}
    </div>
  )
}

export function ParamsPage({ doc, params }: Props) {
  const first = params[0]
  const prefixGroup = first ? channelPrefixGroup(first) : undefined
  const group = prefixGroup || null
  const routeName = prefixGroup && params[1]
    ? doc.channelIndex.has(params[1])
      ? params[1]
      : `${channelGroupPrefix(prefixGroup)}_${params[1].replace(new RegExp(`^${channelGroupPrefix(prefixGroup)}_`, 'i'), '')}`
    : undefined
  const channelName = routeName || (!group && first ? first : undefined)
  const channel = channelName ? doc.channelIndex.get(channelName) : undefined
  const showingDetail = Boolean(channel)

  const menuItems = useMemo(
    () => CHANNEL_GROUPS.map((meta) => ({
      key: meta.key,
      zh: meta.zh,
      en: meta.en,
      desc: meta.note,
      meta: `${channelsInGroup(doc, meta.key).length} 个 · ${meta.prefixes}`,
    })).filter((item) => !item.meta.startsWith('0 个')),
    [doc],
  )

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
          selected={group}
          onSelect={(key) => goto('params', channelGroupPrefix(key as ChannelGroup))}
        />
      )}

      {group && !showingDetail && <ParamsBrowser doc={doc} group={group} />}
      {channelName && channel && <ChannelDetail doc={doc} name={channelName} channel={channel} />}
      {first && !channel && (!group || params[1]) && (
        <div className="center-note">当前文件中未找到变量 “{channelName || params.join('/')}”。</div>
      )}
    </div>
  )
}
