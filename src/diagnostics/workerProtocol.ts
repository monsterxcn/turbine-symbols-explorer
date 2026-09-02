import type { ObserverFaultRecord } from './observer'
import type { ObserverProfileId } from './observerProfileCatalog'
import type {
  BachmannAlarmFile,
  BachmannNumericFile,
  BachmannStateFile,
} from './bachmann'
import type { DiagnosticSource, DiagnosticSourceKind } from './types'
import type { ScadaBeforeFaultFile } from './scada'
import type { FastFoolsHistoryFile, FastFoolsQliFile } from './history'

export interface DiagnosticWorkerFile {
  file: File
  relativePath: string
  kind?: DiagnosticSourceKind
}

export interface DiagnosticWorkerProgress {
  type: 'progress'
  taskId: string
  stage: 'recognize' | 'hash' | 'definition' | 'fault' | 'bachmann-log' | 'scada-csv' | 'history-csv' | 'history-qli'
  completed: number
  total: number
  fileName: string
}

export interface DiagnosticFileIssue {
  /** 与导入时的 webkitRelativePath/relativePath 完全一致；全局线程错误可省略。 */
  relativePath?: string
  message: string
}

export type DiagnosticWorkerRequest =
  | { type: 'inspect'; taskId: string; files: DiagnosticWorkerFile[] }
  | { type: 'parse-observer'; taskId: string; profileId?: ObserverProfileId; files: DiagnosticWorkerFile[] }
  | { type: 'parse-bachmann'; taskId: string; files: DiagnosticWorkerFile[] }
  | { type: 'parse-scada'; taskId: string; files: DiagnosticWorkerFile[] }
  | { type: 'parse-history'; taskId: string; files: DiagnosticWorkerFile[] }

export interface BachmannWorkerResult {
  alarms: BachmannAlarmFile[]
  states: BachmannStateFile[]
  pitch: BachmannNumericFile[]
  trip: BachmannNumericFile[]
  stats: BachmannNumericFile[]
  parsedPaths: string[]
  /** 每份成功解析日志实际采用的 symbols.xml，而非文件名推测。 */
  symbolsPathByLogPath: Record<string, string>
  errors: DiagnosticFileIssue[]
}

export interface ScadaWorkerResult {
  files: ScadaBeforeFaultFile[]
  errors: DiagnosticFileIssue[]
}

export interface HistoryWorkerResult {
  files: FastFoolsHistoryFile[]
  errors: DiagnosticFileIssue[]
  qliFiles: FastFoolsQliFile[]
  qliErrors: DiagnosticFileIssue[]
}

export type DiagnosticWorkerResponse =
  | DiagnosticWorkerProgress
  | { type: 'inspect-result'; taskId: string; sources: DiagnosticSource[] }
  | { type: 'observer-result'; taskId: string; records: ObserverFaultRecord[]; parsedPaths: string[]; errors: DiagnosticFileIssue[] }
  | ({ type: 'bachmann-result'; taskId: string } & BachmannWorkerResult)
  | ({ type: 'scada-result'; taskId: string } & ScadaWorkerResult)
  | ({ type: 'history-result'; taskId: string } & HistoryWorkerResult)
  | { type: 'failure'; taskId: string; message: string }
