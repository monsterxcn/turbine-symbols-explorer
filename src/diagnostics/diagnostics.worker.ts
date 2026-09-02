/// <reference lib="webworker" />

import {
  inspectDiagnosticFile,
  sha256Hex,
} from './fileRecognition'
import {
  ObserverParseError,
  decodeObserverDefinition,
  parseObserverDeviceDefinition,
  parseObserverFault,
  parseObserverFaultHeader,
  selectObserverDefinitions,
  selectObserverDefinitionForChannels,
  type ObserverDefinitionCandidate,
  type ObserverFaultRecord,
} from './observer'
import type {
  DiagnosticWorkerFile,
  DiagnosticWorkerProgress,
  DiagnosticWorkerRequest,
  DiagnosticWorkerResponse,
  DiagnosticFileIssue,
} from './workerProtocol'
import {
  BachmannParseError,
  parseBachmannAlarmFile,
  parseBachmannAlarmSymbols,
  parseBachmannNumericFile,
  parseBachmannNumericSymbols,
  parseBachmannStateFile,
  parseBachmannStateSymbols,
} from './bachmann'
import {
  parseScadaBeforeFault,
  ScadaParseError,
} from './scada'
import {
  HistoryParseError,
  parseFastFoolsQliFile,
  parseFastFoolsHistoryCsv,
} from './history'
import { selectBachmannSymbolsByPath } from './bachmannSymbolsSelection'

const worker = self as DedicatedWorkerGlobalScope

function progress(
  taskId: string,
  stage: DiagnosticWorkerProgress['stage'],
  completed: number,
  total: number,
  fileName: string,
) {
  worker.postMessage({ type: 'progress', taskId, stage, completed, total, fileName } satisfies DiagnosticWorkerResponse)
}

async function inspectFiles(taskId: string, files: DiagnosticWorkerFile[]) {
  const sources = []
  for (let index = 0; index < files.length; index += 1) {
    const { file, relativePath } = files[index]
    progress(taskId, 'recognize', index, files.length, file.name)
    if (file.size > 0) {
      progress(taskId, 'hash', index, files.length, file.name)
    }
    const source = await inspectDiagnosticFile(file, relativePath)
    sources.push(source)
    progress(taskId, 'hash', index + 1, files.length, file.name)
  }
  worker.postMessage({ type: 'inspect-result', taskId, sources } satisfies DiagnosticWorkerResponse)
}

function parsingError(relativePath: string, fileName: string, reason: unknown): DiagnosticFileIssue {
  const detail = reason instanceof ScadaParseError
    ? `${reason.message}${reason.sourceRow == null ? '' : `（第 ${reason.sourceRow} 行）`}`
    : reason instanceof HistoryParseError
      ? `${reason.message}${reason.sourceRow == null ? '' : `（第 ${reason.sourceRow} 行）`}`
    : reason instanceof ObserverParseError || reason instanceof BachmannParseError
      ? `${reason.message}${reason.offset == null ? '' : `（偏移 ${reason.offset}）`}`
    : reason instanceof Error ? reason.message : String(reason)
  return { relativePath, message: `${fileName}：${detail}` }
}

async function parseHistoryFiles(taskId: string, files: DiagnosticWorkerFile[]) {
  const historyFiles = files.filter((entry) => entry.kind === 'history-export' && entry.file.size > 0)
  const qliFiles = files.filter((entry) => entry.kind === 'history-cache' && entry.file.size > 0)
  const result: ReturnType<typeof parseFastFoolsHistoryCsv>[] = []
  const errors: DiagnosticFileIssue[] = []
  for (let index = 0; index < historyFiles.length; index += 1) {
    const item = historyFiles[index]
    progress(taskId, 'history-csv', index, historyFiles.length, item.file.name)
    try {
      result.push(parseFastFoolsHistoryCsv(
        await item.file.arrayBuffer(),
        item.file.name,
        item.relativePath,
      ))
    } catch (reason) {
      errors.push(parsingError(item.relativePath, item.file.name, reason))
    }
    progress(taskId, 'history-csv', index + 1, historyFiles.length, item.file.name)
  }
  const cache: ReturnType<typeof parseFastFoolsQliFile>[] = []
  const qliErrors: DiagnosticFileIssue[] = []
  for (let index = 0; index < qliFiles.length; index += 1) {
    const item = qliFiles[index]
    progress(taskId, 'history-qli', index, qliFiles.length, item.file.name)
    try {
      cache.push(parseFastFoolsQliFile(await item.file.arrayBuffer(), item.file.name, item.relativePath))
    } catch (reason) {
      qliErrors.push(parsingError(item.relativePath, item.file.name, reason))
    }
    progress(taskId, 'history-qli', index + 1, qliFiles.length, item.file.name)
  }
  const transfer = [
    ...result.flatMap((file) => [
      file.sourceRows.buffer,
      ...file.signals.map((signal) => signal.values.buffer),
    ]),
    ...cache.flatMap((file) => file.historySeries.flatMap((series) => [series.sourceRows.buffer, series.values.buffer])),
  ]
  worker.postMessage(
    { type: 'history-result', taskId, files: result, errors, qliFiles: cache, qliErrors } satisfies DiagnosticWorkerResponse,
    { transfer },
  )
}

async function parseScadaFiles(taskId: string, files: DiagnosticWorkerFile[]) {
  const csvFiles = files.filter((entry) => entry.kind === 'scada-before-fault' && entry.file.size > 0)
  const result: ReturnType<typeof parseScadaBeforeFault>[] = []
  const errors: DiagnosticFileIssue[] = []
  for (let index = 0; index < csvFiles.length; index += 1) {
    const item = csvFiles[index]
    progress(taskId, 'scada-csv', index, csvFiles.length, item.file.name)
    try {
      result.push(parseScadaBeforeFault(
        await item.file.arrayBuffer(),
        item.file.name,
        item.relativePath,
      ))
    } catch (reason) {
      errors.push(parsingError(item.relativePath, item.file.name, reason))
    }
    progress(taskId, 'scada-csv', index + 1, csvFiles.length, item.file.name)
  }
  const transfer = result.flatMap((file) => [
    file.trend.sourceRows.buffer,
    ...file.trend.columns.map((column) => column.values.buffer),
  ])
  worker.postMessage(
    { type: 'scada-result', taskId, files: result, errors } satisfies DiagnosticWorkerResponse,
    { transfer },
  )
}

async function parseObserverFiles(taskId: string, files: DiagnosticWorkerFile[]) {
  const definitionCandidates: ObserverDefinitionCandidate[] = []
  const devFiles = files.filter((entry) => entry.kind === 'observer-device-definition')
  const fltFiles = files.filter((entry) => entry.kind === 'observer-fault' && entry.file.size > 0)
  const total = devFiles.length + fltFiles.length
  const errors: DiagnosticFileIssue[] = []
  const parsedPaths = new Set<string>()
  let completed = 0
  for (const item of devFiles) {
    progress(taskId, 'definition', completed, total, item.file.name)
    try {
      const bytes = await item.file.arrayBuffer()
      const definition = parseObserverDeviceDefinition(decodeObserverDefinition(bytes), item.relativePath)
      let contentHash: string | undefined
      try {
        contentHash = await sha256Hex(bytes)
      } catch {
        // The preflight already retains the hash warning. A lone valid .dev remains safe to use.
      }
      definitionCandidates.push({ definition, contentHash })
    } catch (reason) {
      errors.push(parsingError(item.relativePath, item.file.name, reason))
    }
    completed += 1
    progress(taskId, 'definition', completed, total, item.file.name)
  }
  const selectedDefinitions = selectObserverDefinitions(definitionCandidates)
  const definitions = selectedDefinitions.definitions
  for (const candidate of definitionCandidates) {
    if (!selectedDefinitions.ambiguousIds.has(candidate.definition.id)) parsedPaths.add(candidate.definition.fileName)
  }
  const records: ObserverFaultRecord[] = []
  for (const item of fltFiles) {
    progress(taskId, 'fault', completed, total, item.file.name)
    try {
      const bytes = await item.file.arrayBuffer()
      const header = parseObserverFaultHeader(bytes)
      const strictDefinition = definitions.get(header.deviceId)
      const resolution = strictDefinition
        ? { definition: strictDefinition, candidates: [strictDefinition] }
        : selectObserverDefinitionForChannels(definitionCandidates, header.deviceId, header.channelAddresses)
      const record = parseObserverFault(bytes, item.relativePath, resolution.definition)
      if (!resolution.definition && resolution.reason) {
        const alreadyMissing = record.qualities.some((quality) => quality.code === 'definition-missing')
        if (!alreadyMissing) {
          record.qualities.push({ code: 'definition-missing', severity: 'warning', message: resolution.reason })
        } else if (resolution.reason !== `缺少 ${header.deviceId}.dev 设备定义。`) {
          record.qualities.push({ code: 'definition-mismatch', severity: 'warning', message: resolution.reason })
        }
      }
      records.push(record)
      if (resolution.definition) parsedPaths.add(resolution.definition.fileName)
      parsedPaths.add(item.relativePath)
    } catch (reason) {
      errors.push(parsingError(item.relativePath, item.file.name, reason))
    }
    completed += 1
    progress(taskId, 'fault', completed, total, item.file.name)
  }
  const transfer = records.flatMap((record) => record.channels.flatMap((channel) => [
    channel.raw.buffer,
    channel.engineering.buffer,
  ]))
  worker.postMessage(
    { type: 'observer-result', taskId, records, parsedPaths: [...parsedPaths], errors } satisfies DiagnosticWorkerResponse,
    { transfer },
  )
}

async function parseBachmannFiles(taskId: string, files: DiagnosticWorkerFile[]) {
  const symbolFiles = files.filter((entry) => entry.kind === 'bachmann-symbols' && entry.file.size > 0)
  const binaryKinds = new Set(['bachmann-alarm', 'bachmann-state', 'bachmann-pitch', 'bachmann-trip', 'bachmann-stats'])
  const logFiles = files.filter((entry) => entry.kind && binaryKinds.has(entry.kind) && entry.file.size > 0)
  const result = { alarms: [], states: [], pitch: [], trip: [], stats: [], parsedPaths: [], symbolsPathByLogPath: {}, errors: [] } as {
    alarms: ReturnType<typeof parseBachmannAlarmFile>[]
    states: ReturnType<typeof parseBachmannStateFile>[]
    pitch: ReturnType<typeof parseBachmannNumericFile>[]
    trip: ReturnType<typeof parseBachmannNumericFile>[]
    stats: ReturnType<typeof parseBachmannNumericFile>[]
    parsedPaths: string[]
    symbolsPathByLogPath: Record<string, string>
    errors: DiagnosticFileIssue[]
  }
  if (!logFiles.length) {
    for (const item of symbolFiles) {
      try {
        parseBachmannAlarmSymbols(await item.file.text())
        result.parsedPaths.push(item.relativePath)
      } catch (reason) {
        result.errors.push(parsingError(item.relativePath, item.file.name, reason))
      }
    }
    worker.postMessage({ type: 'bachmann-result', taskId, ...result } satisfies DiagnosticWorkerResponse)
    return
  }
  const selections = selectBachmannSymbolsByPath([...symbolFiles, ...logFiles].map((file) => ({
    relativePath: file.relativePath,
    kind: file.kind!,
  })))
  const symbolFileByPath = new Map(symbolFiles.map((file) => [file.relativePath, file]))
  const xmlByPath = new Map<string, Promise<string>>()
  const alarmSymbols = new Map<string, ReturnType<typeof parseBachmannAlarmSymbols>>()
  const stateSymbols = new Map<string, ReturnType<typeof parseBachmannStateSymbols>>()
  const numericSymbols = new Map<string, ReturnType<typeof parseBachmannNumericSymbols>>()
  const invalidSymbolPaths = new Set<string>()
  let completed = 0
  for (const item of logFiles) {
    progress(taskId, 'bachmann-log', completed, logFiles.length, item.file.name)
    try {
      const selection = selections.get(item.relativePath)
      if (!selection?.symbolsPath) throw new BachmannParseError('invalid-symbols', selection?.error || '无法选择匹配的 symbols.xml。')
      const symbolsFile = symbolFileByPath.get(selection.symbolsPath)
      if (!symbolsFile) throw new BachmannParseError('invalid-symbols', `找不到已选择的 symbols.xml：${selection.symbolsPath}`)
      let xmlPromise = xmlByPath.get(selection.symbolsPath)
      if (!xmlPromise) {
        xmlPromise = symbolsFile.file.text()
        xmlByPath.set(selection.symbolsPath, xmlPromise)
      }
      const xml = await xmlPromise
      const bytes = await item.file.arrayBuffer()
      if (item.kind === 'bachmann-alarm') {
        let definition = alarmSymbols.get(selection.symbolsPath)
        if (!definition) {
          definition = parseBachmannAlarmSymbols(xml)
          alarmSymbols.set(selection.symbolsPath, definition)
        }
        result.alarms.push(parseBachmannAlarmFile(bytes, item.relativePath, definition))
      } else if (item.kind === 'bachmann-state') {
        let definition = stateSymbols.get(selection.symbolsPath)
        if (!definition) {
          definition = parseBachmannStateSymbols(xml)
          stateSymbols.set(selection.symbolsPath, definition)
        }
        result.states.push(parseBachmannStateFile(bytes, item.relativePath, definition))
      } else if (item.kind === 'bachmann-pitch' || item.kind === 'bachmann-trip' || item.kind === 'bachmann-stats') {
        const kind = item.kind.slice('bachmann-'.length) as 'pitch' | 'trip' | 'stats'
        const definitionKey = `${selection.symbolsPath}\u0000${kind}`
        let definition = numericSymbols.get(definitionKey)
        if (!definition) {
          definition = parseBachmannNumericSymbols(xml, kind)
          numericSymbols.set(definitionKey, definition)
        }
        result[kind].push(parseBachmannNumericFile(bytes, item.relativePath, definition))
      }
      if (!result.parsedPaths.includes(selection.symbolsPath)) result.parsedPaths.push(selection.symbolsPath)
      result.parsedPaths.push(item.relativePath)
      result.symbolsPathByLogPath[item.relativePath] = selection.symbolsPath
    } catch (reason) {
      result.errors.push(parsingError(item.relativePath, item.file.name, reason))
      if (reason instanceof BachmannParseError && reason.code === 'invalid-symbols') {
        const selection = selections.get(item.relativePath)
        if (selection?.symbolsPath && !invalidSymbolPaths.has(selection.symbolsPath)) {
          invalidSymbolPaths.add(selection.symbolsPath)
          const symbolsName = symbolFileByPath.get(selection.symbolsPath)?.file.name || selection.symbolsPath
          result.errors.push(parsingError(selection.symbolsPath, symbolsName, reason))
        }
      }
    }
    completed += 1
    progress(taskId, 'bachmann-log', completed, logFiles.length, item.file.name)
  }
  const transfer = [...result.pitch, ...result.trip, ...result.stats]
    .flatMap((file) => file.records.map((record) => record.values.buffer))
  worker.postMessage(
    { type: 'bachmann-result', taskId, ...result } satisfies DiagnosticWorkerResponse,
    { transfer },
  )
}

worker.addEventListener('message', (event: MessageEvent<DiagnosticWorkerRequest>) => {
  const request = event.data
  const run = request.type === 'inspect'
    ? inspectFiles(request.taskId, request.files)
    : request.type === 'parse-observer'
      ? parseObserverFiles(request.taskId, request.files)
      : request.type === 'parse-bachmann'
        ? parseBachmannFiles(request.taskId, request.files)
        : request.type === 'parse-scada'
          ? parseScadaFiles(request.taskId, request.files)
          : parseHistoryFiles(request.taskId, request.files)
  void run.catch((reason) => worker.postMessage({
    type: 'failure',
    taskId: request.taskId,
    message: reason instanceof Error ? reason.message : String(reason),
  } satisfies DiagnosticWorkerResponse))
})
