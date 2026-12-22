// scripts/esa-assemble.mjs 的类型声明（供 tests/ 类型检查使用）

export interface PreviewEntry {
  /** 预览目录名：提交短哈希 */
  id: string
  sha: string
  pr: number | null
  branch: string
  /** ISO 时间 */
  deployedAt: string
}

export interface SiteManifest {
  main: { sha: string; deployedAt: string } | null
  previews: PreviewEntry[]
}

export interface SelectOptions {
  /** 当前开放的 PR；null 表示不按 PR 状态过滤 */
  openPrs?: Set<number> | null
  /** 每个 PR 保留的提交数，默认 3 */
  perPr?: number
  /** 预览总数上限，默认 20 */
  max?: number
}

export interface AssembleOptions extends SelectOptions {
  siteDir: string
  buildDir: string
  mode: 'main' | 'preview'
  commitSha: string
  previewId?: string
  pr?: number
  branch?: string
  /** ISO 时间，测试用 */
  now?: string
}

export declare const MANIFEST: string
export declare const PREVIEW_ID: RegExp

export declare function selectPreviews(
  previews: PreviewEntry[],
  options?: SelectOptions,
): { kept: PreviewEntry[]; removed: PreviewEntry[] }

export declare function assembleSite(options: AssembleOptions): { manifest: SiteManifest; removed: string[] }
