import { useMemo, useState, type ReactNode } from 'react'
import { DiagnosticCaseContext, type DiagnosticCaseSnapshot } from './caseContext'

export function DiagnosticCaseProvider({ children }: { children: ReactNode }) {
  const [snapshot, setSnapshot] = useState<DiagnosticCaseSnapshot | null>(null)
  const value = useMemo(() => ({ snapshot, setSnapshot }), [snapshot])
  return <DiagnosticCaseContext.Provider value={value}>{children}</DiagnosticCaseContext.Provider>
}
