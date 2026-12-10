#!/usr/bin/env node
/**
 * 从 observer-native 仓库生成站点内置的龙源变频器资料（public/data/converter/）：
 *   devices/<型号>-<afe|inu>.json   各型号 Observer 软件附带的 .dev 设备定义（GB18030 → JSON）
 *   fault-codes.json               三份故障排查手册的故障代码转录
 *
 * 用法：node scripts/build-converter-data.mjs [observer-native 根目录]
 * 默认根目录为与本仓库同级的 ../observer-native。需要 Node 24+（直接加载 .ts 源码，与页面共用解析逻辑）。
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { decodeDeviceText, parseDeviceDefinition } from '../src/lib/converter/devices.ts'
import { CONVERTER_PROFILES } from '../src/lib/converter/faultCodes.ts'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const source = path.resolve(process.argv[2] ?? path.join(repo, '..', 'observer-native'))
const output = path.join(repo, 'public', 'data', 'converter')
mkdirSync(path.join(output, 'devices'), { recursive: true })

/** 每个条目一行，便于审阅数据变更 */
function writeDefinition(file, value) {
  const lines = value.items.map((item) => `    ${JSON.stringify(item)}`)
  const head = JSON.stringify({ source: value.source, metadata: value.metadata })
  writeFileSync(file, `${head.slice(0, -1)},\n  "items": [\n${lines.join(',\n')}\n  ]\n}\n`)
}

for (const profile of CONVERTER_PROFILES) {
  for (const side of ['afe', 'inu']) {
    const relative = path.posix.join('software', profile.folder, 'devices', `${side}_v${profile.revision}.dev`)
    const definition = parseDeviceDefinition(decodeDeviceText(readFileSync(path.join(source, relative))), relative)
    const target = path.join(output, 'devices', `${profile.key}-${side}.json`)
    writeDefinition(target, { source: `observer-native/${relative}`, ...definition })
    console.log(`${path.relative(repo, target)}  ${definition.items.length} 条`)
  }
}

const book = JSON.parse(readFileSync(path.join(source, 'data', 'fault_codes.json'), 'utf8'))
for (const key of ['manuals', 'profiles', 'codes']) {
  if (!book[key] || typeof book[key] !== 'object') throw new Error(`fault_codes.json 缺少 ${key}`)
}
for (const profile of CONVERTER_PROFILES) {
  const manual = book.profiles[profile.key]
  if (!manual || !book.manuals[manual] || !book.codes[manual]) throw new Error(`型号 ${profile.key} 没有对应手册`)
}
writeFileSync(path.join(output, 'fault-codes.json'), `${JSON.stringify(book, null, 1)}\n`)
const counts = Object.entries(book.codes).map(([manual, sides]) =>
  `${manual}: ${Object.entries(sides).map(([side, codes]) => `${side} ${Object.keys(codes).length}`).join(' / ')}`)
console.log(`public/data/converter/fault-codes.json  ${counts.join('；')}`)
