import { createContext, useContext } from 'react'
import type { KnowledgeIndex } from './knowledge'

export interface KnowledgeContextValue {
  index: KnowledgeIndex | null
  loading: boolean
  error: string
  load: (manifest: File, chunks: File[]) => Promise<void>
  clear: () => void
}

export const KnowledgeContext = createContext<KnowledgeContextValue | null>(null)

export function useKnowledge(): KnowledgeContextValue {
  const value = useContext(KnowledgeContext)
  if (!value) throw new Error('useKnowledge must be used within KnowledgeProvider')
  return value
}
