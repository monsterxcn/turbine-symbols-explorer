# 本地检修资料知识包

检修资料源目录为：

`C:\Users\Monstx\WPSDrive\492232973\WPS云盘\检修资料`

当前实现采用本地索引和轻量检索，不把 10.7 GB 原始资料直接放进模型上下文，也不自动上传第三方服务。

## 生成索引

使用工作区提供的 Python 运行时，在仓库外或 `tmp/` 中生成输出：

```powershell
$py = 'C:\Users\Monstx\.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe'
& $py scripts/build-knowledge-index.py `
  'C:\Users\Monstx\WPSDrive\492232973\WPS云盘\检修资料' `
  'D:\local\turbine-maintenance-knowledge' `
  --shard-bytes 67108864
```

输出包括 `manifest.json` 和一个或多个 `chunks*.ndjson`。脚本不会复制源文件；文本、PDF、DOCX、XLSX、PPTX
会尽量提取正文并保留页/段落/工作表定位。没有可提取正文的 PDF 标记为 `ocr-required`；图片会区分为现场照片、
图纸和截图的 `visual-review-required`，或程序目录中的 `software-image-asset`，不再把软件图标计入 OCR 文档。
旧 Office 格式以及 EXE、DLL、JAR、ZIP 等程序或压缩文件只保留元数据，避免把二进制误当维修事实。某个文档局部结构损坏但仍有可读内容时
标记为 `partial-extraction`，并在 manifest 的 `error` 字段保存原因；完全无法读取正文时标记为 `parse-error`，
不会把错误文本伪装成知识片段。以 `~$` 开头的 Office 临时文件标记为 `temporary-file`，不参与检索。

manifest 还记录 `duplicateGroups`、`duplicateFiles` 以及每个文件的 `duplicateGroup`/`duplicateOf`，这些只表示
SHA-256 完全相同，不代表内容相近或版本等价。schema v2 还会写入两类**待人工核实**关系：

- `nearDuplicateCandidates`：从本地提取文本生成固定大小的抽样指纹后，发现重叠度较高且文件名主题相关的
  非完全相同文件。
  数字、日期和版本号会先归一化，所以它适合找出“主要内容相同但有少量改动”的资料；它不是逐字比对，不证明
  两份文件相同、等价、适用同一机型或可互相替代。源码、软件元数据、配置/录波文本和其他非检修文档不参与
  此候选；文件名主题门槛也会排除正文高度相似但主题不同的 Office 公共模板，过大的指纹桶仍会跳过。
- `versionReviewCandidates`：仅当规范化文件名一致且文件名中存在单一明确版本线索时才产生。版本线索不同为
  `version-difference-candidate`；线索相同但 SHA-256 不同为 `version-conflict-candidate`。两类都只提示复核，
  不会推断哪份更新、更正确或仍生效。当前只接受**单一且明确的文件名版本线索**；正文里同时提到多个历史版本
  不会被当作该文件版本，以免把手册内容误报为版本冲突。

候选始终带两条相对路径、观察到的版本线索/重叠估计、生成依据和 `requiresReview=true`。应逐项确认厂家、
机型、程序版本、生效日期和现场配置；候选不会改变检索排序、资料引用或 AI 对资料适用性的判断。为防止通用
封面/模板造成组合爆炸，生成器会忽略出现在过多文件中的指纹桶，并限制候选集合；manifest 的
`*CandidatesTruncated=true` 表示候选生成受到了这一保护约束，绝不能把结果当作完整穷尽审计。

当前完整 v2 验证包（2026-09-01，`tmp/knowledge-v2-ocr-classified-20260901`）扫描 4501 个文件、
10,711,604,689 字节，使用 1200 字符切块与 120 字符重叠生成 203658 个切块；正文提取 1238、扫描 PDF
待 OCR 23、现场照片/图纸图片待视觉审阅 222、软件图片资产 607、二进制元数据 2313、空或不可读 93、
部分提取 1、临时文件 1、解析失败 3。精确重复 586 组、1468 个
文件；近似文本候选 6 对、版本候选 0 对，两类保护上限均未触发。版本候选为 0 只表示保守规则未发现满足条件
的文件对，不表示资料库没有版本差异。

验证包约 180.7 MiB，按约 64 MiB 分成 3 个正文分片，全部分片已分别通过 schema、来源路径、SHA-256 和
切块数严格加载测试。浏览器会按 manifest 顺序逐个流式严格解码分片，不会以 `Promise.all(File.text())` 同时
读取并拼接全部正文；加载前后会拒绝未知、重复、大小不符或与 manifest/OCR 来源不一致的分片。当前完整包的
受控上限为 192 MiB，实测在本机浏览器加载 203658 个切块约 1.27 秒。这个结果只代表该机器和该包，解析后的
切块仍会保留于当前页面内存，不能据此推断低内存或通用性能。6 对关系仍只是算法生成的人工复核队列，尚未逐项
确认厂家、机型、版本、生效日期和现场适用性；不能把这次生成称为完整人工审计，也不能据此自动合并资料。

## 网页加载、报告和 AI 引用

“关于 → 本地检修资料”选择索引目录。浏览器只在当前页面内存中保存切块，点击“清除”后释放；原始资料仍在本机。
诊断报告和 AI 上下文会把命中的片段放在“本地检修资料引用”区，并保留 `[资料：相对路径 · 原始定位]`。
报告只使用当前案例已经解析的故障码、报警标识和信号名检索，不能让“故障”“报警”“Observer”等通用词单独
提升无关文件。只有带原始引用的片段可以作为检修资料事实，而且只供人工核对；它不是实测数据、程序事实、厂家
定值证明或根因结论。

未加载知识包时，报告会写明资料没有参与本轮判断；已加载但没有明确锚点命中时，必须写“资料未覆盖当前可识别
线索”，不能编造页码、章节、阈值或检修步骤。部分分片、部分提取、未校对 OCR、完整重复和近似文本/版本候选
都会连同命中一并显示限制。采用资料前仍须回看原文件并确认厂家、机型、程序版本、生效日期和现场配置。

当前浏览器对所选 `manifest.json + chunks*.ndjson` 的总正文有 192 MiB、30 万切块防护上限；完整资料仍建议
按机型、部件和常用主题生成精选包，减少当前页面保留的检索切块。当前索引已实现精确重复、近似文本/版本关系
候选和错误恢复元数据。生成器支持 `--shard-bytes 50000000` 输出 `chunks-0001.ndjson` 等分片，网页可选择一个
或多个分片并显示已加载切块数与完整包切块数；只加载部分分片时，AI 必须按“资料未完整加载”处理。真实批量 OCR
引擎接入、代表页误差评估和本地只读服务仍需继续实现，并且必须保留原始出处。

## 本地 OCR 旁车

索引器不绑定某个 OCR 产品，也不会把资料上传给第三方。可使用任意**本地** OCR 引擎生成 UTF-8 JSON，再通过
`--ocr-sidecar` 导入：

```powershell
& $py scripts/build-knowledge-index.py `
  'C:\Users\Monstx\WPSDrive\492232973\WPS云盘\检修资料' `
  'D:\local\turbine-maintenance-knowledge' `
  --ocr-sidecar 'D:\local\maintenance-ocr.json' `
  --shard-bytes 67108864
```

旁车格式见 `docs/ocr-sidecar.schema.json`。最小示例：

```json
{
  "schemaVersion": 1,
  "engine": { "name": "本地 OCR 引擎", "version": "实际版本", "languages": ["zh-Hans", "en"] },
  "documents": [{
    "relativePath": "变桨/某扫描手册.pdf",
    "sha256": "源文件的 64 位 SHA-256",
    "pages": [{
      "page": 1,
      "text": "本地识别出的正文",
      "meanConfidence": 0.82,
      "reviewed": false
    }]
  }]
}
```

导入前会核对路径不能越出资料根目录、源文件必须存在、仅允许 PDF/图片、SHA-256 完全一致、PDF 页码不越界、
页码不重复、置信度位于 0 到 1，以及人工校对状态是布尔值。任一项不合法都会让构建失败，不会静默套用到
同名或已变化的文件。成功导入后，manifest 记录引擎、语言、导入页数、人工校对页数和最低页置信度；每个 chunk
也保留同样的页级来源。

`reviewed=true` 只能在人工对照原始页面后填写，不能由 OCR 引擎置信度自动推导。未校对 OCR 的检索权重低于
原生文本，引用会显示“OCR 未校对”和置信度，AI 上下文会禁止直接采信其中的型号、数值、单位、阈值和接线关系。
即使字符识别正确，电气图中的线路拓扑、触点对应和空间关系也必须回看原页，不能从 OCR 字符顺序推断。

系统和项目生产依赖没有预装 OCR 引擎或中文语言包；本机有 Poppler 可按页渲染 PDF，后续仅在 `tmp/` 隔离目录
安装 RapidOCR 做了单页验证。因此现阶段已经完成安全的本地生成、导入、校验、检索降权和引用警告，但尚未批量
生成真实 OCR 文本。批处理前仍需用代表性的中文、英文、表格和电气图页面评估字符错误率及页级定位，并对用于
诊断的关键页人工复核。

### 可选 RapidOCR 本地生成器

仓库提供 `scripts/generate-ocr-sidecar.py`。它不会联网或上传源文件；PDF 使用本地 Poppler 逐页渲染，图片直接读取，
识别结果按源文件 SHA-256 和页码写入旁车。安装可隔离在任意本地目录，不进入网站生产依赖：

```powershell
& $py -m pip install --target 'D:\local\rapidocr-runtime' rapidocr-onnxruntime
& $py scripts/generate-ocr-sidecar.py `
  'C:\Users\Monstx\WPSDrive\492232973\WPS云盘\检修资料' `
  'D:\local\maintenance-ocr.json' `
  --runtime 'D:\local\rapidocr-runtime' `
  --input '变桨/某扫描手册.pdf' `
  --dpi 180
```

`--input` 可重复提供多个相对路径；PDF 默认处理全部页，`--pages 1,3-5` 可限定页码。生成器逐页在 stderr 输出文件、
页码、文本块数、平均置信度和耗时，最后用原子替换写入 UTF-8 JSON；路径越界、重复输入、无文本、PDF 页码越界、
渲染失败或本地引擎缺失都会失败。所有生成页固定为 `reviewed=false`，生成器不会因为平均置信度高而自动标为已校对。

真实一页安全链图试验使用 RapidOCR 1.4.4、180 DPI，约 2 秒识别 50 个文本块，平均置信度约 98.7%。中文“塔底、
机舱、复位”和多数 `210K4`、`X12`、`24V` 可识别，但仍将 `AIXS4` 识别为 `A1XS4`、`I10/I11` 识别为
`110/111`。这些正是设备与端子识别中的高风险错误，证明平均置信度不能替代逐页人工复核。试验旁车只位于
`tmp/ocr-real-sample`，未并入完整知识包。
