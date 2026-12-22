/** 站点内置的变频器资料（public/data/converter/），按需加载并缓存 */
import type { DeviceDefinition } from './devices'
import type { FaultCodeBook } from './faultCodes'
import type { ConverterSide } from './flt'

const BASE = `${import.meta.env.BASE_URL}data/converter/`

let bookPromise: Promise<FaultCodeBook> | null = null
const devicePromises = new Map<string, Promise<DeviceDefinition>>()

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`加载 ${url} 失败：HTTP ${response.status}`)
  return (await response.json()) as T
}

export function loadFaultCodeBook(): Promise<FaultCodeBook> {
  bookPromise ??= fetchJson<FaultCodeBook>(`${BASE}fault-codes.json`).catch((error) => {
    bookPromise = null
    throw error
  })
  return bookPromise
}

/** 型号 + 侧别对应的 .dev 定义（构建脚本已转为 JSON） */
export function loadDeviceDefinition(profileKey: string, side: ConverterSide): Promise<DeviceDefinition> {
  const key = `${profileKey}-${side}`
  let promise = devicePromises.get(key)
  if (!promise) {
    promise = fetchJson<DeviceDefinition>(`${BASE}devices/${key}.json`).catch((error) => {
      devicePromises.delete(key)
      throw error
    })
    devicePromises.set(key, promise)
  }
  return promise
}
