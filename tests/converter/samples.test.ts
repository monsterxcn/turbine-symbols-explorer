/**
 * 现场录波样本回归：样本不在仓库里（observer-native/debug 下的 SD 卡目录），
 * 目录不存在时整组跳过，因此 CI 上不运行；本机有样本时 npm test 会一并检查。
 * 可用环境变量 FLT_SAMPLES_DIR 指定其他样本目录。
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { definitionsByAddress, differingAddresses, type DeviceDefinition } from '../../src/lib/converter/devices'
import { profilesFor } from '../../src/lib/converter/faultCodes'
import { FltFormatError, parseFlt, readFltHeader } from '../../src/lib/converter/flt'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const SAMPLES =
  process.env.FLT_SAMPLES_DIR ?? path.join(ROOT, '..', 'observer-native', 'debug', '各版本变频器网关SD卡文件根目录')
const DEVICES = path.join(ROOT, 'public', 'data', 'converter', 'devices')

function fltFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return fltFiles(full)
    return /\.flt$/i.test(entry.name) ? [full] : []
  })
}

const definitions = new Map<string, DeviceDefinition>()
function definitionFor(key: string): DeviceDefinition {
  let definition = definitions.get(key)
  if (!definition) {
    definition = JSON.parse(readFileSync(path.join(DEVICES, `${key}.json`), 'utf8')) as DeviceDefinition
    definitions.set(key, definition)
  }
  return definition
}

const toArrayBuffer = (bytes: Buffer) => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer

describe.skipIf(!existsSync(SAMPLES))('现场录波样本', () => {
  it('每个文件要么按候选型号完整解析，要么以 FltFormatError 拒绝', { timeout: 300_000 }, () => {
    const files = fltFiles(SAMPLES)
    const rejected = new Map<string, number>()
    let parsed = 0
    for (const file of files) {
      const name = path.relative(SAMPLES, file)
      const buffer = toArrayBuffer(readFileSync(file))
      let header
      try {
        header = readFltHeader(buffer, name, buffer.byteLength)
      } catch (error) {
        expect(error, name).toBeInstanceOf(FltFormatError)
        const reason = String((error as Error).cause).replace(/\d+/g, 'N')
        rejected.set(reason, (rejected.get(reason) ?? 0) + 1)
        continue
      }

      const candidates = profilesFor(header.device)
      expect(candidates.length, `${name}：${header.device} 没有候选型号`).toBeGreaterThan(0)
      const indexes = candidates.map((profile) => {
        const definition = definitionFor(`${profile.key}-${header.side}`)
        const record = parseFlt(buffer, definition, name)
        expect(record.channels, name).toHaveLength(header.channelCount)
        // 现有四种型号的 .dev 都是 500 µs 控制周期，现场样本的采样分频都是 1
        expect(record.samplePeriodMs, name).toBe(0.5)
        if (header.revision === '2.0') expect(record.trailingBytes, name).toBe(3200)
        return definitionsByAddress(definition)
      })
      // v2.0 的两种型号在现场录波实际用到的地址上定义一致，未选择型号时也能换算
      expect(differingAddresses(indexes, header.addresses), name).toEqual([])
      parsed++
    }

    console.info(`现场样本：${files.length} 个，解析 ${parsed} 个，拒绝 ${files.length - parsed} 个`, Object.fromEntries(rejected))
    expect(parsed).toBeGreaterThan(0)
  })
})
