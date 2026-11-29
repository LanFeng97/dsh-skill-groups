# dsh-skill-groups

**按工作区启停 skill 组。** 装了上百个 skill 之后，多数条目只在特定项目里用得上——这个插件让它们按「组」进目录：不用的组不进模型看到的 skill 目录，日常对话不再为它们付 token。

Per-workspace skill groups for [DeepSeek Harness](https://github.com/deepseek-ai/dsh) (DSH): the model catalog only carries the skills this workspace actually needs.

<p align="left">
  <a href="https://github.com/LanFeng97/dsh-skill-groups/blob/main/LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue.svg"></a>
  <img alt="DSH" src="https://img.shields.io/badge/DSH-%E2%89%A5%200.2.0--rc.2-4c6ef5">
</p>

---

## 🚀 安装

npm 包名：**`@lanfeng97/dsh-skill-groups`**（`dsh-skill-groups` 已被别人的同类插件占用，认准 `@lanfeng97/` 这个 scope，别装错）。

### 方式一：让 AI 帮你装（最省事）

复制下面这句话，发给你正在用的 AI（Claude / Codex / Cursor / DSH 自己都行），它会按提示去读安装说明并动手：

```text
帮我装一下 DSH 插件 @lanfeng97/dsh-skill-groups（按工作区启停 skill 组）。
安装步骤、验证清单和排障表都在这个文件里：
https://github.com/LanFeng97/dsh-skill-groups/blob/main/INSTALL-FOR-AI.md
请先读完它，再按里面的步骤装到我当前使用的 DSH profile，装完提醒我完全重启 DSH，并帮我跑一遍验证。
```

那份给 AI 看的说明是 [`INSTALL-FOR-AI.md`](INSTALL-FOR-AI.md)：它写清了怎么确认 profile 名、两种安装路径、重启的原因、四步验证、失败对照表与回滚方式。你不需要自己读，但可以随时点开核对 AI 干了什么。

### 方式二：DSH 面板里输入 npm 名称

**插件 → 添加插件 → 输入 npm 名称**：

```text
@lanfeng97/dsh-skill-groups
```

装好后**完全重启 DSH**（刷新页面不够）。

### 方式三：命令行

```sh
# 从 npm 装
dsh plugin --profile desktop add @lanfeng97/dsh-skill-groups

# 或从源码装（要改代码时用这个）
git clone https://github.com/LanFeng97/dsh-skill-groups.git
cd dsh-skill-groups
dsh plugin --profile desktop add link:$(pwd)
```

Windows PowerShell 把 `$(pwd)` 换成绝对路径，例如 `link:D:\path\to\dsh-skill-groups`；`desktop` 换成你自己的 profile 名（`dsh web` 一般是 `web`）。

### 首次使用（四步）

1. 左侧面板列表点 **技能组** → 中栏打开管理页；
2. 点右上角 **扫描**，确认本机 skill 列表出来了；
3. 用 **自动分组（前缀族）** / **按来源分组** / **自动分组（消耗 token）** 把 Default 里的 skill 归组，或者直接拖拽手工归组；
4. 回到任意会话，在输入框工具行点 **技能组**，勾上本工作区要用的组——**下一条消息**目录就变了，不用重启。

> 支持 DSH `≥ 0.2.0-rc.2`。插件的宿主半区依赖 `webServer` / `skills` / `sessions` / `llm` / `agentDefaultModel` 五个服务。

---

## 界面

输入框工具行右侧、紧贴模型选择器之前是一个按钮，点开才是组菜单——组再多也只占一个按钮的宽度：

![技能组菜单](https://raw.githubusercontent.com/LanFeng97/dsh-skill-groups/main/docs/menu.png)

左侧面板里的 **技能组** 打开中栏管理页：组的增删改、成员拖拽、三种自动分组、默认启用，全在这一页：

![技能组管理页](https://raw.githubusercontent.com/LanFeng97/dsh-skill-groups/main/docs/page.png)

---

## 它解决什么

DSH 的 skill 目录是**按会话**渲染的：官方 `skill-filesystem` 把各个根目录（项目 `.dsh/skills`、`~/.dsh/skills`、`~/.agents/skills`、预设自带的内置 skill…）里找到的 skill 全量交给模型。装了引擎类 skill 之后，一批只在开发特定项目时才用得上的条目会出现在**每一次**请求里。

本机实测：`ue` 组 32 个 + `godot` 组 24 个 = **56 条目录条目、23,188 字符 ≈ 7.2k token/次请求**，在不相关的会话里被整段省掉。

已有的技能中心能改写 `disable-model-invocation` 来「禁用」，但那是**全局**开关：禁用之后任何工作区都用不上。本插件补的是这一格——同一个 skill，在 A 工作区隐藏、在 B 工作区可用。

| | 技能中心（全局禁用） | dsh-skill-groups（按工作区） |
| --- | --- | --- |
| 生效范围 | 所有工作区 | 只有选择启用的那个工作区 |
| 改动 | 改 SKILL.md 的 frontmatter | 在工作区里生成占位文件，skill 本体不动 |
| 恢复 | 手动再改回来 | 点一下开关，占位自动清理 |

---

## 用法

### 输入框工具行：按工作区切换

`技能组 2/6`（分母是组数、分子是本工作区已启用数）。点开菜单：

- 每行一个组，右侧 `可用/总数` 是它当前能解析到的 skill 数量。
- 点一行即切换，**下一条消息**的目录就是新的，不需要重启。
- 底部显示占位是否已对齐，右侧是「扫描」。

### 侧边栏「技能组」：管理分组

- **扫描**（Default 标题栏右侧）：重新扫一遍本机 skill（磁盘 + 注册表），新装或删掉的会立刻出现在列表里，不改任何分组。
- **自动分组（前缀族）**：按名字前缀家族归组——取第一个 `-` 之前的段（≥3 字符），该族在 Default 里有 ≥2 个成员就成一组（`game-*` → `Game`），已有同名组则并进去，单件留在 Default。
- **按来源分组**：把 Default 里能认出**同一来源**的 skill 收进以来源命名的组（判定顺序：`skill-sources.json` 登记表 → `SKILL.md` 的 `metadata.url` → `metadata.author`）。
- **自动分组（消耗 token）**：把 Default 里的 skill（名称 + 描述）交给宿主默认模型按**实际功能**归类。一次点击 = 一次模型调用，只送未分组的条目，已分好的组不动。
- **按前缀收编**：把命中各组 `prefixes`、且**还没归组**的 skill 追加进对应组，组里原有成员一律不动。
- **每组一张卡**：组名与前缀就地编辑；成员以 chip 列出，`×` 移除；`＋ 添加 skill` 打开可搜索的选择器；`删除组` 两段式确认。
- **Default**：所有没被任何组收走的 skill 都在这里，固定排在最前、不可删除；它不属于分组文件——「不属于任何组」就是它的定义，成员永远对模型可见。
- **拖拽**：把条目拖到任意组卡片上就追加到该组末尾；拖到 Default 卡片上等于从所有组里移出；组成员 chip 也能跨组拖（等价于移动）。
- **默认启用**：每张卡片头上一个开关。写进这份名单的组，会被**还没自己选过启用状态的工作区**默认启用；某个工作区一旦在工具行里自己勾过，就以它自己的选择为准。

**三种自动分组（前缀族 / 来源 / 模型）与「按前缀收编」都只处理 Default 里的 skill**，对已有组只做「追加」，从不移除成员。删组、chip 上的 `×`、拖到 Default，才是会移除成员的动作——那三下都是你显式点的。

---

## 组名、分组文件与工作区状态

**组名就是唯一标识**：分组文件的键、`defaults.enabled`、工作区 `enabled` 里存的是同一个名字。没有第二个隐藏 id，名字可以随便起（中文、空格、斜杠都行，≤60 字），但**不能重名**，也不能叫保留字 `default`。改名 = 改标识，插件会一并更新「默认启用」名单与当前工作区的启用状态。

分组文件（全局一份）：`$DSH_HOME/skill-groups.json`

```json
{
  "version": 1,
  "groups": {
    "Unreal Engine": {
      "prefixes": ["ue-", "unreal-"],
      "skills": ["ue-cpp-foundations", "ue-physics-collision"]
    },
    "游戏策划": { "prefixes": [], "skills": ["level-design", "game-jam"] }
  },
  "defaults": { "enabled": ["游戏策划", "mattpocock/skills"] }
}
```

- `skills` 才是归属名单；`prefixes` 只给「收编」用来把新装的 skill 收进来。
- `defaults.enabled` 是**默认启用**名单。
- 一个 skill 只归一个组；同时出现在多个组时按组名字典序取第一个生效，并在接口的 `duplicates` 里报出来。

工作区状态（每个工作区一份）：`<工作区>/.dsh/skill-groups.json`

```json
{ "version": 1, "enabled": ["游戏策划"], "updatedAt": "2026-11-29T12:00:00.000Z" }
```

- **文件不存在** = 这个工作区还没自己选过 → 按 `defaults.enabled` 启用；不在名单里的组，其 skill 在该工作区被隐藏。
- **文件存在** = 以它为准，默认名单之后怎么改都不影响它。
- 这是个人偏好，建议加进 `.gitignore`。

来源登记表（可选）：`$DSH_HOME/skill-sources.json`

```json
{
  "version": 1,
  "sources": {
    "mattpocock": {
      "label": "mattpocock/skills",
      "url": "https://github.com/mattpocock/skills",
      "skills": ["grilling", "grill-me", "domain-modeling"]
    }
  }
}
```

---

## 工作原理

对「当前工作区未启用的组」里的每个 skill，在**本工作区项目根**写一份占位 `SKILL.md`：

```
<项目根>/.dsh/skills/_hidden-<skill 名>/SKILL.md
```

占位文件的 frontmatter 是 `disable-model-invocation: true` + `user-invocable: false`。官方 provider 给项目根候选的 rank 是 100，高于用户根的 400/500，**同名时项目那份胜出**——于是这个 skill 不进模型目录。启用组时占位被删除，skill 立刻回来。

三个细节：

- **skill 名来自 frontmatter，不来自目录名**，所以占位目录可以统一带 `_hidden-` 前缀：一眼可辨、可整批清理。
- **只碰自己造的文件**：占位内容带水印，删除与重写都以水印为准；没有水印的同名目录一律不动，只在 `conflicts` 里报出来。
- **不动 skill 本体**：`~/.agents/skills` 里的文件、frontmatter、符号链接全部原样。

### 为什么不用「注册一个 rank 更低的 provider」

那是本插件的第一版设计，实测**在当前 DSH 里不成立**：`dsh-web-app` 的 patch 显式禁用了宿主的 `skill-filesystem` 行，并注明 *presets own local discovery*——Web 产品里文件系统 provider 挂在 **agent preset 作用域**。注册表按层合并，**更近的层整体覆盖更远的层，rank 只在同层内比较**，所以宿主层 rank=1 的候选压不过预设层 rank=400 的候选。要让 provider 成立就得把插件塞进 preset 声明，而那要求把上百行的 shipped 清单抄进 profile 补丁——升级即失配。占位文件这条路只依赖官方的项目根发现规则。

---

## 接口

| 路由 | 方法 | 说明 |
| --- | --- | --- |
| `/api/dsh-skill-groups/state` | GET | 组列表、启用状态、解析数量、占位是否已同步、`defaults` / `fromDefaults`（可 `?cwd=` 覆盖） |
| `/api/dsh-skill-groups/set` | POST | `{"enabled":["游戏策划"],"cwd":"可选"}`，写工作区状态并对齐占位 |
| `/api/dsh-skill-groups/sync` | POST | 只对齐占位（打开会话时调用），不改选择 |
| `/api/dsh-skill-groups/rescan` | POST | 按前缀**收编**未归组的命中项（保留 `defaults`） |
| `/api/dsh-skill-groups/catalog` | GET | 管理页数据：所有组 + 本机可见的全部 skill + 未分组项 + 来源 + `defaults` |
| `/api/dsh-skill-groups/groups` | POST | `{"groups":{...},"defaults":{"enabled":[...]}}` 整份保存，并对齐当前工作区占位 |
| `/api/dsh-skill-groups/classify` | POST | **消耗 token**：调宿主默认模型把 Default 里的 skill 按功能归组 |
| `/api/dsh-skill-groups/diagnose` | GET | 逐个名字回报占位状态与注册表里最终胜出的 provider / `modelInvocable` |
| `/api/dsh-skill-groups/health` | GET | 分组文件路径、水印、是否存在 |

九条路由都套回环围栏（回环套接字 + 回环 `Host` + 同源标记，`x-forwarded-for` 不采信）：这些接口能读本机 skill 名单、能写工作区 `.dsh/`，不对外网开放。

`diagnose` 是排查「为什么某个 skill 还在目录里」的可靠入口：技能中心面板读的是文件系统扫描和自己的合并优先级，看不出注册表实际选了哪份。

---

## 自测

```sh
node tools/selftest.mjs   # 37/37
```

覆盖 frontmatter 解析（含嵌套 `metadata`）、分组归属与重复、组名规则（中文可直接用、重名/空名/超长/保留字拒绝）、工作区状态与 `defaults` 回落、根目录顺序、前缀收编（含目录符号链接、只追加）、占位内容的开关与水印、模型分组（假 llm 跑通整条链路 + JSON 兜底 + 无 llm 时明确报错），以及用桩 ctx 真跑 `apply()` 的九条路由。

---

## 已知限制

- **未启用的 skill 在该工作区彻底不可用**：占位把两个调用开关都关了，模型看不到，`/名称` 也唤不出。要用就启用对应组——这是「省 token」的代价。
- **改名只迁移本工作区**：组名同时是标识，所以改名会更新「默认启用」名单与**当前**工作区的启用状态；其它工作区里存的还是旧名，会退回默认名单。
- **自动分组（前缀族）只认名字**：它不读描述、不调模型，`code-review` 与 `codebase-design` 会分成两族而不是一组。要语义分组用「按来源分组」或「自动分组（消耗 token）」。
- **按来源分组依赖登记**：DSH 没有来源元数据，实测上百个 skill 里只有极少数在 frontmatter 写了 `author`/`url`，所以需要 `skill-sources.json` 登记表；没登记又没写元数据的算「未标来源」，留在 Default。
- **工作区里会多出 `_hidden-*` 目录**：每个被挡的 skill 一个，带水印、可整批删除。建议把 `<工作区>/.dsh/skills/_hidden-*` 加进 `.gitignore`。
- **同名 skill 同时被两个组收走**时只按组名字典序生效一个，页面底部会列出这种情况。

---

## 文件

| 文件 | 作用 |
| --- | --- |
| `lib/index.js` | 宿主半区：九条路由 + 占位对齐 + 注册表合并 |
| `lib/groups.js` | 数据层：分组文件、工作区状态、frontmatter 解析、路径解析、占位增删改（无 DSH 依赖，可直接单测） |
| `lib/classify.js` | 「自动分组（消耗 token）」的提示词与结果规范化 |
| `lib/guard.js` | 路由信任围栏 |
| `lib/client.js` | 浏览器半区：工具行按钮 + 展开菜单 + 管理中栏页 |
| `tools/selftest.mjs` | 自测，不依赖 DSH 运行时 |
| `cordis.patch.yml` | bundle patch：把 loader 行插进 profile |

---

## License

MIT © 2026 LanFeng97
