import { execSync } from 'node:child_process'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const git = (cmd: string): string => {
  try {
    return execSync(cmd, { encoding: 'utf8' }).trim()
  } catch {
    return ''
  }
}

/** 构建期注入的版本信息（git 不可用时字段为空串，页面自动隐藏对应行） */
const buildInfo = {
  hash: git('git rev-parse --short HEAD'),
  branch: git('git rev-parse --abbrev-ref HEAD'),
  commits: git('git rev-list --count HEAD'),
  firstCommitAt: git('git log --reverse --format=%cI').split('\n')[0] ?? '',
  builtAt: new Date().toISOString(),
}

// https://vite.dev/config/
export default defineConfig({
  base: '/symbols/',
  plugins: [react()],
  define: {
    __APP_BUILD_INFO__: JSON.stringify(buildInfo),
  },
  server: {
    port: 5175,
  },
})
