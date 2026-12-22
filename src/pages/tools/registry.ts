/**
 * 检修工具二级菜单。新增工具时在此登记，并在 ToolsPage 中渲染对应组件；
 * 路由为 #/tools/<key>/<工具自身的子路由…>。
 */
export interface ToolMeta {
  key: string
  zh: string
  en: string
  /** 选择阶段卡片上的一行说明 */
  desc: string
  meta: string
}

export const TOOLS: ToolMeta[] = [
  {
    key: 'fault-recording',
    zh: '变频器故障录波',
    en: 'Converter Fault Recording',
    desc: '龙源变频器 FLT 故障录波查看，故障代码对照排查手册',
    meta: 'Observer FLT · 4 种型号 · 3 份手册',
  },
  {
    key: 'version-diff',
    zh: '版本对比',
    en: 'Version Diff',
    desc: '比较两个程序表版本的变量、报警与状态转换差异',
    meta: '内置或上传的 symbols 数据源',
  },
]
