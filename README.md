# dsh-skill-groups

**DSH 的 skill 分组开关：按工作区启用/停用若干 skill 组。** 未启用的组不进模型看到的 skill 目录，日常对话不再为一批只在特定项目里用得上的 skill 付 token。

Per-workspace skill groups for DeepSeek Harness — hide whole groups of skills from the model catalog unless the workspace enables them.

![技能组菜单](docs/menu.png)

![工具行里的按钮](docs/toolbar.png)

## 它解决什么

DSH 的 skill 目录是**按会话**渲染的：官方 `skill-filesystem` 把各个根目录（项目 `.dsh/skills`、`~/.dsh/skills`、`~/.agents/skills` …）里找到的 skill 全量交给模型。装了引擎类 skill 之后，一批只在开发特定项目时才用得上的条目会出现在**每一次**请求里。

本机实测：`ue` 组 32 个 + `godot` 组 24 个 = **56 条目录条目、23,188 字符 ≈ 7.2k token/次请求**，在不相关的会话里被整段省掉。

已有的技能中心能改写 `disable-model-invocation` 来「禁用」，但那是**全局**开关：禁用之后任何工作区都用不上。本插件补的是这一格——同一个 skill，在 A 工作区隐藏、在 B 工作区可用。

| | 技能中心（全局禁用） | dsh-skill-groups（按工作区） |
| --- | --- | --- |
| 生效范围 | 所有工作区 | 只有选择启用的那个工作区 |
| 改动 | 改 SKILL.md 的 frontmatter | 在工作区里生成占位文件，skill 本体不动 |
| 恢复 | 手动再改回来 | 点一下开关，占位自动清理 |

## 用法

### 输入框工具行：按工作区切换

输入框工具行右侧、紧邻模型选择器之前有一个按钮：`技能组 1/2`（分母是组数，分子是已启用数）。点开才展开菜单，**组再多也只占这一个按钮的宽度**。

- 每行是一个组，右侧 `可用/总数` 是它当前能解析到文件的 skill 数量（`0` 显示为「空」）。
- 点一行即切换；下一段消息的 skill 目录就是新的，不需要重启。
- 底部「扫描」按各组 `prefixes` 重新扫描本机 skill 并写回分组文件；首次使用点它就会落一份 `ue` + `godot` 的种子配置。
- 打开会话时会自动对齐一次占位，所以「默认隐藏未启用的组」不用你先动手。

### 侧边栏「技能组」：手动管理分组

左侧面板列表里「技能组」一行（排在插件 / 自动化任务 / 任务看板 / 技能中心之间）打开中栏管理页，改的就是全局分组文件：

![分组管理页](docs/page.png)

- **自动分组**：按**名字前缀族**归组——取第一个 `-` 之前的段（至少 3 个字符），该族在 Default 里有 ≥ 2 个成员就成一个组（`game-*` → `Game`、`grill-*` → `Grill`），已有同名组则并进去，单件留在 Default。新建的组会顺手在当前工作区启用，避免这些 skill 因为「新组默认未启用」而从目录里消失。
- **按来源分组**：把 Default 里能认出**同一来源**的 skill 收进以来源命名的组（按钮上会显示可归组的数量）。来源的判定顺序见下一节。它同样会启用新建的组。
- **自动分组（消耗 token）**：把 Default 里剩下的 skill（名称 + 描述）交给宿主默认模型，让它**按实际功能**归类，返回「组 → 成员」后写回分组文件。按钮上写明了这是消耗 token 的操作：一次点击 = 一次模型调用，只送未分组的 skill，已分好的组不动；新建的组同样顺手在当前工作区启用。模型给了中文组 id 时会自动兜底成 `group-N`，不存在的 skill 名会被丢弃，所以结果再离谱也不会写坏分组文件。
- **按前缀收编**：把命中各组 `prefixes`、且**还没归组**的 skill 追加进对应组（用于把新装的 skill 收进来）。组里原有的成员一律不动，没有声明前缀的组完全不碰。
- **新建组**：填一个组名（如「游戏策划」）即可，重名会被拒绝。
- **每组一张卡**：组名与前缀都可就地编辑（回车或失焦保存）；**改组名就是改标识**——保存时会一并更新「默认启用」名单与当前工作区的启用状态，所以这个组不会因为改名而掉线（其它工作区里存的是旧名，会退回默认名单）；成员以 chip 列出，`×` 移除；`＋ 添加 skill` 打开可搜索的选择器，列出**尚未被任何组收走**的 skill（带描述）。
- **Default 组**：所有没被任何组收走的 skill 都在这里，它固定排在最前面、不可删除，成员同样以 chip 展示（只显示前 12 个，全集在右侧列表）。它不属于分组文件——「不属于任何组」本身就是它的定义，因此 **Default 的成员永远对模型可见**。
- **右侧常驻列表**：Default 的全部成员（可搜索），**按来源分段**显示（认不出来源的排在「未标来源」一段）。标题栏右侧有「**扫描**」按钮：重新扫一遍本机 skill（磁盘 + 注册表），新装或删掉的会立刻反映到列表里，不改任何分组。**把条目拖到左侧任意组卡片上**，就追加到该组末尾；拖到 Default 卡片上等于从所有组里移出。组成员 chip 也能拖到别的组，等价于「移动」。
- **删除组**：点一次进入待确认，再点一次才真删。
- 页面底部给出分组文件路径，以及「本机可见 N 个 skill、其中 M 个未分组」。
- **默认启用**：每张卡片头上有「默认启用」开关。写进这份名单的组，会被**还没自己选过启用状态的工作区**默认启用；某个工作区一旦在工具行里自己勾过，就以它自己的状态为准，默认名单不再影响它。页面顶部会显示当前工作区是按默认名单走还是自己选过。

### 按来源分组

DSH 本身**不记录 skill 从哪来**，而且实测 114 个 skill 里只有 2 个在 `SKILL.md` 的 frontmatter 写了 `metadata.author` / `metadata.url`——只靠文件内容认不出几个来源。所以来源判定按这个顺序：

1. **来源登记表**（权威）：`$DSH_HOME/skill-sources.json`
2. `SKILL.md` 的 `metadata.url` → 归一成 `github.com/<owner>/<repo>`，组名取 owner
3. `SKILL.md` 的 `metadata.author` → 组名取作者名

登记表格式：

```json
{
  "version": 1,
  "sources": {
    "mattpocock": {
      "label": "mattpocock/skills",
      "url": "https://github.com/mattpocock/skills",
      "skills": ["grilling", "grill-me", "grill-with-docs", "domain-modeling", "codebase-design"]
    }
  }
}
```

- 名单可以直接手写，也可以在带来源的 skill 上点「按来源分组」前先登记。
- 判定用「名字是否在这份名单里」，所以上游改了名就要跟着改名单。
- 认不出来源的 skill 永远留在 Default（可见），不会被误归到别的来源。

本机已登记 `mattpocock/skills` 的 27 个 skill（用上游仓库的目录树与本地名字求交集得到）：`ask-matt`、`code-review`、`codebase-design`、`diagnosing-bugs`、`domain-modeling`、`grilling`、`grill-me`、`grill-with-docs`、`handoff`、`implement`、`implement-spec`、`improve-codebase-architecture`、`pr`、`prototype`、`research`、`retro`、`setup-matt-pocock-skills`、`tdd`、`teach`、`to-questionnaire`、`to-spec`、`to-tickets`、`triage`、`wait-what`、`wayfinder`、`wizard`、`writing-for-agents`。

改动是**整份交回**宿主保存的：客户端把 groups 对象整个 POST 回去，宿主做形状校验与原子落盘，再按新的名单对齐当前工作区的占位——所以刚加进未启用组的 skill 会立刻被挡住。

**三种自动动作都只处理 Default 里的 skill**：自动分组（前缀族）、按来源分组、自动分组（消耗 token）都只遍历未归组的成员，对已有组只做「追加」，从不移除成员；按前缀收编也一样。

分组文件（全局一份）：`$DSH_HOME/skill-groups.json`

```json
{
  "version": 1,
  "groups": {
    "ue": {
      "title": "Unreal Engine",
      "prefixes": ["ue-", "unreal-"],
      "skills": ["ue-cpp-foundations", "ue-physics-collision"]
    },
    "godot": { "title": "Godot", "prefixes": ["godot-"], "skills": ["godot-master"] }
  },
  "defaults": { "enabled": ["game", "tools"] }
}
```

- **组名就是唯一标识**：对象的键既是界面上的名字，也是 `defaults.enabled` 与工作区 `enabled` 里存的值。没有第二个隐藏 id，名字可以随便起（中文、空格都行，≤60 字），但**不能重名**。
- `skills` 才是归属名单；`prefixes` 只给「收编」用来把新装的 skill 收进来。手工加组就是加一个键。
- `defaults.enabled` 是**默认启用**名单：还没自己选过启用状态的工作区按它启用组。
- 一个 skill 只归一个组；出现在多个组时按组名字典序取第一个，并在接口的 `duplicates` 里报出来。

工作区状态（每个工作区一份）：`<工作区>/.dsh/skill-groups.json`

```json
{ "version": 1, "enabled": ["ue"], "updatedAt": "2026-11-29T08:30:00.000Z" }
```

- **文件不存在** = 这个工作区还没自己选过 → 按上面 `defaults.enabled` 启用；没进默认名单的组里的 skill 在该工作区被隐藏。
- **文件存在** = 以它为准，默认名单不再影响这个工作区（哪怕默认名单后来改了）。
- 这份文件是个人偏好，建议加进 `.gitignore`。

## 工作原理

对「当前工作区未启用的组」里的每个 skill，在**本工作区项目根**写一份占位 `SKILL.md`：

```
<项目根>/.dsh/skills/_hidden-<skill 名>/SKILL.md
```

占位文件的 frontmatter 是 `disable-model-invocation: true` + `user-invocable: false`。官方 provider 给项目根候选的 rank 是 100，高于用户根的 400/500，**同名时项目那份胜出**——于是这个 skill 不进模型目录。启用组时占位被删除，skill 立刻回来。

三个细节：

- **skill 名来自 frontmatter，不来自目录名**（官方发现只认 `<root>/<dir>/SKILL.md` 与 `<root>/<name>.md`），所以占位目录可以统一带 `_hidden-` 前缀：一眼可辨、可整批清理、不与用户自己的项目 skill 混在一起。
- **只碰自己造的文件**：占位内容带水印「由 dsh-skill-groups 生成」，删除与重写都以水印为准；没有水印的同名目录一律不动，只在 `conflicts` 里报出来。
- **不动 skill 本体**：`~/.agents/skills` 里的文件、frontmatter、符号链接全部原样。

### 为什么不用「注册一个 rank 更低的 provider」

那是本插件的第一版设计，实测**在当前 DSH 里不成立**：`dsh-web-app` 的 patch 显式禁用了宿主的 `skill-filesystem` 行，并注明 *presets own local discovery*——Web 产品里文件系统 provider 挂在 **agent preset 作用域**。注册表按层合并，**更近的层整体覆盖更远的层，rank 只在同层内比较**，所以宿主层 rank=1 的候选永远压不过预设层 rank=400 的候选。

要让 provider 成立，就得把插件塞进 preset 声明；而 patch 覆盖 `preset-standard` 会替换整份 `config`，等于把上百行的 shipped 清单抄进 profile 补丁——DSH 每升一次级就可能失配。用会被升级冲掉的补丁换一点点优雅，不划算。占位文件这条路只依赖官方的项目根发现规则，升级不影响。

## 安装

```sh
git clone https://github.com/LanFeng97/dsh-skill-groups.git

# 以本地包形式装进你的 profile（profile 名按需替换，通常是 desktop 或 web）
dsh plugin --profile desktop add link:$(pwd)/dsh-skill-groups
```

或按 DSH 的插件管理流程，把仓库目录作为本地 bundle 安装。装完**重启一次应用**（宿主半区是 Node 模块，配置热重载不会重新 import 已加载的模块）；之后再改 `lib/client.js` 只需刷新页面。

首次点「扫描」会生成 `$DSH_HOME/skill-groups.json`；想给别的领域分组，往里加一个 `group` 键，填好 `title` / `prefixes` / `skills` 即可。

## 接口

| 路由 | 方法 | 说明 |
| --- | --- | --- |
| `/api/dsh-skill-groups/state` | GET | 组列表、启用状态、解析数量、占位目录与是否已同步，以及 `defaults` / `fromDefaults`（可 `?cwd=` 覆盖） |
| `/api/dsh-skill-groups/set` | POST | `{"enabled":["ue"],"cwd":"可选"}`，写工作区状态并对齐占位 |
| `/api/dsh-skill-groups/sync` | POST | 只对齐占位（打开会话时调用），不改选择 |
| `/api/dsh-skill-groups/rescan` | POST | 按前缀重算名单并写分组文件（保留 `defaults`） |
| `/api/dsh-skill-groups/catalog` | GET | 管理页数据：所有组 + 本机可见的全部 skill + 未分组项 + 来源 + `defaults` |
| `/api/dsh-skill-groups/groups` | POST | `{"groups":{...},"defaults":{"enabled":[...]}}` 整份保存分组文件，并对齐当前工作区占位 |
| `/api/dsh-skill-groups/classify` | POST | **消耗 token**：调宿主默认模型把 Default 里的 skill 按功能归组，写回并返回 `report` |
| `/api/dsh-skill-groups/diagnose` | GET | 逐个名字回报占位状态与注册表里最终胜出的 provider / `modelInvocable` |
| `/api/dsh-skill-groups/health` | GET | 分组文件路径、水印、是否存在 |

八条路由都套回环围栏（回环套接字 + 回环 `Host` + 同源标记，`x-forwarded-for` 不采信）：这些接口能读本机 skill 名单、能写工作区 `.dsh/`，不对外网开放。

`diagnose` 是排查「为什么某个 skill 还在目录里」的可靠入口：技能中心面板读的是文件系统扫描和自己的合并优先级，看不出注册表实际选了哪份。

## 自测

```sh
node tools/selftest.mjs   # 21/21
```

覆盖 frontmatter 解析（引号/块标量/布尔写法/缺描述）、分组归属与重复、工作区状态原子读写、根目录顺序、前缀重扫（含目录符号链接）、占位内容的开关与水印、占位同步的建/幂等/重写/删除/外来目录保护，以及用桩 ctx 真跑 `apply()`：`sync` 落占位、`set` 清占位、`state` 计数、`diagnose` 回报、未知组名 400、工作区不存在 400、非回环来源 403。

## 已知限制

- **未启用的 skill 在该工作区彻底不可用**：占位把两个调用开关都关了，模型看不到，`/名称` 也唤不出。要用就启用对应组——这是「省 token」的代价。
- **自动分组只认名字前缀**：它不读描述、不调模型，所以 `code-review` 与 `codebase-design` 会分成两个族（`code` / `codebase`）而不会合成一组。要语义分组就在页面上手动拖——拖一次就落盘。
- **按来源分组依赖登记**：DSH 没有来源元数据，没登记、frontmatter 也没写 `author`/`url` 的 skill 一律算「未标来源」，留在 Default。登记表是普通 JSON，改完刷新页面即生效，不需要重启。
- **Default 不可删除、也不会被遮蔽**：它代表「不属于任何组」，成员永远可见；想让它消失就把成员归到某个组并关掉那个组。
- **工作区里会多出 `_hidden-*` 目录**：`<项目根>/.dsh/skills/` 下每个被挡的 skill 一个，带水印、可整批删除。建议把 `<工作区>/.dsh/skills/_hidden-*` 加进 `.gitignore`。
- **项目里已有同名 skill**：若 `.dsh/skills` 里已有同名且不带水印的目录/文件，插件不删它，但也无法保证谁赢（同 rank、同 provider）。这种情况会出现在 `conflicts` 里，需要人判断。
- **同名冲突的取舍**：占位按名字遮蔽，rank 100 会压过用户根里的同名 skill——这正是目的，但也就意味着同一工作区不能同时用「用户版」和「项目版」同名 skill。
- **面板的工作区是「解析出来的」**：多个会话同时开着不同工作区时，接口按活动会话取第一个；需要精确指定时用 `?cwd=`。
- **自定义 skill 目录（`customSkillDirs`）不参与路径查找**：本插件只在项目根、`~/.dsh/skills`、`~/.agents/skills` 里找 SKILL.md。skill 放在自定义目录时请把它挂到这三处之一。

## 文件

| 文件 | 作用 |
| --- | --- |
| `lib/index.js` | 宿主半区：六条路由 + 占位对齐 |
| `lib/groups.js` | 数据层：分组文件、工作区状态、frontmatter 解析、路径解析、占位增删改（无 DSH 依赖，可直接单测） |
| `lib/guard.js` | 路由信任围栏 |
| `lib/client.js` | 浏览器半区：工具行按钮 + 展开菜单 |
| `tools/selftest.mjs` | 自测，不依赖 DSH 运行时 |
| `cordis.patch.yml` | bundle patch：把 loader 行插进 profile |

## License

MIT
