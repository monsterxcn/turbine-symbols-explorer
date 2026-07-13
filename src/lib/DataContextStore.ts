import { createContext, useContext } from 'react'
import type { DataSource, ParseFailure, SymbolsDoc } from '../types'

export interface DataContextValue {
  sources: DataSource[]
  activeId: string | null
  doc: SymbolsDoc | null
  loading: boolean
  loadError: ParseFailure | null
  uploadError: ParseFailure | null
  dismissUploadError: () => void
  selectSource: (id: string) => void
  uploadFile: (file: File) => Promise<boolean>
}

export const DataContext = createContext<DataContextValue | null>(null)

export function useData(): DataContextValue {
  const context = useContext(DataContext)
  if (!context) throw new Error('useData must be used within DataProvider')
  return context
}
