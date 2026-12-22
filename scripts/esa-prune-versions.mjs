// 部署前清理阿里云 ESA「函数和 Pages」项目的旧代码版本。
// ESA 免费版每个项目最多保留 5 个版本，预览每次部署都会新建一个版本，满了以后部署会失败。
// 规则：正在 staging / production 生效的版本一律保留，其余按创建时间只保留最新 ESA_KEEP_VERSIONS 个（默认 3）。
//
// 由 .github/workflows/preview.yml 调用；依赖 esa-cli 同款的 @alicloud/openapi-client，
// 安装在 ESA_TOOLS_DIR（默认 .esa/tools），不进项目依赖。API 调用方式与 esa-cli 1.0.14 的 src/libs/apiService.ts 一致。
//
// 环境变量：ESA_ACCESS_KEY_ID、ESA_ACCESS_KEY_SECRET（必需）、ESA_PROJECT（必需）、
//           ESA_KEEP_VERSIONS、ESA_ENDPOINT（默认国内站 esa.cn-hangzhou.aliyuncs.com）、ESA_TOOLS_DIR
// 清理失败只输出警告、不中断部署：真正超出版本上限时 esa-cli deploy 会给出明确错误。
import { createRequire } from 'node:module'
import path from 'node:path'

const { ESA_ACCESS_KEY_ID, ESA_ACCESS_KEY_SECRET, ESA_PROJECT } = process.env
const keep = Number(process.env.ESA_KEEP_VERSIONS ?? 3)
const endpoint = process.env.ESA_ENDPOINT || 'esa.cn-hangzhou.aliyuncs.com'
const toolsDir = path.resolve(process.env.ESA_TOOLS_DIR ?? '.esa/tools')

const warn = (message) => console.log(`::warning title=ESA 版本清理::${message}`)

if (!ESA_ACCESS_KEY_ID || !ESA_ACCESS_KEY_SECRET || !ESA_PROJECT) {
  console.error('缺少 ESA_ACCESS_KEY_ID、ESA_ACCESS_KEY_SECRET 或 ESA_PROJECT')
  process.exit(1)
}
if (!Number.isInteger(keep) || keep < 1) {
  console.error(`ESA_KEEP_VERSIONS 必须是正整数，当前为 ${process.env.ESA_KEEP_VERSIONS}`)
  process.exit(1)
}

const OpenApi = createRequire(path.join(toolsDir, 'package.json'))('@alicloud/openapi-client')
const client = new OpenApi.default(
  new OpenApi.Config({ accessKeyId: ESA_ACCESS_KEY_ID, accessKeySecret: ESA_ACCESS_KEY_SECRET, endpoint }),
)
const toMap = function () {
  return this
}

async function call(action, { method = 'GET', query, body } = {}) {
  const params = {
    action,
    version: '2024-09-10',
    protocol: 'https',
    method,
    authType: 'AK',
    bodyType: 'json',
    reqBodyType: body ? 'formData' : 'json',
    style: 'RPC',
    pathname: '/',
    toMap,
  }
  const request = new OpenApi.OpenApiRequest(body ? { body } : { query })
  const response = await client.callApi(params, request, { toMap })
  return response.body ?? {}
}

async function main() {
  let routine
  try {
    routine = await call('GetRoutine', { query: { Name: ESA_PROJECT } })
  } catch (error) {
    const code = String(error.code ?? error.message)
    // 首次部署时项目还不存在，esa-cli deploy 会自动创建；其他错误（如凭据无效）给出警告
    const missing = /NotFound|NotExist/i.test(code) && !/AccessKey|Signature|Forbidden|Auth|Permission/i.test(code)
    if (missing) console.log(`项目 ${ESA_PROJECT} 尚不存在，跳过清理（${code}）`)
    else warn(`读取项目 ${ESA_PROJECT} 失败，跳过清理：${code}`)
    return
  }

  const deployed = new Set(
    (routine.Envs ?? []).flatMap((env) => (env.CodeDeploy?.CodeVersions ?? []).map((item) => item.CodeVersion)),
  )

  const versions = []
  for (let page = 1; page <= 20; page++) {
    const body = await call('ListRoutineCodeVersions', {
      method: 'POST',
      body: { Name: ESA_PROJECT, PageNumber: page, PageSize: 50 },
    })
    const items = body.CodeVersions ?? []
    versions.push(...items)
    if (items.length === 0 || versions.length >= (body.TotalCount ?? 0)) break
  }

  const time = (item) => Date.parse(item.CreateTime ?? '') || 0
  const candidates = versions
    .filter((item) => item.CodeVersion && item.CodeVersion !== 'unstable')
    .sort((a, b) => time(b) - time(a))
  const stale = candidates.slice(keep).filter((item) => !deployed.has(item.CodeVersion))

  console.log(
    `项目 ${ESA_PROJECT}：共 ${candidates.length} 个版本，生效中 ${[...deployed].join('、') || '无'}，` +
      `保留最新 ${keep} 个，删除 ${stale.length} 个`,
  )
  for (const item of stale) {
    try {
      await call('DeleteRoutineCodeVersion', { query: { Name: ESA_PROJECT, CodeVersion: item.CodeVersion } })
      console.log(`已删除版本 ${item.CodeVersion}（${item.CreateTime ?? '创建时间未知'}）`)
    } catch (error) {
      warn(`删除版本 ${item.CodeVersion} 失败：${error.code ?? error.message}`)
    }
  }
}

main().catch((error) => {
  warn(`清理旧版本失败，继续部署：${error.code ?? error.message}`)
})
