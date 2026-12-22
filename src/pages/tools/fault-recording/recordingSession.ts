/**
 * 录波工具的会话状态：已打开的文件只保存在内存中（切换页面后仍在，刷新清空），
 * 文件只在本机浏览器内解析，不会上传。型号选择记在 localStorage，下次打开同型号录波时沿用。
 */
import {
  FLT_HEADER_PROBE_BYTES,
  parseFltFileName,
  readFltHeader,
  type FltHeader,
} from '../../../lib/converter/flt'
import { profilesFor } from '../../../lib/converter/faultCodes'

export interface RecordingFile {
  id: string
  file: File
  /** 相对路径（选择或拖入文件夹时含子目录） */
  path: string
  header?: FltHeader
  error?: string
  station?: string
}

export const recordingSession: { files: RecordingFile[]; selectedId: string | null } = {
  files: [],
  selectedId: null,
}

const fileId = (file: File, path: string) => `${path}|${file.size}|${file.lastModified}`

const isFlt = (name: string) => /\.flt$/i.test(name)

/** 待加入的文件及其相对路径（选择或拖入文件夹时含子目录） */
export interface PickedFile {
  file: File
  path: string
}

export const fromFileList = (list: FileList | null): PickedFile[] =>
  [...(list ?? [])].map((file) => ({ file, path: file.webkitRelativePath || file.name }))

/** 读取文件头部并加入列表；非 .flt 文件与已打开的文件跳过 */
export async function intakeFiles(
  picked: PickedFile[],
  existing: RecordingFile[],
): Promise<{ added: RecordingFile[]; skipped: number }> {
  const known = new Set(existing.map((item) => item.id))
  const added: RecordingFile[] = []
  let skipped = 0
  for (const { file, path } of picked) {
    const id = fileId(file, path)
    if (!isFlt(file.name) || known.has(id)) {
      skipped++
      continue
    }
    known.add(id)
    const item: RecordingFile = { id, file, path, station: parseFltFileName(file.name).station }
    try {
      item.header = readFltHeader(await file.slice(0, FLT_HEADER_PROBE_BYTES).arrayBuffer(), file.name, file.size)
    } catch (error) {
      item.error = error instanceof Error ? error.message : String(error)
    }
    added.push(item)
  }
  return { added, skipped }
}

const timeKey = (item: RecordingFile) => {
  const t = item.header?.timestamp
  return t ? [t.year, t.month, t.day, t.hour, t.minute, t.second].map((v) => String(v).padStart(4, '0')).join('') : ''
}

/** 新的在前；无法读取的排在最后 */
export function sortRecordings(files: RecordingFile[]): RecordingFile[] {
  return [...files].sort((a, b) => timeKey(b).localeCompare(timeKey(a)) || a.path.localeCompare(b.path))
}

/** 拖放时展开文件夹（Chromium / Firefox / Safari 均支持 webkitGetAsEntry） */
export async function filesFromDataTransfer(data: DataTransfer): Promise<PickedFile[]> {
  const entries = [...data.items]
    .map((item) => (item.kind === 'file' ? item.webkitGetAsEntry?.() : null))
    .filter((entry): entry is FileSystemEntry => Boolean(entry))
  if (entries.length === 0) return fromFileList(data.files)
  const picked: PickedFile[] = []
  const walk = async (entry: FileSystemEntry, prefix: string): Promise<void> => {
    if (entry.isFile) {
      const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject))
      picked.push({ file, path: `${prefix}${file.name}` })
      return
    }
    const reader = (entry as FileSystemDirectoryEntry).createReader()
    for (;;) {
      const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject))
      if (batch.length === 0) break
      for (const child of batch) await walk(child, `${prefix}${entry.name}/`)
    }
  }
  for (const entry of entries) await walk(entry, '')
  return picked
}

/* ---------- 型号选择 ---------- */

const MODEL_KEY = 'pts-converter-model-choice'

function readChoices(): Record<string, string> {
  try {
    const value = JSON.parse(localStorage.getItem(MODEL_KEY) ?? '{}')
    return value && typeof value === 'object' ? value : {}
  } catch {
    return {}
  }
}

/**
 * 录波设备 ID 对应的型号：只有一个候选时直接用；多个候选（v2.0）时只认用户选过的，
 * 没选过返回 null，不按顺序替用户猜（同参考分支 resolveObserverProfile）。
 */
export function chosenProfile(device: string): string | null {
  const candidates = profilesFor(device)
  if (candidates.length === 1) return candidates[0].key
  const chosen = readChoices()[device.toLowerCase()]
  return candidates.find((profile) => profile.key === chosen)?.key ?? null
}

export function rememberProfile(device: string, profileKey: string) {
  try {
    localStorage.setItem(MODEL_KEY, JSON.stringify({ ...readChoices(), [device.toLowerCase()]: profileKey }))
  } catch {
    // 隐私模式等无法写入时只影响记忆，不影响当前选择
  }
}
