import dictionaryUrl from '../data/descriptionTranslations.json?url'

export type DescriptionTranslationStatus = 'idle' | 'loading' | 'ready' | 'failed'

export interface DescriptionTranslationSnapshot {
  status: DescriptionTranslationStatus
  /** 仅在译典内容改变后递增，用于重建依赖译文的缓存。 */
  revision: number
  error?: string
}

let translations: Readonly<Record<string, string>> = {}
let loadPromise: Promise<void> | undefined
let revision = 0
let snapshot: DescriptionTranslationSnapshot = { status: 'idle', revision }
const listeners = new Set<() => void>()

const isTranslationRecord = (value: unknown): value is Record<string, string> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  return Object.entries(value).every(([key, translation]) => typeof key === 'string' && typeof translation === 'string')
}

const publish = (next: DescriptionTranslationSnapshot) => {
  snapshot = next
  for (const listener of listeners) listener()
}

export function descriptionTranslationSnapshot(): DescriptionTranslationSnapshot {
  return snapshot
}

export function subscribeDescriptionTranslations(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/**
 * 仅在需要中文 Description 时读取本地静态译典。
 * 失败时保留内置少量译文和原文，不把失败伪装成“没有翻译”。
 */
export function preloadDescriptionTranslations(): Promise<void> {
  if (snapshot.status === 'ready' || snapshot.status === 'failed') return Promise.resolve()
  if (loadPromise) return loadPromise

  publish({ status: 'loading', revision })
  loadPromise = fetch(dictionaryUrl)
    .then(async (response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const value: unknown = await response.json()
      if (!isTranslationRecord(value)) throw new Error('译典结构无效')
      translations = value
      revision += 1
      publish({ status: 'ready', revision })
    })
    .catch((reason: unknown) => {
      const detail = reason instanceof Error ? reason.message : String(reason)
      publish({ status: 'failed', revision, error: detail })
    })

  return loadPromise
}

export function findDescriptionTranslation(key: string): string {
  return translations[key] ?? ''
}
