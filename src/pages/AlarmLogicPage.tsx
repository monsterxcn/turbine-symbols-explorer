import { useMemo, useState } from 'react'
import type { SymbolsDoc } from '../types'
import { collectAlarms, type AlarmInfo } from '../lib/alarms'
import { ALARM_CATEGORY_ZH, ALARM_RESET_ZH, responseZh } from '../lib/zh'
import { goto, replaceRoute } from '../lib/router'
import { DockingMenu } from '../components/DockingMenu'
import { AlarmSidebar } from '../components/AlarmSidebar'
import { IconSearch } from '../components/icons'
import { normalizeSearchText } from '../lib/translations'
import { useDescriptionTranslations } from '../lib/useDescriptionTranslations'
import { DescriptionTranslationStatus } from '../components/DescriptionTranslationStatus'
import { useSettings } from '../lib/settings'
import { ChannelDetail } from './ParamsPage'

interface Props {
  doc: SymbolsDoc
  /** 路由参数：[category?, alarmName?] */
  params: string[]
}

/**
 * 报警逻辑页。路由即状态：#/alarms/<category>/<alarmName>
 * 进入时展示报警分类（AlarmCategory）卡片；点击后吸顶，
 * 下方为该分类的报警表格，点击行在侧边栏展示详情与溯源链。
 */
export function AlarmLogicPage({ doc, params }: Props) {
  const settings = useSettings()
  const translations = useDescriptionTranslations()
  const groups = useMemo(() => {
    void translations.revision
    return collectAlarms(doc)
  }, [doc, translations.revision])
  const category = params[0] && groups.some((g) => g.category === params[0]) ? params[0] : null
  const group = groups.find((g) => g.category === category)
  const selected: AlarmInfo | null =
    (params[1] && group?.alarms.find((alarm) => alarm.name === params[1])) || null
  const [filter, setFilter] = useState('')
  const hasScada = useMemo(() => group?.alarms.some((a) => a.scadaCode) ?? false, [group])

  const menuItems = useMemo(
    () =>
      groups.map((g) => ({
        key: g.category,
        zh: ALARM_CATEGORY_ZH[g.category]?.zh ?? g.category,
        en: g.category,
        desc: ALARM_CATEGORY_ZH[g.category]?.note,
        meta: `${g.alarms.length} 条报警`,
      })),
    [groups],
  )

  const visibleAlarms = useMemo(() => {
    if (!group) return []
    const q = normalizeSearchText(filter)
    if (!q) return group.alarms
    return group.alarms.filter(
      (alarm) => normalizeSearchText([
        alarm.name,
        alarm.displayNameEn,
        alarm.zh,
        alarm.aliases.join(' '),
        alarm.scadaCode ?? '',
        alarm.level,
      ].join(' ')).includes(q),
    )
  }, [group, filter])

  if (groups.length === 0) {
    return (
      <div className="page">
        <div className="page-head">
          <h1 className="ph-zh">报警逻辑</h1>
          <span className="ph-en">Alarm Logic</span>
        </div>
        <div className="center-note">当前文件未解析到任何报警通道（A_xx）。</div>
      </div>
    )
  }

  if (category && selected && settings.alarmDetail === 'page') {
    return (
      <div className="page page-params alarm-detail-page">
        <ChannelDetail
          doc={doc}
          name={selected.name}
          channel={selected.channel}
          onBack={() => replaceRoute('alarms', category)}
          backLabel={`返回${ALARM_CATEGORY_ZH[category]?.zh ?? category}报警列表`}
          traceLayout={settings.traceLayout}
        />
      </div>
    )
  }

  return (
    <div className="page page-states">
      {!category && (
        <>
          <div className="page-head">
            <h1 className="ph-zh">报警逻辑</h1>
            <span className="ph-en">Alarm Logic</span>
            <span className="ph-extra">{doc.meta.version}</span>
          </div>
          <div className="select-hint">
            报警按 AlarmCategory 分为四类，请选择要浏览的分类
            <span className="sh-en">Alarms are grouped by AlarmCategory — pick one</span>
          </div>
        </>
      )}

      <DescriptionTranslationStatus snapshot={translations} />

      <DockingMenu
        items={menuItems}
        selected={category}
        onSelect={(c) => goto('alarms', c)}
      />

      {category && group && (
        <div className="alarm-area">
          <div className="alarm-toolbar">
            <div className="alarm-filter">
              <IconSearch size={15} />
              <input
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder={`在 ${group.alarms.length} 条报警中筛选…`}
                aria-label="筛选报警"
              />
            </div>
            <span className="alarm-count">
              {visibleAlarms.length} / {group.alarms.length} 条
            </span>
          </div>

          <div className="alarm-table-wrap">
            <table className="alarm-table">
              <thead>
                <tr>
                  <th>
                    报警 <span className="en">Alarm</span>
                  </th>
                  <th className="col-zh">中文名</th>
                  {hasScada && (
                    <th>
                      SCADA 码 <span className="en">Code</span>
                    </th>
                  )}
                  <th>
                    等级 <span className="en">Level</span>
                  </th>
                  <th>
                    复位 <span className="en">Reset</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {visibleAlarms.map((alarm) => (
                  <tr
                    key={alarm.name}
                    className={selected?.name === alarm.name ? 'active' : ''}
                    onClick={() =>
                      replaceRoute(
                        'alarms',
                        category,
                        selected?.name === alarm.name ? undefined : alarm.name,
                      )
                    }
                  >
                    <td>
                      <div className="at-display">{alarm.displayNameEn}</div>
                      <div className="at-name">{alarm.name}</div>
                    </td>
                    <td className="col-zh">
                      {alarm.zh || <span className="at-nozh">—</span>}
                      {alarm.isAutogenerated && <span className="at-auto">Auto</span>}
                    </td>
                    {hasScada && (
                      <td className="at-code">{alarm.scadaCode || <span className="at-nozh">—</span>}</td>
                    )}
                    <td>
                      <span className={`lvl-badge lvl-${alarm.level.toLowerCase()}`} title={responseZh(alarm.level)}>
                        {alarm.level}
                        <i>{responseZh(alarm.level).replace(/ \(.+\)$/, '')}</i>
                      </span>
                    </td>
                    <td>
                      <span className={`reset-badge reset-${alarm.reset.toLowerCase()}`}>
                        {alarm.reset}
                        <i>{ALARM_RESET_ZH[alarm.reset] ?? ''}</i>
                      </span>
                    </td>
                  </tr>
                ))}
                {visibleAlarms.length === 0 && (
                  <tr>
                    <td colSpan={hasScada ? 5 : 4} className="at-empty">
                      没有匹配 “{filter}” 的报警
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {settings.alarmDetail === 'sidebar' && (
            <AlarmSidebar
              doc={doc}
              alarm={selected}
              onClose={() => replaceRoute('alarms', category)}
            />
          )}
        </div>
      )}
    </div>
  )
}
