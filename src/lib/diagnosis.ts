/**
 * 检修工具 ↔ AI 问答的诊断资料接口。
 *
 * 现阶段：检修工具把可核对的资料（故障代码、手册条目、录波摘要……）整理为纯文本“证据”，
 * 通过 handOffToAi 交给搜索页的 AI 问答，作为一条附件随提问发送。
 *
 * 预留：以后加入电气原理图、更多故障手册、程序逻辑等来源时，只需新增 EvidenceKind 并产出
 * DiagnosisEvidence，即可与现有证据一起交给 AI 做综合诊断；也可在此替换为专门的诊断会话。
 */
import { goto } from './router'
import type { ChatAttachment } from './useAiChat'

export type EvidenceKind =
  | 'fault-code' // 故障代码
  | 'manual' // 故障排查手册条目
  | 'recording' // 故障录波数据摘要
  | 'schematic' // 电气原理图（预留）
  | 'program-logic' // 主控程序逻辑（预留，可来自 symbols 文档）

export const EVIDENCE_LABEL: Record<EvidenceKind, string> = {
  'fault-code': '故障代码',
  manual: '故障排查手册',
  recording: '故障录波',
  schematic: '电气原理图',
  'program-logic': '程序逻辑',
}

export interface DiagnosisEvidence {
  kind: EvidenceKind
  /** 一行标题，如“故障录波 BZ01 2 2026-08-28#16#54#19 0X00D4.flt” */
  title: string
  /** 注入 prompt 的纯文本 */
  text: string
}

export interface DiagnosisRequest {
  /** 来源工具（tools/registry.ts 中的 key） */
  source: string
  /** 预填到输入框的提问，用户可修改后再发送 */
  question: string
  evidence: DiagnosisEvidence[]
}

/** 附件总长度上限，避免占满模型上下文 */
export const MAX_EVIDENCE_CHARS = 12000

/** 将诊断资料合成为 AI 问答附件 */
export function diagnosisAttachment(request: DiagnosisRequest): ChatAttachment {
  const sections = request.evidence.map((item) => `## ${EVIDENCE_LABEL[item.kind]}：${item.title}\n${item.text.trim()}`)
  let text = sections.join('\n\n')
  if (text.length > MAX_EVIDENCE_CHARS) {
    text = `${text.slice(0, MAX_EVIDENCE_CHARS)}\n…（诊断资料过长，已截断，原始 ${text.length} 字符）`
  }
  const kinds = [...new Set(request.evidence.map((item) => EVIDENCE_LABEL[item.kind]))]
  return { name: `检修资料（${kinds.join('、')}）`, text, kind: 'diagnosis' }
}

/* ---------- 跨页交接：工具页写入，搜索页取走一次（仅内存） ---------- */

let pending: DiagnosisRequest | null = null

/** 带着诊断资料跳到搜索页的 AI 问答 */
export function handOffToAi(request: DiagnosisRequest) {
  pending = request
  goto('search')
}

export const peekPendingDiagnosis = (): DiagnosisRequest | null => pending

export function clearPendingDiagnosis(request: DiagnosisRequest) {
  if (pending === request) pending = null
}
