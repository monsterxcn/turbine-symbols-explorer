/** 构建期由 vite define 注入的版本信息（dev 模式同样可用；git 不可用时字段为空串） */
interface AppBuildInfo {
  hash: string
  branch: string
  commits: string
  firstCommitAt: string
  builtAt: string
}

declare const __APP_BUILD_INFO__: AppBuildInfo
