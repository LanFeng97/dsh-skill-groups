# 给 AI 的安装说明 · dsh-skill-groups

> 这份文件是写给**正在读它的 AI/agent**的。人类用户只需要把那句「一句话安装」发给 AI，剩下的按本文执行。
> 目标：把 DSH 插件 `@lanfeng97/dsh-skill-groups` 装进用户当前使用的 DSH profile，装完重启，并确认分组面板出现。

## 0. 先确认前提（三条，缺一条就停下来告诉用户）

1. **用户用的是 DSH（DeepSeek Harness），不是普通 Node 项目。** 运行 `dsh --version`；若命令不存在，说明 DSH 没装或不在 PATH，把这件事告诉用户，不要继续猜路径。
2. **知道要装进哪个 profile。** 桌面版一般是 `desktop`，`dsh web` 一般是 `web`。不确定就跑 `dsh plugin --help` 或看 `$DSH_HOME/profiles/` 下有哪些目录。**多个 profile 时先问用户装哪个。**
3. **npm 可达。** `npm view @lanfeng97/dsh-skill-groups version` 能返回版本号（当前 0.1.0）。

## 1. 安装（二选一，先试 A）

### A. DSH 插件命令（首选）

```sh
dsh plugin --profile <PROFILE> add @lanfeng97/dsh-skill-groups
```

Windows PowerShell 同一条命令，把 `<PROFILE>` 换成实际名字，例如：

```powershell
dsh plugin --profile desktop add @lanfeng97/dsh-skill-groups
```

### B. 图形界面（A 失败、或用户就在 GUI 里时）

指导用户：**插件 → 添加插件 → 输入 npm 名称 `@lanfeng97/dsh-skill-groups` → 安装**。
装插件会执行包内的 `cordis.patch.yml`，它把 loader 行插进 profile，不需要手工改 profile 的 `package.json`。

> 也可以从源码装：`git clone https://github.com/LanFeng97/dsh-skill-groups && dsh plugin --profile <PROFILE> add link:<仓库目录>`。

## 2. 装完必须重启一次

宿主半区（`lib/index.js`）是 Node 模块，热重载**不会**重新 import 已加载的模块。请让用户完全退出 DSH 再打开（不是刷新页面）。

## 3. 验证（四步，全部通过才算装好）

1. **宿主路由在**：在新的 GUI 端口上请求 health。
   ```sh
   curl -s http://127.0.0.1:<GUI_PORT>/api/dsh-skill-groups/health
   ```
   期望返回含分组文件路径与 `watermark` 的 JSON。`<GUI_PORT>` 取用户当前会话的 GUI 地址（每次重启都会变）。
2. **侧边栏出现入口**：左侧面板列表里有一项 **技能组**。
3. **管理页能列 skill**：点进去，点右上角 **扫描**，应当列出本机可见的全部 skill（本机上百个属正常）。
4. **切换真的生效**：在任意会话的输入框工具行点 **技能组**，勾上/取消一个组，发下一条消息；skill 目录应当跟着变（不用重启）。

前 3 步任一失败 → 走第 5 节。第 4 步失败但前 3 步通过 → 通常是还没重启，或勾的是空组。

## 4. 装好之后告诉用户什么

- 组是**全局配置**（`$DSH_HOME/skill-groups.json`），**启用状态是每个工作区一份**（`<工作区>/.dsh/skill-groups.json`）。
- 未启用的组在该工作区**完全不可用**（模型看不到、`/名称` 也唤不出），这是省 token 的代价，不是 bug。
- 首次建议：管理页 → 扫描 → 自动分组（前缀族）→ 回工具行勾选本工作区要用的组。
- 工作区里会多出 `.dsh/skills/_hidden-*/` 占位目录，带水印、可整批删；建议加进 `.gitignore`。

## 5. 排障对照表

| 现象 | 先查 | 处理 |
| --- | --- | --- |
| `dsh plugin add` 报包找不到 | `npm view @lanfeng97/dsh-skill-groups version` | 检查拼写；scope 必须带 `@lanfeng97/` |
| 装完侧边栏没有「技能组」 | 是否完全重启过 | 退出再打开；刷新页面不够 |
| 有入口但点开是空的 | `/api/dsh-skill-groups/health` 是否 200 | 宿主半区没加载：检查 profile 里是否有该 bundle 行 |
| 管理页列不出 skill | 该 skill 根目录是否存在 | 用 `diagnose` 路由看注册表实际选中了哪一份 |
| 勾了组但目录没变 | 是否只勾了空组；是否发过新消息 | 组里没成员就不会有变化 |
| 提示同名 skill 出现在多个组 | 页面底部会列出 | 一个 skill 只能归一个组，按组名字典序取第一个，删掉多余归属即可 |

失败时**不要**手改 `$DSH_HOME/profiles/*/package.json` 或删 profile 里的其他 bundle 行；可以把错误原样贴给用户，或让用户去仓库开 issue：<https://github.com/LanFeng97/dsh-skill-groups/issues>。

## 6. 回滚

```sh
dsh plugin --profile <PROFILE> remove @lanfeng97/dsh-skill-groups
```

回滚后重启一次。分组文件与工作区状态文件保留在磁盘上，下次装回来还在。
