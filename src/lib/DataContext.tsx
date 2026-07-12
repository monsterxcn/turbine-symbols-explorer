import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type { DataSource, ParseFailure, SymbolsDoc } from '../types'
import { parseSymbolsXml } from './parser'

interface ManifestFile {
  id: string
  label: string
  fileName: string
  url: string
}

interface DataContextValue {
  sources: DataSource[]
  activeId: string | null
  doc: SymbolsDoc | null
  loading: boolean
  /** 加载/切换数据源过程中的致命错误 */
  loadError: ParseFailure | null
  /** 最近一次上传失败的信息（用于弹窗提示） */
  uploadError: ParseFailure | null
  dismissUploadError: () => void
  selectSource: (id: string) => void
  uploadFile: (file: File) => Promise<boolean>
}

const DataContext = createContext<DataContextValue | null>(null)

const STORAGE_KEY = 'symbols-explorer.activeSource'

export function DataProvider({ children }: { children: ReactNode }) {
  const [sources, setSources] = useState<DataSource[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<ParseFailure | null>(null)
  const [uploadError, setUploadError] = useState<ParseFailure | null>(null)
  // 已解析文档缓存：切换数据源不重复解析
  const docCache = useRef(new Map<string, SymbolsDoc>())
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

  // 切换激活数据源时加载并解析
  useEffect(() => {
    if (!activeId) return
    const source = sources.find((s) => s.id === activeId)
    if (!source) return
    const cached = docCache.current.get(activeId)
    if (cached) {
      setDoc(cached)
      setLoadError(null)
      setLoading(false)
      return
    }
    if (source.kind === 'upload' && source.doc) {
      docCache.current.set(source.id, source.doc)
      setDoc(source.doc)
      setLoadError(null)
      setLoading(false)
      return
    }
    let cancelled = false
    setLoading(true)
    ;(async () => {
      try {
        const res = await fetch(source.url!)
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const textContent = await res.text()
        if (cancelled) return
        const result = parseSymbolsXml(textContent, source.fileName)
        if (result.ok) {
          docCache.current.set(source.id, result.doc)
          setDoc(result.doc)
          setLoadError(null)
        } else {
          setDoc(null)
          setLoadError(result.error)
        }
      } catch (e) {
        if (!cancelled) {
          setDoc(null)
          setLoadError({
            title: `无法加载内置文件 ${source.fileName}`,
            detail: String(e),
            suggestions: ['检查网络连接后重试', '或改用"上传文件"加载本地 symbols.xml'],
          })
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [activeId, sources])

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
    }),
    [sources, activeId, doc, loading, loadError, uploadError, dismissUploadError, selectSource, uploadFile],
  )

  return <DataContext.Provider value={value}>{children}</DataContext.Provider>
}

export function useData(): DataContextValue {
  const ctx = useContext(DataContext)
  if (!ctx) throw new Error('useData must be used within DataProvider')
  return ctx
}
