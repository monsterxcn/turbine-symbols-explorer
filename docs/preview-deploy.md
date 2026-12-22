# 预览部署（阿里云 ESA「函数和 Pages」）

`.github/workflows/preview.yml` 把站点部署到一个 ESA 项目（默认 `turbine-symbols`），绑定一个子域名，
例如 `https://symbols.example.com`：

| 触发 | 访问地址 | 说明 |
| --- | --- | --- |
| 推送到 `main`，或在 Actions 页手动运行（只认 main） | `https://symbols.example.com/` | 始终是 main 最新提交 |
| 本仓库分支发起的 PR（新建 / 推送新提交 / 重新打开） | `https://symbols.example.com/<提交短哈希>/` | 每个提交一个目录，互不覆盖；PR 下自动维护一条预览评论 |

没有配置凭据时工作流直接跳过，不影响 CI。fork 发起的 PR 拿不到仓库 secrets，也不会部署。

## 工作原理

ESA 每次部署都要上传整个静态目录，而且无法从 ESA 取回已部署的内容，所以整站另存在本仓库的 `esa-site` 分支：

1. 构建：main 用 `vite build --base /`，PR 用 `vite build --base /<短哈希>/`，产物在 `.esa/build/`。
2. 取出 `esa-site` 分支的整站到 `.esa/site/`（首次部署时为空）。
3. `scripts/esa-assemble.mjs` 增量更新：
   - main：换掉根路径下的旧构建，保留所有预览目录；
   - PR：写入 `/<短哈希>/`，登记到 `previews.json`（提交、PR 号、分支、部署时间）。
   - 然后清理：已关闭 PR 的预览删除；每个 PR 只留最新 `ESA_PREVIEWS_PER_PR` 个提交（默认 3）；
     预览总数超过 `ESA_PREVIEWS_MAX`（默认 20）时删最旧的。
4. `scripts/esa-prune-versions.mjs` 删除 ESA 上未生效的旧版本，然后 `esa-cli deploy` 部署整站。
5. 把 `.esa/site/` 作为一个无父提交强制推回 `esa-site`（不累积历史；各次构建中相同的数据文件在 git 里只存一份）。

两个部署同时进行时，后推回 `esa-site` 的会因 `--force-with-lease` 失败，于是重新取出、组装、部署（最多 3 次），
保证最终部署的整站同时包含两边的内容。同一 PR 的新提交会取消该 PR 还在进行的旧部署。

已关闭 PR 的预览在下一次任意部署（main 或其他 PR）时删除，不单独触发部署。

## 一次性配置

以下操作都在你自己的阿里云与 GitHub 账号里完成。AccessKey 只填进 GitHub Secrets，不要写进仓库、提交信息或聊天记录。

1. **开通 ESA 与「函数和 Pages」**：免费版即可（见下文“额度”）。
2. **准备站点与域名**：在 ESA 控制台添加一个站点（你自己的域名）。要让中国内地用户走内地节点，加速区域需选
   “中国内地”或“全球”，这要求域名已完成 ICP 备案；选“全球（不含中国内地）”无需备案，但内地访问会走海外节点。
3. **创建专用 RAM 用户**：在 RAM 控制台新建一个只用于部署的用户，授予 `AliyunESAFullAccess`（或按需收窄），
   为它创建 AccessKey。
4. **GitHub 仓库设置** → Settings → Secrets and variables → Actions：
   - Secrets：`ESA_ACCESS_KEY_ID`、`ESA_ACCESS_KEY_SECRET`
   - Variables：
     - `ESA_SITE_URL`（建议配置）：绑定的域名，例如 `https://symbols.example.com`，用于 PR 评论里的链接
     - `ESA_PROJECT`：ESA 项目名，默认 `turbine-symbols`
     - `ESA_PREVIEWS_PER_PR`：每个 PR 保留的提交预览数，默认 3
     - `ESA_PREVIEWS_MAX`：预览总数上限，默认 20
     - `ESA_KEEP_VERSIONS`：ESA 上保留的旧版本数，默认 3
5. **允许工作流推送 `esa-site` 分支**：工作流里已声明 `contents: write`，一般无需改设置；如果给仓库加了分支保护
   或规则集，不要把 `esa-site` 包含进去，工作流需要强制推送它。
6. **首次部署**：在 Actions 页选择 “Preview (Alibaba Cloud ESA)” → Run workflow（分支选 main），会自动创建
   ESA 项目和 `esa-site` 分支。
7. **绑定域名**：ESA 控制台 → 边缘计算和 AI → 函数和Pages → 进入项目 → 域名，添加第 4 步里的域名
   （必须是该 ESA 站点本身或其下的子域名）；也可以在仓库目录里运行 `esa-cli domain add <域名>`
   （项目名取自 `esa.jsonc`）。
8. **CNAME 接入的站点还要改 DNS**：绑定后 ESA 会为该域名生成一条记录（类型 A/AAAA、业务为函数，
   `ListRecords` 里看不到，要在控制台的记录详情或 `GetRecord` 里看），其中给出 CNAME 目标，形如
   `<域名>.a2.initah.com`。到域名的 DNS 服务商处把该主机记录设为 CNAME 指向它。NS 接入的站点不需要这一步。
9. **HTTPS 证书**：ESA 控制台 → 站点 → SSL/TLS → 边缘证书，为该域名申请免费证书（需要上一步的 CNAME 已生效）
   或上传自己的证书。证书生效前只能用 http 访问。

## 额度与限制（免费版，以控制台为准）

- 每个项目最多保留 5 个代码版本。每次部署都会新建一个版本，所以部署前先删除未生效的旧版本，只留最新
  `ESA_KEEP_VERSIONS` 个。
- 每天 10 万次请求（官方页面所列的免费模式额度），本方案只用一个项目。
- 每次部署上传整站：一次构建约 16 MB / 20 个文件（主要是 `data/` 下的程序表 XML），main 加 20 个预览约
  340 MB / 420 个文件。第三方文章提到 Pages 单次最多 2000 个文件、单文件 25 MB、整包 1 GB，官方页面未列出，
  调大 `ESA_PREVIEWS_MAX` 前请先确认。
- 项目自带的默认测试域名需要带 token 访问、token 60 分钟有效，不适合分享，所以要绑定自己的子域名。
- 预览与 main 同域名，浏览器本地存储在它们之间共享：显示设置、数据源选择，以及 AI 助手里保存的配置
  （包括 API Key）。预览只部署本仓库分支的代码，但审阅不熟悉的 PR 预览前仍应留意这一点。

## 排查

- 日志里出现 `InvalidAccessKeyId` 等警告：检查两个 Secrets 是否填对、RAM 用户是否有 ESA 权限。
- esa-cli 部署失败：看它的报错；版本数超限时可在 ESA 控制台手动删除旧版本后重新运行。
- 推回 `esa-site` 失败且不是并发冲突：检查分支保护规则（见第 5 步）。
- 整站内容不对：在 main 上手动运行一次工作流，会以 `esa-site` 为准重新部署。`esa-site` 分支本身损坏时可以
  删掉它再手动运行，从空站点重建（已有的 PR 预览需各推一次新提交）。
- 本地组装与部署（凭据通过环境变量传入；不设 `OPEN_PRS` 时只按数量清理）：

  ```bash
  npx vite build --base / --outDir .esa/build --emptyOutDir
  ```

  ```bash
  SITE_DIR=.esa/site BUILD_DIR=.esa/build MODE=main COMMIT_SHA=$(git rev-parse HEAD) node scripts/esa-assemble.mjs
  ```

  ```bash
  npx esa-cli@1.0.14 deploy --name turbine-symbols --assets ./.esa/site --environment production --no-preview
  ```
