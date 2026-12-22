// 为 ESA 部署补一个根路径入口：站点 base 是 /symbols/（见 vite.config.ts），
// 产物由 npm run build:esa 输出到 .esa/site/symbols/，这里在 .esa/site/ 写一个跳转页。
import { existsSync, writeFileSync } from 'node:fs'

const site = new URL('../.esa/site/', import.meta.url)
if (!existsSync(new URL('symbols/index.html', site))) {
  console.error('缺少 .esa/site/symbols/index.html，请先运行 vite build --outDir .esa/site/symbols')
  process.exit(1)
}

writeFileSync(
  new URL('index.html', site),
  `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta http-equiv="refresh" content="0; url=./symbols/">
<title>风机程序表解析</title>
</head>
<body><a href="./symbols/">风机程序表解析 →</a></body>
</html>
`,
)
console.log('已生成 .esa/site/index.html（跳转到 /symbols/）')
