import fs from 'node:fs/promises'
import path from 'node:path'
import dns from 'node:dns'
import { fileURLToPath } from 'node:url'

dns.setDefaultResultOrder('ipv4first')

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const XML_DIR = path.join(ROOT, 'public', 'data')
const OUTPUT_DIR = path.join(ROOT, 'outputs', 'scada-translations')
const OUTPUT_JSON = path.join(OUTPUT_DIR, 'description-translations.json')
const OUTPUT_TS = path.join(ROOT, 'src', 'data', 'descriptionTranslations.ts')
// Runtime uses a URL-loaded JSON asset so the large dictionary is not bundled
// into the initial JavaScript or every page's shared chunk.
const OUTPUT_RUNTIME_JSON = path.join(ROOT, 'src', 'data', 'descriptionTranslations.json')
const CHECKPOINT = path.join(OUTPUT_DIR, '.description-translations.partial.json')
const SOURCE_JSON = path.join(OUTPUT_DIR, 'description-source.json')
const extractOnly = process.argv.includes('--extract-only')
const emitOnly = process.argv.includes('--emit-only')

const decodeXml = (value) => value
  .replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"')
  .replace(/&apos;/g, "'")
  .replace(/&amp;/g, '&')
  .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
  .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(Number.parseInt(code, 16)))

const normalizeDescription = (value) => value.replace(/\s+/g, ' ').trim()

function extractDescriptions(xml) {
  const values = []
  for (const tag of ['Descriptionen_GB', 'Description', 'DisplayNameen_GB']) {
    const pattern = new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, 'g')
    for (const match of xml.matchAll(pattern)) {
      const value = normalizeDescription(decodeXml(match[1]))
      if (value && /[A-Za-z]/.test(value)) values.push(value)
    }
  }
  return values
}

function professionalize(value, source = '') {
  let result = value
  const hasPcs = /PCS/i.test(source)
  const hasPitch = /Pitch/i.test(source)
  const hasConverter = /Convert(?:er|or)/i.test(source)
  const hasTurbine = /Turbine/i.test(source)
  const hasGearbox = /Gearbox/i.test(source)
  const hasGenerator = /Generator/i.test(source)
  const hasGrid = /Grid/i.test(source)
  const hasTower = /Tower/i.test(source)
  const hasShutdown = /Shutdown/i.test(source)
  const hasFeather = /Feather/i.test(source)
  const hasYawError = /Yaw.*Error/i.test(source)
  const hasMin = /Min/i.test(source) && !/Minutes?/i.test(source)

  if (hasPcs) result = result.replaceAll('件数', '变频器').replace(/\bPcs\b/gi, '变频器')
  if (hasPitch) {
    result = result
      .replaceAll('音调', '变桨')
      .replaceAll('音高', '变桨')
      .replaceAll('间距', '变桨')
  }
  if (hasConverter) result = result.replaceAll('转换器', hasPitch ? '变桨驱动器' : '变频器')
  if (hasPitch) result = result.replaceAll('变桨变桨驱动器', '变桨驱动器')
  if (hasTurbine) result = result.replaceAll('涡轮机', '机组').replaceAll('涡轮', '机组')
  if (hasGearbox) result = result.replaceAll('变速箱', '齿轮箱')
  if (hasGenerator) result = result.replaceAll('发生器', '发电机')
  if (hasGrid) result = result.replaceAll('网格', '电网')
  if (hasTower) result = result.replaceAll('塔式底座', '塔底').replaceAll('塔式基地', '塔底')
  if (hasShutdown) result = result.replaceAll('关闭', '停机').replaceAll('关机', '停机').replaceAll('关断', '停机')
  if (hasFeather) result = result.replaceAll('羽化', '顺桨').replaceAll('羽毛', '顺桨')
  if (hasYawError) result = result.replaceAll('风向误差', '偏航误差').replaceAll('风向故障', '偏航故障')
  if (hasMin) result = result.replaceAll('分钟', '最小值')
  if (/Inu/i.test(source)) result = result.replaceAll('Inu', '机侧')
  if (/Isu/i.test(source)) result = result.replaceAll('Isu', '网侧')
  if ((hasPcs || hasPitch || hasConverter) && /(?:Error|Fault)/i.test(source)) {
    result = result.replaceAll('错误', '故障')
  }

  return result
    .replaceAll('变流器', '变频器')
    .replaceAll('功率转换器', '变频器')
    .replaceAll('涡轮机', '机组')
    .replaceAll('风力涡轮机', '风电机组')
    .replaceAll('俯仰角', '桨距角')
    .replaceAll('俯仰系统', '变桨系统')
    .replaceAll('俯仰', '变桨')
    .replaceAll('偏航驱动器', '偏航驱动')
    .replaceAll('偏航电机驱动器', '偏航驱动')
    .replaceAll('偏航制动器', '偏航刹车')
    .replaceAll('变桨制动器', '变桨刹车')
    .replaceAll('高速轴制动器', '高速轴刹车')
    .replaceAll('叶片', '桨叶')
    .replaceAll('刀片', '桨叶')
    .replaceAll('机舱位置为零', '机舱位置零点')
    .replaceAll('看门犬', '看门狗')
    .replaceAll('网格侧', '网侧')
    .replaceAll('电网侧', '网侧')
    .replaceAll('同步化', '同步')
    .replace(/\s+([，。；：、])/g, '$1')
    .trim()
}

function makeBatches(values) {
  const batches = []
  let batch = []
  let length = 0
  for (const value of values) {
    const markedLength = value.length + 16
    if (batch.length > 0 && (length + markedLength > 1800 || batch.length >= 12)) {
      batches.push(batch)
      batch = []
      length = 0
    }
    batch.push(value)
    length += markedLength
  }
  if (batch.length) batches.push(batch)
  return batches
}

async function translateBatch(values) {
  const payload = values.map((value, index) => `[[[${index}]]] ${value}`).join('\n')
  const url = new URL('https://translate.googleapis.com/translate_a/single')
  url.searchParams.set('client', 'gtx')
  url.searchParams.set('sl', 'en')
  url.searchParams.set('tl', 'zh-CN')
  url.searchParams.set('dt', 't')
  url.searchParams.set('q', payload)
  const response = await fetch(url, { signal: AbortSignal.timeout(30000) })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const json = await response.json()
  const translated = (json[0] ?? []).map((part) => part?.[0] ?? '').join('')
  const result = new Map()
  const marker = /\[\[\[(\d+)\]\]\]\s*([\s\S]*?)(?=\s*\[\[\[\d+\]\]\]|$)/g
  for (const match of translated.matchAll(marker)) result.set(Number(match[1]), professionalize(match[2], values[Number(match[1])] ?? ''))
  if (result.size !== values.length) {
    throw new Error(`marker mismatch: expected ${values.length}, received ${result.size}`)
  }
  return values.map((_, index) => result.get(index) ?? '')
}

async function translateOne(value) {
  const url = new URL('https://translate.googleapis.com/translate_a/single')
  url.searchParams.set('client', 'gtx')
  url.searchParams.set('sl', 'en')
  url.searchParams.set('tl', 'zh-CN')
  url.searchParams.set('dt', 't')
  url.searchParams.set('q', value)
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(30000) })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const json = await response.json()
      return professionalize((json[0] ?? []).map((part) => part?.[0] ?? '').join(''), value)
    } catch (error) {
      if (attempt === 5) throw error
      await new Promise((resolve) => setTimeout(resolve, attempt * 1000))
    }
  }
  return ''
}

async function withRetry(batch) {
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      return await translateBatch(batch)
    } catch {
      if (attempt === 4) {
        const out = []
        for (const value of batch) out.push(await translateOne(value))
        return out
      }
      await new Promise((resolve) => setTimeout(resolve, attempt * 800))
    }
  }
  return []
}

await fs.mkdir(OUTPUT_DIR, { recursive: true })
const all = new Set()
for (const file of (await fs.readdir(XML_DIR)).filter((name) => name.endsWith('.xml'))) {
  const xml = await fs.readFile(path.join(XML_DIR, file), 'utf8')
  for (const value of extractDescriptions(xml)) all.add(value)
}

let translated = {}
for (const cachePath of [CHECKPOINT, OUTPUT_JSON]) {
  try {
    const cacheText = await fs.readFile(cachePath, 'utf8')
    translated = JSON.parse(cacheText.replace(/^\uFEFF/, ''))
    break
  } catch {
    translated = {}
  }
}
const pending = [...all].filter((value) => !translated[value]).sort((a, b) => a.localeCompare(b))
const batches = makeBatches(pending)
console.log(`Descriptions: ${all.size}; cached: ${all.size - pending.length}; pending: ${pending.length}; batches: ${batches.length}`)

await fs.writeFile(SOURCE_JSON, JSON.stringify([...all].sort((a, b) => a.localeCompare(b)), null, 2), 'utf8')
if (extractOnly) process.exit(0)
if (emitOnly && pending.length > 0) throw new Error(`Translation cache is incomplete: ${pending.length} descriptions missing`)

let completed = 0
for (const batch of batches) {
  const output = await withRetry(batch)
  batch.forEach((value, index) => {
    translated[value] = output[index]
  })
  completed += batch.length
  if (completed % 100 < batch.length || completed === pending.length) {
    console.log(`Translated ${completed}/${pending.length}`)
    await fs.writeFile(CHECKPOINT, JSON.stringify(translated, null, 2), 'utf8')
  }
  await new Promise((resolve) => setTimeout(resolve, 120))
}

const entries = [...all]
  .map((en) => [en, professionalize(translated[en], en)])
  .filter(([, zh]) => zh)
  .sort(([a], [b]) => a.localeCompare(b))
const audit = Object.fromEntries(entries)
await fs.writeFile(OUTPUT_JSON, JSON.stringify(audit, null, 2), 'utf8')

const lines = [
  '/** Pretranslated descriptions from all built-in symbols files. */',
  'export const DESCRIPTION_ZH: Readonly<Record<string, string>> = {',
]
for (const [en, zh] of entries) lines.push(`  ${JSON.stringify(en)}: ${JSON.stringify(zh)},`)
lines.push('}', '')
await fs.writeFile(OUTPUT_TS, lines.join('\n'), 'utf8')
await fs.writeFile(OUTPUT_RUNTIME_JSON, JSON.stringify(audit), 'utf8')
console.log(`Wrote ${entries.length} description translations`)
