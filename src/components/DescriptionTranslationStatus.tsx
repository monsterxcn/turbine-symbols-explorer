import type { DescriptionTranslationSnapshot } from '../lib/descriptionTranslations'

/** 延迟译典的可见状态，避免把网络/文件读取失败误认为“没有译文”。 */
export function DescriptionTranslationStatus({ snapshot }: { snapshot: DescriptionTranslationSnapshot }) {
  if (snapshot.status === 'loading') {
    return (
      <div className="translation-status" role="status" aria-live="polite">
        正在读取本地 Description 中文译典；英文原文已保留。
      </div>
    )
  }
  if (snapshot.status === 'failed') {
    return (
      <div className="translation-status warning" role="alert">
        本地 Description 中文译典读取失败；当前仅显示已有核实译文和英文原文。{snapshot.error ? `（${snapshot.error}）` : ''}
      </div>
    )
  }
  return null
}
