import { goto } from '../lib/router'
import { DockingMenu } from '../components/DockingMenu'
import { TOOLS } from './tools/registry'
import { FaultRecordingTool } from './tools/fault-recording/FaultRecordingTool'
import { VersionDiffTool } from './tools/version-diff/VersionDiffTool'

interface Props {
  /** 路由参数：[工具 key?, …工具自身的子路由] */
  params: string[]
}

/**
 * 检修工具页。路由：#/tools/<tool>/…
 * 与其他页面一致：未选择时展示二级菜单卡片，选择后吸附到导航栏下方。
 * 工具只在本机浏览器中处理数据；除版本对比外不依赖当前 symbols 数据源。
 */
export function ToolsPage({ params }: Props) {
  const tool = TOOLS.find((item) => item.key === params[0]) ?? null

  return (
    <div className="page page-tools">
      {!tool && (
        <>
          <div className="page-head">
            <h1 className="ph-zh">检修工具</h1>
            <span className="ph-en">Maintenance Tools</span>
          </div>
          <div className="select-hint">
            现场检修辅助工具，请选择要使用的工具
            <span className="sh-en">Field maintenance helpers — pick a tool</span>
          </div>
        </>
      )}

      <DockingMenu
        items={TOOLS.map((item) => ({ key: item.key, zh: item.zh, en: item.en, desc: item.desc, meta: item.meta }))}
        selected={tool?.key ?? null}
        onSelect={(key) => goto('tools', key)}
      />

      {tool?.key === 'fault-recording' && <FaultRecordingTool params={params.slice(1)} />}
      {tool?.key === 'version-diff' && <VersionDiffTool params={params.slice(1)} />}
    </div>
  )
}
