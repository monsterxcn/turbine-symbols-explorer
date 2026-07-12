import type { SymbolsDoc } from '../types'
import { IconBuild } from '../components/icons'

interface Props {
  zh: string
  en: string
  doc: SymbolsDoc | null
  /** 占位说明（该页将来展示的内容） */
  note: string
}

/** 占位页：保留与状态逻辑页相同的页头部位，主展示区留空 */
export function PlaceholderPage({ zh, en, doc, note }: Props) {
  return (
    <div className="page">
      <div className="page-head">
        <h1 className="ph-zh">{zh}</h1>
        <span className="ph-en">{en}</span>
        {doc && <span className="ph-extra">{doc.meta.version}</span>}
      </div>
      <div className="placeholder-body">
        <div className="placeholder-card">
          <div className="pc-icon">
            <IconBuild size={40} />
          </div>
          <p className="pc-zh">页面建设中</p>
          <p className="pc-en">Under Construction</p>
          <p className="pc-note">{note}</p>
        </div>
      </div>
    </div>
  )
}
