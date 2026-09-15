# dsh-resource-management

统一的 DSH 资源管理插件，在 Better Sidebar 中提供「插件管理」和「Skill 管理」两个入口，用来查看当前实例的资源说明、调整参数和管理分类。

本仓库由 [linmu115](https://github.com/linmu115/dsh-resource-management/tree/codex/dsh-0-1-5-rc2) 维护，当前源码版本为 **`0.3.8-dev.4`**，目标宿主为 **DeepSeek Harness `0.1.5-rc.2`**。这是定制开发版本，本文不代表该版本已经发布到 npm；源码构建与安装方式见下文。

## 能做什么

| 入口或能力 | 使用范围 |
| --- | --- |
| 插件管理 | 当前 DSH profile 实际安装的顶层插件、README、参数面板、分类及启用/禁用 |
| Skill 管理 | 当前选中的 live Skill 来源、SKILL.md、参数面板与独立分类 |
| 统一参数面板 | 根据资源自带的 `dsh-management/panel.yaml` 显示字段和操作，支持模型目录、官方 Settings 与凭据系统 |
| 公开管理服务 | `resourceManagement` API v1 向宿主集成开放资源管理和包更新事务，供维护工具复用 |
| 包恢复记录 | 对已安装的外部插件执行本地归档更新时，保存操作记录和旧包，支持重启核实与离线代码恢复 |

两个页面由同一个 Host、包版本和 Git 历史提供，共用 GitHub 风格的展示组件。Plugin 与 Skill 的分类、面板值和来源选择保持独立。插件 README 读取当前 profile 的已安装包；Skill 文档读取当前选中的来源，因此页面展示的是实例正在使用的内容。修改源码仓库中的 README 后，需要更新实例中的安装包，页面才会显示新的说明。

## 在 DSH 中使用

1. 在目标 RC2 实例中启用本插件及 `dsh-better-sidebar`，重启实例并刷新 Web UI。
2. 从 Better Sidebar 打开「插件管理」或「Skill 管理」。入口 ID 分别是 `dsh-resource-management:plugins` 和 `dsh-resource-management:skills`。
3. 选择资源查看说明。Skill 有多个来源时，先选择要查看的来源；来源选择同时决定读取哪一份文档和面板定义。
4. 进入资源的参数面板，按字段标注修改并保存。模型选择器使用当前 DSH 模型目录；点击选择器外部可收起弹层，未保存的选择仍是草稿。
5. 根据返回结果处理「需要重启」或配置冲突。冲突时重新读取当前设置，再确认并提交修改，不直接覆盖别处刚保存的值。

Plugin 可以在管理页启用或禁用。Skill 是给 AI 阅读的知识文档，因此没有启用/禁用开关。没有面板定义的资源仍可查看说明；Manager 不会凭空生成无法生效的参数。

界面依赖 Better Sidebar。当前包的 peer 范围包含 `^0.18.0 || ^0.19.1 || 0.19.2-rc2compat.1`；定制 RC2 组合允许使用 `0.19.2-rc2compat.1`。这个范围声明不代表其中每个 Sidebar 版本都经过本实例验收。

## 参数与数据保存在哪里

参数结构、字段 ID、默认值和按钮声明随目标资源的 Git 版本维护。运行时值按绑定类型保存：

| 数据 | 保存位置与规则 |
| --- | --- |
| `dsh-settings` 字段 | 通过官方 `ctx.settings.describe/mutate` 读取和修改目标插件注册的 Settings 命名空间，保存时检查修订版本 |
| Manager 自有面板值 | `$DSH_HOME/plugin-data/dsh-resource-management/<profileKey>/panel-values.json`，其中 `profileKey` 是 profile 名称的 SHA-256 前 16 位；内部按 `plugins` / `skills` 分开 |
| 凭据字段 | 由 DSH 凭据系统管理，不写回目标资源仓库 |
| 包更新事务 | `$DSH_HOME/plugin-data/dsh-resource-management/<profile>/package-operations/`，保存操作记录、归档及恢复所需的运行信息 |

旧 Plugin/Skill 管理器的面板值通过迁移逻辑接入统一存储。字段若声明绑定到尚未注册的 Settings 命名空间，面板会显示不可用原因；保存值并不等于插件已经消费了这个值。开发者需要让目标插件注册并读取对应设置，热生效或重启生效由字段和插件的实现决定。

README 使用 GFM 渲染。原始 HTML、脚本协议、绝对路径、UNC 路径、符号链接逃逸和不受支持的本地图片类型均被拒绝。本地图片通过当前 profile 运行期间签发的短期 asset 身份在同源读取。

## 与 Maintenance 的分工

Manager 提供当前 profile 的资源展示、参数、分类和启停，以及可供维护工具调用的 `resourceManagement.resources` / `resourceManagement.packages`。Maintenance 继续组织 Git 工作区、实例、Generation、诊断和跨组件更新流程；公开包事务服务让这些工具复用同一套安装与恢复规则。管理页面目前不等于完整的安装、卸载和发布中心。

当前包事务支持**已安装外部插件、无需数据迁移的本地 tgz 更新**：

1. 核对当前包版本与 profile 修订，检查新归档身份、大小及 SHA-256，并保存旧包归档。
2. 用稳定的 `requestKey` 准备操作；相同请求重试返回同一操作，参数不同则报告冲突。
3. 实例空闲时，通过已核对版本的官方 RC2 CLI 更新当前 Home/profile 中的包。
4. 分别记录磁盘变更、Host 生效和 Client 待刷新状态；完成安装后需要重启并核实，不能把写入磁盘当作运行中的模块已经更新。

此服务不更新 `@deepseek-ai/*` 宿主包，也不交换共享的 DSH 发行目录。初始化会检查实际 CLI 是 `@deepseek-ai/dsh@0.1.5-rc.2`；安装目标必须属于当前 profile。

如果坏包导致 profile 无法启动，可使用构建产物中的离线恢复入口。先停止目标实例，再从有可用构建产物的仓库目录执行，替换实际 Home、profile 和**已经存在的操作 ID**：

```sh
node lib/maintenance.js --home "/absolute/path/to/dsh-home" --profile web --operation "<recorded-operation-id>"
```

恢复入口会核对记录的目标和进程已经退出，恢复旧代码，保留当前配置与业务数据。恢复后仍需启动原实例并核实状态。操作不是任意历史数据回滚，也不会创建另一套 DSH runtime。公开服务与恢复实现见 [public-service.ts](src/host/public-service.ts)、[package-transactions.ts](src/host/package-transactions.ts) 和 [maintenance.ts](src/maintenance.ts)。

## 内置参数面板构建 Skill

仓库内置 [`dsh-management-panel-builder`](skills/dsh-management-panel-builder/SKILL.md)，指导 AI 为指定 DSH Plugin 或 Skill 构建 Manager 的统一参数面板。当前规范为 [Contract v2](skills/dsh-management-panel-builder/references/panel-contract-v2.md)，包含分组设置卡、字段与操作约束、官方 Settings 接线、运行值边界，以及必须证明参数实际生效的验收要求。

仓库支持两种发现方式：

- DSH/npm 安装包包含整个 `skills/` 目录，Manager 启动后将其作为只读 bundled Skill 来源展示。
- 根目录的 [`.codex-plugin/plugin.json`](.codex-plugin/plugin.json) 将 `./skills/` 声明为 Codex 插件能力；从 GitHub 安装该 Codex 插件时可发现 Skill。安装 Codex Skill 不会同时在 DSH 实例中安装或启用 Manager。

建议给 AI 的调用提示：

```text
使用 $dsh-management-panel-builder，读取 <目标插件仓库路径>，只根据该插件已经存在的功能构建 dsh-management/panel.yaml，并完成必要的运行接线、测试和修改日志。不要修改 Manager 的统一 UI，也不要生成无法实际生效的参数。
```

## 源码构建与安装

使用 [package.json](package.json) 指定的 Node.js `^22.19.0 || >=24` 和 **pnpm `11.19.0`**。从完整仓库构建，保留锁文件和 `vendor/linmu-dsh-management-kit-0.2.1.tgz`；这是构建时使用的本地组件包。

在仓库根目录执行：

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm pack
```

`pnpm check` 依次执行类型检查、Vitest 测试和构建，之后 `pnpm pack` 生成 `dsh-resource-management-0.3.8-dev.4.tgz`。包没有自动构建的 `prepack`，请先运行 `check` 或 `build`。只有依赖缓存完整时才能在安装命令上追加 `--offline`。以上命令不发布到 npm。

对独立管理的 profile，使用目标实例自己的 RC2 CLI 和 Home/profile 安装本地产物，替换归档绝对路径：

```sh
dsh --version
dsh plugin --profile web add --save-exact "file:/absolute/path/dsh-resource-management-0.3.8-dev.4.tgz"
```

确认这个 CLI 的版本是 `0.1.5-rc.2`，并且 Better Sidebar 已在同一实例启用。对于 Maintenance 管理的实例，通过对应的包更新或 Generation 流程提交产物。安装后重启目标 profile 并刷新页面；全局 CLI 的版本不一定是 Launcher 实例的内置版本。

## 开发与变更记录

| 文档 | 内容与适用范围 |
| --- | --- |
| [RC2 候选验证](docs/rc2-candidate-20260912.md) | `0.3.8-dev.2` 时的 RC2 依赖、官方 CLI 限定和隔离测试记录；当前 `dev.4` 继续修正 Sidebar 预发布 peer 接纳范围 |
| [公开包事务与恢复](docs/changes/0.3.8-dev.1.md) | 服务和恢复入口的原始变更；其中 RC1 是历史验证环境，当前源码要求 RC2 |
| [模型选择器收起行为](docs/changes/2026-08-30-model-selector-dismissal.md) | 点击外部收起弹层、保留草稿、保存后持久化 |
| [Settings 面板设计](docs/plans/2026-08-24-dsh-settings-panel-bridge-design.md) | 官方命名空间接线的设计背景；当前行为以源码和 Contract v2 为准 |

这些历史记录提供各次变更的验证范围，不代表当前全部插件组合已完成真实实例验收。

[MIT 许可证](LICENSE)
