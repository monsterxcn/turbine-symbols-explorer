import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { parseKnowledgePackageFiles, type KnowledgeIndex } from './knowledge'
import { KnowledgeContext } from './KnowledgeContextStore'

export function KnowledgeProvider({ children }: { children: ReactNode }) {
  const [index, setIndex] = useState<KnowledgeIndex | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const load = useCallback(async (manifestFile: File, chunkFiles: File[]) => {
    setLoading(true)
    setError('')
    try {
      setIndex(await parseKnowledgePackageFiles(manifestFile, chunkFiles))
    } catch (reason) {
      setIndex(null)
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setLoading(false)
    }
  }, [])
  const clear = useCallback(() => { setIndex(null); setError('') }, [])
  const value = useMemo(() => ({ index, loading, error, load, clear }), [clear, error, index, load, loading])
  return <KnowledgeContext.Provider value={value}>{children}</KnowledgeContext.Provider>
}
