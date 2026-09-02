import { useEffect, useSyncExternalStore } from 'react'
import {
  descriptionTranslationSnapshot,
  preloadDescriptionTranslations,
  subscribeDescriptionTranslations,
} from './descriptionTranslations'

/** 在有 symbols 文档时启动本地译典加载，并让依赖译文的页面在完成后刷新。 */
export function useDescriptionTranslations(enabled = true) {
  const snapshot = useSyncExternalStore(
    subscribeDescriptionTranslations,
    descriptionTranslationSnapshot,
    descriptionTranslationSnapshot,
  )

  useEffect(() => {
    if (enabled && snapshot.status === 'idle') void preloadDescriptionTranslations()
  }, [enabled, snapshot.status])

  return snapshot
}
