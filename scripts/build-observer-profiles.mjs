import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const sourceRoot = process.argv[2]
const outputPath = resolve(process.argv[3] || 'src/data/observerProfiles.json')

if (!sourceRoot) {
  throw new Error('Usage: node scripts/build-observer-profiles.mjs <Observer software folder> [output.json]')
}

const profiles = [
  {
    id: 'longyuan-gen3-v231',
    folder: 'Observer V2.3.1 b（三期）',
    label: '龙源三代 2.0MW',
    observerVersion: 'Observer V2.3.1 b（三期）',
    equipment: '龙源第三代 2.0MW 变流器',
    manual: '龙源-国电龙源电气2.0MW变流器故障排查手册V1.0',
    manualSource: '变频器/龙源-国电龙源电气2.0MW变流器故障排查手册V1.0.pdf',
    files: ['afe_v2.0.dev', 'inu_v2.0.dev'],
  },
  {
    id: 'longyuan-retrofit-v241',
    folder: 'Observer V2.4.1（二期）',
    label: '龙源二代技改 2.1MW',
    observerVersion: 'Observer V2.4.1（二期）',
    equipment: '龙源改造后 2.1MW 双馈变流器',
    manual: '龙源-2.1MW双馈变流器改造后故障排查手册',
    manualSource: '变频器/龙源-2.1MW双馈变流器改造后故障排查手册.pdf',
    files: ['afe_v2.0.dev', 'inu_v2.0.dev'],
  },
  {
    id: 'longyuan-new-v320',
    folder: 'Observer20_V2.1Sishui（2024年HG06等陆续换型）',
    label: '龙源新变频器 1.5/2.0MW',
    observerVersion: 'Observer20 V2.1 Sishui',
    equipment: '国能龙源 1.5MW/2.0MW 新变频器',
    manual: '国能龙源电气1.5MW-2.0MW变流器故障排查手册V3.0',
    manualSource: '变频器/国能龙源电气1.5MW-2.0MW变流器故障排查手册V3.0.pdf',
    files: ['afe_v3.20.dev', 'inu_v3.20.dev'],
  },
]

const knownTypes = new Set(['signed', 'unsigned', 'float', 'bit'])

function parseDefinition(filePath, fileName) {
  const bytes = readFileSync(filePath)
  const text = new TextDecoder('gb18030').decode(bytes)
  const variables = []
  const device = {}
  let section = ''
  let fields = {}

  const number = (value) => {
    if (value == null || value === '') return undefined
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : undefined
  }
  const flush = () => {
    if (section === 'device') Object.assign(device, fields)
    if ((section === 'par' || section === 'var') && fields.address) {
      const address = Number.parseInt(fields.address, 0)
      const type = (fields.type || '').toLowerCase()
      if (!Number.isFinite(address) || !knownTypes.has(type) || !fields.name) {
        throw new Error(`Invalid channel in ${fileName}: ${fields.name || fields.address || 'unknown'}`)
      }
      variables.push({
        section,
        name: fields.name,
        address,
        hint: fields.hint || '',
        unit: fields.unit || '',
        qbit: number(fields.qbit) ?? 0,
        ...(number(fields.min) == null ? {} : { min: number(fields.min) }),
        ...(number(fields.max) == null ? {} : { max: number(fields.max) }),
        type,
      })
    }
  }

  for (const originalLine of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = originalLine.trim()
    if (!line || line.startsWith(';') || line.startsWith('#')) continue
    const match = line.match(/^\[([^\]]+)\]$/)
    if (match) {
      flush()
      section = match[1].trim().toLowerCase()
      fields = {}
      continue
    }
    const equals = line.indexOf('=')
    if (equals > 0) fields[line.slice(0, equals).trim().toLowerCase()] = line.slice(equals + 1).trim()
  }
  flush()

  const cycleMicroseconds = Number(device.cycle)
  return {
    id: fileName.replace(/\.dev$/i, '').toLowerCase(),
    fileName,
    ...(Number.isFinite(cycleMicroseconds) ? { cycleMicroseconds } : {}),
    sha256: createHash('sha256').update(bytes).digest('hex'),
    variables,
  }
}

const output = profiles.map(({ folder, files, ...profile }) => ({
  ...profile,
  definitions: files.map((fileName) => parseDefinition(
    join(sourceRoot, folder, 'devices', fileName),
    fileName,
  )),
}))

mkdirSync(dirname(outputPath), { recursive: true })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, 'utf8')
console.log(`Wrote ${output.length} Observer profiles to ${outputPath}`)
