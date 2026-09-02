import type { DiagnosticReport } from '../diagnostics/report'
import { IconDownload, IconPrint } from './icons'

const CONFIDENCE_LABEL: Record<DiagnosticReport['confidence'], string> = {
  'very-low': '很低',
  low: '较低',
  medium: '中等',
  high: '较高',
}

const FACT_KIND_LABEL: Record<DiagnosticReport['findings'][number]['evidence'][number]['factKind'], string> = {
  'program-fact': '程序事实',
  measurement: '实测数据',
  event: '实测事件',
  'source-metadata': '来源元数据',
  'maintenance-source': '检修资料',
  'historical-case': '历史案例',
  'experience-inference': '经验推断',
}

interface Props {
  report: DiagnosticReport
  onDownloadMarkdown: () => void
  onDownloadJson: () => void
  onPrintPdf: () => void
  printError?: string
}

/** 结构化显示保守诊断报告；所有内容都来自当前案例证据，不在组件内追加推断。 */
export function DiagnosticReportView({ report, onDownloadMarkdown, onDownloadJson, onPrintPdf, printError }: Props) {
  return (
    <section className="diag-report" aria-label="诊断报告">
      <header className="diag-report-head">
        <div>
          <b>当前诊断报告</b>
          <span>Evidence-based report · 只陈述当前证据能支持的内容</span>
        </div>
        <div className="diag-report-actions">
          <button onClick={onDownloadMarkdown} title="下载 Markdown 报告"><IconDownload size={15} /> Markdown</button>
          <button onClick={onDownloadJson} title="下载 JSON 报告"><IconDownload size={15} /> JSON</button>
          <button onClick={onPrintPdf} title="在系统打印对话框中另存为 PDF"><IconPrint size={15} /> 保存 PDF</button>
        </div>
      </header>
      {printError && <p className="diag-report-export-error" role="alert">{printError}</p>}

      <div className="diag-report-summary">
        <div>
          <small>一句话当前结论</small>
          <strong>{report.headline}</strong>
        </div>
        <div className={`diag-report-confidence ${report.confidence}`}>
          <small>置信基础</small>
          <b>{CONFIDENCE_LABEL[report.confidence]}</b>
          <span>{report.confidenceReason}</span>
        </div>
      </div>

      <div className="diag-report-findings">
        {report.findings.map((finding) => (
          <article key={finding.id}>
            <header>
              <div><b>{finding.title}</b><span>{finding.conclusion}</span></div>
              <em className={finding.confidence}>{CONFIDENCE_LABEL[finding.confidence]}</em>
            </header>
            {finding.evidence.length > 0 && <div className="diag-report-block">
              <small>支持证据</small>
              <ul>{finding.evidence.map((item, index) => <li key={`${item.source}-${item.locator}-${index}`}>
                <b><em className={`fact-${item.factKind}`}>{FACT_KIND_LABEL[item.factKind]}</em>{item.fact}</b><span>{item.source} · {item.locator}{item.time ? ` · 原始时间 ${item.time}` : ''}</span>
              </li>)}</ul>
              {(finding.evidenceTotalCount ?? finding.evidence.length) > finding.evidence.length && <p className="diag-report-evidence-count">
                显示 {finding.evidence.length} / {finding.evidenceTotalCount} 条代表证据；完整来源仍保留在文件清单和时间线中。
              </p>}
            </div>}
            {finding.caveats.length > 0 && <div className="diag-report-block caveat">
              <small>限制 / 未验证</small>
              <ul>{finding.caveats.map((item) => <li key={item}>{item}</li>)}</ul>
            </div>}
            {finding.actions.length > 0 && <div className="diag-report-block action">
              <small>建议检查</small>
              <ol>{finding.actions.map((item) => <li key={item}>{item}</li>)}</ol>
            </div>}
          </article>
        ))}
      </div>

      {report.requests.length > 0 && <div className="diag-report-requests">
        <h3>建议补取的数据</h3>
        {report.requests.map((request) => <article key={request.id}>
          <header><b>{request.title}</b><em className={request.impact}>影响 {request.impact === 'high' ? '高' : request.impact === 'medium' ? '中' : '低'}</em></header>
          <p>{request.available} → {request.canDetermine} → {request.gap}</p>
          <dl>
            <div><dt>获取方法</dt><dd>{request.method}</dd></div>
            <div><dt>点位 / 范围</dt><dd>{request.recommendedSignals.join('、')}；{request.timeRange}</dd></div>
            <div><dt>诊断帮助</dt><dd>{request.benefit}</dd></div>
          </dl>
        </article>)}
      </div>}

      <div className="diag-report-boundaries">
        <h3>证据边界</h3>
        <ul>{report.boundaries.map((boundary) => <li key={boundary}>{boundary}</li>)}</ul>
        <small>生成于 {report.generatedAt} · {report.sourceCount} 个来源 · {report.totalEvidenceCount.toLocaleString()} 条结构化证据</small>
      </div>
    </section>
  )
}
