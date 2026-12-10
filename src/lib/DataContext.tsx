import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type { DataSource, ParseFailure, ParseResult, SymbolsDoc } from '../types'
import { parseSymbolsXml } from './parser'
import { DataContext } from './DataContextStore'

interface ManifestFile {
  id: string
  label: string
  fileName: string
  url: string
}

const STORAGE_KEY = 'symbols-explorer.activeSource'

export function DataProvider({ children }: { children: ReactNode }) {
  const [sources, setSources] = useState<DataSource[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<ParseFailure | null>(null)
  const [uploadError, setUploadError] = useState<ParseFailure | null>(null)
  // 已解析文档缓存：切换数据源、版本对比都不重复解析
  const docCache = useRef(new Map<string, SymbolsDoc>())
  const inflight = useRef(new Map<string, Promise<ParseResult>>())
  const [doc, setDoc] = useState<SymbolsDoc | null>(null)

  // 初始化：读取清单
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const res = await fetch(`${import.meta.env.BASE_URL}data/manifest.json`)
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const manifest = (await res.json()) as { files: ManifestFile[] }
        if (cancelled) return
        const list: DataSource[] = manifest.files.map((f) => ({
          id: f.id,
          label: f.label,
          fileName: f.fileName,
          kind: 'builtin',
          url: `${import.meta.env.BASE_URL}${f.url}`,
        }))
        setSources(list)
        const saved = localStorage.getItem(STORAGE_KEY)
        const initial = list.find((s) => s.id === saved) ?? list[0]
        if (initial) setActiveId(initial.id)
        else setLoading(false)
      } catch (e) {
        if (cancelled) return
        setLoading(false)
        setLoadError({
          title: '无法读取内置数据清单',
          detail: String(e),
          suggestions: ['检查站点 data/manifest.json 是否可访问', '可改用"上传文件"加载 symbols.xml'],
        })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  /** 读取并解析任一数据源（带缓存，同一数据源并发请求只解析一次）；不改变当前激活的数据源 */
  const loadSourceDoc = useCallback(
    (id: string): Promise<ParseResult> => {
      const cached = docCache.current.get(id)
      if (cached) return Promise.resolve({ ok: true, doc: cached })
      const pending = inflight.current.get(id)
      if (pending) return pending
      const source = sources.find((s) => s.id === id)
      if (!source) {
        return Promise.resolve({ ok: false, error: { title: '数据源不存在', suggestions: ['请重新选择数据源'] } })
      }
      if (source.doc) {
        docCache.current.set(id, source.doc)
        return Promise.resolve({ ok: true, doc: source.doc })
      }
      const task = (async (): Promise<ParseResult> => {
        try {
          const res = await fetch(source.url!)
          if (!res.ok) throw new Error(`HTTP ${res.status}`)
          const result = parseSymbolsXml(await res.text(), source.fileName)
          if (result.ok) docCache.current.set(id, result.doc)
          return result
        } catch (e) {
          return {
            ok: false,
            error: {
              title: `无法加载内置文件 ${source.fileName}`,
              detail: String(e),
              suggestions: ['检查网络连接后重试', '或改用"上传文件"加载本地 symbols.xml'],
            },
          }
        } finally {
          inflight.current.delete(id)
        }
      })()
      inflight.current.set(id, task)
      return task
    },
    [sources],
  )

  // 切换激活数据源时加载并解析
  useEffect(() => {
    if (!activeId || !sources.some((s) => s.id === activeId)) return
    const cached = docCache.current.get(activeId)
    if (cached) {
      setDoc(cached)
      setLoadError(null)
      setLoading(false)
      return
    }
    let cancelled = false
    setLoading(true)
    loadSourceDoc(activeId).then((result) => {
      if (cancelled) return
      if (result.ok) {
        setDoc(result.doc)
        setLoadError(null)
      } else {
        setDoc(null)
        setLoadError(result.error)
      }
      setLoading(false)
    })
    return () => {
      cancelled = true
    }
  }, [activeId, sources, loadSourceDoc])

  const selectSource = useCallback((id: string) => {
    setActiveId(id)
    if (!id.startsWith('upload-')) localStorage.setItem(STORAGE_KEY, id)
  }, [])

  const uploadFile = useCallback(async (file: File): Promise<boolean> => {
    const MAX = 64 * 1024 * 1024
    if (file.size > MAX) {
      setUploadError({
        title: '文件过大',
        detail: `文件大小 ${(file.size / 1048576).toFixed(1)} MB，超过 64 MB 上限。`,
        suggestions: ['symbols.xml 通常在几 MB 左右，请确认选择的文件正确'],
      })
      return false
    }
    let textContent: string
    try {
      textContent = await file.text()
    } catch (e) {
      setUploadError({
        title: '读取文件失败',
        detail: String(e),
        suggestions: ['确认文件未被其他程序占用', '重新选择文件试试'],
      })
      return false
    }
    const result = parseSymbolsXml(textContent, file.name)
    if (!result.ok) {
      setUploadError(result.error)
      return false
    }
    const id = `upload-${Date.now()}`
    const source: DataSource = {
      id,
      label: result.doc.meta.version || file.name,
      fileName: file.name,
      kind: 'upload',
      doc: result.doc,
    }
    docCache.current.set(id, result.doc)
    setSources((prev) => [...prev, source])
    setActiveId(id)
    setUploadError(null)
    return true
  }, [])

  const dismissUploadError = useCallback(() => setUploadError(null), [])

  const value = useMemo(
    () => ({
      sources,
      activeId,
      doc,
      loading,
      loadError,
      uploadError,
      dismissUploadError,
      selectSource,
      uploadFile,
      loadSourceDoc,
    }),
    [sources, activeId, doc, loading, loadError, uploadError, dismissUploadError, selectSource, uploadFile, loadSourceDoc],
  )

  return <DataContext.Provider value={value}>{children}</DataContext.Provider>
}
