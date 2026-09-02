import { useMemo, useRef, useState, type ReactNode } from 'react'
import type { SymbolsDoc } from '../types'
import { useData } from '../lib/DataContextStore'
import { collectAlarms } from '../lib/alarms'
import { CHANNEL_GROUPS, channelsInGroup } from '../lib/channels'
import { ALARM_CATEGORY_ZH } from '../lib/zh'
import { loadAiProfiles, setActiveAiProfile } from '../lib/ai'
import { AiConfigDialog } from '../components/AiAssistant'
import { KnowledgeAudit } from '../components/KnowledgeAudit'
import { useKnowledge } from '../lib/KnowledgeContextStore'
import {
  updateSettings,
  useSettings,
  type AlarmDetailLayout,
  type StateGraphMode,
  type ThemeMode,
  type TraceLayout,
} from '../lib/settings'

interface Props {
  doc: SymbolsDoc
}

/* ============ 设置分段控件 ============ */

interface SegOption<T extends string> {
  value: T
  label: string
  /** 已列入规划、尚未实现的选项：可见但不可选 */
  planned?: boolean
}

function SettingRow<T extends string>({
  zh,
  en,
  value,
  options,
  onChange,
}: {
  zh: string
  en: string
  value: T
  options: SegOption<T>[]
  onChange: (value: T) => void
}) {
  return (
    <div className="setting-row">
      <div className="setting-label">
        <span>{zh}</span>
        <small className="en">{en}</small>
      </div>
      <div className="seg" role="radiogroup" aria-label={zh}>
        {options.map((option) => (
          <button
            key={option.value}
            className={`seg-item${value === option.value ? ' active' : ''}`}
            disabled={option.planned}
            aria-checked={value === option.value}
            role="radio"
            title={option.planned ? '规划中，敬请期待' : undefined}
            onClick={() => onChange(option.value)}
          >
            {option.label}
            {option.planned && <i>规划中</i>}
          </button>
        ))}
      </div>
    </div>
  )
}

/* ============ 说明折叠条目 ============ */

function DocNote({ title, en, children }: { title: string; en: string; children: ReactNode }) {
  return (
    <details className="doc-note">
      <summary>
        {title} <span className="en">{en}</span>
      </summary>
      <div className="doc-note-body">{children}</div>
    </details>
  )
}

/* ============ 关于页 ============ */

export function AboutPage({ doc }: Props) {
  const settings = useSettings()
  const [aiConfigOpen, setAiConfigOpen] = useState(false)
  const [knowledgePickError, setKnowledgePickError] = useState('')
  const knowledgeFileRef = useRef<HTMLInputElement>(null)
  const [aiProfiles, setAiProfiles] = useState(loadAiProfiles)
  const { sources, activeId } = useData()
  const activeSource = sources.find((source) => source.id === activeId)
  const knowledge = useKnowledge()

  const stats = useMemo(() => {
    const alarmGroups = collectAlarms(doc)
    const channelCounts = CHANNEL_GROUPS.map((meta) => ({
      meta,
      count: channelsInGroup(doc, meta.key).length,
    })).filter((item) => item.count > 0)
    return {
      machines: doc.machines,
      stateCount: doc.machines.reduce((n, machine) => n + machine.stateCount, 0),
      transitionCount: doc.machines.reduce((n, machine) => n + machine.transitionCount, 0),
      alarmGroups,
      alarmTotal: alarmGroups.reduce((n, group) => n + group.alarms.length, 0),
      channelCounts,
      channelTotal: doc.channels.length,
      translationCount: doc.translations.length,
    }
  }, [doc])

  const brand = doc.meta.brand === 'beckhoff' ? '倍福 Beckhoff（TwinCAT）' : '巴赫曼 Bachmann'

  const build = typeof __APP_BUILD_INFO__ === 'undefined' ? null : __APP_BUILD_INFO__
  const devDays = useMemo(() => {
    if (!build?.firstCommitAt) return null
    const start = new Date(build.firstCommitAt).getTime()
    const end = new Date(build.builtAt).getTime()
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null
    return Math.max(1, Math.round((end - start) / 86400000))
  }, [build])

  return (
    <div className="page page-about">
      <div className="page-head">
        <h1 className="ph-zh">关于</h1>
        <span className="ph-en">About</span>
        <span className="ph-extra">{doc.meta.version}</span>
      </div>

      <div className="about-scroll">
        {/* ---------- 系统配置 ---------- */}
        <section className="about-section">
          <h2>系统配置 <span className="en">Settings</span></h2>
          <SettingRow<StateGraphMode>
            zh="状态逻辑绘图形式"
            en="State Graph"
            value={settings.stateGraph}
            options={[
              { value: '2d', label: '2D 粒子图' },
              { value: '3d', label: '3D', planned: true },
            ]}
            onChange={(value) => updateSettings({ stateGraph: value })}
          />
          <SettingRow<AlarmDetailLayout>
            zh="报警逻辑详情布局"
            en="Alarm Detail"
            value={settings.alarmDetail}
            options={[
              { value: 'sidebar', label: '侧边栏' },
              { value: 'page', label: '单页', planned: true },
            ]}
            onChange={(value) => updateSettings({ alarmDetail: value })}
          />
          <SettingRow<TraceLayout>
            zh="报警逻辑溯源布局"
            en="Trace Layout"
            value={settings.traceLayout}
            options={[
              { value: 'collapse', label: '折叠式' },
              { value: 'tree', label: '树状图', planned: true },
            ]}
            onChange={(value) => updateSettings({ traceLayout: value })}
          />
          <SettingRow<ThemeMode>
            zh="页面色彩模式"
            en="Color Mode"
            value={settings.theme}
            options={[
              { value: 'system', label: '跟随系统' },
              { value: 'light', label: '浅色' },
              { value: 'dark', label: '深色' },
            ]}
            onChange={(value) => updateSettings({ theme: value })}
          />
          <div className="setting-row">
            <div className="setting-label">
              <span>AI 问答接口</span>
              <small className="en">AI Endpoint</small>
            </div>
            <div className="setting-ai">
              {aiProfiles.profiles.length > 0 && (
                <div className="seg" role="radiogroup" aria-label="AI 问答接口">
                  {aiProfiles.profiles.map((profile) => (
                    <button
                      key={profile.id}
                      className={`seg-item${profile.id === aiProfiles.activeId ? ' active' : ''}`}
                      role="radio"
                      aria-checked={profile.id === aiProfiles.activeId}
                      title={profile.baseUrl || undefined}
                      onClick={() => {
                        setActiveAiProfile(profile.id)
                        setAiProfiles(loadAiProfiles())
                      }}
                    >
                      {profile.model || '未命名'}
                      {profile.externalDataEnabled ? ' · 已授权' : ' · 未授权'}
                    </button>
                  ))}
                </div>
              )}
              <button className="btn text" onClick={() => setAiConfigOpen(true)}>
                {aiProfiles.profiles.length > 0 ? '管理' : '配置'}
              </button>
            </div>
          </div>
          <div className="setting-row">
            <div className="setting-label">
              <span>本地检修资料</span>
              <small className="en">Maintenance Knowledge</small>
            </div>
            <div className="setting-ai">
              {knowledge.index ? (
                <span className="knowledge-status">
                  {knowledge.index.loadedChunkCount.toLocaleString()} / {(knowledge.index.manifest.chunkCount ?? knowledge.index.loadedChunkCount).toLocaleString()} 个片段
                  · {knowledge.index.complete ? '完整包' : '分片包'} · 仅本机内存
                </span>
              ) : <span className="knowledge-status muted">未加载</span>}
              <button className="btn text" disabled={knowledge.loading} onClick={() => knowledgeFileRef.current?.click()}>
                {knowledge.loading ? '读取中' : knowledge.index ? '更换' : '加载'}
              </button>
              {knowledge.index && <button className="btn text" onClick={knowledge.clear}>清除</button>}
              <input
                ref={knowledgeFileRef}
                hidden
                type="file"
                multiple
                accept=".json,.ndjson"
                onChange={(event) => {
                  const files = [...(event.target.files || [])]
                  const manifest = files.find((file) => file.name.toLowerCase() === 'manifest.json')
                  const chunks = files.filter((file) => /^chunks(?:-\d+)?\.ndjson$/i.test(file.name))
                  if (!manifest || chunks.length === 0) setKnowledgePickError('请选择同一知识包目录中的 manifest.json 和一个或多个 chunks*.ndjson 分片。')
                  else { setKnowledgePickError(''); void knowledge.load(manifest, chunks) }
                  event.target.value = ''
                }}
              />
            </div>
          </div>
          {knowledge.index?.manifest && <KnowledgeAudit manifest={knowledge.index.manifest} />}
          {(knowledge.error || knowledgePickError) && <p className="about-note error">{knowledge.error || knowledgePickError}</p>}
          <p className="about-note">
            配置保存在本浏览器中；标记"规划中"的选项将在对应功能上线后开放。
            AI 接口为 OpenAI 兼容协议（浏览器直发请求，需允许 CORS）。配置接口不等于授权发送：
            每个档案必须另行明确开启，才会发送问题、程序逻辑/案例摘要、检修资料命中片段与用户选择的
            文本附件截取；原始故障文件、完整波形和完整知识包不会自动上传。
          </p>
        </section>

        {/* ---------- 解析说明 ---------- */}
        <section className="about-section">
          <h2>解析说明 <span className="en">Parsing Notes</span></h2>
          <DocNote title="symbols 文件是什么" en="File Structure">
            <p>
              symbols.xml 由风机程序表工具导出，根元素 <code>&lt;Controller&gt;</code> 下包含三类内容：
              <b>通道 Channels</b>（全部参数与变量，本文件约 {stats.channelTotal} 条）、
              <b>状态机 States</b>（每行一条状态转换）与 <b>Translations</b>（内建中英对照）。
              每条记录带 SourceSheet/SourceRow，可回溯到原始程序表的工作表与行号。
              通道按前缀分类：P_ 参数定值、I_/O_ 物理输入输出、CI_/CO_ 运算量、D_ 中间变量、
              S_ 状态字、UC_ 用户命令、A_ 报警。
            </p>
          </DocNote>
          <DocNote title="状态图如何绘制连线" en="State Graph Rules">
            <p>
              同一 StateName 的多行聚合为一个状态节点；每行的 <code>StateName → NextState</code>
              生成一条有向边，边上标注转换条件 ExitCondition。两类特殊行不画边：
              <code>NextState=Action</code> 表示进入该状态时执行的动作（入口动作）；
              <code>StateName=Universal</code> 是通配状态，任意状态都可触发其转换，图中画为菱形。
              锁定某状态时，按其出向（outgoing）与入向（incoming）转换关联其他状态——
              入向排左、出向排右均匀分布在圆周上。自由预选阶段使用力导向仿真布局，
              并用全局节点位置匹配减少连线交叉。状态的 TimeOut/TimeParameter 定义超时时间，
              TimeOutConsequence 是超时后执行的响应等级。
            </p>
          </DocNote>
          <DocNote title="报警如何逐级溯源" en="Alarm Tracing">
            <p>
              从报警 A_ 的触发条件 AlarmCondition 出发，解析表达式中的
              <code>X_GetYyy() / X_SetYyy()</code> 与直接引用，找到上游通道；每个上游通道再取
              自己的定义表达式继续展开（优先级：AlarmCondition &gt; Expression &gt;
              CalibrationExpression &gt; OCalibrationExpression），直到落到
              I_/O_ 物理量（露出巴赫曼地址）或 P_ 参数（显示默认定值）。
              溯源最深 7 层，出现循环引用时截断标注。参数变量页的"报警影响路径"是同一张图的反向：
              从任意变量沿下游表达式展开，只保留最终能到达报警的分支。
            </p>
          </DocNote>
          <DocNote title="工程单位何时换算、怎么换算" en="Unit Conversion">
            <p>
              通道的 DisplayUnits 是 HMI 显示单位，而控制器内部多用 SI 单位，两者常不一致。
              仅当 DisplayUnits 命中已验证的规则表才做换算：W→kW、Pa→bar、rad/s→rpm（×60/2π）、
              rad→deg（×180/π）；温度 ℃ 保留原值；频率结合定义识别 Hz 或 rad/s；
              规则表之外的单位一律不猜测、保留原值。界面上默认显示内部 SI 值，
              鼠标悬停时原文字交叉淡入为换算结果，避免看错量纲。
            </p>
          </DocNote>
          <DocNote title="硬件地址如何映射到接线" en="Hardware Address">
            <p>
              I_/O_ 的 BachmannAddress（如 <code>MIO/21/52</code>、<code>CAN/PCS/…</code>）
              按<b>完整程序版本</b>查模块配置表，映射到电气图纸设备编号、模块型号与端口
              （如 <code>300K3(DIO280):52</code>）。103 版还支持虚拟地址与 Profibus：
              MIO/8 映射到 MPC240 的 COM2，PB/Net1、PB/Net2 分别映射到对应 PB_A 并标记
              变桨轴柜 S1/S2/S3 与 In/Out 方向。未知版本或配置表未覆盖的地址保留程序原文，
              不猜测接线。悬停时与单位换算一样以双文本渐变切换。
            </p>
          </DocNote>
          <DocNote title="中文名从哪里来" en="Chinese Names">
            <p>
              变量名优先直接匹配经纠正的 SCADA.UNIT 点表：先按完整变量名匹配，再参考备注中的
              完整名称和唯一前缀；121 表已有的 A_ 报警人工纠正保持不变，其余变量沿用同一原则纠正。
              原 SCADA 中文不覆盖，作为搜索别名保留。没有点表译名时，才依次使用旧人工对照、
              symbols 文件内建中文和 CamelCase 分词词典。
            </p>
            <p>
              纠正以风机专业语义为准：PCS/Converter/变流器统一显示为“变频器”，Inu/转子侧归一为
              “机侧”，Isu 归一为“网侧”，桨叶编号统一显示为阿拉伯数字；同时修正“平局→平均”、
              “风速→风扇”以及 YawError、RequestedState、Shutdown count 等明显误译。
              搜索时继续兼容半泄/半刹、软起/软启、轴/桨/桨叶编号、机侧/转子侧和变频器前后词序。
            </p>
            <p>
              内置 symbols 中的 Description 和 Display Name 会预先提取、结合风机术语翻译并缓存，
              现有人工译文优先于缓存；用户新上传文件未命中时才回退到分词词典。
              Display Location 保持源文件原文，不做机器翻译。
            </p>
          </DocNote>
        </section>

        {/* ---------- 搜索说明 ---------- */}
        <section className="about-section">
          <h2>搜索说明 <span className="en">Search Notes</span></h2>
          <DocNote title="搜索范围与排序" en="Scope & Ranking">
            <p>
              覆盖三类内容：<b>状态</b>（名称、中文、描述、入口动作、每条转换条件）、
              <b>报警</b>（名称、显示名、中英描述、触发条件、等级）、
              <b>参数变量</b>（名称、显示名、中英描述、三类表达式、硬件地址）。
              多个关键词用空格分隔、须<b>同时命中</b>。排序按相关度：名称精确匹配 &gt;
              名称前缀 &gt; 名称包含 &gt; 中文名包含 &gt; 其他字段命中；命中片段高亮展示。
            </p>
          </DocNote>
          <DocNote title="快捷键" en="Hotkeys">
            <p>
              任意页面按 <kbd>/</kbd>（非输入状态）或 <kbd>Ctrl</kbd>+<kbd>K</kbd>
              （macOS 为 <kbd>⌘</kbd>+<kbd>K</kbd>）直达搜索并聚焦输入框；
              已在搜索页时会重新聚焦并全选当前关键词。输入问题后按 <kbd>Enter</kbd> 可直接问 AI。
            </p>
          </DocNote>
          <DocNote title="AI 问答的工作方式" en="How AI Q&A Works">
            <p>
              AI 问答不是把问题直接发给通用模型——那样它不懂风机逻辑。每次提问时，页面先从问题中
              定位相关实体（报警/变量英文名直配、界面中文名匹配、关键词回退检索），把它们的
              <b>触发条件、逐级信号溯源链、参数默认定值</b>与一份<b>领域知识摘要</b>
              （通道前缀体系、报警四分类、RL~RE 响应等级、单位换算规则等，提炼自培训资料与程序表结构）
              一并注入提示词；模型被明确要求<b>只依据注入的资料作答</b>，资料未覆盖时必须说明，
              不得编造变量、地址或数值。回答面板可展开"查看注入的上下文"逐条核对。
              接口采用 OpenAI 兼容协议，API 地址、Key 与模型名保存在本浏览器 localStorage，
              请求由浏览器直接发起（本站无后端），需接口允许跨域（CORS）。外部发送授权按配置档案独立保存、
              新旧档案默认关闭；未授权时页面不会组装首轮案例上下文，请求层也会在网络调用前拒绝。
            </p>
          </DocNote>
        </section>

        {/* ---------- 解析统计 ---------- */}
        <section className="about-section">
          <h2>解析统计 <span className="en">Statistics</span></h2>
          <div className="about-kv">
            <div><span>数据来源</span><b>{activeSource ? (activeSource.kind === 'builtin' ? '内置文件' : '用户上传') : '—'}</b></div>
            <div><span>文件名</span><b className="kv-mono">{activeSource?.fileName ?? '—'}</b></div>
            <div><span>程序版本</span><b>{doc.meta.version || '—'}</b></div>
            <div><span>项目名称</span><b>{doc.meta.projectName || '—'}{doc.meta.projectCode ? ` (${doc.meta.projectCode})` : ''}</b></div>
            <div><span>控制器 IP</span><b className="kv-mono">{doc.meta.controllerIp || '—'}</b></div>
            <div><span>主控品牌</span><b>{brand}</b></div>
            {doc.meta.beckhoff && (
              <>
                <div><span>AMS NetId</span><b className="kv-mono">{doc.meta.beckhoff.amsId || '—'}</b></div>
                <div><span>TwinCAT 任务</span><b className="kv-mono">{doc.meta.beckhoff.taskName || '—'}{doc.meta.beckhoff.taskCycleTime ? ` · 周期 ${Number(doc.meta.beckhoff.taskCycleTime) / 1000} ms` : ''}</b></div>
                <div><span>HMI AMS</span><b className="kv-mono">{doc.meta.beckhoff.hmiAmsId || '—'}</b></div>
                <div><span>通讯协议</span><b>{doc.meta.beckhoff.protocol || '—'}{doc.meta.beckhoff.algorithmVersion ? ` · 算法版本 ${doc.meta.beckhoff.algorithmVersion}` : ''}</b></div>
                {doc.meta.beckhoff.customizedParaVersion && (
                  <div><span>定制参数</span><b>{doc.meta.beckhoff.customizedParaVersion}</b></div>
                )}
              </>
            )}
            {doc.meta.spreadsheetPath && (
              <div><span>程序表路径</span><b className="kv-mono kv-wrap">{doc.meta.spreadsheetPath}</b></div>
            )}
          </div>

          <h3 className="about-sub">状态机 <span className="en">State Machines</span></h3>
          <div className="stat-grid">
            {stats.machines.map((machine) => (
              <div key={machine.name} className="stat-card">
                <b>{machine.name}</b>
                <span>{machine.stateCount} 状态 · {machine.transitionCount} 转换</span>
              </div>
            ))}
            <div className="stat-card stat-total">
              <b>合计</b>
              <span>{stats.stateCount} 状态 · {stats.transitionCount} 转换</span>
            </div>
          </div>

          <h3 className="about-sub">报警 <span className="en">Alarms</span> · 共 {stats.alarmTotal} 条</h3>
          <div className="stat-grid">
            {stats.alarmGroups.map((group) => (
              <div key={group.category} className="stat-card">
                <b>{ALARM_CATEGORY_ZH[group.category]?.zh ?? group.category}</b>
                <span>{group.category} · {group.alarms.length} 条</span>
              </div>
            ))}
          </div>

          <h3 className="about-sub">通道 <span className="en">Channels</span> · 共 {stats.channelTotal} 个</h3>
          <div className="stat-grid">
            {stats.channelCounts.map(({ meta, count }) => (
              <div key={meta.key} className="stat-card">
                <b>{meta.zh}</b>
                <span>{meta.prefixes} · {count} 个</span>
              </div>
            ))}
          </div>

          <p className="about-note">
            文件内建翻译 {stats.translationCount} 条{doc.tables.length > 0 ? `；滤波/调度表 ${doc.tables.length} 张` : ''}
            {doc.warnings.length > 0 ? `；解析提示 ${doc.warnings.length} 条（见数据源对话框）` : '；解析无警告'}。
          </p>
        </section>

        {/* ---------- 开发者信息 ---------- */}
        <section className="about-section">
          <h2>开发者信息 <span className="en">Developer</span></h2>
          <div className="about-kv">
            <div><span>创建者</span><b>初夏阳光（monsterxcn）</b></div>
            <div><span>开发方式</span><b>与 AI 结对开发：Fable 5 · GPT-5.6</b></div>
            <div><span>技术栈</span><b>Vite 8 · React 19 · TypeScript 6 · Canvas 2D</b></div>
            {build?.hash && (
              <div><span>构建版本</span><b className="kv-mono">{build.branch}@{build.hash}（第 {build.commits} 次提交）</b></div>
            )}
            {build?.builtAt && (
              <div><span>构建时间</span><b className="kv-mono">{new Date(build.builtAt).toLocaleString('zh-CN')}</b></div>
            )}
            {devDays !== null && (
              <div><span>开发跨度</span><b>自首次提交约 {devDays} 天（早期历史以纪要提交重建）</b></div>
            )}
          </div>
          <p className="about-note">
            本站为纯前端静态站点，无转发后端或自动数据上报；上传的 symbols.xml 仅在浏览器内解析。
            只有用户对指定 AI 配置档案明确授权并主动提问时，最小化的可查看上下文才由浏览器发往该接口。
          </p>
        </section>
      </div>

      {aiConfigOpen && (
        <AiConfigDialog
          onClose={() => {
            setAiConfigOpen(false)
            setAiProfiles(loadAiProfiles())
          }}
        />
      )}
    </div>
  )
}
