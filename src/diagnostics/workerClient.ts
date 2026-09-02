import type { ObserverFaultRecord } from './observer'
import type { ObserverProfileId } from './observerProfileCatalog'
import type { DiagnosticSource } from './types'
import type {
  DiagnosticWorkerFile,
  DiagnosticWorkerProgress,
  DiagnosticWorkerRequest,
  DiagnosticWorkerResponse,
  BachmannWorkerResult,
  HistoryWorkerResult,
  ScadaWorkerResult,
  DiagnosticFileIssue,
} from './workerProtocol'

export type DiagnosticProgress = Omit<DiagnosticWorkerProgress, 'type' | 'taskId'>

interface ObserverWorkerResult {
  records: ObserverFaultRecord[]
  parsedPaths: string[]
  errors: DiagnosticFileIssue[]
}

function aborted(): DOMException {
  return new DOMException('后台任务已取消。', 'AbortError')
}

function runWorker<T>(
  request: DiagnosticWorkerRequest,
  resultType: DiagnosticWorkerResponse['type'],
  result: (message: DiagnosticWorkerResponse) => T,
  onProgress?: (progress: DiagnosticProgress) => void,
  signal?: AbortSignal,
): Promise<T> {
  if (signal?.aborted) return Promise.reject(aborted())
  const worker = new Worker(new URL('./diagnostics.worker.ts', import.meta.url), { type: 'module' })
  return new Promise<T>((resolve, reject) => {
    const cleanup = () => {
      worker.terminate()
      signal?.removeEventListener('abort', cancel)
    }
    const cancel = () => {
      cleanup()
      reject(aborted())
    }
    worker.addEventListener('message', (event: MessageEvent<DiagnosticWorkerResponse>) => {
      const message = event.data
      if (message.taskId !== request.taskId) return
      if (message.type === 'progress') {
        onProgress?.({
          stage: message.stage,
          completed: message.completed,
          total: message.total,
          fileName: message.fileName,
        })
        return
      }
      if (message.type === 'failure') {
        cleanup()
        reject(new Error(message.message))
        return
      }
      if (message.type === resultType) {
        cleanup()
        resolve(result(message))
      }
    })
    worker.addEventListener('error', (event) => {
      cleanup()
      reject(new Error(event.message || '后台解析线程意外停止。'))
    })
    signal?.addEventListener('abort', cancel, { once: true })
    worker.postMessage(request)
  })
}

function taskId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`
}

export function inspectDiagnosticFiles(
  files: DiagnosticWorkerFile[],
  onProgress?: (progress: DiagnosticProgress) => void,
  signal?: AbortSignal,
): Promise<DiagnosticSource[]> {
  const id = taskId('inspect')
  return runWorker(
    { type: 'inspect', taskId: id, files },
    'inspect-result',
    (message) => message.type === 'inspect-result' ? message.sources : [],
    onProgress,
    signal,
  )
}

export function parseObserverInWorker(
  files: DiagnosticWorkerFile[],
  profileId?: ObserverProfileId,
  onProgress?: (progress: DiagnosticProgress) => void,
  signal?: AbortSignal,
): Promise<ObserverWorkerResult> {
  const id = taskId('observer')
  return runWorker(
    { type: 'parse-observer', taskId: id, profileId, files },
    'observer-result',
    (message) => message.type === 'observer-result'
      ? { records: message.records, parsedPaths: message.parsedPaths, errors: message.errors }
      : { records: [], parsedPaths: [], errors: [] },
    onProgress,
    signal,
  )
}

export function parseBachmannInWorker(
  files: DiagnosticWorkerFile[],
  onProgress?: (progress: DiagnosticProgress) => void,
  signal?: AbortSignal,
): Promise<BachmannWorkerResult> {
  const id = taskId('bachmann')
  return runWorker(
    { type: 'parse-bachmann', taskId: id, files },
    'bachmann-result',
    (message) => message.type === 'bachmann-result'
      ? {
          alarms: message.alarms,
          states: message.states,
          pitch: message.pitch,
          trip: message.trip,
          stats: message.stats,
          parsedPaths: message.parsedPaths,
          symbolsPathByLogPath: message.symbolsPathByLogPath,
          errors: message.errors,
        }
      : { alarms: [], states: [], pitch: [], trip: [], stats: [], parsedPaths: [], symbolsPathByLogPath: {}, errors: [] },
    onProgress,
    signal,
  )
}

export function parseScadaInWorker(
  files: DiagnosticWorkerFile[],
  onProgress?: (progress: DiagnosticProgress) => void,
  signal?: AbortSignal,
): Promise<ScadaWorkerResult> {
  const id = taskId('scada')
  return runWorker(
    { type: 'parse-scada', taskId: id, files },
    'scada-result',
    (message) => message.type === 'scada-result'
      ? { files: message.files, errors: message.errors }
      : { files: [], errors: [] },
    onProgress,
    signal,
  )
}

export function parseHistoryInWorker(
  files: DiagnosticWorkerFile[],
  onProgress?: (progress: DiagnosticProgress) => void,
  signal?: AbortSignal,
): Promise<HistoryWorkerResult> {
  const id = taskId('history')
  return runWorker(
    { type: 'parse-history', taskId: id, files },
    'history-result',
    (message) => message.type === 'history-result'
      ? { files: message.files, errors: message.errors, qliFiles: message.qliFiles, qliErrors: message.qliErrors }
      : { files: [], errors: [], qliFiles: [], qliErrors: [] },
    onProgress,
    signal,
  )
}
