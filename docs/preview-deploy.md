# 预览部署（阿里云 ESA「函数和 Pages」）

`.github/workflows/preview.yml` 会在以下两种情况自动构建并部署站点：

| 触发 | 部署到的 ESA 项目（默认名） | 访问地址来自仓库变量 | 说明 |
| --- | --- | --- | --- |
| 推送到 `main`，或在 Actions 页手动运行（只认 main） | `turbine-symbols` | `ESA_MAIN_URL` | 始终是 main 最新提交 |
| 本仓库分支发起的 PR（新建 / 推送新提交 / 重新打开） | `turbine-symbols-pr` | `ESA_PR_URL` | 所有 PR 共用，显示最近一次部署；PR 下自动维护一条预览评论 |

站点 base 是 `/symbols/`，所以访问地址是 `https://<绑定的域名>/symbols/`；根路径会自动跳转过去。
构建命令是 `npm run build:esa`：产物输出到 `.esa/site/symbols/`，再生成根路径跳转页 `.esa/site/index.html`。

没有配置凭据时工作流直接跳过，不影响 CI。fork 发起的 PR 拿不到仓库 secrets，也不会部署。

## 一次性配置

以下操作都在你自己的阿里云与 GitHub 账号里完成。AccessKey 只填进 GitHub Secrets，不要写进仓库、提交信息或聊天记录。

1. **开通 ESA 与「函数和 Pages」**：免费版即可（见下文“额度”）。
2. **准备站点与域名**：在 ESA 控制台添加一个站点（你自己的域名）。要让中国内地用户走内地节点，加速区域需选
   “中国内地”或“全球”，这要求域名已完成 ICP 备案；选“全球（不含中国内地）”无需备案，但内地访问会走海外节点。
3. **创建专用 RAM 用户**：在 RAM 控制台新建一个只用于部署的用户，授予 `AliyunESAFullAccess`（或按需收窄），
   为它创建 AccessKey。
4. **GitHub 仓库设置** → Settings → Secrets and variables → Actions：
   - Secrets：`ESA_ACCESS_KEY_ID`、`ESA_ACCESS_KEY_SECRET`
   - Variables（可选，但建议配置）：
     - `ESA_MAIN_URL`：main 预览的域名，例如 `https://symbols.example.com`
     - `ESA_PR_URL`：PR 预览的域名，例如 `https://symbols-pr.example.com`
     - `ESA_MAIN_PROJECT` / `ESA_PR_PROJECT`：ESA 项目名，默认 `turbine-symbols` / `turbine-symbols-pr`
     - `ESA_KEEP_VERSIONS`：每个项目保留的旧版本数，默认 3
5. **首次部署**：在 Actions 页选择 “Preview (Alibaba Cloud ESA)” → Run workflow（分支选 main），会自动创建
   `turbine-symbols` 项目；随后任意 PR 推送一次提交，会创建 `turbine-symbols-pr` 项目。
6. **绑定域名**：ESA 控制台 → 边缘计算和 AI → 函数和Pages → 进入项目 → 域名，分别为两个项目添加第 4 步里的
   子域名（必须是该 ESA 站点下的子域名）。绑定后访问 `https://<域名>/symbols/`。

## 额度与限制（免费版，以控制台为准）

- 每个项目最多保留 5 个代码版本。每次部署都会新建一个版本，所以工作流在部署前运行
  `scripts/esa-prune-versions.mjs`：正在生效的版本一律保留，其余只留最新 `ESA_KEEP_VERSIONS` 个。
- 最多 20 个函数 / Pages 项目、每天 10 万次请求（官方页面所列的免费模式额度）。本方案固定只用两个项目。
- 项目自带的默认测试域名需要带 token 访问、token 60 分钟有效，不适合分享，所以要绑定自己的子域名。
- 「函数和 Pages」只有测试（staging）和生产（production）两个环境，测试环境要改 hosts 指向测试 IP 才能访问，
  因此两个预览都部署到各自项目的 production 环境。
- ESA 没有类似 Vercel 的“每个 PR 一个独立地址”，这里用一个共用的 PR 预览项目代替；
  评论里会注明当前部署的是哪个提交。

## 排查

- 工作流日志里 “Prune old ESA versions” 出现 `InvalidAccessKeyId` 等警告：检查两个 Secrets 是否填对、
  RAM 用户是否有 ESA 权限。
- “Deploy to ESA” 失败：看 esa-cli 的报错；版本数超限时可在 ESA 控制台手动删除旧版本后重新运行。
- 本地手动部署（需先 `npm run build:esa`，凭据通过环境变量传入）：

  ```bash
  npx esa-cli@1.0.14 deploy --name turbine-symbols-pr --assets ./.esa/site --environment production --no-preview
  ```
