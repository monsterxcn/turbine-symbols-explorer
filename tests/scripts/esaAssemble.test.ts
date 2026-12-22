import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { assembleSite, selectPreviews } from '../../scripts/esa-assemble.mjs'

interface Preview {
  id: string
  sha: string
  pr: number | null
  branch: string
  deployedAt: string
}

let root: string
let site: string

/** 模拟一次 vite build 的产物 */
function build(label: string): string {
  const dir = path.join(root, `build-${label}-${Math.random().toString(16).slice(2)}`)
  mkdirSync(path.join(dir, 'assets'), { recursive: true })
  mkdirSync(path.join(dir, 'data'), { recursive: true })
  writeFileSync(path.join(dir, 'index.html'), label)
  writeFileSync(path.join(dir, 'assets', `index-${label}.js`), label)
  writeFileSync(path.join(dir, 'data', 'manifest.json'), label)
  return dir
}

const read = (...parts: string[]) => readFileSync(path.join(site, ...parts), 'utf8')
const manifest = () => JSON.parse(read('previews.json')) as { main: { sha: string } | null; previews: Preview[] }
const at = (minute: number) => new Date(Date.UTC(2026, 11, 23, 0, minute)).toISOString()

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'esa-assemble-'))
  site = path.join(root, 'site')
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('assembleSite', () => {
  it('main 放在根路径，PR 提交放在 /<短哈希>/，互不覆盖', () => {
    assembleSite({ siteDir: site, buildDir: build('main1'), mode: 'main', commitSha: 'm1', now: at(0) })
    assembleSite({ siteDir: site, buildDir: build('pr-a'), mode: 'preview', commitSha: 'aaaaaaa1', previewId: 'aaaaaaa', pr: 5, branch: 'feat/a', now: at(1) })
    assembleSite({ siteDir: site, buildDir: build('pr-b'), mode: 'preview', commitSha: 'bbbbbbb1', previewId: 'bbbbbbb', pr: 5, branch: 'feat/a', now: at(2) })

    expect(read('index.html')).toBe('main1')
    expect(read('aaaaaaa', 'index.html')).toBe('pr-a')
    expect(read('bbbbbbb', 'index.html')).toBe('pr-b')
    expect(manifest().main?.sha).toBe('m1')
    expect(manifest().previews.map((entry) => entry.id)).toEqual(['bbbbbbb', 'aaaaaaa'])
  })

  it('main 更新时换掉旧的根路径文件，保留预览目录与清单', () => {
    assembleSite({ siteDir: site, buildDir: build('main1'), mode: 'main', commitSha: 'm1', now: at(0) })
    assembleSite({ siteDir: site, buildDir: build('pr-a'), mode: 'preview', commitSha: 'a', previewId: 'aaaaaaa', pr: 5, now: at(1) })
    assembleSite({ siteDir: site, buildDir: build('main2'), mode: 'main', commitSha: 'm2', now: at(2) })

    expect(read('index.html')).toBe('main2')
    expect(existsSync(path.join(site, 'assets', 'index-main1.js'))).toBe(false)
    expect(read('assets', 'index-main2.js')).toBe('main2')
    expect(read('aaaaaaa', 'index.html')).toBe('pr-a')
    expect(manifest().previews).toHaveLength(1)
  })

  it('同一提交重新部署时替换该目录，不重复登记', () => {
    assembleSite({ siteDir: site, buildDir: build('old'), mode: 'preview', commitSha: 'a', previewId: 'aaaaaaa', pr: 5, now: at(1) })
    assembleSite({ siteDir: site, buildDir: build('new'), mode: 'preview', commitSha: 'a', previewId: 'aaaaaaa', pr: 5, now: at(2) })

    expect(read('aaaaaaa', 'index.html')).toBe('new')
    expect(existsSync(path.join(site, 'aaaaaaa', 'assets', 'index-old.js'))).toBe(false)
    expect(manifest().previews).toHaveLength(1)
  })

  it('删除已关闭 PR 的预览，每个 PR 只留最新 perPr 个提交', () => {
    const ids = ['a1a1a1a', 'a2a2a2a', 'a3a3a3a', 'a4a4a4a']
    ids.forEach((id, index) =>
      assembleSite({ siteDir: site, buildDir: build(id), mode: 'preview', commitSha: id, previewId: id, pr: 5, now: at(index) }),
    )
    assembleSite({ siteDir: site, buildDir: build('c'), mode: 'preview', commitSha: 'c', previewId: 'ccccccc', pr: 9, now: at(10) })
    assembleSite({
      siteDir: site,
      buildDir: build('main'),
      mode: 'main',
      commitSha: 'm',
      openPrs: new Set([5]),
      perPr: 2,
      now: at(11),
    })

    expect(manifest().previews.map((entry) => entry.id)).toEqual(['a4a4a4a', 'a3a3a3a'])
    const dirs = readdirSync(site).filter((name) => /^[0-9a-f]{7}$/.test(name)).sort()
    expect(dirs).toEqual(['a3a3a3a', 'a4a4a4a'])
  })

  it('清单里没有登记的预览目录也会被删除', () => {
    mkdirSync(path.join(site, 'deadbee'), { recursive: true })
    writeFileSync(path.join(site, 'deadbee', 'index.html'), 'orphan')
    const { removed } = assembleSite({ siteDir: site, buildDir: build('main'), mode: 'main', commitSha: 'm', now: at(0) })

    expect(existsSync(path.join(site, 'deadbee'))).toBe(false)
    expect(removed).toEqual(['deadbee'])
  })

  it('拒绝无效的预览目录名与缺少 index.html 的构建', () => {
    expect(() =>
      assembleSite({ siteDir: site, buildDir: build('x'), mode: 'preview', commitSha: 'x', previewId: 'assets', pr: 1 }),
    ).toThrow(/预览目录名无效/)
    const empty = path.join(root, 'empty')
    mkdirSync(empty)
    expect(() => assembleSite({ siteDir: site, buildDir: empty, mode: 'main', commitSha: 'x' })).toThrow(/index\.html/)
  })
})

describe('selectPreviews', () => {
  const entry = (id: string, pr: number, minute: number): Preview => ({ id, sha: id, pr, branch: '', deployedAt: at(minute) })

  it('不传 openPrs 时只按每个 PR 的数量与总数上限保留，新的优先', () => {
    const previews = [entry('a', 1, 0), entry('b', 1, 1), entry('c', 2, 2), entry('d', 3, 3)]
    const { kept, removed } = selectPreviews(previews, { perPr: 1, max: 2 })
    expect(kept.map((item) => item.id)).toEqual(['d', 'c'])
    expect(removed.map((item) => item.id)).toEqual(['b', 'a'])
  })
})
