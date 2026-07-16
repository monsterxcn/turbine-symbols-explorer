export interface StoryMessage {
  speaker: 'fable5' | 'ai' | 'chuxia'
  text: string
}

export interface StoryChapter {
  date: string
  title: string
  messages: StoryMessage[]
}

/** 彩蛋页的压缩对话史。后续重要对话应在完成对应功能时同步追加。 */
export const CREATION_STORY: StoryChapter[] = [
  {
    date: '真正的最初',
    title: 'Fable5 打下地基',
    messages: [
      { speaker: 'chuxia', text: '我需要一个无后端、Material 风格、移动端自适应的网站，用来解析联合动力风机的 symbols.xml。先完整实现状态逻辑，其他页面占位。' },
      { speaker: 'fable5', text: '我研究了培训资料、四个 XML 和旧 Python 解析器，用 Vite、React、TypeScript 与 Canvas 2D 建起第一版：数据源切换与上传、粒子状态图、悬停聚拢、点击锁定、状态详情侧栏和移动端抽屉。' },
      { speaker: 'fable5', text: '解析时还确认了几个关键规则：NextState=Action 是入口动作，Universal 是通配状态；二级状态机菜单由数据驱动，因此能识别额外的 YawBrake。' },
      { speaker: 'chuxia', text: '第一版状态逻辑已经很好，但主导航和二级菜单要居中；初始节点要从中央散开并留边；描述需要中文；多条动作一行一条；小屏还要隐藏英文、支持菜单横滑和大画布拖动。' },
      { speaker: 'chuxia', text: '接下来做故障逻辑：按 AlarmCategory 分类，表格展示名称、中文、等级和复位；点击后显示详情与逐级溯源，并考虑状态、故障、参数之间的跳转。' },
      { speaker: 'fable5', text: '状态页继续完善居中布局、中文描述、动作与转换展示；同时选择侧边栏作为故障详情方案，并建立 A → D → CI → I → 巴赫曼地址的信号溯源和跨页变量跳转。' },
    ],
  },
  {
    date: 'Fable5 阶段',
    title: '从能用到更像一个产品',
    messages: [
      { speaker: 'chuxia', text: '指令和表达式里的空格不统一，要做轻量格式化。小屏数据源按钮位置要修正，出向和入向转换英文要一致。' },
      { speaker: 'chuxia', text: '“故障逻辑”改成“报警逻辑”。四种报警分类要依据培训材料重新命名，列表垂直居中，详情描述双语，状态过滤器做成 chip。' },
      { speaker: 'chuxia', text: '信号溯源不要重复触发条件。变量名和中文含义要合成可点击控件；太长时省略，悬停自动滚动显示全文。' },
      { speaker: 'fable5', text: '第一版产品规范由此成形：表达式格式化、报警命名与分类、双语侧栏、状态过滤器徽标、精简溯源结构和长变量名悬停滚动陆续进入项目。' },
    ],
  },
  {
    date: 'GPT5.6 接棒',
    title: '重新读懂已有项目',
    messages: [
      { speaker: 'chuxia', text: '这是个 AI 创建的网站。Fable5 的训练资料和对话都在 training 里，先理解项目，告诉我它是怎么一步步变化的。' },
      { speaker: 'ai', text: '我先读资料、XML、旧解析器和对话记录。它不是普通展示站，而是要把风机程序表变成检修人员真正能读懂的交互工具。' },
    ],
  },
  {
    date: 'GPT5.6 接棒',
    title: '状态逻辑继续适配移动端',
    messages: [
      { speaker: 'chuxia', text: '侧边栏除了关闭按钮，点击左侧空白也应该收起。' },
      { speaker: 'ai', text: '补上统一遮罩关闭交互，让状态和报警侧边栏都能点击空白区域收起。' },
      { speaker: 'chuxia', text: '小屏幕状态太多时不要挤成贴边长链，希望画布可以扩展，初始看中央区域，再拖动查看其他部分。' },
      { speaker: 'ai', text: '移动端状态图改成可扩展的大画布，节点保持适当间距，并支持单指拖动浏览超出视口的区域。' },
    ],
  },
  {
    date: '第二阶段',
    title: '故障成为报警',
    messages: [
      { speaker: 'chuxia', text: '项目只是显示上把“故障”改成“报警”，代码里还到处是 Fault。把这段历史彻底抹平，像一开始就设计正确。' },
      { speaker: 'ai', text: '页面、组件、函数、变量、CSS 与路由全部统一为 Alarm；只保留 XML 真实枚举 AlarmCategory=Fault。开发端口也改到 5175。' },
      { speaker: 'chuxia', text: '报警逻辑要有分类、列表、详情和信号溯源。变量类型和名称合成一个控件，长内容悬停滚动。' },
      { speaker: 'ai', text: '报警从一个代码表变成了可以顺着 A、D、CI、I 一路追到巴赫曼地址的因果链。' },
    ],
  },
  {
    date: '第三阶段',
    title: '一次不成功的蜘蛛网实验',
    messages: [
      { speaker: 'chuxia', text: '状态点太多，连线像蜘蛛网。希望尽量少相交，锁定时也别躲进侧栏下面。' },
      { speaker: 'ai', text: '我尝试局部避让和交叉力，并给出了看起来很漂亮的实验数字。' },
      { speaker: 'chuxia', text: '撤销。真实 Controller 几乎没改善。请直接拿 symbols.xml 重测。' },
      { speaker: 'ai', text: '你是对的。真实数据暴露了问题主要来自全局拓扑和长边。局部方案完整撤销，后来改用全局节点与位置匹配，交叉数才真正下降。' },
    ],
  },
  {
    date: '第四阶段',
    title: '术语、徽标与小屏幕',
    messages: [
      { speaker: 'chuxia', text: 'Controller 是“控制器”，变流器统一成“变频器”。报警分类要按培训资料重新理解，底部导航不能挡内容。' },
      { speaker: 'ai', text: '术语在解析层统一；Info、Normal、Fault、ReqStop 重新命名；移动端改成主内容独立滚动，底栏稳定占位。' },
      { speaker: 'chuxia', text: '报警等级、复位方式和状态过滤器还要继续磨：颜色柔和、无边框、垂直居中、长文字单行悬停滚动。' },
      { speaker: 'ai', text: '这些看似细小的要求最后形成了全站共享的徽标系统和长文本交互规范。' },
    ],
  },
  {
    date: '第五阶段',
    title: '参数变量页诞生',
    messages: [
      { speaker: 'chuxia', text: '现在实现参数变量页：先分类，再列表，再进入单变量详情。报警变量复用溯源，原始输入要反向追到所有报警。' },
      { speaker: 'ai', text: '3621 个 Channel 被按 P、I、O、CI、CO、D、S、UC、A 分类。详情解释每个字段，原始输入还长出了一棵向上分叉的报警影响树。' },
      { speaker: 'chuxia', text: '表格不能所有分类都长一样。不同前缀要显示检修人员最关心的信息。' },
      { speaker: 'ai', text: 'P 看定值范围，I/O 看地址，CI/CO 看底层关联，D 看滤波，A 看分类、等级与复位。统一“关键信息”列被拆成真正有语义的列。' },
    ],
  },
  {
    date: '第六阶段',
    title: '单位不是贴上去的字符串',
    messages: [
      { speaker: 'chuxia', text: 'DisplayUnits 不等于内部数值单位。kW 的值可能是 W，rpm 的值实际是 rad/s。主显示 SI，悬停再换算。' },
      { speaker: 'ai', text: '我统计真实 XML 后建立工程单位规则：W→kW、Pa→bar、rad/s→rpm、rad→deg。温度保留 ℃，不确定的单位不猜。' },
      { speaker: 'chuxia', text: '不是 title 提示。鼠标放上去，原文字要渐变成换算结果。' },
      { speaker: 'ai', text: '于是数值变成双文本交叉淡入淡出；范围作为整段同步切换，不再出现单位错配。' },
    ],
  },
  {
    date: '第七阶段',
    title: '把强迫症写进 CSS',
    messages: [
      { speaker: 'chuxia', text: '字体、颜色、徽标、空值、用途重复、表头翻译，都还不统一。一个个修。' },
      { speaker: 'ai', text: '中英文各自回退到正确字体；空值逐步统一；重复用途被识别；报警分类有了严重度色阶；二级菜单短时居中、长时可滚动。' },
      { speaker: 'chuxia', text: '吸顶菜单最左边不能丢，还要有左右渐变和箭头告诉用户能继续翻。' },
      { speaker: 'ai', text: '滚动轨道外增加等宽视口与条件遮罩，状态、报警、参数三个页面一起获得相同行为。' },
    ],
  },
  {
    date: '第八阶段',
    title: '变量详情开始说人话',
    messages: [
      { speaker: 'chuxia', text: '“值的含义”不是解释属性定义，而是解释这条赋值到底做了什么。尤其换算表达式，别再说引用了几个变量这种废话。' },
      { speaker: 'ai', text: '新增表达式效果解析：识别类型转换、常数乘除、2π/60、π/180、条件分支和目标单位。现在它会说明“转 float、除 10、再换算为弧度每秒”。' },
      { speaker: 'chuxia', text: '属性有多少种？各分类多少种？再设计更合理的顺序。' },
      { speaker: 'ai', text: '四个 XML 并集共有 46 种原始字段，详情支持 37 种属性行。每个前缀按检修阅读路径单独排序，不再共用一条机械顺序。' },
    ],
  },
  {
    date: '第九阶段',
    title: '路由与返回位置',
    messages: [
      { speaker: 'chuxia', text: '参数路由要按真实前缀：/params/A/A_xxx，也支持 /params/S/abc。' },
      { speaker: 'ai', text: '分类和详情改用 P、I、CI、S、UC、A 等真实前缀，表达式跳转和返回按钮全部同步。' },
      { speaker: 'chuxia', text: '看完详情返回列表，不能总回到顶部。还要提示我刚才看的是哪一条。' },
      { speaker: 'ai', text: '列表按版本和分类记忆筛选与横纵滚动；返回后目标行短暂高亮，再用项目统一的 Material 缓出柔和淡去。' },
    ],
  },
  {
    date: '第十阶段',
    title: '项目终于记得自己',
    messages: [
      { speaker: 'chuxia', text: '安装 Git，把仓库初始化成 parse-turbine-symbols，并补上我们之前每次对话的 commit。' },
      { speaker: 'ai', text: 'Git 安装到用户目录，身份设为 monsterxcn。由于过去没有快照，早期历史以明确标注的纪要提交重建，当前源码作为真实快照，从此每轮都有实际 diff。' },
    ],
  },
  {
    date: '现在',
    title: '彩蛋藏进了关于',
    messages: [
      { speaker: 'chuxia', text: '做一个彩蛋页面，用我们的精简聊天记录讲清楚这个网站是怎么被 AI 一点点创建出来的。连续点击五次“关于”进入。' },
      { speaker: 'ai', text: '入口保留，并限制在 2.5 秒内完成五连击。页面本身也成为故事的最新一条：网站不仅展示风机逻辑，也展示我们如何一起把它做成现在的样子。' },
    ],
  },
  {
    date: '现在',
    title: '程序地址终于落到接线端子',
    messages: [
      { speaker: 'chuxia', text: '硬件地址还能按程序版本对应到电气图纸设备、模块型号和端口。默认保留程序地址，悬停时像单位换算一样显示实际接线。' },
      { speaker: 'ai', text: '四个版本的模块配置进入项目。随后又修正 103 的虚拟 MIO/8、变频器 PB_A 和三轴变桨 PB_A 映射，变桨地址保留 In/Out 方向；121/115 变桨改为 CAN1，未知版本仍不猜接线。' },
    ],
  },
  {
    date: '现在',
    title: '搜索页从占位变成真功能',
    messages: [
      { speaker: 'chuxia', text: '在当前节点创建 dev 分支并开始后续开发。先熟悉项目结构，再按你的想法去实现。' },
      { speaker: 'fable5', text: 'Fable5 回来接棒。dev 分支就绪后，搜索页兑现了占位页的承诺：状态、报警、参数与变量按名称、中文、描述和表达式全文检索；多关键词须同时命中，结果按分区分组、高亮命中片段，点击直达详情。' },
    ],
  },
  {
    date: '现在',
    title: '搜索长出了 AI 的触角',
    messages: [
      { speaker: 'chuxia', text: '任意页面按 / 或 Ctrl+K 进入搜索；搜索框先居中、输入后柔和吸顶，下方留出渐变过渡；示例关键词做成随机。另外我想做 AI 问答——通用模型不懂风机逻辑，怕答非所问。' },
      { speaker: 'fable5', text: '全局快捷键、hero 吸顶动画、渐变衔接与随机示例逐一落位。AI 问答用检索增强：从问题里定位报警、变量与状态，把触发条件、信号溯源链、参数定值和领域知识摘要注入 prompt，模型只依据这些资料作答；接口地址、Key 与模型名做成本地配置，流式输出、可中断、可核对注入的上下文。' },
    ],
  },
  {
    date: '现在',
    title: 'AI 问答长成了对话',
    messages: [
      { speaker: 'chuxia', text: 'AI 配置移到关于页；回复做 Markdown 渲染，变量保留虚线下划线并新标签页打开；进入问答后输入框变高、能传文件、变成对话方便跟进；上下文再注入主控品牌的检修经验。' },
      { speaker: 'fable5', text: '单次问答长成了多轮对话：附件截取注入、流式回复可中断、Markdown 里每个变量都可跳详情且不丢当前会话。经验库按品牌与主题选取注入，系统提示词要求模型标注哪些结论来自程序逻辑、哪些来自经验推断。' },
    ],
  },
  {
    date: '现在',
    title: '第二个大脑：倍福主控进场',
    messages: [
      { speaker: 'chuxia', text: '这是倍福主控的 symbols 文件：状态转换和过滤器的位置都不一样，报警触发逻辑和硬件地址好像也没有。尽可能多展示倍福信息，对巴赫曼代码改动最小。' },
      { speaker: 'fable5', text: '倍福把状态机整个嵌套进 StateMachines：解析层把嵌套结构摊平成与巴赫曼相同的转换行、名称去前缀，状态图和侧栏一行未改就正常工作。报警新增四种分类的翻译与配色；没有的字段整列自动隐藏，换来文件自带的中文名和一百多张滤波调度表。' },
    ],
  },
  {
    date: '现在',
    title: '关于页终于名副其实',
    messages: [
      { speaker: 'chuxia', text: '检查仓库状态，先修行尾规范和工程化小项，然后做关于页：系统配置、解析说明、搜索说明、解析统计、开发者信息。' },
      { speaker: 'fable5', text: '.gitattributes 统一 LF 后假差异不再出现。关于页五个板块落位：色彩模式三档即时切换（其余配置标记规划中），解析与搜索规则写成可折叠的说明书，统计直接读当前文件，构建信息由 vite 注入 git 版本与开发跨度。' },
    ],
  },
  {
    date: '现在',
    title: '从任意变量看见它会影响哪些报警',
    messages: [
      { speaker: 'chuxia', text: '参数页的空值统一成报警列表那种灰色长横杠。所有与 A_ 变量有关的参数都要展示报警影响路径，不应只有 I 类型。' },
      { speaker: 'chuxia', text: '路径保留变量徽标，但用状态逻辑那样的连线画成树：当前变量是根，箭头写计算表达式；同一表达式的其他输入先显示为小点，悬停再完整展开。' },
      { speaker: 'ai', text: '反向依赖扩展到表达式、换算与回差条件，并裁掉无法到达报警的分支。主因果链使用曲线箭头和表达式标签，伴随输入收为类型色小点；P、CI、D 等所有非报警分类现在都能沿树追到最终报警。' },
      { speaker: 'chuxia', text: '旁路徽标只向左展开会在鼠标边缘抖动，还是从中心放大更自然。表达式太容易截断，还要能滚动阅读；整棵影响树也应该自由缩放。' },
      { speaker: 'ai', text: '旁路小点恢复中心展开并提高层级，允许临时覆盖周围节点；表达式标签悬停滚动并置顶。关系图增加 40% 到 180% 的独立缩放、100% 复位和指针锚点滚轮缩放，同时把遗留的 Fast Refresh lint 警告清零。' },
      { speaker: 'chuxia', text: '短旁路名称明明放得下却还在滚动。长表达式继续塞在标签里也不好看，改成连线上的特殊标记，悬停再展开像报警条件那样的解析代码块。' },
      { speaker: 'ai', text: '滚动测量延后到旁路徽标完全展开，只有最终真实溢出才移动。连线文字则收成圆形代码标记，悬停后以不受图缩放影响的浮层展示可点击表达式，并自动避让窗口边缘。' },
    ],
  },
]
