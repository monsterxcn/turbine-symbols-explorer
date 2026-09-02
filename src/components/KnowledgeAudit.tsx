import type { KnowledgeManifest, KnowledgeNearDuplicateCandidate, KnowledgeVersionReviewCandidate } from '../lib/knowledge'

interface Props {
  manifest: KnowledgeManifest
}

function candidateLabel(candidate: KnowledgeVersionReviewCandidate): string {
  return candidate.kind === 'version-conflict-candidate' ? '同版内容冲突候选' : '版本差异候选'
}

function sampleLabel(manifest: KnowledgeManifest, shown: number): string {
  const total = (manifest.nearDuplicateCandidateCount ?? manifest.nearDuplicateCandidates?.length ?? 0)
    + (manifest.versionReviewCandidateCount ?? manifest.versionReviewCandidates?.length ?? 0)
  const limited = manifest.nearDuplicateCandidatesTruncated || manifest.versionReviewCandidatesTruncated
  const prefix = limited ? '候选生成已受公共模板/数量上限约束，' : ''
  return `${prefix}${total > shown ? `仅展示前 ${shown} 项` : `共 ${shown} 项`}`
}

function NearDuplicateRow({ candidate }: { candidate: KnowledgeNearDuplicateCandidate }) {
  return (
    <li>
      <b>近似文本候选</b>
      <span className="knowledge-audit-path">{candidate.leftPath}</span>
      <span className="knowledge-audit-arrow" aria-hidden="true">↔</span>
      <span className="knowledge-audit-path">{candidate.rightPath}</span>
      <small>抽样文本指纹重叠约 {Math.round(candidate.overlapEstimate * 100)}% · {candidate.basis}</small>
    </li>
  )
}

function VersionReviewRow({ candidate }: { candidate: KnowledgeVersionReviewCandidate }) {
  return (
    <li>
      <b>{candidateLabel(candidate)}</b>
      <span className="knowledge-audit-path">{candidate.leftPath}</span>
      <span className="knowledge-audit-arrow" aria-hidden="true">↔</span>
      <span className="knowledge-audit-path">{candidate.rightPath}</span>
      <small>{candidate.reason}</small>
    </li>
  )
}

/** Visible audit only: relationship candidates never alter citations or retrieval ranking. */
export function KnowledgeAudit({ manifest }: Props) {
  const exactGroups = manifest.duplicateGroups ?? 0
  const exactFiles = manifest.duplicateFiles ?? 0
  const near = manifest.nearDuplicateCandidates ?? []
  const version = manifest.versionReviewCandidates ?? []
  const nearCount = manifest.nearDuplicateCandidateCount ?? near.length
  const versionCount = manifest.versionReviewCandidateCount ?? version.length
  const conflicts = version.filter((candidate) => candidate.kind === 'version-conflict-candidate').length
  const differences = version.filter((candidate) => candidate.kind === 'version-difference-candidate').length
  const samples = [...near.slice(0, 12), ...version.slice(0, 12)].slice(0, 20)
  const hasReview = nearCount > 0 || versionCount > 0
  const extractedOcr = manifest.extractionCounts?.['ocr-extracted'] ?? 0
  const partialOcr = manifest.extractionCounts?.['partial-ocr'] ?? 0
  const pendingOcr = manifest.extractionCounts?.['ocr-required'] ?? 0
  const visualReview = manifest.extractionCounts?.['visual-review-required'] ?? 0
  const softwareImages = manifest.extractionCounts?.['software-image-asset'] ?? 0
  const importedOcrPages = manifest.files?.reduce((sum, file) => sum + (file.ocr?.importedPages ?? 0), 0) ?? 0
  const reviewedOcrPages = manifest.files?.reduce((sum, file) => sum + (file.ocr?.reviewedPages ?? 0), 0) ?? 0

  return (
    <div className="about-note knowledge-audit" aria-live="polite">
      <b>知识包审计</b>：扫描 {manifest.filesScanned?.toLocaleString() ?? '—'} 个文件，
      已提取 {manifest.extractionCounts?.['text-extracted']?.toLocaleString() ?? '—'} 个，
      扫描 PDF 待 OCR {pendingOcr.toLocaleString()} 个，
      图片待视觉审阅 {visualReview.toLocaleString()} 个，
      软件图片资产 {softwareImages.toLocaleString()} 个，
      OCR 已导入 {extractedOcr.toLocaleString()} 个完整文件、{partialOcr.toLocaleString()} 个部分文件/{importedOcrPages.toLocaleString()} 页
      （人工校对 {reviewedOcrPages.toLocaleString()} 页），
      解析失败 {manifest.extractionCounts?.['parse-error']?.toLocaleString() ?? '—'} 个，
      部分提取 {manifest.extractionCounts?.['partial-extraction']?.toLocaleString() ?? '—'} 个，
      二进制元数据 {manifest.extractionCounts?.['binary-metadata-only']?.toLocaleString() ?? '—'} 个。
      {exactGroups > 0 && ` 精确重复 ${exactGroups} 组（${exactFiles} 个文件）。`}
      {hasReview && (
        <>
          {' '}待人工核实：近似文本 {nearCount} 对、版本差异 {differences} 对、同版内容冲突 {conflicts} 对。
          <details className="knowledge-audit-details">
            <summary>查看资料关系候选</summary>
            <p>
              这些只表示本地文本指纹或版本线索需要复核，不代表资料等价、版本有效或适用于当前机型。
              使用前须确认厂家、机型、程序版本、生效日期和现场配置。
            </p>
            <ul>
              {samples.map((candidate) => ('overlapEstimate' in candidate
                ? <NearDuplicateRow key={candidate.id} candidate={candidate} />
                : <VersionReviewRow key={candidate.id} candidate={candidate} />
              ))}
            </ul>
            <small>{sampleLabel(manifest, samples.length)}；关系候选不会修改检索排序、引用或文件内容。</small>
          </details>
        </>
      )}
    </div>
  )
}
