// 组装部署到阿里云 ESA 的整站目录：main 的构建放在根路径，PR 每个提交的构建放在 /<提交短哈希>/。
// ESA「函数和 Pages」每次部署都要上传整个静态目录，而且无法从 ESA 取回已部署的内容，
// 所以整站保存在仓库的 esa-site 分支（见 .github/workflows/preview.yml），每次取出后由本脚本增量更新：
//
//   main 模式：清空根路径下除预览目录和 previews.json 以外的内容，换成新的 main 构建
//   preview 模式：用新构建替换 /<id>/，在 previews.json 里登记（提交、PR、分支、时间）
//   之后清理：PR 已关闭的预览删除；每个 PR 只留最新 perPr 个提交；总数超过 max 时删最旧的
//
// 命令行用法（参数取自环境变量）：
//   SITE_DIR BUILD_DIR MODE=main|preview COMMIT_SHA [PREVIEW_ID PR_NUMBER BRANCH]
//   [OPEN_PRS="1 5 7"] [PREVIEWS_PER_PR=3] [PREVIEWS_MAX=20] node scripts/esa-assemble.mjs
// 未设置 OPEN_PRS 时不按 PR 状态清理（只按数量）。
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

export const MANIFEST = 'previews.json'
/** 预览目录名：提交短哈希（7～40 位小写十六进制），不会与构建产物的 assets、data 等目录重名 */
export const PREVIEW_ID = /^[0-9a-f]{7,40}$/

function readManifest(siteDir) {
  const file = path.join(siteDir, MANIFEST)
  if (!existsSync(file)) return { main: null, previews: [] }
  const manifest = JSON.parse(readFileSync(file, 'utf8'))
  return { main: manifest.main ?? null, previews: Array.isArray(manifest.previews) ? manifest.previews : [] }
}

const byNewest = (a, b) => Date.parse(b.deployedAt) - Date.parse(a.deployedAt)

/**
 * 计算保留哪些预览：openPrs 为 null 时不按 PR 状态过滤。
 * 返回 { kept, removed }，kept 按部署时间从新到旧排列。
 */
export function selectPreviews(previews, { openPrs = null, perPr = 3, max = 20 } = {}) {
  const sorted = [...previews].sort(byNewest)
  const perPrCount = new Map()
  const kept = []
  const removed = []
  for (const entry of sorted) {
    const open = openPrs === null || openPrs.has(entry.pr)
    const count = perPrCount.get(entry.pr) ?? 0
    if (open && count < perPr && kept.length < max) {
      kept.push(entry)
      perPrCount.set(entry.pr, count + 1)
    } else {
      removed.push(entry)
    }
  }
  return { kept, removed }
}

/**
 * @param {object} options
 * @param {string} options.siteDir   整站目录（esa-site 分支取出的内容，可为空目录）
 * @param {string} options.buildDir  本次 vite build 的产物（base 已按模式设为 / 或 /<id>/）
 * @param {'main'|'preview'} options.mode
 * @param {string} options.commitSha
 * @param {string} [options.previewId] preview 模式必填：提交短哈希
 * @param {number} [options.pr]
 * @param {string} [options.branch]
 * @param {Set<number>|null} [options.openPrs]
 * @param {number} [options.perPr]
 * @param {number} [options.max]
 * @param {string} [options.now]  ISO 时间，测试用
 */
export function assembleSite({ siteDir, buildDir, mode, commitSha, previewId, pr, branch, openPrs = null, perPr = 3, max = 20, now }) {
  if (!existsSync(path.join(buildDir, 'index.html'))) throw new Error(`${buildDir} 里没有 index.html，请先构建`)
  if (mode !== 'main' && mode !== 'preview') throw new Error(`MODE 只能是 main 或 preview，当前为 ${mode}`)
  mkdirSync(siteDir, { recursive: true })
  const deployedAt = now ?? new Date().toISOString()
  const manifest = readManifest(siteDir)

  if (mode === 'main') {
    for (const name of readdirSync(siteDir)) {
      if (name === MANIFEST || PREVIEW_ID.test(name)) continue
      rmSync(path.join(siteDir, name), { recursive: true, force: true })
    }
    cpSync(buildDir, siteDir, { recursive: true })
    manifest.main = { sha: commitSha, deployedAt }
  } else {
    if (!previewId || !PREVIEW_ID.test(previewId)) throw new Error(`预览目录名无效：${previewId}`)
    const target = path.join(siteDir, previewId)
    rmSync(target, { recursive: true, force: true })
    cpSync(buildDir, target, { recursive: true })
    manifest.previews = manifest.previews.filter((entry) => entry.id !== previewId)
    manifest.previews.push({ id: previewId, sha: commitSha, pr: pr ?? null, branch: branch ?? '', deployedAt })
  }

  const { kept, removed } = selectPreviews(manifest.previews, { openPrs, perPr, max })
  const keptIds = new Set(kept.map((entry) => entry.id))
  for (const entry of removed) rmSync(path.join(siteDir, entry.id), { recursive: true, force: true })
  // 清单里没有登记的预览目录（例如清单损坏后残留）一并删除
  const orphans = readdirSync(siteDir).filter((name) => PREVIEW_ID.test(name) && !keptIds.has(name))
  for (const name of orphans) rmSync(path.join(siteDir, name), { recursive: true, force: true })

  manifest.previews = kept
  writeFileSync(path.join(siteDir, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`)
  // removed 里的目录在计算 orphans 之前已删除，两者不会重复
  return { manifest, removed: [...removed.map((entry) => entry.id), ...orphans] }
}

function fromEnv(env) {
  const number = (value, fallback) => {
    const result = Number(value ?? fallback)
    if (!Number.isInteger(result) || result < 1) throw new Error(`应为正整数：${value}`)
    return result
  }
  return {
    siteDir: path.resolve(env.SITE_DIR ?? '.esa/site'),
    buildDir: path.resolve(env.BUILD_DIR ?? '.esa/build'),
    mode: env.MODE,
    commitSha: env.COMMIT_SHA ?? '',
    previewId: env.PREVIEW_ID,
    pr: env.PR_NUMBER ? Number(env.PR_NUMBER) : undefined,
    branch: env.BRANCH,
    openPrs: env.OPEN_PRS === undefined ? null : new Set(env.OPEN_PRS.split(/\s+/).filter(Boolean).map(Number)),
    perPr: number(env.PREVIEWS_PER_PR, 3),
    max: number(env.PREVIEWS_MAX, 20),
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const { manifest, removed } = assembleSite(fromEnv(process.env))
    console.log(`main：${manifest.main ? manifest.main.sha.slice(0, 7) : '尚未部署'}`)
    console.log(`保留预览 ${manifest.previews.length} 个：${manifest.previews.map((entry) => `${entry.id}(PR #${entry.pr})`).join('、') || '无'}`)
    if (removed.length) console.log(`删除预览：${removed.join('、')}`)
  } catch (error) {
    console.error(error.message)
    process.exit(1)
  }
}
