# DeepSeekRuntime（final-harness）项目深度分析报告

> **分析对象**：`E:\Harness\final-harness`（DeepSeekRuntime，命令行名 `dsh`）
> **版本基线**：`0.4.0-alpha.1`，分支 `master`，最新提交 `e018ed8b99`（2026-12-23），Git 历史 32,645 次提交
> **对比样本**：Hermes Agent（Nous Research）、OpenAI Codex CLI、OpenHands、Gemini CLI
> **资料截止**：2026-12-24
> **口径说明**：本仓库的源码与文档为一手证据；对比项目的信息来自其官方文档、官方工程博客与第三方公开分析，凡属推断均在文中注明。

---

## 目录

- [执行摘要](#执行摘要)
- [1. 研究背景与评价体系](#1-研究背景与评价体系)
- [2. 项目总览](#2-项目总览)
- [3. 整体框架解析](#3-整体框架解析)
- [4. 关键机制与图](#4-关键机制与图)
- [5. 与业界开源项目对比](#5-与业界开源项目对比)
- [6. 优点评估](#6-优点评估)
- [7. 缺点、风险与待验证项](#7-缺点风险与待验证项)
- [8. 改进建议](#8-改进建议)
- [9. 结论](#9-结论)
- [附录](#附录)

---

## 执行摘要

DeepSeekRuntime 是一个以 **"一切皆插件"（everything-is-a-plugin）** 为设计哲学的开源 Agent Harness，构建在 Cordis 插件框架之上（[README.md](file:///E:/Harness/final-harness/README.md#L5-L7)）。它不是一个单体的终端编码 Agent，而更接近 **"Agent 运行时/操作系统"**：模型适配器、工具注册表、会话日志、Agent 循环、沙箱、审批、Web/Desktop 界面本身全部是可由配置替换的插件。

**核心判断：**

| 维度 | 结论 |
|---|---|
| 架构定位 | 通用、可嵌入、可深度定制的 Agent 运行时；通过 profile + bundle + patch 分层装配（[architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L15-L25)） |
| 状态模型 | append-only 的 Session 事件日志是唯一事实源，模型历史由 `deriveMessages()` 从日志投影，贯彻"模型可见 ⟺ 已记录"（[architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L127-L133)） |
| 执行模型 | turn → step → （模型请求 → 流式响应 → 工具批次）多步循环；Session / Agent / Capability 三类事件域承载扩展（[architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L65-L107)） |
| 安全模型 | 沙箱接缝（bwrap/Landlock/Seatbelt/Windows ACL）+ 一次性审批 + 权限预设 + 凭据引用 + 远程执行宿主（[sandbox.md](file:///E:/Harness/final-harness/docs/subsystems/sandbox.md#L5-L30)） |
| 工程治理 | 108 个 `verify-*` 门禁脚本、29 个 `gen-*` 生成器、3007 个测试文件、每文件 100% 覆盖率门槛、录制会话快照回放、15 组性能基准 |
| 规模 | 441 个 workspace 包、50 个包组、6 个应用（cli / web / desktop / desktop-host / desktop-publisher / plugin-market-generator） |
| 主要短板 | 认知与维护复杂度极高；前沿运行时约束（Node ≥24.22、pnpm 11、TS 6/7）；developer preview 且 pre-stable；基准结果未随仓库公开；插件生态仍处早期 |
| 业界位置 | 在五个开源对比样本（Hermes、Codex CLI、OpenHands、Gemini CLI、Trae Agent）中，架构可替换性、状态可重建性与工程治理强度最高；Hermes 胜在产品即用与消息平台覆盖，Codex CLI 胜在精简内核与内核级沙箱，OpenHands 胜在事件 SDK 平台化，Gemini CLI 胜在轻量与生态入口，Trae Agent 是轻量研究实验台（单循环 + 轨迹记录） |

---

## 1. 研究背景与评价体系

### 1.1 Harness 的职责边界

在 2025—2026 年的工程语境中，"harness" 指模型之外的一切 Agent 运行时设施：循环调度、提示词与上下文装配、工具注册与执行、会话持久化、权限与沙箱、人机交互、多 Agent 协作、可观测性以及各类宿主接入。模型能力趋同后，同一模型在不同 harness 中的任务完成率、安全边界与可审计性差异巨大，harness 因此成为竞争焦点。`docs/architecture.md` 对该仓库的自我描述也印证了这一定位：模型适配器、工具注册表、会话日志与循环本身都是插件（[architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L9-L11)），即 harness 本身就是产品。

### 1.2 2026 年的参考坐标

根据公开资料（OpenAI 工程师关于 Codex agent loop 与 harness 的系列文章、第三方综述），到 2026 年初，终端编码 Agent 形成 Codex CLI、Claude Code、Gemini CLI 三足格局：Claude Code 本体闭源，Gemini CLI 以 TypeScript 开源但文档较薄，Codex CLI 以 Rust 开源并附官方工程博客。与此同时，OpenHands 以软件 Agent SDK 的形态走向平台化，Nous Research 的 Hermes Agent 以 Python 开源，主打持久记忆、技能与多消息平台网关。

本报告因此选取五个**可审查源码**的项目与 dsh 对比：Hermes Agent、OpenAI Codex CLI、OpenHands、Gemini CLI 与字节跳动的 Trae Agent。Claude Code 因主体闭源、仅有 SDK 与文档公开，不进入源码矩阵，仅在必要时作为背景提及。TRAE IDE 与腾讯 CodeBuddy 同样闭源，只在 §5.6 做产品文档与 API 能力面的补充观察。

### 1.3 十维评价模型与证据口径

本报告采用以下十个维度，每个维度的结论均尽量落到证据（源码路径、文档行号或公开资料链接）：

1. 架构扩展性（插件/扩展点/装配模型）
2. 会话与状态模型（事实源、持久化、迁移、恢复）
3. 工具执行与安全（管线、审批、沙箱、凭据）
4. 上下文管理（提示词装配、压缩、缓存）
5. 多 Agent 协作（子 Agent、团队、任务编排）
6. Provider/模型抽象（多供应商、协议模式）
7. SDK 与集成面（SDK、协议、编辑器/IM 接入）
8. 可观测性（事件、投影、遥测、回放）
9. 工程治理（门禁、测试、文档纪律、CI）
10. 性能与资源（基准覆盖、运行时约束、体积）

证据等级约定：**A** = 本仓库源码/文档直证；**B** = 对比项目官方文档/官方工程文章；**C** = 第三方公开分析或推断，需进一步核验。

---

## 2. 项目总览

### 2.1 基本信息

| 项 | 值 | 证据 |
|---|---|---|
| 项目名 | DeepSeekRuntime（`dsh`），`@deepseek-ai/dsh-root` | [README.md](file:///E:/Harness/final-harness/README.md#L5-L7)、`package.json:2` |
| 当前版本 | `0.4.0-alpha.1`（developer preview，明确存在破坏性变更） | `package.json:3`、[README.md](file:///E:/Harness/final-harness/README.md#L11-L15) |
| 许可 | MIT | `package.json:4`、`README.md:75` |
| 语言/运行时 | TypeScript，ESM；Node `^24.22.3 \|\| >=26.13.1`；pnpm `11.28.5`；TS `^6.0.3` 并并行 `typescript7` beta | `package.json:8-9, 334-335` |
| 包规模 | 441 个 workspace 包，50 个包组，6 个应用 | 统计自 `packages/*/*/package.json` 与 `apps/*` |
| 源码/测试规模 | `packages` 下 3,951 个 `src` 内 TS/TSX 文件；3,007 个 spec/test 文件 | 文件系统统计（2026-12-24） |
| 工程门禁 | 108 个 `scripts/verify-*.ts`、29 个 `scripts/gen-*.ts` | 文件系统统计 |
| 提交历史 | 32,645 次提交，最新 `e018ed8b99`（2026-12-23） | `git rev-list --count HEAD` |
| 安全状态 | 未经安全审计，明确不建议作为不可信工作负载的唯一隔离手段 | [SAFETY.md](file:///E:/Harness/final-harness/SAFETY.md#L7-L15) |

### 2.2 仓库布局

```text
final-harness/
├── apps/            # 应用：cli、web、desktop、desktop-host、desktop-publisher、plugin-market-generator
├── packages/        # 50 个包组、441 个 @deepseek-ai/dsh-* 包（核心脊梁、能力族、客户端、宿主、SDK…）
├── vendor/          # 供应商化源码副本（Cordis 等），带上游 SHA 清单
├── native/          # native addon（@deepseek-ai/node-addon-system）
├── python/          # Python SDK 与运行时打包
├── benchmarks/      # 15 组性能基准（first-request、session-open、long-session-browser…）
├── scripts/         # 108 个 verify-* 门禁、29 个 gen-* 生成器、构建/发布脚本
├── docs/            # 架构、子系统参考、教程、决策记录（Agent Notes）、持久化历史格式
├── snapshots/       # 录制会话回放快照（session / sdk / acp / web）
├── website/         # VitePress 文档站投影
├── .agents/         # Agent 工作流、技能与决策笔记（notes）
└── .github/         # 工作流、评审归属、审批策略等治理脚本
```

`packages/README.md` 给出了 50 个包组的权威职责地图（[packages/README.md](file:///E:/Harness/final-harness/packages/README.md#L27-L85)）。其中与架构直接相关的主要组如下：

| 包组 | 职责（摘要） | 对架构的意义 |
|---|---|---|
| `core/` | 产品 API 脊梁：sessions、system-prompt、tools、agent、agent-loop、scope | 定义运行时最小内核，且 `agent-loop` 可被替换 |
| `llm/` | 模型消息与流式词汇、适配接缝与各 provider 适配器 | 供应商无关的建模基础 |
| `session/`、`session-query/` | 持久化接缝与后端、投影接缝、标题、检索/血缘/全文 | 数据面核心 |
| `sandbox/`、`ssh/`、`subprocess/`、`shell/`、`terminal/` | 执行世界：进程约束、远程执行、Shell、持久终端 | 安全与执行能力族 |
| `subagent/`、`team/` | 子 Agent provider 注册与委派工具；共享任务板与任务 DAG | 多 Agent 协作 |
| `interaction/` | 审批、用户提问、权限预设、命令 | 人机协作平面 |
| `bundle/`、`preset/`、`boot/`、`extensions/` | 可安装补丁层；每会话组合；启动胶水；运行时自修改 | 装配与自扩展 |
| `sdk/`、`acp/`、`mcp/`、`connector/` | 进程外 SDK（JSON-RPC）、ACP 服务器、MCP、第三方连接器 | 集成面 |
| `client/`、`host/`、`api/`、`typert/` | Web GUI 的浏览器半部、宿主服务、远程 BFF 与类型化 RPC | Web/Desktop 架构 |
| `experimental/` | 公开可安装但预稳定、无产品支持承诺的原型能力 | 成熟度分层 |

### 2.3 规模与治理数据

| 指标 | 数值 | 说明 |
|---|---|---|
| workspace 包 | 441 | 统计口径：`packages/*/*/package.json` |
| 包组 | 50 | `packages/*` 目录 |
| 应用 | 6 | `apps/*` |
| 测试文件 | 3,007 | `packages` 下 `*.spec.ts/*.test.ts/*.spec.tsx/*.test.tsx` |
| 门禁脚本 | 108 | `scripts/verify-*.ts` |
| 生成器脚本 | 29 | `scripts/gen-*.ts` |
| 基准组 | 15 | `benchmarks/*`（含 `support`） |
| 覆盖率门槛 | 每文件 100% | [testing.md](file:///E:/Harness/final-harness/docs/testing.md#L10) |

---

## 3. 整体框架解析

### 3.1 设计哲学

1. **一切皆插件**：模型适配器、工具注册表、会话日志乃至 Agent 循环本身都是插件，均可从配置替换；不存在"有特权的内核"需要打补丁（[architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L9-L11)）。
2. **注册即副作用（effect）**：插件通过 `ctx` 贡献服务、类型化事件和可逆副作用；插件卸载时注册自动回卷（[architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L9-L11)）。这使 HMR 与运行时增删插件成为一等能力。
3. **能力接缝（capability seam）**：一个可替换能力由三个角色构成——Service Definition（声明接口）、Service Provider（实现）、Consumer（使用方，通常是模型可见工具）。扩展插件只依赖 Service Definition，从不依赖具体 Provider（例如 `dsh-agent-loop` 可替换，[packages/README.md](file:///E:/Harness/final-harness/packages/README.md#L101)，[capability-seams.md](file:///E:/Harness/final-harness/docs/capability-seams.md#L6)）。
4. **模型可见 ⟺ 已记录**：任何进入模型请求的输入都必须能从会话日志重建；新增模型可见输入就必须新增 Session 事件（[architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L127-L133)）。

### 3.2 装配模型：Profile → Bundle → Patch

一次 `dsh` 启动是**从有序层合成的插件树**（[architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L15-L25)）：

- **Profile**：存储在 Harness 主目录中的命名组合，列出叠加的 bundle、安装的树外包，并保留用户自己的 `cordis.patch.yml`。
- **Bundle**：Cordis 配置行及其代码的分发格式，声明在自身 `package.json` 的 `dsh.bundle` 字段；上层仍可对其打补丁。
- **Patch**：用户或框架的覆盖层，按固定顺序应用；是否热更新由最终 YAML 组合决定（`dsh-hmr`）。

官方 profile 通常以 `dsh-base` bundle 为底（贡献模型适配器、工具、持久化、沙箱与审批策略、设置、凭据、遥测、插件管理器），独立 profile 则拥有完整显式树（例如 `sdk-minimal`）（[architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L23-L25)）。应用启动被严格收口：受支持的 Node 应用只能通过命名 `dsh` profile 启动，仓库用 `verify-application-entrypoints` 拒绝任何绕过 `dsh` 的应用启动路径（[architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L34-L40)）。

### 3.3 整体分层框架图

```mermaid
flowchart TB
    subgraph SURF["接入层 Surfaces"]
        direction LR
        S1["CLI / headless<br/>apps/cli"]
        S2["Web UI<br/>apps/web + packages/client"]
        S3["Desktop<br/>apps/desktop Electron"]
        S4["TypeScript SDK<br/>packages/sdk JSON-RPC"]
        S5["Python SDK<br/>python/ 打包 dsh 运行时"]
        S6["ACP / IM / Webhook / 定时任务"]
    end

    subgraph COMP["装配层 Composition"]
        direction LR
        C1["Profile 模板"] --> C2["Bundle 补丁层<br/>dsh-base 等"] --> C3["preset / cordis.patch.yml"] --> C4["Cordis Loader + app-boot"]
    end

    subgraph ORCH["编排层 Orchestration"]
        direction LR
        O1["AgentRegistry<br/>ctx.agents"] --> O2["AgentLoop 驱动<br/>packages/core/agent-loop"]
        O2 --> O3["Subagent / Agent Teams"]
        O2 --> O4["Goal / Plan / Todo / Schedule"]
    end

    subgraph CAP["能力层 Capability Seams"]
        direction LR
        K1["LLM 适配<br/>ctx.llm"]
        K2["工具注册与执行管线<br/>ctx.tools"]
        K3["文件系统 ctx.fs / LSP"]
        K4["Shell / Terminal / Subprocess"]
        K5["沙箱与审批<br/>ctx.sandbox / ctx.approval"]
        K6["Web / Skills / MCP / Browser-Use / Computer-Use / Office / PTC"]
    end

    subgraph DATA["数据面 Data Plane"]
        direction LR
        D1["Session 事件日志<br/>append-only 唯一事实源"]
        D2["SessionProjection<br/>投影与一致切面"]
        D3["SessionPersistence<br/>JSONL + zstd 代际迁移"]
        D4["session-query<br/>检索 / 血缘 / 全文"]
        D5["Settings / Credentials / Storage / Spill / Attachment"]
        D1 --> D2
        D1 --> D3
        D1 --> D4
    end

    subgraph HOST["宿主与基础层 Host & Base"]
        direction LR
        H1["Host 服务<br/>api-gateway / typert / host"]
        H2["boot / plugin-manager / extensions / HMR"]
        H3["telemetry / identity / util"]
        H4["native addon / Electron"]
    end

    SURF --> COMP --> ORCH
    ORCH --> CAP
    CAP --> DATA
    DATA --> HOST
    HOST -.-> SURF
    CAP --> HOST
```

**读图约定**：实线表示调用或装配依赖，虚线表示状态、投影或事件反哺；模块名后的 `ctx.*` 为 Cordis 服务键。图中 K6 与 D5 为排版合并展示，下文按能力族与数据面职责拆开介绍。跨层约束是"上层可依赖下层，下层不得反向依赖上层"，由 `verify-package-dependencies`、`verify-client-packages`、`verify-default-product-isolation` 等门禁脚本校验（见 `scripts/verify-*.ts` 与 [packages/README.md](file:///E:/Harness/final-harness/packages/README.md#L101)）。

#### 3.3.1 接入层（Surfaces）

接入层只负责"启动某个 profile 并把输入输出搬到对应通道"，不实现 Agent 业务。`dsh` 是唯一受支持的 Node 应用启动器，SDK 与 ACP 都是 profile 而不是独立公开可执行文件（[apps/cli/README.md](file:///E:/Harness/final-harness/apps/cli/README.md#L5-L16)、[architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L34-L40)）。

| 模块（图中节点） | 位置 | 职责与关键机制 |
|---|---|---|
| CLI / headless（S1） | `apps/cli`（`src/args.ts` 定义命令语法，`src/bin.ts` 只加载选中的 runner）、`packages/bundle/headless` | `dsh <name>` 或 `dsh --profile <name>` 在 `$DSH_HOME/profiles/<name>` 启动；`--from-default-profile` 用模板重建自定义 profile；`dsh plugin --profile <name> <pnpm args>` 转发 pnpm 管理插件；启动器只解析自身参数，之后所有参数交给已启动 profile 的应用插件；`--profile headless` 是一次性命令行任务应用；`desktop` 名称保留给 Electron；`--dump-config` 输出最终组合树（[architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L27-L30)） |
| Web UI（S2） | `apps/web`、`packages/client`（82 个包）、`packages/host`（12 个包） | 浏览器侧壳由 `client/web` 启动；`client/modules` 加载 `dsh.client` 声明的浏览器模块；`client/connection` 维护浏览器与 Host 的 RPC 通信与事件投递，`client/remote-connection` 处理扫码登录、私有登录链接与所有者批准的浏览器配对；数十个 `client-ui-*` 插件分别注册聊天节点、左右侧栏、设置页、模型选择、权限预设、审批与插件管理等界面；Host 侧 `host/webserver` 提供具名路由、升级与回退位，`host/frontend-static` 在回退位提供 SPA 资源，`host/directory-picker*` 提供目录选择接缝，`host/plugin-inventory` 提供只读插件清单（[packages/client/README.md](file:///E:/Harness/final-harness/packages/client/README.md#L12-L41)、[packages/host/README.md](file:///E:/Harness/final-harness/packages/host/README.md#L12-L40)） |
| Desktop（S3） | `apps/desktop`、`apps/desktop-host`、`apps/desktop-publisher`、`packages/shared-texture` | Electron 应用在签名资源中携带精确版本的 `dsh` 生产运行时，拥有保留 profile `$DSH_HOME/profiles/desktop`；Desktop Host 在 Electron Node 模式启动私有 Host 进程，调用共享 CLI profile runner 与完整 Web 应用；窗口先加载打包的 Web 资产，等待启动注入后再激活客户端插件；Desktop 与 npm CLI 共享产品数据但分离包、激活与锁文件；`shared-texture` 把 GPU 帧从 Host 进程转发到呈现文档而无需在 JavaScript 中拷贝像素，`frame-forwarding` 提供 Host 侧原生帧转发；Desktop 认证使用不暴露给渲染进程的内存凭据（[architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L42-L46)、[packages/shared-texture/README.md](file:///E:/Harness/final-harness/packages/shared-texture/README.md#L12-L28)） |
| TypeScript SDK（S4） | `packages/sdk`：`protocol`、`client`、`server` | `protocol` 定义换行分隔 JSON-RPC 的传输与请求/结果/通知类型；`client` 启动运行于命名 profile 与有序 patch 的 `dsh` 子进程，提供高层与协议层 API，可打开会话、发送提示并观察会话事件、Agent 状态变化与子 Agent 完成；`server` 以 `jsonrpc` 插件形式经 stdio 服务进程外 SDK 客户端；与 Python SDK 使用同一协议，不定义第二个应用（[packages/sdk/README.md](file:///E:/Harness/final-harness/packages/sdk/README.md#L12-L31)） |
| Python SDK（S5） | `python/`、`packages/sdk`（共享协议） | 运行时 wheel 将普通 `dsh` CLI 打包为 `deepseek-harness-sdk-runtime-<platform>-<arch>`；默认以显式 Harness home 启动 `dsh --profile sdk`，最小示例选择 `sdk-minimal`；Python 侧只暴露 profile 选择与有序 patch 文件，不暴露完整 Cordis 树；持久外部插件通过 `dsh plugin` 安装（[architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L40)） |
| ACP / IM / Webhook / 定时任务（S6） | `packages/acp/acp`（`acp-app` bundle）、`packages/experimental/im*`、`packages/experimental/webhook*`、`packages/schedule/*`、`packages/connector/*` | ACP：仅面向自动化的 Agent Client Protocol 服务器，经 stdio/JSON-RPC 与编辑器集成；IM：实验性的 `im`、`im-connector`（含 Lark、QQ 适配器）与会话命令；Webhook：认证交付分发与 Workspace 会话创建（`webhook-github` 处理签名 GitHub webhook）；Schedule：Host 持有的定时提醒记录与向普通会话投递；Connector：钉钉、飞书、企业微信、Notion、Linear、腾讯文档、腾讯会议等第三方服务连接器，通过既有能力接入（[packages/README.md](file:///E:/Harness/final-harness/packages/README.md#L34-L85)、[packages/experimental/README.md](file:///E:/Harness/final-harness/packages/experimental/README.md#L37-L70)） |

#### 3.3.2 装配层（Composition）

装配层决定"这一次启动到底挂载哪些插件、按什么顺序覆盖"。合成顺序是：官方 profile 模板 → 有序 bundle 补丁层栈 → 用户 `cordis.patch.yml` 与 preset → Cordis Loader 实例化（[architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L15-L30)）。

| 模块（图中节点） | 位置 | 职责与关键机制 |
|---|---|---|
| Profile 模板（C1） | profile 目录 `$DSH_HOME/profiles/<name>`；模板清单 `packages/util/official-bundles`；解析器 `packages/boot/app-boot` | 一个 profile 目录含 `package.json`（树外插件依赖与声明有序 `bundles` 的 `dsh.profile` 清单）与 `cordis.patch.yml`（用户自己的补丁层）；官方 profile 首次使用时由模板自动初始化；调用目录即默认工作区根；`desktop` 名称保留给 Electron，npm CLI 拒绝启动或配置转储该名称（[apps/cli/README.md](file:///E:/Harness/final-harness/apps/cli/README.md#L11-L33)） |
| Bundle 补丁层（C2） | `packages/bundle/*`：`base`、`web-app`、`headless`、`acp-app`、`sdk-app`、`sdk-preset`、`sdk-minimal` | 每个包通过 `package.json` 的 `dsh.bundle` 声明补丁文档；`base` 是基线 profile 的共享核心（模型适配器、工具、持久化、沙箱与审批策略、设置、凭据、遥测、插件管理器）；`web-app`、`headless`、`acp-app`、`sdk-app` 在 base 上叠加对应接入面；`sdk-preset` 为 Web 应用提供 SDK 应用上的 agent preset；`sdk-minimal` 是不依赖 base 与 Web 的独立最小树；树内 bundle 从 dsh 安装解析，树外 bundle 经 `dsh plugin --profile <name> add <package>` 安装（[packages/bundle/README.md](file:///E:/Harness/final-harness/packages/bundle/README.md#L12-L33)、[architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L23-L25)） |
| preset / cordis.patch.yml（C3） | `packages/preset/*`（`agent-preset`、`agent-preset-registry`、`persona`）、profile 内 `cordis.patch.yml`、`packages/boot/config-editor` | agent preset 从 preset `cordis.yml` 为单个会话组合能力，服务行放入 preset 需要 `isolate` realm；`cordis.patch.yml` 是用户和集成方的覆盖层；`config-editor` 通过 Loader 对账持久化当前 profile 配置；`persona` 提供可复用的角色与人格组合数据（[packages/README.md](file:///E:/Harness/final-harness/packages/README.md#L65)、[packages/boot/README.md](file:///E:/Harness/final-harness/packages/boot/README.md#L28)） |
| Cordis Loader + app-boot（C4） | `packages/boot/app-boot`、`packages/boot/cmdline`、`apps/cli` | `app-boot` 从 `cordis.yml` 启动 dsh 应用：加载 `.env`、应用 profile 与补丁层、清晰报告启动失败；Loader 将 YAML 行解析为插件并以"注册即 effect"的方式挂载；`cmdline` 让应用自己拥有参数、`--help` 与退出码，并把启动器参数之后的内容原样透传（[packages/boot/README.md](file:///E:/Harness/final-harness/packages/boot/README.md#L12-L26)） |

#### 3.3.3 编排层（Orchestration）

编排层把一次用户输入翻译为有序的 turn/step 循环，并在其上叠加子 Agent、团队、目标、计划、待办与压缩。它依赖能力层提供的服务，但自身不绑定任何具体 Provider。

| 模块（图中节点） | 位置 | 职责与关键机制 |
|---|---|---|
| AgentRegistry（O1） | `packages/core/agent`（`ctx.agents`） | 定义公共 `Agent` 契约、`AgentRegistry` 与 `AgentHandle`；`ctx.agents.create()` 建新会话，`createFromData(data)` 在导入或 fork 数据上启动，`resume({ resumeSessionId })` 重新打开持久化会话，`setFactory()` 注册驱动工厂；维护 Inbox、`AgentStatus` 与 `agent/*` 事件；`withInitiator()` 为扩展提供"发起当前操作的 Agent"作用域（[core.md](file:///E:/Harness/final-harness/docs/subsystems/core.md#L7-L85)、[runtime-types.ts](file:///E:/Harness/final-harness/packages/core/agent/src/runtime-types.ts#L133-L140)） |
| AgentLoop 驱动（O2） | `packages/core/agent-loop`（默认 `ctx.agentLoop`） | 实现 `Agent` 契约与默认产品循环：领取排队输入 → 捕获根注册表 `ToolStep` → 组装系统提示 → `agent/pre-step` → `step/start` → `agent/request` 与 `prepareCall()` → 提交系统/用户消息 → 流式读取 → `agent/request-finish`（重试或保留）→ 工具批次调度 → `step/end` → `turn/end`；实现 `cancel`（清除或保留 Inbox）、`whenIdle`、`runMaintenance`、`wake`；作为默认实现可被替换（[architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L81-L123)、[core.md](file:///E:/Harness/final-harness/docs/subsystems/core.md#L13)） |
| 系统提示与上下文装配（O2 的装配侧） | `packages/core/system-prompt`（`ctx.systemPrompt`）、`packages/context/*` | `system-prompt/assemble` 瀑布按节点协调提示段与工具 schema，并在提交时记录 `system/message`；`context/*` 提供模型可见的请求上下文来源：工作区指令 `agent-instructions`、时间 `time-context`、文件与会话引用 `file-reference` 与 `session-reference`、进度更新 `progress-updates`、工作目录上下文、tmux 上下文与 harness 开发上下文（[architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L53-L59)、[packages/context/README.md](file:///E:/Harness/final-harness/packages/context/README.md)） |
| Subagent（O3a） | `packages/subagent/*`：`subagent`、`subagent-spawn-in-process`、`subagent-fork-in-process`、`subagent-acp`、`subagent-claude-code`、`subagent-codex`、`subagent-dsh-sdk`、`tool-subagent`、`tool-subagent-control` | 统一激活 API `startActivation`：能力标志先校验请求选项；`continuable` 声明对应本地 Agent 创建，`start` 对应一次外部执行；交付策略支持通知父模型或仅返回调用方；提供者覆盖新 spawn 本地子 Agent、fork 本地子 Agent 以及外部产品（ACP、Claude Code、Codex、dsh SDK）；`SubagentCapacity` 上报运行数与上限，`SubagentCapabilities` 约束无法支持的选项；激活对象以 `dispose()` 精确释放（[subagent.md](file:///E:/Harness/final-harness/docs/subsystems/subagent.md#L5-L80)、[packages/subagent/README.md](file:///E:/Harness/final-harness/packages/subagent/README.md)） |
| Agent Teams（O3b） | `packages/team/agent-team`、`packages/team/tool-agent-team` | 为根会话开启团队协作：共享任务板以完整快照保存每个任务事件，`revision` 是逐次递增的比较交换值，`blockedBy` 必须指向未删除任务并保持无环，`writeScopes` 是归一化的提示性路径前缀而非锁；成员间使用普通 subagent 消息，任务变更不唤醒空闲 Agent（[agent-team.md](file:///E:/Harness/final-harness/docs/subsystems/agent-team.md#L54-L58)、[packages/team/README.md](file:///E:/Harness/final-harness/packages/team/README.md)） |
| Goal / Plan / Todo / Schedule（O4） | `packages/goal/*`（`goal`、`goal-round-driver`、`command-goal`、`tool-goal`）、`packages/plan/plan-mode`、`packages/todo/tool-todo`、`packages/schedule/*`（`schedule`、`tool-schedule`） | Goal：同会话目标的持久化、生命周期快照与轮次归属；Plan：`plan/mode` 日志态、待定选择清理与 `exit_plan_mode` 审查弧；Todo：模型工具 `todo_write` 与可选的过期列表更新提醒；Schedule：Host 持有的提醒记录、持久迁移与向普通对话投递（[packages/README.md](file:///E:/Harness/final-harness/packages/README.md#L34-L36)、[packages/README.md](file:///E:/Harness/final-harness/packages/README.md#L63-L64)） |
| Compaction（O5） | `packages/compaction/*`：`compaction`、`compaction-basic`、`compaction-tool-result-pruner`、`compaction-image-offload`、`command-compact` | 压缩能力接缝与默认提供者：`compaction-basic` 通过 `agent/pre-step` 做压力预检、只在溢出时经 `agent/request-finish` 触发；触发后先可选用 `compaction-tool-result-pruner` 裁剪工具结果，再生成摘要；图片卸载与 `/compact` 命令为配套能力；恢复在打开的 step 内进行，且仅当表面替换代数推进时重试（[agent-lifecycle.md](file:///E:/Harness/final-harness/docs/agent-lifecycle.md#L94)、[packages/README.md](file:///E:/Harness/final-harness/packages/README.md#L53)） |

#### 3.3.4 能力层（Capability Seams）

能力层按"Service Definition / Service Provider / Consumer"三角色组织：扩展插件只依赖声明接口，不依赖具体实现（[packages/README.md](file:///E:/Harness/final-harness/packages/README.md#L101)）。把 Provider 指向远程实现，即可整体迁移 Bash、PTY 与 LSP 的执行世界（[architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L139-L141)）。

| 模块（图中节点） | 位置 | 职责与关键机制 |
|---|---|---|
| LLM 适配（K1） | `packages/llm/*`：`llm`、`llm-deepseek`、`llm-deepseek-account`、`llm-deepseek-api-key`、`llm-pi-ai`、`auxiliary-model`、`token-meter`、`llm-retry`、`deepseek-llm-api-extensions` | `llm` 声明 `ctx.llm` 接缝与消息/内容块/`StreamChunk` 词汇；适配器注册后由 `prepareCall()` 绑定 provider、model、推理强度与采样参数；`token-meter` 记录不可变标量与位置测量；`llm-retry` 提供适配器级重试语义；`auxiliary-model` 供视觉、摘要等旁路任务使用；DeepSeek 账户路径与 API Key 路径分属不同包（[architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L53-L59)、[packages/llm/README.md](file:///E:/Harness/final-harness/packages/llm/README.md)） |
| 工具注册与执行管线（K2） | `packages/core/tools`、`core/tool-registry-native`、`core/tool-registry-ptc`、`packages/guard/*`（`repeat-tool-reminder`、`tool-call-timeout-policy`） | `ctx.tools` 是带作用域的工具体系：根注册表提供 `ToolStep` 快照，`ToolDefinition` 声明 schema、执行模式与内容投影；`ctx.tools.execute()` 负责批次解析、并发调度、取消、日志记录与 §4.2 的全阶段管线；`guard` 族提供重复调用提醒与工具执行超时策略（[architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L53-L59)、[tool-execution-pipeline.md](file:///E:/Harness/final-harness/docs/tool-execution-pipeline.md#L6)、[packages/guard/README.md](file:///E:/Harness/final-harness/packages/guard/README.md)） |
| 文件系统与 LSP（K3） | `packages/fs/*`（`fs`、`fs-local`、`fs-sandbox`、`fs-ssh`、`fs-exec-host`、`fs-observation-policy`、`fs-patch`、`tool-fs`、`tool-fs-search`、`tool-str-replace-editor`）、`packages/lsp/*`（`lsp`、`lsp-stdio`、`tool-lsp`） | `ctx.fs` 提供读写与编辑结果语义、被观察文件状态与 `FsErrorCode`；Provider 可为本机、沙箱、SSH 或 exec-host；`fs-observation-policy` 处理编辑前读与观察策略；`lsp` 提供导航能力并由标准输入输出 Provider 与 `lsp` 工具消费（[packages/fs/README.md](file:///E:/Harness/final-harness/packages/fs/README.md)、[packages/lsp/README.md](file:///E:/Harness/final-harness/packages/lsp/README.md)） |
| Shell / Terminal / Subprocess（K4） | `packages/shell/*`（`shell`、`bash-local`、`bash-sandbox`、`pwsh-local`、`pwsh-sandbox`、`shell-env`、`tool-bash`、`tool-bash-persistent`、`tool-pwsh`、`tool-pwsh-persistent`）、`packages/terminal/*`（`terminal`、`terminal-bash`）、`packages/subprocess/*`（`subprocess`、`subprocess-local`、`win32-process`） | `ctx.shell` 定义 `ShellExecRequest`/`Spec` 与后台 `ShellProcess` 句柄，bash 与 PowerShell 各有本地与沙箱实现；`terminal` 提供带所有者的持久 PTY 会话；`ctx.subprocess` 是显式 `SubprocessSpawnSpec` 与偏移读取的进程接缝，Win32 进程语义由 `win32-process` 承接（[packages/shell/README.md](file:///E:/Harness/final-harness/packages/shell/README.md)、[packages/terminal/README.md](file:///E:/Harness/final-harness/packages/terminal/README.md)、[packages/subprocess/README.md](file:///E:/Harness/final-harness/packages/subprocess/README.md)） |
| 沙箱、审批与交互（K5） | `packages/sandbox/*`（`sandbox`、`sandbox-local`、`sandbox-policy`、`sandbox-windows-acl`）、`packages/interaction/*`（`user-approval`、`permission-presets`、`user-questions`、`tool-ask-user`、`commands`、`action-cards`） | `ctx.sandbox` 包装同一执行世界的子进程参数并上报 `full` 或 `partial` 执行强度；`ctx.sandboxPolicy.resolve()` 按会话、父执行令牌与已批准重试解析策略；`ctx.approval` 提供一次性审批；`ctx.permissionPresets` 把沙箱模式与审批策略打包为命名预设；`user-questions` 与 `tool-ask-user` 提供 UI 问答；`ctx.commands` 注册不消耗模型轮次的人类命令；`action-cards` 提供交互卡片数据（[sandbox.md](file:///E:/Harness/final-harness/docs/subsystems/sandbox.md#L5-L75)、[permission-presets.md](file:///E:/Harness/final-harness/docs/subsystems/permission-presets.md#L5-L45)、[packages/interaction/README.md](file:///E:/Harness/final-harness/packages/interaction/README.md)） |
| Web / Skills / MCP（K6a） | `packages/web/*`（`web`、`web-fetch-http`、`web-search-deepseek`、`web-deepseek-api`、`tool-web`）、`packages/skill/*`（`skill`、`skill-filesystem`、`skill-office`、`tool-skill`、`tool-workspace-dependencies`）、`packages/mcp/*`（`mcp-client`、`mcp-manager`、`mcp-resources`、`mcp-account`） | `web` 声明搜索与抓取请求、结果、正文及提供者可用性；`skill` 负责发现优先级、会话前缀目录与模型侧 `skill` 加载；MCP 客户端把外部 MCP 服务器工具并入同一工具注册表，`mcp-resources` 提供作用域化资源访问，`mcp-manager` 管理连接与配置（[packages/web/README.md](file:///E:/Harness/final-harness/packages/web/README.md)、[packages/skill/README.md](file:///E:/Harness/final-harness/packages/skill/README.md)、[packages/mcp/README.md](file:///E:/Harness/final-harness/packages/mcp/README.md)） |
| Browser-Use / Computer-Use（K6b） | `packages/browser-use/browser-use`、`packages/computer-use/*`（`computer-use`、`cua`、`cua-macos`、`cua-windows`、`cua-mcp`、`app-cast`、`cua-animations`） | `browser-use` 提供独占命名的浏览器提供者注册，具体 provider 以实验包形式提供（Playwright MCP、Chrome DevTools MCP、Stagehand 原生）；`computer-use` 提供桌面操作提供者注册，`cua` 管权限控制与程序环境，`cua-macos` 与 `cua-windows` 为平台实现，`app-cast` 与 `cua-animations` 支撑窗口预览与动效（[packages/browser-use/README.md](file:///E:/Harness/final-harness/packages/browser-use/README.md)、[packages/computer-use/README.md](file:///E:/Harness/final-harness/packages/computer-use/README.md)） |
| Office / PTC / 附件与大结果（K6c） | `packages/document/*`（`office-kit`、`tool-document`）、`packages/ptc-runtime/*`（`ptc-runtime`、`ptc-runtime-node`）、`packages/spill/*`（`spill`、`spill-local`、`spill-policy`）、`packages/attachment/*`（`attachment`、`attachment-local`） | `office-kit` 在 Host 侧做 Office 渲染、转换与重算并管理 Kit 引擎解析，`tool-document` 暴露给模型；`ptc-runtime` 是 PTC 执行接缝，`ptc-runtime-node` 在沙箱中运行 Node，保留传输与子调用有序性；`spill` 把大结果溢出到存储并以 `SpillRef` 引用替换；`attachment` 提供内容寻址附件存储与校验读取（[packages/document/README.md](file:///E:/Harness/final-harness/packages/document/README.md)、[packages/ptc-runtime/README.md](file:///E:/Harness/final-harness/packages/ptc-runtime/README.md)、[packages/spill/README.md](file:///E:/Harness/final-harness/packages/spill/README.md)、[packages/attachment/README.md](file:///E:/Harness/final-harness/packages/attachment/README.md)） |
| 后台任务、交付物与连接器（K6 的配套） | `packages/jobs/*`（`jobs`、`jobs-local`、`tool-jobs`）、`packages/deliverables/*`（`deliverables`、`deliverable-file-references`、`tool-present`、`workspace-changes`）、`packages/feedback/*`（`command-feedback`、`message-feedback`）、`packages/connector/*` | `ctx.jobs` 提供通用后台任务运行时与 `job_*` 控制工具；`deliverables` 捕获本轮交付给用户的内容——`present` 的 `PresentedFile` 交付与基于 git 快照的工作区变更摘要；`feedback` 记录生命周期绑定的消息反馈；`connector` 以既有能力接入第三方服务（[packages/jobs/README.md](file:///E:/Harness/final-harness/packages/jobs/README.md)、[packages/deliverables/README.md](file:///E:/Harness/final-harness/packages/deliverables/README.md)、[packages/feedback/README.md](file:///E:/Harness/final-harness/packages/feedback/README.md)、[packages/connector/README.md](file:///E:/Harness/final-harness/packages/connector/README.md)） |

#### 3.3.5 数据面（Data Plane）

数据面回答"哪些事实必须持久化、从哪里读、如何保持一致"。其不变式是：只有 Session 事件日志是模型上下文的来源，投影、查询、遥测都是派生或外围状态（[architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L127-L133)）。

| 模块（图中节点） | 位置 | 职责与关键机制 |
|---|---|---|
| Session 事件日志（D1） | `packages/core/session`、`core/session-data`、`core/session-store`、`packages/session/session-format`、`session-format-v0-to-v1` 至 `session-format-v3-to-v4`、`session-environment`、`session-data-persisted`、`session-checkpoint-policy`、`session-log-deepseek` | `SessionEventMap` 定义全部持久事件；`SESSION_FORMAT_VERSION` 是唯一手工维护的当前写入器版本号（当前为 4）；每个相邻迁移一个包（v0→v1、v1→v2、v2→v3、v3→v4），已提交代际只读不可变；`session-data` 是数据接缝，`session-store` 提供内存存储，`session-data-persisted` 与 `session-checkpoint-policy` 管理落盘检查点与恢复策略（[types.ts](file:///E:/Harness/final-harness/packages/core/session/src/types.ts#L199-L234)、[session-format-status.md](file:///E:/Harness/final-harness/docs/session-format-status.md#L20-L49)、[architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L127-L129)） |
| 持久化（D3） | `packages/session/session-persistence`、`session-persistence-jsonl`、`session-persistence-sqlite` | `SessionPersistence` 只暴露 `create`/`open`/`stat`/`list`，读写全部经由 `SessionHandle`（`read`/`append`/`flush`/`close`），同一时刻只允许一个写句柄；`session/flush` 是排序与错误观测检查点；JSONL 后端负责物理分帧、压缩（zstd）、代际选择与独占发布（v0 为 `session.jsonl[.zstd]`，v1+ 为 `session.vN.jsonl[.zstd]`），SQLite 后端提供另一实现；崩溃恢复由恢复路径读取并追加闭合事件完成（[persistence.md](file:///E:/Harness/final-harness/docs/subsystems/persistence.md#L7-L114)） |
| 投影与统计（D2） | `packages/session/session-projection`、`session-projection-cache`、`session-turn-outline`、`session-stats` | `ctx.sessionProjections` 注册纯折叠单元，按已提交事件生成一致切面 `ProjectionSnapshot` 并通过变更馈送发布；`AgentRegistry` 用 `turnBoundaryOf(session)` 暴露 turn/step 状态；`session-projection-cache` 缓存宿主侧快照，`session-turn-outline` 与 `session-stats` 提供轮次大纲与会话统计（[architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L133)、[packages/session/README.md](file:///E:/Harness/final-harness/packages/session/README.md)） |
| 查询与导出（D4） | `packages/session-query/*`：`session-query`、`session-query-sqlite`、`session-log-export`、`tool-session-list`；`packages/experimental/tool-session-query` | 逻辑记录、有界精确事件读、关系与血缘追踪、语义过滤与全文结果分页；SQLite 后端承载全文检索；`session-log-export` 导出会话日志；`tool-session-list` 与会话查询工具为模型提供受工作区权限约束的会话检索（[packages/session-query/README.md](file:///E:/Harness/final-harness/packages/session-query/README.md)、[packages/README.md](file:///E:/Harness/final-harness/packages/README.md#L71)） |
| 标题与遥测（D5a） | `packages/session/session-title`、`session-title-llm`、`session-title-first-prompt-llm`、`session-telemetry`、`session-telemetry-otel`、`packages/telemetry/*`、`packages/feedback/*` | `session-title` 提供唯一的标题提供者并由日志支撑，`session-title-llm` 与 `session-title-first-prompt-llm` 是异步标题实现；`session-telemetry` 定义出站会话遥测记录与红化瀑布；`telemetry/otel` 提供共享普通事件与会话日志的 OTLP 通道；`feedback` 保存生命周期绑定的消息反馈（[packages/session/README.md](file:///E:/Harness/final-harness/packages/session/README.md)、[packages/telemetry/README.md](file:///E:/Harness/final-harness/packages/telemetry/README.md)） |
| 设置、凭据与账户（D5b） | `packages/settings/settings`、`packages/credentials/*`（`credentials`、`credentials-local`、`authorization`）、`packages/account/*`（`deepseek-account`、`deepseek-auth`、`deepseek-chat-import`） | 设置采用分层解析（默认 → 组合 base → 用户文档）并支持热提交；凭据配置只保存引用 `CredentialRef`，按操作解析，UI 只看到 `CredentialInfo`；DeepSeek 账户包管理浏览器登录状态、存储的授权与 Host 专属请求凭据（[packages/settings/README.md](file:///E:/Harness/final-harness/packages/settings/README.md)、[packages/credentials/README.md](file:///E:/Harness/final-harness/packages/credentials/README.md)、[packages/account/README.md](file:///E:/Harness/final-harness/packages/account/README.md)） |
| 存储、工作区与附件（D5c） | `packages/storage/*`（`storage`、`storage-domain`、`storage-json`、`storage-sqlite`）、`packages/workspace/workspace`、`packages/spill/*`、`packages/attachment/*` | 非会话存储枢纽提供域模型与 JSON/SQLite 后端，域变更经 `domain/changed` 通知；`workspace` 管理 Workspace 实体、注册解析与会话 `cwd` 的关系；`spill` 与 `attachment` 分别为大结果与附件提供存储接缝（[packages/storage/README.md](file:///E:/Harness/final-harness/packages/storage/README.md)、[packages/workspace/README.md](file:///E:/Harness/final-harness/packages/workspace/README.md)） |

#### 3.3.6 宿主与基础层（Host & Base）

宿主与基础层提供进程宿主、HTTP 与类型化 RPC 传输、运行期托管、遥测与低层工具库。它与装配层的边界是：装配层描述"插件树如何被合成并启动"，宿主层承接"合成完成后运行期间需要的基础设施"。

| 模块（图中节点） | 位置 | 职责与关键机制 |
|---|---|---|
| Host 服务（H1a） | `packages/host/*`：`webserver`、`frontend-static`、`directory-picker`、`directory-picker-native`、`directory-picker-browse`、`directory-picker-auto`、`open-in-app`、`plugin-inventory`、`device-hub`、`authentication-token`、`authentication-desktop`、`product-telemetry-otel` | `webserver` 管理浏览器 HTTP 服务器：具名路由、升级、索引注入点与回退位；`directory-picker` 是工作区目录选择接缝，native、browse、auto 为三个实现；`open-in-app` 探测并启动已安装应用打开工作区；`plugin-inventory` 提供 Loader 条目的只读投影；`device-hub` 管理已认证设备目录与连接状态；认证提供者注册在连接认证接缝上（[packages/host/README.md](file:///E:/Harness/final-harness/packages/host/README.md#L12-L40)） |
| API Gateway / Remote / Typert（H1b） | `packages/api/*`（`remotes`、`gateway`、`remote-access`、`session-controller`、`settings-controller`、`workspace-controller`、`terminal-controller`、`job-controller`、`workspace-files` 等）、`packages/typert/*`（`typert-protocol`、`typert-registry`、`typert-loader`、`typert-generator`） | `remotes` 决定哪些 Host 能力对客户端可见以及每次调用如何路由到正确会话的 Agent；`gateway` 承载类型化一元调用、复用流及其客户端上行、转发 Host 事件；`remote-access` 约束非所有者 Peer 可调用的方法与列表过滤；各 `*-controller` 拥有会话、设置、工作区、终端与后台任务的领域视图；`typert-generator`、`typert-loader`、`typert-registry` 负责类型图生成、产物加载与运行时注册；流式会话数据刻意不经 Remote 而走会话事件通道（[packages/api/README.md](file:///E:/Harness/final-harness/packages/api/README.md#L12-L34)、[packages/typert/README.md](file:///E:/Harness/final-harness/packages/typert/README.md)） |
| 运行时托管与自扩展（H2） | `packages/boot/*`（`hmr`、`plugin-manager`、`plugin-market`、`remote-config`、`config-editor`）、`packages/extensions/*`（`cordis-host-runner`、`cordis-client-runner`、`tool-cordis`、`client-ui-cordis`、`creation-recommendations`、`plugin-recommendations`） | `hmr` 协调模块与配置热重载并感知包变更；`plugin-manager` 与 CLI 共享当前 profile 插件与 bundle 包的安装、版本兼容与豁免逻辑；`plugin-market` 读取用户配置的插件索引；`remote-config` 拉取并持久化远程配置；`extensions` 让 Agent 定义带版本的 Cordis 包并分别运行 Host 半部与浏览器半部，`tool-cordis` 提供模型侧运行时检查，`creation-recommendations` 与 `plugin-recommendations` 在明确需要时推荐插件（[packages/boot/README.md](file:///E:/Harness/final-harness/packages/boot/README.md#L27-L31)、[extensions.md](file:///E:/Harness/final-harness/docs/subsystems/extensions.md#L5)、[packages/extensions/README.md](file:///E:/Harness/final-harness/packages/extensions/README.md)） |
| 遥测、身份与工具库（H3） | `packages/telemetry/host-environment`、`packages/telemetry/otel`、`packages/identity/anonymous-user-id`、`packages/util/*`（26 个包） | `host-environment` 采集宿主环境事实，`otel` 提供 OTLP 通道；`anonymous-user-id` 提供匿名身份；`util/*` 提供跨组复用的低层原语，例如 `brand`（Branded 类型）、`atomic-write`、`timeout`、`output-retention`、`util-workspace-path`、`official-bundles`、`plugin-market-index` 等（[packages/README.md](file:///E:/Harness/final-harness/packages/README.md#L85)、[packages/util/README.md](file:///E:/Harness/final-harness/packages/util/README.md)） |
| Native 与桌面运行时（H4） | `native/system`（`@deepseek-ai/node-addon-system` 及其子包）、`apps/desktop-host`、`apps/desktop`、`packages/shared-texture/*`、`apps/desktop-publisher` | 原生 addon 源码与构建脚本位于 `native/`（含 `native/system/packages/*`），为进程管理、Windows 进程语义（`win32-process`）与平台能力提供本地实现；`apps/desktop-host` 是 Electron 主进程侧宿主，`packages/shared-texture` 横跨 Host、preload 与浏览器插件转发 GPU 帧，`apps/desktop-publisher` 负责桌面发布（[packages/shared-texture/README.md](file:///E:/Harness/final-harness/packages/shared-texture/README.md#L12-L28)、`package.json` workspaces 配置） |

### 3.4 三类事件域

[architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L65-L73) 把事件分为三个域：

| 事件域 | 性质 | 示例 | 用途 |
|---|---|---|---|
| Session 事件 | 追加到日志并广播（`session/event`）的持久事实 | `turn/start`、`step/end`、`user/message`、`assistant/message`、`assistant/attempt`、`tool/call`、`tool/result`、`system/message`、`request/header` | 需要跨重载存活的模型可见事实 |
| Agent 事件（`agent/*`） | 活体协调，携带活动中的 `Agent` | `agent/inbox/*`、`agent/status`、`agent/pre-step`、`agent/request`、`agent/request-finish`、`agent/turn-stopping`、`agent/assistant-stream` | 观察或拦截飞行中的工作 |
| Capability 事件 | 把策略与适配挂到接缝上，不导入循环 | `fs/*`、`tools/*`、`telemetry/*` | 策略、守卫、审计 |

其中 `agent/pre-step`、`agent/request`、`agent/request-finish`、`llm/stream`、`tools/pre-execute`、`tools/execute`、`tools/post-execute` 为 waterfall（监听者必须调用 `next()` 才能委派），`agent/turn-stopping` 为串行检查点且没有 `next()`（[architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L107)）。

---

## 4. 关键机制与图

### 4.1 一次 Turn / Step 的完整生命周期

`docs/agent-lifecycle.md` 给出了官方时序（[agent-lifecycle.md](file:///E:/Harness/final-harness/docs/agent-lifecycle.md#L8-L92)）。以下为忠实于该时序的精简版：

```mermaid
sequenceDiagram
    autonumber
    participant U as 用户或调用方
    participant A as AgentLoop 驱动
    participant H as 钩子与策略监听者
    participant P as ctx.systemPrompt
    participant L as ctx.llm 适配器
    participant T as ctx.tools 管线
    participant S as Session 日志

    U->>A: followup / send，输入进入 Inbox
    A-->>U: agent/inbox/inserted 与 agent/status running
    A->>S: turn/start
    Note over A,S: 领取 next-step 输入与一条排队消息
    A->>T: 捕获根注册表条目作为本步 ToolStep
    A->>P: system-prompt/assemble（waterfall）
    A->>H: agent/pre-step（waterfall）
    H-->>A: reject 或 enter(messages)
    alt 首批被拒绝或改写为空
        A->>S: 以无 step 方式关闭 turn
    else 进入步骤
        A->>S: step/start
        A->>H: agent/request（waterfall）
        A->>L: prepareCall(config, signal)
        A->>S: system/message、user/message、request/header、request/context
        A->>L: 经 llm/stream 发送冻结后的请求
        L-->>A: StreamChunk 流
        A-->>U: agent/assistant-stream 增量帧（进程内）
        A->>H: agent/request-finish（waterfall）
        alt 最终成功
            A->>S: assistant/message（内嵌完整紧凑流）
        else 失败、取消或流错误
            A->>S: assistant/attempt（不进入模型历史）
        else 监听者返回 retry 或压缩恢复
            Note over A,L: 同一步内重新 prepareCall，不重复 pre-step 与用户消息
        end
        loop 工具调用批次
            A->>S: tool/call
            A->>T: tools/pre-execute → tools/execute → tools/post-execute
            T-->>S: 工具自有事件（fs/observed、todo/write 等）
            T->>S: tool/result
        end
        A->>S: step/end
        Note over A,S: 工具欠下一次请求或又有输入到达时，进入下一步
    end
    opt 自然停止且无待处理输入
        A->>H: agent/turn-stopping（串行检查点）
    end
    A->>S: turn/end
    A-->>U: agent/status idle
```

**要点解读：**

- **一步 = 一次模型请求 + 它触发的工具调用**；**一轮 = 零到多个步骤**，在首个输入被领取前开启，在不再有欠账时关闭（[architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L81)）。
- **取消语义严格**：进入 `agent/request` 与 `prepareCall()` 任一异步阶段时被取消，系统候选与已接受用户消息都不提交（[architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L115)）。
- **重试保留组装上下文**：重试继承同一次装配与 `ToolStep`，仅在打开的 step 内重新 `prepareCall()` 并核对同一渲染装配（[architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L115-L117)）。
- **两种落定事件**：成功（包括无内容、`max-tokens` 结束）记录为 `assistant/message`；失败、重试、取消、流错误而落定但未产生表面消息的尝试记录为 `assistant/attempt`，不进入模型历史（[agent-lifecycle.md](file:///E:/Harness/final-harness/docs/agent-lifecycle.md#L92)）。
- **压缩（compaction）**：`dsh-compaction-basic` 通过 `agent/pre-step` 做压力预检，仅在上下文溢出时通过 `agent/request-finish` 触发；一旦触发，先做可选工具结果裁剪，再选摘要；恢复在打开的 step 内进行，仅在裁剪或摘要推进了"表面替换代数"时才重试，否则保留原始请求错误（[agent-lifecycle.md](file:///E:/Harness/final-harness/docs/agent-lifecycle.md#L94)）。

### 4.2 工具执行管线

工具执行由 `ctx.tools.execute()` 统一负责：原始批次解析、调度、取消与会话日志记录；选定的根注册表只提供可调用的条目（[tool-execution-pipeline.md](file:///E:/Harness/final-harness/docs/tool-execution-pipeline.md#L6)）。管线在不改动循环的前提下，依次施加策略、钩子、沙箱、文件系统守卫、结果改写与 UI 渲染（同文第 6 行）。

```mermaid
sequenceDiagram
    autonumber
    participant M as 助手消息中的 tool-call
    participant E as ctx.tools.execute
    participant PRE as tools/pre-execute
    participant AP as ctx.approval
    participant G as 单调守卫 guards
    participant EX as tools/execute 环绕层
    participant B as 工具主体 execute
    participant FS as fs/* 守卫
    participant POST as tools/post-execute
    participant S as Session 日志
    participant UI as UI 卡片

    M->>E: 解析原始批次
    E->>S: tool/call（执行前记录）
    E-->>UI: presentCall(args) 待定卡片
    E->>PRE: waterfall：钩子、权限、沙箱策略
    alt pre-execute 返回 ask
        PRE->>AP: 一次性审批请求
        AP-->>PRE: allowed-once / rejected / cancelled / unavailable
    end
    alt 被拒绝、审批未通过或抛出
        PRE->>E: deny 或异常
        E->>E: 归一化为 isError 结果
    else 允许
        PRE->>G: 校验已注册的单调守卫
        G->>EX: 允许进入环绕调度（超时、重试、指标）
        EX->>B: 调用工具主体
        B->>FS: 文件变更前触发 fs/write-intent 或 fs/edit-intent
        B->>S: 工具自有持久事件
        B-->>EX: 原始结果
        EX->>POST: 快照后进入 post-execute
        POST-->>E: accept / block / replace / 追加 context
        E->>E: projectContent → finalizeContent（同步内容不变量）
        E->>S: tool/result（唯一模型可见结果）
        E-->>UI: presentResult(args, result)
    end
    Note over E,S: 批次全部结算后，附加 context 以 user/message 追加在 tool/result 之后
```

**设计要点：**

- `tools/pre-execute` 先于单调守卫运行；`ctx.approval` 在守卫之前解决 ask，需要不可重排的所有方策略则以注册守卫实现（[tool-execution-pipeline.md](file:///E:/Harness/final-harness/docs/tool-execution-pipeline.md#L64)）。
- 管线对候选结果做无损快照，快照失败先归一化，再由可见定义的 `finalizeContent` 强制执行同步的内容不变量；随后 `tools/result` 观察这个已冻结的结果（[tool-execution-pipeline.md](file:///E:/Harness/final-harness/docs/tool-execution-pipeline.md#L64)）。
- PTC 模式下，保留传输 `run_code` 与它的有序子调用一并走管线：子调用携带父令牌、记录 `tool/ptc-dispatch`、拒绝以绑定错误返回，并省略 `additionalContexts` 以保持调用/结果相邻（[tool-execution-pipeline.md](file:///E:/Harness/final-harness/docs/tool-execution-pipeline.md#L64)）。

### 4.3 数据流图（DFD）

```mermaid
flowchart LR
    U["用户输入<br/>CLI / Web / Desktop / SDK / IM"] --> INBOX["Inbox 队列<br/>pending / steering / inject"]
    INBOX --> DRV["AgentLoop 驱动"]
    DRV -->|"system-prompt/assemble"| SYS["系统提示与工具 schema"]
    SYS --> REQ["请求装配<br/>deriveMessages(日志)"]
    LOG[("Session 事件日志<br/>append-only")] -->|"派生模型历史"| REQ
    REQ --> LLM["ctx.llm 适配器"]
    LLM -->|"StreamChunk"| DRV
    DRV -->|"assistant/message / assistant/attempt"| LOG
    DRV -->|"tool/call"| TOOLS["ctx.tools 管线"]
    TOOLS -->|"执行"| WORLD["执行世界<br/>FS / Shell / 沙箱 / MCP / Web / Browser"]
    WORLD -->|"观察结果"| TOOLS
    TOOLS -->|"tool/result 与工具自有事件"| LOG
    LOG -->|"session/event 同步广播"| PROJ["Projection 投影"]
    PROJ --> UI["Web / Desktop 视图"]
    LOG -->|"批处理 + flush 检查点"| PERS[("JSONL + zstd<br/>持久化代际")]
    LOG -->|"检索 / 血缘 / 全文"| QUERY["session-query"]
    LOG -->|"会话遥测"| TEL["Session Telemetry / OTLP"]
    WORLD -->|"大结果溢出"| SPILL[("Spill 存储")]
    SPILL -->|"引用替换后回填"| TOOLS
    TOOLS -->|"附件"| ATT[("Attachment 存储")]
```

**数据面关键事实：**

- **日志即记忆**：`deriveMessages()` 从日志投影模型历史；每个 `assistant/message` 内嵌产生其装配内容的完整紧凑流；fork、恢复、转录、遥测、持久化都从这些持久落定派生，而实时 UI 增量来自 `agent/assistant-stream`（[architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L127)）。
- **投影接缝**：`ctx.sessionProjections` 注册的单元折叠已提交事件，载体通过 `getProjections()` 读取选定客户端视图；例如 `AgentRegistry` 通过 `turnBoundaryOf(session)` 暴露 turn/step 状态（[architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L133)）。
- **持久化接缝**：`SessionPersistence` 只暴露 `create`/`open`/`stat`/`list`，每次读写都经由 `SessionHandle`（`read`/`append`/`flush`/`close`），并只允许一个活动写句柄（[persistence.md](file:///E:/Harness/final-harness/docs/subsystems/persistence.md#L7-L11)）。
- **刷盘检查点**：`session/event` 是同步通知，后端按会话路由到写句柄的有限写后缓冲；`session/flush` 取消耗时等待并排空到静默，循环在下一次领取普通输入前用它作为排序与错误观测检查点（[persistence.md](file:///E:/Harness/final-harness/docs/subsystems/persistence.md#L106)）。
- **崩溃恢复**：中途崩溃的日志不会在存储层被截断或修补；恢复由读者完成——resume 读取存储日志，计算缺失的工具错误、未闭合的 `step/end` 以及合成的 `turn/end { reason: { kind: 'interrupted' } }`，作为普通批次追加后发布会话（[persistence.md](file:///E:/Harness/final-harness/docs/subsystems/persistence.md#L110-L112)）。
- **格式代际**：当前写入器常量为 `SESSION_FORMAT_VERSION`；文档记录最新已落定格式为 V4、最新已发布格式为 V4（证据标签 `dsh-v0.2.0-rc.2`）；相邻迁移按 `vN -> vN+1` 包分发，已提交的代际永不重命名、覆盖或删除（[session-format-status.md](file:///E:/Harness/final-harness/docs/session-format-status.md#L20-L49)、[architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L129)）。

### 4.4 状态机 A：Turn / Step 状态机

```mermaid
stateDiagram-v2
    [*] --> Idle
    Idle --> TurnOpen: 唤醒并领取输入 / turn/start
    TurnOpen --> PreStep: 捕获 ToolStep、组装系统提示、agent/pre-step
    PreStep --> TurnClosed: reject 或首批为空（无 step 关闭）
    PreStep --> StepOpen: enter / step/start
    StepOpen --> Requesting: agent/request、prepareCall、准入消息落日志
    Requesting --> Streaming: 发送冻结请求
    Streaming --> Streaming: StreamChunk 增量
    Streaming --> Settling: agent/request-finish
    Settling --> ToolBatch: 成功 / assistant/message
    Settling --> Requesting: retry 或压缩恢复（同一步内）
    Settling --> StepClosed: 失败且不重试 / assistant/attempt
    ToolBatch --> ToolBatch: tool/call → tool/result（并发池与屏障）
    ToolBatch --> StepClosed: 批次结算 / step/end
    StepClosed --> PreStep: 工具欠下一步或 next-step 输入到达
    StepClosed --> TurnClosing: 自然停止
    TurnClosing --> TurnClosed: agent/turn-stopping / turn/end
    TurnClosed --> Idle
    TurnOpen --> TurnClosed: 取消或错误
    Requesting --> TurnClosed: 取消（system 与用户消息均不提交）
    StepOpen --> TurnClosed: 取消
    ToolBatch --> TurnClosed: 取消
    TurnClosed --> [*]
```

**终止原因**（`TurnEndReasonMap`，可由插件通过声明合并扩展，[types.ts](file:///E:/Harness/final-harness/packages/core/session/src/types.ts#L199-L234)）：

| 原因 | 含义 |
|---|---|
| `completed` | 正常完成 |
| `aborted` | 被取消请求中断，携带 `TurnEndCancelCause` |
| `blocked` | 被拦截 |
| `error` | 结构化失败（`LlmFailure` 或扁平化错误链） |
| `max-tokens` | 至少一步触达输出 token 上限 |
| `interrupted` | 崩溃后由恢复路径合成，循环本身从不实时发出 |
| `forked` | fork 种子构造时关闭 fork 边界处仍未闭合的 turn，仅出现在 fork 种子中 |

### 4.5 状态机 B：Agent 生命周期状态机

需要说明：**对外可观察的状态只有 `idle` 与 `running` 两个**，每次迁移通过 `agent/status` 广播；销毁只是把 Agent 从注册表移除，不是第三种可观测状态（[runtime-types.ts](file:///E:/Harness/final-harness/packages/core/agent/src/runtime-types.ts#L133-L140)）。该状态图中 `Starting` 与 `Disposing` 属于生命周期阶段，而非公开可观测状态。

```mermaid
stateDiagram-v2
    [*] --> Starting: ctx.agents.create / createFromData / resume
    Starting --> Starting: setup 运行 → session/created → agent/created
    Starting --> Idle: 发布完成，agent/status idle
    Starting --> [*]: 启动失败，回滚作用域并移除会话
    Idle --> Running: 唤醒（followup / steer / inject / wake）
    Running --> Idle: 队列排空或轮次结束
    Running --> Running: 多步、多轮与压缩重试
    Running --> Idle: cancel 后收敛（按 keepInbox 保留或清空）
    Idle --> Maintenance: runMaintenance(task)
    Maintenance --> Idle: 任务结算
    Idle --> Disposing: dispose()
    Running --> Disposing: dispose()
    Maintenance --> Disposing: dispose()
    Disposing --> [*]: 停止循环 → 等待退出 → 注销 Agent → 移除会话 → 卸载作用域
```

**所有权与清理语义**（[core.md](file:///E:/Harness/final-harness/docs/subsystems/core.md#L15-L45)）：

- `create` / `createFromData` / `resume` 均返回带 disposer 的 `AgentHandle`；在消费者中只有持有者能拆解该 Agent，提供者作为结构所有者在其卸载时排空所有句柄（[core.md](file:///E:/Harness/final-harness/docs/subsystems/core.md#L21-L39)）。
- `setup(agentCtx, agent)` 在 `session/created` 之后、Agent 发布之前运行；setup 拒绝、提交失败或所有者销毁会回卷作用域并移除会话，同时保留已恢复的待处理输入与已存储事件（[core.md](file:///E:/Harness/final-harness/docs/subsystems/core.md#L45)）。
- 维护任务（`runMaintenance`）从真正的空闲阶段同步启动，占用期间公开状态仍为 `idle`，之后到达的唤醒输入留在 Inbox 直到任务落定（[core.md](file:///E:/Harness/final-harness/docs/subsystems/core.md#L131-L139)）。

### 4.6 状态机 C：工具调用与审批

```mermaid
stateDiagram-v2
    [*] --> Requested: 助手消息含 tool-call
    Requested --> PreExecute: 记录 tool/call，展示待定卡片
    PreExecute --> ApprovalPending: pre-execute 返回 ask
    ApprovalPending --> Denied: rejected / cancelled / unavailable
    ApprovalPending --> Guards: allowed-once
    PreExecute --> Guards: allow
    PreExecute --> Denied: deny
    Guards --> Denied: 守卫拒绝
    Guards --> Executing: 允许进入环绕调度
    Executing --> Executing: 工具主体执行、状态化守卫、自有事件
    Executing --> PostExecute: 返回原始结果
    PostExecute --> Finalized: projectContent
    Denied --> Finalized: 构造拒绝结果
    Finalized --> Logged: finalizeContent → tool/result
    PostExecute --> Logged: 异常归一化为 isError
    Logged --> [*]: 批次结算，追加附加 context
```

### 4.7 多 Agent 协作与权限体系

**子 Agent 与 Agent Teams：**

- 所有后端统一通过 `startActivation` 启动：能力标志先校验请求选项；`continuable` 声明对应本地 Agent 创建，`start` 对应一次外部执行；调用方可选 `delivery: 'parent'`（通知父模型）或 `'caller'`（仅返回结果）；本地子会话继承父项目，冷恢复保留已记录的目录状态（[subagent.md](file:///E:/Harness/final-harness/docs/subsystems/subagent.md#L5-L11)）。
- 激活具备并发容量语义 `SubagentCapacity { running, limit }`，包含启动中、驻留中与停止中的子 Agent，不含根 Agent；降低上限后运行数可以暂时超过上限（[subagent.md](file:///E:/Harness/final-harness/docs/subsystems/subagent.md#L13-L21)）。
- Agent Teams 在普通子 Agent 控制之上增加共享任务板：任务事件存储完整快照，`revision` 作为比较交换值逐次递增，`blockedBy` 边必须指向未删除任务并保持无环，`writeScopes` 是归一化的提示性路径前缀而非锁（[agent-team.md](file:///E:/Harness/final-harness/docs/subsystems/agent-team.md#L54-L58)）。

**安全分层：**

| 层 | 机制 | 证据 |
|---|---|---|
| 进程隔离 | `ctx.sandbox` 接缝：Linux bwrap/Landlock、macOS Seatbelt、Windows ACL 受限令牌；三种文件效果模式 `read-only` / `workspace-write` / `danger-full-access`；执行强度上报 `full` 或 `partial`（旧 Landlock ABI 与 Windows ACL 当前为部分强度） | [sandbox.md](file:///E:/Harness/final-harness/docs/subsystems/sandbox.md#L5-L40) |
| 逐调用策略 | `ctx.sandboxPolicy.resolve()` 按会话、父级执行令牌与已批准重试解析完整策略；每次能力调用携带解析结果 | [sandbox.md](file:///E:/Harness/final-harness/docs/subsystems/sandbox.md#L41-L75) |
| 审批 | 一次性用户审批接缝 `ctx.approval`，在单调守卫之前解决 ask；无应答或无法获得应答默认拒绝 | [tool-execution-pipeline.md](file:///E:/Harness/final-harness/docs/tool-execution-pipeline.md#L15-L43) |
| 权限预设 | 把沙箱模式与审批策略两个独立旋钮打包为命名预设（默认 `workspace-write` + `ask`、`danger-full-access` + `never`；`custom` 仅派生、`auto` 由 Auto 集成临时注册） | [permission-presets.md](file:///E:/Harness/final-harness/docs/subsystems/permission-presets.md#L5-L11) |
| 凭据 | 配置中只出现凭据引用 `CredentialRef`，解析在每次操作时进行，UI 仅见安全的 `CredentialInfo` | [README（子系统索引）](file:///E:/Harness/final-harness/docs/subsystems/README.md#L28) |
| 远程执行 | SSH 远程文件系统、子进程与沙箱提供者；exec-host 把工具函数放到另一台机器的守护进程执行 | [README（子系统索引）](file:///E:/Harness/final-harness/docs/subsystems/README.md#L24-L45) |

**边界声明**：`SAFETY.md` 明确本项目为实验性预览，未经安全审计；沙箱、审批与权限控制只能降低风险，不能保证隔离或防止损害；不应把本项目当作不可信工作负载的唯一安全控制（[SAFETY.md](file:///E:/Harness/final-harness/SAFETY.md#L7-L15)）。

### 4.8 运行时自扩展

`extensions` 子系统允许 Agent 自身定义带版本的 Cordis 包、运行其 Host 与浏览器两半，并在写代码前查询已批准的运行时元数据（[extensions.md](file:///E:/Harness/final-harness/docs/subsystems/extensions.md#L5)）；动态提供者 `ctx.dynamicCordisRunner` 负责动态插件注册与 Host 半部生命周期（同文件 71—78 行区域）。与之配套的是 `plugin-manager`（当前 profile 的插件与 bundle 管理）和 `plugin-market`（插件市场索引读取），这为"Agent 运行时自我改造"与第三方生态留出了通道。

---

## 5. 与业界开源项目对比

### 5.1 样本选择与口径

纳入矩阵的五个项目均为**可审查源码**且具有公开资料的 Agent Harness（四个海外项目 + 一个国内项目 Trae Agent）：

| 项目 | 组织 | 语言 | 许可 | 定位（公开资料口径） |
|---|---|---|---|---|
| Hermes Agent | Nous Research | Python | MIT | 自主 Agent，CLI + 多平台消息网关 + 持久记忆/技能（C） |
| OpenAI Codex CLI | OpenAI | Rust | Apache-2.0 | 本地终端编码 Agent，强调内核可审查与工程化（B） |
| OpenHands（Software Agent SDK） | All-Hands-AI / OpenHands | Python | MIT | 可组合、可扩展的软件 Agent 平台与 SDK（B） |
| Gemini CLI | Google | TypeScript | Apache-2.0 | 终端 AI Agent，CLI/Core 分层，含 SDK 与 A2A 实验服务（B） |
| Trae Agent | 字节跳动（ByteDance） | Python | MIT | 研究型通用软件工程 CLI Agent / 实验台，单 Agent 循环 + 轨迹记录（A/B/C） |

**未纳入说明**：Claude Code 主体闭源，公开的主要是文档与 SDK，不符合"可审查源码"的统一口径，仅在背景中提及；TRAE IDE 与腾讯 CodeBuddy 同样闭源（或只公开文档、CHANGELOG 与示例，未见引擎源码），只在 §5.6 做产品与 API 能力面的补充观察。第三方对 Hermes、Codex 与 Trae Agent 的评测与源码解读信息（C 级）仅用于补齐产品面特征，架构判断以官方文档与源码为主。

### 5.2 五个源码对比项目速写

**Hermes Agent（Nous Research）**

- 单一同步编排引擎 `AIAgent`（门面 `run_agent.py`，循环位于 `agent/conversation_loop.py` 与 `agent/turn_*.py`），支持三种 API 模式（`chat_completions`、`codex_responses`、`anthropic_messages`）；入口包括 CLI、消息网关、ACP、批处理、API 服务与 Python 库（[Hermes 官方架构文档](https://hermes-agent.nousresearch.com/docs/developer-guide/architecture)）。
- 提示词按 `stable → context → volatile` 分层组装，带 Anthropic 风格提示缓存断点；上下文压缩是可替换的 `ContextEngine`，默认提供有损摘要器（同上）。
- 工具：中心注册表约 70+ 工具、约 28 个工具集；终端支持 6 个内置后端（local、Docker、SSH、Daytona、Modal、Vercel Sandbox）加插件后端；会话存储使用 SQLite + FTS5，带压缩血缘（parent/child）与按平台隔离（同上）。
- 网关覆盖 25+ 消息平台适配器，支持 DM 配对授权、钩子与定时任务；插件来自用户目录、项目目录与 pip 入口；记忆提供者与上下文引擎均为单选插件（同上）。
- 设计原则：提示词稳定、执行可观察、可中断、平台无关核心、松耦合、profile 隔离（同上）。官方文档自述测试约 25,000 条、约 1,250 个文件（同上，B 级自述）。

**OpenAI Codex CLI**

- 四层栈：Surface（TUI、App Server、MCP Server、SDK）→ Session（Thread 创建/恢复/fork/归档、配置、认证）→ Core（`codex-rs/core`，纯 Rust 库，经异步通道与事件协议与外界交互）→ Execution（沙箱、Shell、文件编辑、MCP 调度）（[Codex 内部分析综述](https://grapeot.me/share/codex-cli-internals-survey-en-20260314.html)，其核心来源为 OpenAI 工程师博客）。
- 循环采用双通道（提交通道 `Op` 与事件通道）与三层嵌套循环（`submission_loop` → handler 调度 → turn loop）；单轮内对"推理 ↔ 工具执行"次数不设硬上限，因此上下文窗口管理是循环的核心职责（同上）。
- 请求无状态：每次发送完整对话历史、不使用 `previous_response_id`，以便简化服务端、支持零数据留存并兼容非 OpenAI 端点；代价是必须依赖自动压缩（同上）。
- 提示词级联：系统提示 + 可选开发者指令 + 从 git 根到当前目录逐级读取的 `AGENTS.md`/`AGENTS.override.md`（默认总量上限 32 KiB）+ 工具列表（内置、API 返回、MCP）+ 环境上下文（文件树、git 状态）+ 全量历史（同上）。
- 沙箱：macOS 用 Seatbelt，Linux 用 Landlock + seccomp，三档预设 `read-only` / `workspace-write` / `danger-full-access`；已知缺口是 MCP 服务器作为子进程运行在沙箱之外（同上）。
- App Server 以 Thread / Turn / Item 三个原语构成双向 JSON-RPC 协议（stdio 与流式 HTTP），支持客户端从断点恢复渲染（同上）。

**OpenHands**

- Software Agent SDK 采用四包设计：`openhands.sdk`（核心抽象与事件系统）、`openhands.tools`（具体工具）、`openhands.workspace`（Docker 等执行环境）、`openhands.agent_server`（REST/WebSocket 服务），以便 SDK 保持轻量、工具测试与核心解耦（[SDK 论文](https://arxiv.org/pdf/2511.03690)）。
- 事件系统提供不可变、类型安全的事件框架（Pydantic 模型），事件构成追加日志，既是 Agent 记忆也是辅助服务集成点；`LLMConvertibleEvent` 通过 `to_llm_message()` 映射为模型消息（[OpenHands Events 文档](https://docs.openhands.dev/sdk/arch/events)）。
- 事件类型区分 LLM 可转换事件（`MessageEvent`、`ActionEvent`、`ObservationEvent`、`AgentErrorEvent`、`SystemPromptEvent`、`CondensationSummaryEvent`）与内部事件（`ConversationStateUpdateEvent`、`CondensationRequest`、`Condensation`、`PauseEvent`）；并明确区分事件来源 `source`（user/agent/environment）与模型角色 `role`（同上）。
- 压缩通过 Condenser 体系完成；平台层（OpenHands 本体）以 Docker 容器作为运行时执行动作并回传观察（[OpenHands 论文](https://arxiv.org/pdf/2407.16741v2.pdf)）。

**Gemini CLI**

- 以两个主包为中心：`packages/cli` 负责输入处理、历史、渲染、主题与配置；`packages/core` 负责 Gemini API 客户端、提示构建、工具注册与执行、会话状态管理（[Gemini CLI 架构文档](https://google-gemini.github.io/gemini-cli/docs/architecture.html)）。monorepo 还含 `packages/sdk`、`packages/a2a-server`（实验性 A2A 服务）、`packages/devtools`、`packages/vscode-ide-companion` 等（[GEMINI.md](https://raw.githubusercontent.com/google-gemini/gemini-cli/main/GEMINI.md)）。
- 核心内包含工具调度器、策略引擎与确认总线、面向 Shell 命令的沙箱层以及把外部 MCP 服务器并入同一工具注册表的 MCP 层（[第三方源码分析](https://pyshine.com/gemini-cli/)，C 级）。
- 沙箱以容器技术实现（Docker/Podman，默认镜像 `ghcr.io/google/gemini-cli:latest`），工作目录在容器内以相同绝对路径挂载，按需通过 `--sandbox` 或环境变量开启（[Gemini CLI 沙箱文档](https://geminicli.com/docs/cli/sandbox/)、[第三方评测](https://agentvera.dev/en/blog/gemini-cli-vs-claude-code)）。
- 项目指令通过 `GEMINI.md` 上下文文件注入；工具修改文件系统或执行命令前需用户确认（官方架构文档）。
- 信任文件夹机制：默认关闭，未信任文件夹以安全模式运行（不加载项目设置与 `.env`、不连接 MCP、不自动批准工具）（[第三方最佳实践](https://fenbs.ai/blog/gemini-cli-best-practices)，C 级）。

**Trae Agent（字节跳动）**

> 本条目由本地克隆仓库（commit `e839e55`，2026-02-05）**源码直读**核对，而非仅依据官网 README 或第三方解读；文件行数与结论均可在克隆中复核。

- 项目形态与规模：Python 3.12+，`trae-cli`（click），四个子命令 `run`、`interactive`、`show-config`、`tools`；`trae_agent/` 共 48 个 `.py`、约 9,022 行，`evaluation/` 16 个 `.py`、约 2,467 行，`tests/` 11 个文件、80 个测试函数、约 1,708 行；`server/` 只有一页 Readme。主依赖中同时列了 `pyinstaller==6.15.0` 与 `ruff`（`pyproject.toml`），依赖边界不干净（A）。
- 入口与配置：配置优先级**实际实现为命令行 > 环境变量 > 配置文件 > 默认值**（`utils/config.py` 中 `resolve_config_value()` 先返回 `cli_value`，再查 `env_var`，最后才用 `config_value`），与 README 写的"命令行 > 配置文件 > 环境变量 > 默认值"相反（A 对照 B，文档与实现不一致）。`enable_lakeview` 默认 `true`，开启时必须提供 `lakeview.model`，否则抛 `ConfigError`；`agents` 段只接受 `trae_agent` 一个键，其他名字报 `Unknown agent`。
- 循环：`BaseAgent.execute_task()` 是 `while step_number <= max_steps` 单循环（`agent/base_agent.py`，默认 `max_steps` 示例为 200），每步 `_run_llm_step()` 调模型、`_finalize_step()` 记录轨迹；退出路径为 `task_done` 判定完成、任务未完成时注入提示并继续、单步异常转 `AgentState.ERROR`、步数耗尽写入固定失败文案。`AgentStepState` 取 `THINKING`/`CALLING_TOOL`/`REFLECTING`/`COMPLETED`/`ERROR`，`AgentState` 取 `IDLE`/`RUNNING`/`COMPLETED`/`ERROR`（`agent/agent_basics.py`）。`TraeAgent` 覆写了基类的字符串匹配判定，要求响应中存在名为 `task_done` 的工具调用（`agent/trae_agent.py`），并在 `_run_llm_step()` 中据此**早退**：`task_done` 不进入工具执行器，与它同批的其他工具调用也不会执行。`must_patch=true` 时还要求 `git diff` 过滤测试文件后非空，否则注入"补丁为空"提示继续循环。
- 提示词：单文件静态字符串 `TRAE_AGENT_SYSTEM_PROMPT`（`prompt/agent_prompt.py`，38 行），写明绝对路径规则、面向 GitHub issue 的七步流程（理解 → 定位 → 复现 → 诊断 → 修复 → 验证 → 总结）、`sequential_thinking` 用法与 `task_done` 约定；`new_task()` 只追加 `[Project root path]` 与 `[Problem statement]` 两条 `user` 消息，没有分层动态装配或多层指令级联（A）。
- 上下文、历史与流式：各 provider 客户端（`openai_compatible_base`、`anthropic`、`google`、`ollama` 等）都在 `chat(..., reuse_history=True)` 中把新消息累加进各自的 `message_history`，而**全仓库没有任何 `set_chat_history()` 调用点**（只有定义与转发）——交互模式复用同一个 `Agent`/`LLMClient` 实例时，后一个任务会在前一个任务的 `message_history` 上继续追加并再次追加 system 消息（静态阅读结论，未运行验证）。仓库没有压缩或摘要模块；也没有流式接口：`LLMClient.chat()` 是同步阻塞调用，在 `async def` 循环中直接执行，一次性返回完整 `LLMResponse`。
- Provider 与重试：七家 provider 的实现并不统一——`openai` 走 **Responses API**（`client.responses.create`、`FunctionToolParam(strict=True)`、`max_output_tokens`，对 o3/o4-mini/gpt-5 省略 `temperature`）；`openrouter`、`doubao`、`azure` 复用 `OpenAICompatibleClient`（Chat Completions，差异由 `ProviderConfig` 注入：Azure 用 `AzureOpenAI` 并要求 `base_url`，OpenRouter 默认 `https://openrouter.ai/api/v1` 并可加 `HTTP-Referer`/`X-Title` 头）；`anthropic` 走 Messages API，并把 `str_replace_based_edit_tool`/`bash` 映射为 Anthropic 内置工具类型 `text_editor_20250429`/`bash_20250124`，其余工具才用自定义 schema；`google` 走 `google-genai`（函数调用 id 本地生成 uuid）；`ollama` 走 `ollama` SDK（默认 `http://localhost:11434/v1`）。工具 schema 在 `Tool.get_input_schema()` 中按 OpenAI strict 模式改写：所有参数进 `required`、可选参数转可空类型、`additionalProperties: false`。重试统一用 `retry_with`：对任何异常重试 `max_retries` 次，`time.sleep(random 3–30s)` 阻塞等待（同步睡眠发生在事件循环内）（A）。
- 工具：注册表实际 6 个工具，默认配置只启用 4 个（`bash`、`str_replace_based_edit_tool`、`sequentialthinking`、`task_done`）；`TraeAgentToolNames` 是工具表为空时的回退清单（5 项，含 `json_edit_tool`、不含 `ckg`）；`ckg`（tree-sitter + SQLite 代码知识图谱，只支持 `search_function`、`search_class`、`search_class_method`）须显式配置才启用；`docs/tools.md` 只写了 5 个，漏掉 `ckg`。`bash`、编辑、思考与命令运行工具改编自 Anthropic quickstart（文件头保留 MIT 声明）：`bash` 用哨兵字符串协议驱动一个持久 shell，单命令 120 s 超时，Windows 退化为 `cmd.exe /v:on`，所谓"后台支持"只是提示词建议加 `&`，没有作业或进程登记表；`str_replace_based_edit_tool` 支持 `view`/`create`/`str_replace`/`insert`，要求绝对路径、替换串唯一，目录 `view` 以 `find {path} ...` 拼接 shell 命令，输出由 `tools/run.py` 截断到 16,000 字符并附 `<response clipped>` 提示。工具分发时名称会小写化并去掉下划线（`ToolExecutor._normalize_name`），属于宽松匹配。
- Docker 模式：`--docker-image`、`--docker-container-id`、`--dockerfile-path`、`--docker-image-file` 四选一互斥，`--docker-keep` 控制容器去留；`DockerManager` 用 `pexpect` 打开容器内持久 `/bin/bash`（哨兵 `---CMD_DONE---` 配合提示符期望），工作区以读写方式挂载到 `/workspace`。`DockerToolExecutor` 只把 `bash`、`str_replace_based_edit_tool`、`json_edit_tool` 路由进容器，其余工具本地执行，且并行调用在 Docker 模式下退化为串行；路径翻译只处理参数名恰为 `path` 的字段，命令参数用单引号手工拼接（未用 `shlex.quote`，而 `evaluation` 的 selector 工具用了 `shlex.quote`）。容器内工具是 PyInstaller 产物：仓库提交了 `trae_agent/dist/dist_tools/{edit_tool,json_edit_tool}` 两个 2.1 MB 的 Linux ELF；而 `cli.py` 在缺少 `trae_agent/dist/_internal` 时会先执行 `os.system("rm -rf trae_agent/dist")` 再调用 PyInstaller 重建——即在 git 检出中首次运行 Docker 模式会删掉这两个已跟踪文件，且仓库布局 `dist/dist_tools/` 与执行器期望的容器路径 `/agent_tools/edit_tool` 存在潜在不一致（静态阅读，未在 Docker 中复现）。
- MCP：只支持 stdio 传输——`MCPServerConfig` 虽定义了 `url`（SSE）、`http_url`（streamable HTTP）、`tcp`（WebSocket）字段，但 `connect_and_discover()` 对它们直接抛 `NotImplementedError`；工具发现需要 `allow_mcp_servers` 白名单非空，否则跳过；MCP 工具包装为 `MCPTool` 动态加入工具列表，参数 schema 由 `inputSchema` 朴素转换。
- 会话与持久化：没有会话存储或恢复机制；`TrajectoryRecorder` 维护 `llm_interactions` 与 `agent_steps` 两个数组，每次记录都**整文件重写** JSON（`indent=2`、同步 I/O、异常只打印警告），`finalize_recording()` 写入成功标记与耗时；关键是它记录的是每次 `chat()` 的**增量入参**而不是完整提示词，轨迹文件本身不足以还原模型当时看到的完整上下文。`--patch-path` 或 `--must-patch` 触发时写出 `get_git_diff()` 补丁；测试文件过滤函数 `remove_patches_to_tests()` 取自 aider-swe-bench（Apache-2.0，按路径子串判断）。
- 多 Agent 与评测工程：产品路径是单 Agent；论文的 generation/pruning/selection 流水线落在 `evaluation/patch_selection/`——`selector_agent.py` 自带"代码评审专家"系统提示，只允许 `str_replace_editor` 与 `bash` 两个工具并经容器辅助脚本执行（参数用 `shlex.quote`），`selector.py` 支持 `group_size`、`max_turn` 与 `majority_voting`；`evaluation/run_evaluation.py` 支持 SWE-bench、SWE-bench-Live、Multi-SWE-bench 的 `expr`/`eval`/`e2e` 三种模式与 `max_workers` 并行（A/B）。
- 接入面与路线图：只有 CLI、交互式 TUI（simple 控制台或 Textual 富终端）与 Python 库形态；没有 SDK、IDE、ACP 或 HTTP 服务——`server/Readme.md` 自述 FastAPI HTTP 服务"under construction, should not be used in production"，`docs/roadmap.md` 把 SDK、沙箱环境、轨迹分析、MCP 扩展、多 Agent 列为未来项。
- 测试与治理：11 个测试文件、80 个测试函数、约 1,708 行，主要是工具与客户端的 mock 单测；`.pre-commit-config.yaml` 配置 standard hooks、ruff（`--fix` 与 format）、codespell、mypy（排除 `evaluation/patch_selection`）；`.github/workflows/` 只有 `pre-commit.yml` 与 `unit-test.yml` 两个工作流，`Makefile` 提供 `test`/`pre-commit` 目标，部分外部服务测试靠 `SKIP_*_TEST` 环境变量跳过（A）。
- Lakeview 的现实行为：`utils/lake_view.py` 用独立模型（温度固定 0.1）先做步骤摘要（`<task>` ≤10 词、`<details>` ≤30 词，格式不合格重试至多 10 次），再做八类动作标签（`WRITE_TEST`、`VERIFY_TEST`、`EXAMINE_CODE`、`WRITE_FIX`、`VERIFY_FIX`、`REPORT`、`THINK`、`OUTLIER`）；但打标 prompt 依赖的历史轨迹列表 `self.steps` 在仓库内没有任何写入点，实际打标只看当前步内容，超过 300,000 字符跳过打标的保护也随之退化（A）。
- 论文位置：arXiv:2507.23370（2025-07-31）把仓库级 issue 解决建模为最优解搜索，用三个模块化 agent 做集成推理，摘要声称在 SWE-bench Verified 上取得 75.20% Pass@1 并位列当时榜首（B）。

### 5.3 架构与机制对比表

| 对比项 | DeepSeekRuntime | Hermes Agent | Codex CLI | OpenHands | Gemini CLI | Trae Agent |
|---|---|---|---|---|---|---|
| 实现语言 | TypeScript（Node 24+） | Python | Rust | Python | TypeScript | Python 3.12+（48 文件 / 约 9,022 行） |
| 内核形态 | 无特权内核，Cordis 插件树 | 单体 Python 应用 + 单 `AIAgent` 循环 | 纯 Rust 核心库 + 四层栈 | SDK 四包 + 事件驱动 | CLI/Core 双包 + ReAct 循环 | 单体 Python 应用 + 单 `BaseAgent` 循环 |
| 扩展机制 | Service/Provider/Consumer 能力接缝、三类事件域、waterfall 钩子、bundle/patch、运行时动态插件 | 插件目录 + pip 入口 + 单选的记忆/上下文引擎插件 + skills | MCP、配置、`AGENTS.md` 级联；核心扩展点相对内聚 | SDK 组合 + 工具/环境/Condenser 抽象 | extensions、MCP、工具注册表、SDK 包 | 6 工具注册表（默认 4）+ YAML 配置 + MCP（仅 stdio）；无插件或事件扩展面 |
| 会话事实源 | SessionEventMap 追加日志；`deriveMessages()` 投影模型历史；带格式代际与相邻迁移 | SQLite + FTS5，会话带压缩血缘 | Thread/Turn/Item 事件历史持久化，可从断点恢复 | 不可变类型化事件追加日志，同时是记忆与服务集成点 | 核心包内会话状态管理；未见同等级类型化日志公开说明 | 轨迹 JSON（每次整文件重写、记录增量消息），无版本化日志或会话恢复 |
| 循环模型 | turn → step → （请求/流式/工具批次），waterfall 可拦截、可重试、可缩压 | 同步对话循环，提示分层 + 压缩 + 缓存 | 双通道 + 三层循环；单轮工具循环无硬上限 | Conversation 驱动事件写入，Condenser 处理压缩 | 核心驱动 ReAct 循环 + 工具调度 | `while step <= max_steps` 单循环；`task_done` 早退（同批其他工具调用被跳过） |
| 沙箱 | 接缝化：bwrap/Landlock/Seatbelt/Windows ACL；三模式；上报 full/partial | 危险命令检测 + 多终端后端（Docker/SSH/Daytona/Modal/Vercel 等） | Seatbelt / Landlock+seccomp；三档预设；MCP 在沙箱外 | Docker 容器运行时（平台层） | 容器沙箱（Docker/Podman，可选开启） | Docker 运行模式（pexpect 持久 shell + PyInstaller 工具二进制，并行退化为串行）；无内核级隔离抽象 |
| 审批与权限 | 一次性审批接缝 + 单调守卫 + 权限预设 + 凭据引用 | 终端回调（clarify/sudo/approval） | 审批请求作为 Item 生命周期的一部分 | 确认模式 + 用户拒绝观察事件 | 策略引擎 + 确认总线 + 可信文件夹 | 无内置审批层、权限模式或凭据隔离 |
| 多 Agent | Subagent 注册表 + 激活并发容量 + Agent Teams 共享任务 DAG | `delegate_task`，区分 leaf/orchestrator 角色并限制深度（C） | 公开资料未强调一等公民多 Agent 编排 | 平台层支持多 Agent 协作（论文口径） | 公开架构文档未强调多 Agent 编排 | 运行时单 Agent；选择器在 `evaluation/patch_selection`（2 工具 + 多数投票） |
| SDK 与接入 | TS SDK、Python SDK、ACP、MCP 双向、IM/Webhook、Web/Desktop | Python 库、API 服务、ACP、批处理、25+ 消息平台网关、cron | App Server（JSON-RPC）、MCP Server、SDK | Python SDK + REST/WebSocket agent_server | `packages/sdk`、A2A 实验服务、VS Code 伴随扩展、headless | 仅 CLI（run/interactive/show-config/tools）与 Python 库；HTTP server 仅 Readme |
| 工程治理 | 108 门禁 + 29 生成器 + 100% 每文件覆盖 + 快照回放 + 15 基准组 + 双语配对文档 | 官方开发文档完整；自述约 25,000 测试 | 官方工程博客 + 可读源码；monorepo | 论文 + SDK 文档 + 测试 | monorepo + 单元测试 + 文档站 | 80 个测试函数 / 11 文件 + pre-commit（ruff/mypy/codespell）+ 2 个 CI 工作流；最后代码推送 2026-02-05 |
| 成熟度 | 0.4.0-alpha.1，developer preview | 已发布 1.x（第三方称 v1.0.8，2026-12） | 已广泛发布使用 | 已有平台与 SDK 版本 | 已广泛发布使用 | 研究实验台 v0.1.0；12,243 stars、1,377 forks；SDK / HTTP 服务 / 多 Agent 仍在路线图 |

### 5.4 十维对比矩阵

> 评级为作者基于上述公开资料与源码走查的**定性判断**（★ 至 ★★★★★），不是客观测量值；评的是"面向该维度的能力与工程完备度"，不是产品人气。

| 维度 | DeepSeekRuntime | Hermes | Codex CLI | OpenHands | Gemini CLI | Trae Agent |
|---|---|---|---|---|---|---|
| 架构扩展性 | ★★★★★ | ★★★☆☆ | ★★★☆☆ | ★★★★☆ | ★★★☆☆ | ★★☆☆☆ |
| 会话与状态模型 | ★★★★★ | ★★★★☆ | ★★★★☆ | ★★★★☆ | ★★★☆☆ | ★☆☆☆☆ |
| 工具执行与安全 | ★★★★★ | ★★★★☆ | ★★★★☆ | ★★★★☆ | ★★★☆☆ | ★★☆☆☆ |
| 上下文管理 | ★★★★☆ | ★★★★★ | ★★★★☆ | ★★★★☆ | ★★★☆☆ | ★★☆☆☆ |
| 多 Agent 协作 | ★★★★★ | ★★★★☆ | ★★☆☆☆ | ★★★★☆ | ★★☆☆☆ | ★★☆☆☆ |
| Provider/模型抽象 | ★★★★★ | ★★★★★ | ★★☆☆☆ | ★★★★☆ | ★★☆☆☆ | ★★★☆☆ |
| SDK 与集成面 | ★★★★★ | ★★★★☆ | ★★★★☆ | ★★★★☆ | ★★★★☆ | ★☆☆☆☆ |
| 可观测性 | ★★★★★ | ★★★★☆ | ★★★★☆ | ★★★★☆ | ★★★☆☆ | ★★☆☆☆ |
| 工程治理 | ★★★★★ | ★★★★☆ | ★★★★☆ | ★★★★☆ | ★★★☆☆ | ★★☆☆☆ |
| 性能透明度 | ★★☆☆☆（待补） | ★★★☆☆ | ★★★★☆（官方文章披露工程权衡） | ★★★☆☆ | ★★★☆☆ | ★☆☆☆☆ |

**逐项解读（只列关键差异）：**

1. **架构扩展性**：dsh 把"替换适配器、替换循环、替换持久化、运行时增删插件"全部建模为一等能力，且以门禁脚本强制依赖方向（扩展插件只能依赖 Service Definition，[packages/README.md](file:///E:/Harness/final-harness/packages/README.md#L101)）。Hermes 与 Gemini CLI 的扩展点集中在工具、技能、插件与 MCP，内核本身仍是一个整体；Codex 核心是编译进二进制的 Rust 库，扩展更多依赖 MCP 与协议面；OpenHands 以 SDK 组合见长，但事件与压缩机制的内建程度高于 dsh。
2. **会话与状态模型**：dsh 与 OpenHands 都把事件日志提升为唯一事实源，但 dsh 进一步引入格式代际、相邻迁移包、`SessionHandle` 单写者语义、`session/flush` 检查点与崩溃后补写闭合事件，并明确区分"持久落定（`assistant/message` / `assistant/attempt`）"与"实时增量（`agent/assistant-stream`）"。Codex 以 Thread/Turn/Item 支撑客户端断点恢复，压缩内容以加密条目形式留在提示中（C）。Hermes 使用 SQLite + FTS5 与压缩血缘，工程上成熟但非事件溯源模型。Gemini CLI 的会话状态在核心包内管理，公开文档未展示同等级的类型化日志契约。
3. **工具执行与安全**：dsh 的管线阶段最完整（pre-execute → 审批 → 单调守卫 → 环绕执行 → fs 意图守卫 → projectContent → post-execute → finalizeContent → result），并且把沙箱做成可远程替换的接缝；Codex 的内核级沙箱强度高但策略可编程性有限（C），且 MCP 在沙箱之外是已知缺口；Hermes 的终端后端覆盖最广（6 内置 + 插件），偏工程实用；OpenHands 依托容器运行时，隔离彻底但依赖 Docker 环境；Gemini CLI 的沙箱是可选开启的容器方案。
4. **上下文管理**：Hermes 的 `stable → context → volatile` 分层、提示缓存断点与可替换 `ContextEngine` 在"提示词经济学"上设计最直接；dsh 走的是"系统提示按节点协调 + 装配可见性 + compaction 引擎插件 + 压缩在打开 step 内恢复"的严格路径，能力等价但抽象更重；Codex 以无状态请求 + 自动压缩换取服务端简单与零留存，代价是高级压缩能力与供应商端点耦合（C）。
5. **多 Agent**：dsh 的 Subagent 注册表 + 并发容量 + Team 任务 DAG 是五个样本中最完整的开源设计；Hermes 有 `delegate_task` 与深度限制（C）；OpenHands 论文层面支持多 Agent 协作；Codex 与 Gemini CLI 的公开架构文档未把多 Agent 编排作为核心；Trae Agent 运行时是单 Agent，多 Agent 仅存在于论文的评测流水线。
6. **Provider 抽象**：dsh 通过 `ctx.llm` 接缝与多适配器包（含 `llm-pi-ai` 等）实现供应商无关；Hermes 支持 18+ 供应商、OAuth 与凭据池；Codex 深度绑定 OpenAI Responses API（C）；OpenHands 支持多 LLM；Gemini CLI 以 Gemini API 为中心。
7. **SDK 与集成**：dsh 的接入面最宽（CLI/Web/Desktop/TS SDK/Python SDK/ACP/IM/Webhook/定时任务），且 Python SDK 直接打包 `dsh` 运行时以保证一致性；Hermes 的消息平台网关（25+）是最突出的差异化；Codex 的 App Server 协议是"把 CLI 变成平台"的典范；Gemini CLI 以 SDK、A2A 与 IDE 伴随扩展参与生态。
8. **可观测性**：dsh 的三域事件 + 投影 + 会话遥测 + 快照回放构成最完整的可观测与可复现体系；其他项目均有事件流或日志，但少见"录制会话回放 + 每文件 100% 覆盖 + 生成目录漂移检查"的组合。
9. **工程治理**：dsh 的门禁密度在开源 Agent 项目中少见（108 个 verify 脚本、生成式目录、文档字数预算、双语配对、类型逐字校验等）；Hermes 以文档与测试规模见长；Codex 有官方工程文章背书但其治理细节未开放；OpenHands 有论文与 SDK 文档。
10. **性能透明度**：dsh 有 15 组基准（first-request、session-open、session-corpus、long-session-browser、tool-history-browser、terminal-io、web-startup、active-stream-reconnect、agent-continuation、conversation-fold、historical-image、rightbar-drag-browser、user-text 等），但仓库未提交基线结果，外部无法直接引用；Codex 官方文章披露了无状态请求与上下文管理的工程权衡；其他项目公开性能数据有限。

**Trae Agent 的位置说明**：它是研究实验台取向的样本；源码精读后（§5.6.2）其相对亮点只剩 provider 抽象（7 家客户端，但协议不统一、全部同步阻塞、无流式）与步骤可读性层（Lakeview 存在系列退化，见 S8），会话与状态、工具安全、SDK 与集成面、性能透明度均明显弱于平台型项目——没有持久化会话模型，没有 SDK、IDE 或 ACP 接入面，轨迹只记增量入参且每步整文件重写，仓库只有 80 个测试函数与 pre-commit/mypy 门禁，最后一次代码推送停在 2026-02-05。它的价值不在与 dsh 争夺同一生态位，而在于用很小的代码量把"单 Agent 循环 + 工具注册表 + 轨迹记录 + 提示词工程"讲清楚，并为测试时扩展（generation/pruning/selection）提供可复现底座；同时也展示了单循环 Harness 的典型短板：完成判定靠早退、缺历史隔离与压缩、评测专用逻辑混入产品代码。

### 5.5 定位象限

评估坐标为定性示意：横轴为「单产品终端 → 通用可编排平台」，纵轴为「轻量内核 → 完备运行时」。为兼容「Mermaid 图表设计器」的导入格式，使用带象限分组的框架图表达（设计器不支持 `quadrantChart` 类型）。

```mermaid
flowchart TB
  subgraph Q2["运行时完备度高 / 单产品终端取向"]
    B1["Codex CLI：Rust 四层内核 + 内核级沙箱"]
    B2["Gemini CLI：TypeScript CLI 与 Core 分拆"]
  end
  subgraph Q1["运行时完备度高 / 平台与可编排取向"]
    A1["DeepSeekRuntime：插件树 + 事件溯源日志"]
    A2["Hermes Agent：Python 单循环 + 多平台网关"]
    A3["OpenHands：事件 SDK + 容器运行时"]
  end
  subgraph Q3["运行时完备度低 / 单产品终端取向"]
    C1["Trae Agent：Python 单循环 + 轨迹 JSON"]
  end
  subgraph Q4["运行时完备度低 / 平台与可编排取向"]
    D1["轻量可编排框架（本次样本无典型代表）"]
  end
```

> 说明：象限归属为定性判断，用于表达各项目在"产品形态 vs 运行时完备度"上的相对位置。

**结论：** dsh 与 Hermes 同处"平台型运行时"象限，但 dsh 更偏"可替换基础设施"，Hermes 更偏"开箱即用的自主 Agent + 消息网关产品"。如果团队的目标是自建 Agent 平台、深度定制循环/持久化/沙箱，dsh 的结构性优势最大；如果目标是立刻部署一个跨聊天平台、带持久记忆与技能的助手，Hermes 路径更短；如果目标是终端内安全、精简的编码协作，Codex CLI 或 Gemini CLI 更合适；如果目标是基于事件日志搭建可编程的软件 Agent 平台，OpenHands 与 dsh 都值得深入，但 dsh 的接缝粒度更细。Trae Agent 位于"轻量 / 单产品终端"象限，适合作为研究、消融实验与小规模自动化底座，不适合作为平台型运行时。

---

### 5.6 国内项目补充观察：Trae 与 CodeBuddy

#### 5.6.1 资料与源码可得性盘点

| 对象 | 产品性质 | 源码可得性 | 可用的公开资料 |
|---|---|---|---|
| TRAE IDE（字节跳动） | 基于 VS Code 分支的 AI IDE，提供 Agent 模式、SOLO 模式与 TraeWork 并发行云任务 | 闭源；官方文档与第三方评测均未提供 IDE 引擎源码 | 官方文档 <https://docs.trae.ai>、官方博客、第三方评测 |
| Trae Agent（字节跳动） | 独立于 IDE 的开源研究型 CLI Agent（`trae-cli`） | 开源，MIT，Python 3.12+，仓库 `bytedance/trae-agent`（另有 Gitee 镜像）；本地克隆 commit `e839e55`（2026-02-05）逐源码核对，已按同等粒度并入 §5.2–§5.5 | README、技术报告 arXiv:2507.23370、`docs/`、仓库全部源码文件、GitHub API 元数据 |
| CodeBuddy（腾讯云） | 商业 AI 编程产品族：IDE 插件、CodeBuddy IDE、CodeBuddy Code CLI、WorkBuddy 企业版 | 闭源；CLI 以 npm 包 `@tencent-ai/codebuddy-code` 分发，CNB 仓库公开 README、CHANGELOG 与 Issues，未见引擎源码；Agent SDK 以 npm/pip 闭源分发 | 官方文档（CLI 参考、权限模式、沙箱模式、子代理、SDK、ACP、Web UI）、npm 页面、第三方评测 |
| CodeBuddy Agent SDK 与示例 | TS SDK `@tencent-ai/agent-sdk`、Python SDK `codebuddy-agent-sdk`、示例仓库 `cnb.cool/codebuddy/agent-sdk-demos` | SDK 为分发包（源码未公开）；示例代码公开 | 官方 SDK 文档与示例仓库 |

**结论**：严格意义上的"源码级"新增样本只有 **Trae Agent** 一个，已按与 Hermes、Codex CLI、OpenHands、Gemini CLI 相同的粒度并入 §5.2 速写、§5.3 架构与机制对比表、§5.4 十维矩阵与 §5.5 定位象限；TRAE IDE 与 CodeBuddy 只能做产品文档与 API 能力面层面的补充观察，放在下文 §5.6.3。证据等级：A 为仓库源码与 GitHub 元数据，B 为官方文档，C 为第三方分析。

#### 5.6.2 Trae Agent 源码精读笔记（本地克隆 `e839e55`）

上文 §5.2–§5.5 的 Trae Agent 条目已按本地克隆的源码逐条核对，而不是依赖 README 或第三方解读。克隆信息：`github.com/bytedance/trae-agent`，commit `e839e55`（2026-02-05，`fix(openai): persist tool outputs in message history (#369)`），`trae_agent/` 48 个 `.py`、约 9,022 行。下列为源码阅读新增的发现（A 级，除特别注明外均为静态阅读所得）：

| 编号 | 源码位置 | 发现 | 影响 / 与 dsh 对照 |
|---|---|---|---|
| S1 | `agent/base_agent.py`（`_run_llm_step`）、`agent/trae_agent.py` | `task_done` 不进入工具执行器：响应中出现名为 `task_done` 的调用即触发完成分支并立即返回；同批其他工具调用被跳过、不产生 `tool/result` | 单循环的完成语义是"早退哨兵"，与 dsh "工具调用必有落定事件"的模型相反；同批混调用会静默丢失 |
| S2 | `utils/config.py`（`resolve_config_value`）对照 README | 实际优先级是 CLI > 环境变量 > 配置文件 > 默认值，README 写的是 CLI > 配置文件 > 环境变量 > 默认值 | 环境变量会静默压过 YAML；文档与实现不一致 |
| S3 | `utils/llm_clients/*.py`、`agent/trae_agent.py` | 全仓库没有 `set_chat_history()` 调用点（只有定义与转发）；`interactive` 复用同一 `Agent`/`LLMClient`，`new_task()` 不重置 `message_history` | 交互模式多任务之间历史污染并重复追加 system 消息（静态阅读，未运行验证）；dsh 的 Session 边界由日志与 `AgentHandle` 显式管理 |
| S4 | `utils/llm_clients/openai_client.py` | OpenAI 走 Responses API（`responses.create`、`FunctionToolParam(strict=True)`、`max_output_tokens`），与 openrouter/doubao/azure 的 Chat Completions 路径不同 | 同名"provider 列表"背后是两套协议实现，行为差异需要按 provider 分辨 |
| S5 | `utils/llm_clients/anthropic_client.py` | `str_replace_based_edit_tool`/`bash` 直接映射为 Anthropic 内置工具类型 `text_editor_20250429`/`bash_20250124`，其余工具才用自定义 schema | 同一工具在不同 provider 下的声明形态不同，与 dsh "Provider 动作同一个 Service Definition"的接缝设计形成对照 |
| S6 | `utils/llm_clients/*.py`、`retry_utils.py`、`agent/base_agent.py` | 所有 `chat()` 是同步阻塞调用，在 async 循环内直接执行；`retry_with` 对任意异常重试并以 `time.sleep(random 3–30s)` 阻塞 | 无流式输出、无中途取消、重试期间阻塞事件循环（含 Lakeview 后台任务） |
| S7 | `utils/trajectory_recorder.py`、各 client 的 `record_llm_interaction` | 记录的是每次 `chat()` 的增量入参（不是完整 prompt）；每次记录都整文件重写 JSON（`indent=2`，异常仅 print） | 轨迹不足以独立还原模型上下文；长任务写放大接近 O(n²)。dsh 把"模型可见 ⟺ 已记录"作为硬不变量 |
| S8 | `utils/lake_view.py` | 打标 prompt 依赖的 `self.steps` 历史列表在仓库内无写入点，实际只对当前步打标；300,000 字符跳过逻辑基于同一空列表 | 八类动作标签背后的"历史轨迹分析"并未生效 |
| S9 | `tools/base.py`（`_normalize_name`） | 工具分发对名称做小写化并去掉下划线 | 宽容匹配降低失败率，但会掩盖模型写错工具名，也不利于精确审计 |
| S10 | `tools/base.py`（`get_input_schema`） | provider 为 `openai` 时把所有参数列入 `required`、可选参数改可空类型、`additionalProperties: false` | 为 OpenAI strict 模式改写 schema，模型可见的参数定义随 provider 变化 |
| S11 | `tools/edit_tool.py`（`_view`）、`tools/run.py` | 目录 `view` 以 `find {path} ...` 拼接 shell 命令；`run()` 用 `create_subprocess_shell`，输出截断到 16,000 字符并附加截断提示 | 路径未转义直接进入 shell（与 bash 工具的全权执行不同，但属额外注入面）；截断是固定字符数而非字节或符号感知 |
| S12 | `tools/bash_tool.py` | 持久 shell 用哨兵字符串取退出码，单命令 120 s 超时；Windows 分支用 `cmd.exe /v:on`；"后台支持"仅是提示词鼓励加 `&`，无作业表 | 后台进程不纳入管理；超时后必须重启会话 |
| S13 | `tools/docker_tool_executor.py`、`agent/base_agent.py`、`cli.py`、`trae_agent/dist/` | Docker 模式只路由 3 个工具且把并行降级为串行；命令参数用单引号手工拼接（未 `shlex.quote`）；仓库提交两个 2.1 MB Linux ELF（`dist/dist_tools/`），而 `cli.py` 在缺 `dist/_internal` 时执行 `rm -rf trae_agent/dist` 后 PyInstaller 重建；执行器期望 `/agent_tools/edit_tool`，与仓库布局 `dist_tools/` 存在疑似不一致 | 首次 Docker 运行会删除已跟踪二进制并依赖本机 PyInstaller 与网络；路径布局待动态验证 |
| S14 | `utils/mcp_client.py`、`utils/config.py` | `MCPServerConfig` 定义 SSE/HTTP/WebSocket 字段，但 `connect_and_discover()` 对这些传输直接抛 `NotImplementedError`；须非空 `allow_mcp_servers` 白名单 | MCP 仅 stdio 可用；配置字段具有误导性 |
| S15 | `evaluation/patch_selection/trae_selector/selector_agent.py`、`selector.py`、`sandbox.py` | 论文选择器是独立评测模块：系统提示为"代码评审专家"，只允许 2 个工具，经容器辅助脚本执行并使用 `shlex.quote`；`selector.py` 有分组与多数投票；`sandbox.py` 以 `privileged=True` 启动容器 | 测试时扩展属于评测工程，不在产品循环；与 CLI 内 Docker 工具的参数转义质量不一致 |
| S16 | `server/Readme.md`、`docs/roadmap.md`、`pyproject.toml`、`tests/` | HTTP 服务只有 Readme（FastAPI 规划）；SDK、沙箱环境、轨迹分析、多 Agent 均在路线图；测试 11 文件 / 80 函数 / 1,708 行；主依赖含 `pyinstaller==6.15.0` 与 `ruff` | 产品化能力大多未实现，依赖边界不干净 |
| S17 | `docs/TRAJECTORY_RECORDING.md` 对照 `utils/llm_clients/` | 文档仍引用旧路径 `trae_agent/utils/anthropic_client.py` 与旧字段 `model_parameters.model`，代码已迁入 `utils/llm_clients/` | 文档滞后于重构（与 S2 一起构成"文档≠实现"的清单） |

**读法提醒**：

1. **量级差异要说明**：Trae Agent 是研究型轻量实验台，§5.4 的低分反映能力面与治理强度的量级差；源码精读进一步显示，它连"轨迹可自证"与"历史按任务隔离"这两条基础契约都未满足。
2. **真正值得借鉴的点**：Lakeview 把"步骤摘要 + 动作分类"作为独立于主循环的可读性层，这个分层思路适合 dsh 的 Web/Desktop 会话视图参考（借鉴的是分层方式，而非当前实现——S8 表明其历史轨迹输入实际为空）。
3. **活跃度提醒**：GitHub API 读数（2026-12-24）显示最后一次代码推送为 2026-02-05，`main` 已长时间无新提交；复现本节任何发现时，以克隆 commit `e839e55` 为准。

#### 5.6.3 文档/API 级补充观察：CodeBuddy

CodeBuddy 本体闭源，下面只对照**可从官方文档验证的能力面**（B 级），不推断其内部架构（例如是否事件溯源、沙箱后端矩阵等均无可审查证据）。

| 能力面 | CodeBuddy Code（据官方文档） | DeepSeekRuntime（可审查源码） |
|---|---|---|
| 形态 | TUI 交互 REPL、`-p/--print` 无头模式、`--serve` Web UI、`--acp` ACP 模式、IDE 插件、GitHub 集成、WorkBuddy 企业版 | CLI、Web UI、Electron Desktop、TS/Python SDK、ACP、IM/Webhook、定时任务 |
| 无头与流式 | `--output-format text/json/stream-json`、`--input-format text/stream-json`、`--include-partial-messages` | SDK JSON-RPC（换行分隔）与 `agent/assistant-stream` 实时帧；SDK 与产品共享同一运行时 |
| 会话管理 | `-c` 继续、`-r/--resume <session-id>` 恢复、`--no-session-persistence` 仅内存、transcript 与项目级状态、`--replay-user-messages` | Session 事件日志 + 持久化代际 + fork/resume + 投影 + 查询导出 |
| Agent 模式与子代理 | `--agent`（内置 `cli`、`ptc`、`minimal`、`create`，可自定义；`multitask` 为交互 TUI 的 overlay）、`--agents` JSON 动态定义子代理、`codebuddy agents`、`--subagent-permission-mode` | `Agent` 契约 + 可替换 AgentLoop + Subagent provider 注册表 + Agent Teams 任务 DAG |
| 权限模式 | `--permission-mode`：`default`、`acceptEdits`、`auto`、`dontAsk`、`plan`、`bypassPermissions`，运行时还认 `fullAccess`；`--permission-prompt-tool` 用 MCP 工具处理非交互权限提示 | 沙箱模式与审批策略两旋钮 + 命名权限预设（`workspace-write`/`ask` 等）+ 一次性审批 + 单调守卫 |
| 沙箱 | 沙箱模式（Beta）；隔离沙箱中配合 `CODEBUDDY_IS_SANDBOX=1` 才跳过高危确认；`-y` 仍可能要求确认 HIGH/CRITICAL 命令 | 沙箱接缝多后端、逐调用策略解析、执行强度上报 `full`/`partial` |
| 扩展 | MCP（`codebuddy mcp`、`--mcp-config`、`--strict-mcp-config`、Plugin MCP）、Hooks、自定义子代理、Slash 命令 | 能力接缝插件、三类事件域、MCP 双向、Skills、运行时动态插件与插件市场 |
| SDK | TS `@tencent-ai/agent-sdk`（`query()`、`Query` 接口、`SettingSource` 取 user/project/local、`PermissionMode`、`CanUseTool`、`AgentDefinition`、`unstable_v2_*` 会话 API）与 Python `codebuddy-agent-sdk`；示例仓库公开 | TS SDK（protocol/client/server）与 Python SDK（运行时 wheel 打包 `dsh` CLI），配置来源与权限语义位于运行时而非 SDK 侧 |
| 诊断 | `codebuddy doctor`、`--startup-prof-md` 启动性能采集与 Markdown/JSON 报告 | 会话遥测、OTLP 通道、15 组基准（但无公开基线数值） |

**观察要点**：

1. **权限与产品化细节成熟**：CodeBuddy 的权限模式集合（含 `acceptEdits`、`dontAsk`、`plan`、`bypassPermissions`）、非交互权限提示工具、沙箱与高危命令确认、启动性能采集等，体现出面向真实终端用户的打磨；这些是 dsh 文档层面可以对照参考的"产品体验清单"。
2. **SDK 形态与 Claude Agent SDK 同构**：`query()` 流式接口、`SettingSource`、`PermissionMode`、`CanUseTool`、`AgentDefinition` 子代理等命名与 Claude Agent SDK 非常接近，说明其 SDK 选择了"兼容主流 Agent SDK 心智模型"的路线，而 dsh 选择的是"SDK 只是驱动完整运行时的一个 profile"。
3. **不可验证部分**：闭源意味着无法核对 CodeBuddy 的循环模型、持久化与事件设计、沙箱实现和测试治理，因此不能纳入 §5.4 的源码矩阵评分；若强行给分会把"文档表述"误当"实现事实"。

#### 5.6.4 建议的纳入方式

| 对象 | 建议位置 | 理由 |
|---|---|---|
| Trae Agent | 已并入源码主对比：§5.2 速写、§5.3 机制对照表、§5.4 十维矩阵、§5.5 定位象限；源码精读发现见 §5.6.2（S1–S17） | 开源可审查源码，按要求采用与 Hermes、Codex CLI、OpenHands、Gemini CLI 相同的粒度；因其为研究型实验台，§5.4 的评分差异已附量级说明 |
| TRAE IDE | 仅作为产品形态观察 | 闭源，只能引用官方文档与第三方评测，不能做实现层对照 |
| CodeBuddy（CLI / IDE / SDK） | 以"文档/API 能力面补充观察"保留在 §5.6.3，不进入源码矩阵 | 闭源但文档完整、产品化特征明显，适合作为能力清单与体验对照；架构结论不可验证 |

---

## 6. 优点评估

### 6.1 架构层面

| 编号 | 优点 | 证据 |
|---|---|---|
| P-1 | 插件化彻底且可逆：服务、事件、副作用全部经 `ctx` 注册，卸载自动回卷 | [architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L9-L11) |
| P-2 | 无特权内核：没有需要打补丁的核心，扩展方式是"并列挂载插件" | [architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L11) |
| P-3 | 能力接缝三角色清晰分离，扩展插件依赖 Service Definition 而非具体 Provider，`agent-loop` 本身可替换 | [packages/README.md](file:///E:/Harness/final-harness/packages/README.md#L101)、[core.md](file:///E:/Harness/final-harness/docs/subsystems/core.md#L13) |
| P-4 | 装配模型可解释、可导出：profile/bundle/patch 分层，`--dump-config` 输出真实插件树 | [architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L15-L30) |
| P-5 | 事件分域清晰：持久事实、活体协调、策略适配三类互不污染 | [architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L65-L73) |

### 6.2 状态与数据层面

| 编号 | 优点 | 证据 |
|---|---|---|
| P-6 | 事件溯源式会话日志是唯一事实源，模型上下文可完整重建，便于审计、回放与训练数据导出 | [architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L127-L133) |
| P-7 | "模型可见 ⟺ 已记录"作为硬不变量，避免"未记录却影响模型"的隐性状态 | [architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L131) |
| P-8 | 持久化语义严谨：单写句柄、`flush` 检查点、崩溃恢复合成闭合事件、格式代际不可变 | [persistence.md](file:///E:/Harness/final-harness/docs/subsystems/persistence.md#L7-L114) |
| P-9 | 实时与落定解耦：UI 增量走进程内 `agent/assistant-stream`，重放走持久落定，硬崩溃不会留下半截尝试流 | [agent-lifecycle.md](file:///E:/Harness/final-harness/docs/agent-lifecycle.md#L92) |
| P-10 | 投影机制提供一致切面，Agent 状态与业务状态由日志派生而非多头写入 | [architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L133) |

### 6.3 安全层面

| 编号 | 优点 | 证据 |
|---|---|---|
| P-11 | 沙箱为可替换接缝，覆盖 Linux/macOS/Windows 与远程 SSH，执行强度如实上报 `full`/`partial` | [sandbox.md](file:///E:/Harness/final-harness/docs/subsystems/sandbox.md#L5-L40) |
| P-12 | 审批、守卫、权限预设、凭据引用形成分层纵深，且预设由配置驱动、非法配置在加载时报错 | [permission-presets.md](file:///E:/Harness/final-harness/docs/subsystems/permission-presets.md#L5-L45) |
| P-13 | 工具管线把策略与工具实现解耦，拒绝路径也生成可模型消费的 `isError` 结果，避免"静默吞掉" | [tool-execution-pipeline.md](file:///E:/Harness/final-harness/docs/tool-execution-pipeline.md#L15-L64) |
| P-14 | 安全边界诚实披露：`SAFETY.md` 明确未审计、不保证隔离 | [SAFETY.md](file:///E:/Harness/final-harness/SAFETY.md#L7-L15) |

### 6.4 工程治理层面

| 编号 | 优点 | 证据 |
|---|---|---|
| P-15 | 门禁密度高：108 个 `verify-*` 覆盖导出 JSDoc、类型等价、文档字数预算、双语配对、目录漂移、应用入口收口等 | `scripts/verify-*.ts` 统计 |
| P-16 | 文档与类型同步由生成器 + 漂移检查保障（Cordis 目录、配置目录、工具目录、持久化目录、会话格式目录） | `scripts/gen-*.ts` 统计、[tool-execution-pipeline.md](file:///E:/Harness/final-harness/docs/tool-execution-pipeline.md#L1-L2) |
| P-17 | 测试分层完整：单元、覆盖率、真实 API e2e、期望输出、快照、Web 快照、性能基准 | [testing.md](file:///E:/Harness/final-harness/docs/testing.md#L9-L17) |
| P-18 | 覆盖率按每文件 100% 计入门禁，且把"未覆盖行"视为可能应删除的死代码 | [testing.md](file:///E:/Harness/final-harness/docs/testing.md#L10) |
| P-19 | 强调验证真实世界而非模型自述，且产品可见插件必须在真实入口路径上测试 | [testing.md](file:///E:/Harness/final-harness/docs/testing.md#L33-L45) |
| P-20 | 变更与发布纪律明文化：持久化兼容规则、已发布格式不可变、升级指南要求 | [session-format-status.md](file:///E:/Harness/final-harness/docs/session-format-status.md#L20-L54)、`AGENTS.md` |

### 6.5 产品与集成层面

| 编号 | 优点 | 证据 |
|---|---|---|
| P-21 | 接入面极宽：CLI、Web、Electron Desktop、TS/Python SDK、ACP、MCP、IM、Webhook、定时任务 | [architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L34-L46)、[packages/README.md](file:///E:/Harness/final-harness/packages/README.md#L27-L85) |
| P-22 | Python SDK 直接打包 `dsh` 运行时，避免"SDK 与产品行为漂移" | [architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L40) |
| P-23 | 能力覆盖广：终端、浏览器自动化、计算机使用、Office 文档、LSP、技能、MCP、PTC 沙箱 Node 执行 | [packages/README.md](file:///E:/Harness/final-harness/packages/README.md#L39-L70) |
| P-24 | 运行时自扩展与插件市场通道已预留（extensions、plugin-manager、plugin-market） | [extensions.md](file:///E:/Harness/final-harness/docs/subsystems/extensions.md#L5)、[experimental README](file:///E:/Harness/final-harness/packages/experimental/README.md#L37-L70) |

### 6.6 性能工程意识

| 编号 | 优点 | 证据 |
|---|---|---|
| P-25 | 基准按用户路径组织并作为 PR 必过门禁（Linux 上 `benchmarks 1/2` 与 `2/2`） | [testing.md](file:///E:/Harness/final-harness/docs/testing.md#L13) |
| P-26 | 基准场景设计贴近真实痛点：首请求延迟、会话打开、长会话浏览器、工具历史、终端 I/O、Web 启动、活动流重连、续写折叠等 | `benchmarks/*` 目录统计 |

---

## 7. 缺点、风险与待验证项

### 7.1 体量与认知复杂度

- **客观规模**：441 个包、50 个包组、6 个应用、3,007 个测试文件、108 个门禁脚本。要完整理解一个端到端行为，往往需要同时阅读架构文档、子系统参考、生成目录与若干包 README。
- **概念密度**：profile、bundle、patch、preset、seam、scope、initiator、projection、waterfall、effect、ToolStep、assistant attempt、surface replacement generation 等概念都要先掌握，才能正确修改代码。`AGENTS.md` 本身也要求贡献者遵守分层文档纪律与字数预算。
- **影响**：对核心团队是资产，对外部贡献者与首次集成者是门槛；新插件作者容易在事件域选择、依赖方向（只能依赖 Service Definition）与注册 disposing 语义上犯错。

### 7.2 强门禁的双刃剑

- 每文件 100% 覆盖、导出 JSDoc 强制、unknown 断言基线、文档双语配对、生成目录漂移检查、每段落单物理行等规则，显著提高质量下限，但也意味着"小改动需要大配套"。
- `.agents/skills` 与 `AGENTS.md` 把大量流程固化为 Agent 可执行技能，这对 AI 协作是优势，对不熟悉该体系的人类贡献者是额外学习成本。

### 7.3 成熟度与兼容性

- `0.4.0-alpha.1`，README 明确"将出现破坏性变更"（[README.md](file:///E:/Harness/final-harness/README.md#L11-L15)）；公共 API 处于 pre-stable 状态（`AGENTS.md` 与 `packages/README.md` 均声明）。
- 持久化虽已有 V4 代际与迁移机制，但格式仍在演进（`session-format-status.md` 的"最新已落定/已发布"双记录即是证据）。生产采用需要评估升级成本与锁定风险。
- 未经安全审计（`SAFETY.md`），安全能力虽有分层设计，但不应被当作强隔离保证。

### 7.4 性能与资源：透明度不足

- 基准套件覆盖面很好，但 `BENCHMARK.md` 只说明如何运行，仓库未提交基线结果文件（`benchmarks/` 下除 `package.json` 外未见结果型 JSON）。外部读者无法直接引用"首请求延迟、长会话内存、日志体积、Web 启动耗时"等指标。
- 潜在热点（需实测）：
  - 441 个包的安装体积与冷启动时间；
  - 插件树装配与 Cordis 服务代理的启动成本；
  - `session/event` 同步广播在高事件吞吐下的开销；
  - 投影与查询在长会话、海量事件下的 CPU 与内存；
  - Electron Desktop 的安装包体积与首屏时间（`web-startup`、`long-session-browser` 基准可测但无公开数值）；
  - 多子 Agent 并发时的调度与 token 成本（`agent-continuation` 等基准覆盖机制，不覆盖成本模型）。

### 7.5 运行时与平台约束

- Node 要求 `^24.22.3 || >=26.13.1`、包管理 pnpm `11.28.5`、TypeScript `^6.0.3` 且并行 `typescript7` beta（`package.json:8-9, 334-335`）。这些属于较前沿的组合，对企业内网或旧 CI 环境不友好。
- 平台能力不均衡：Windows 沙箱执行强度在文档中明确为部分强度（ACL 限制、硬链接与未受限读取边界），`pwsh` 执行器在无 `pwsh` 的宿主上会自跳过并要求 CI 提供 `pwsh` 才能真正达标（[sandbox.md](file:///E:/Harness/final-harness/docs/subsystems/sandbox.md#L30)、[testing.md](file:///E:/Harness/final-harness/docs/testing.md#L10)）。
- `packages/experimental` 中存在大量原型能力（浏览器自动化、计算机使用、语音输入、朗读、翻译、LiveShare 等），成熟度参差，用户需要自行辨别（[experimental README](file:///E:/Harness/final-harness/packages/experimental/README.md#L24-L30)）。

### 7.6 生态与社区

- 仓库已具备插件市场索引、官方/可选 bundle 等基础设施，但相对 Hermes（25+ 平台适配器与成熟的插件目录）、Codex CLI 与 Gemini CLI 的用户基础，dsh 的第三方插件与社区内容仍处早期。
- 插件模型越强，插件作者需要的架构知识越多（seam 角色、事件域、注册生命周期、依赖方向），这可能抬高生态扩张成本。

### 7.7 文档体系的双刃剑

- 文档体系分教程/参考/决策记录/事后复盘/生成目录等多层，并强制双语配对与字数预算；优点是事实归属清晰，缺点是同一概念在多个层级出现链接网络，外部读者难以快速建立全貌，且生成物与手写文档混排。
- 本报告在走查过程中亦观察到：部分文档为生成物（如架构图中的时序图由 `gen-doc-graphs.ts` 生成），修改源码后需运行生成器，否则门禁失败——这对贡献流程是正确的，但对只读用户会造成"文档像代码"的阅读体验。

### 7.8 待验证清单

| 假设/疑点 | 验证方法 | 现状 |
|---|---|---|
| 冷启动与首请求延迟是否显著高于 Codex CLI / Gemini CLI | 运行 `benchmarks/first-request` 与 `benchmarks/web-startup`，在同一机器与对比项目做同题对比 | 未验证（仓库无公开数值） |
| 长会话（数百 turn、大工具输出）的内存与日志体积是否可控 | 运行 `session-corpus`、`long-session-browser`、`session-open` | 未验证 |
| 441 包安装耗时与体积 | `pnpm install --frozen-lockfile` 计时与 `du` 统计，对比单二进制/单包形态 | 未验证 |
| 插件热更新（`dsh-hmr`）在长时间运行下的稳定性 | 反复挂载/卸载动态插件并观察注册泄漏 | 未验证 |
| 多子 Agent 并发的排队公平性与 token 成本 | 构造并发委派场景，统计容量、延迟与用量 | 未验证 |
| Windows 沙箱的实际隔离强度 | 在 Windows 上运行越权写入/硬链接逃逸用例 | 文档自述为部分强度，需实测 |
| 压缩（compaction）在长任务中的质量与稳定性 | 回放 `agent-continuation` 与压缩触发场景，检查摘要一致性 | 未量化 |
| DeepSeek 账号/默认模型路径与非 DeepSeek provider 的体验差异 | 对比 `account` 路径与自建 provider 配置的可用功能集 | 需产品层验证 |

---

## 8. 改进建议

### P0（建议优先）

1. **公开性能基线与复现脚本**：把 `benchmarks/` 的标准结果（机器配置 + 数值 + 提交号）纳入仓库或发布页，至少覆盖首请求、长会话、会话打开、Web 启动、终端 I/O 与重连；这是当前最明显的透明度缺口，也是外部选型的首要依据。
2. **一页式架构导览与"最小可行贡献路径"**：在现有分层文档之上提供单页全景图 + 15 分钟跑通第一个工具/插件的最小路径，并为外部插件作者提供脚手架（模板包 + 轻量门禁 lane），降低 441 包带来的入门压力。
3. **稳定兼容承诺的路线图**：明确从 `0.x` 到 `1.0` 的公共 API 冻结范围、会话格式兼容承诺与弃用周期，降低采用方对 pre-stable 的顾虑。

### P1（中期）

4. **装配与配置诊断体验**：在 `--dump-config` 基础上提供解释模式（某配置来自哪个层、为何被覆盖、哪些插件被禁用），减少 profile/bundle/patch 组合的理解成本。
5. **性能工程化**：针对插件树装配、事件广播与投影做热点剖析；评估按需加载/裁剪 Web 与 Desktop 体积；为长会话提供日志分段与索引策略（`session-query` 已有全文检索能力，可与持久化层协同）。
6. **平台补齐**：继续收敛 Windows 沙箱的执行强度至 `full`，或对 `partial` 场景给出更醒目的产品级提示；为 `pwsh` 缺失环境提供可操作的降级说明。
7. **实验能力的成熟度分层**：在插件市场与 UI 中更显式地区分 experimental / optional / official，并给出每个实验能力的已知局限，避免用户误判成熟度。

### P2（长期）

8. **生态与治理**：完善插件市场索引、示例库与第三方插件认证机制；为社区贡献者提供非"核心门禁全量"的快速 PR 通道，同时保持核心路径的严格门禁。
9. **可观测性与调试体验**：基于三域事件提供面向开发者的时间线视图（事件因果、重试链、压缩前后对比），把现有可观测数据转化为易用的调试工具。
10. **论文级技术报告**：dsh 在事件谱系、能力接缝、投影一致切面与运行时自修改上的设计具有研究价值，可考虑发布设计论文或系统性技术报告，以提升学术与工业影响力。

---

## 9. 结论

DeepSeekRuntime 是当前开源 Agent Harness 中**架构完备度与工程治理强度最高**的项目之一。它把"可替换性"和"可审计性"（模型可见 ⟺ 已记录）作为第一性原理，用 Cordis 插件模型、能力接缝、三类事件域、事件溯源会话日志、格式代际迁移、分层安全与高密度门禁，构建了一个真正意义上的 **Agent 运行时**，而不是单一终端 Agent 应用。它的 Web/Desktop/多语言 SDK/ACP/IM 接入面也说明其目标是平台与生态，而非单一形态产品。

代价同样清晰：**复杂度、概念密度、运行时前沿约束与生态早期**。对需要自建或深度定制 Agent 平台的团队，dsh 提供了难得的"可拆可换可回滚"基础；对希望快速获得一个开箱即用编码或通用助手的个人与小团队，Codex CLI、Gemini CLI 或 Hermes 的路径更短。其性能基线的缺失是目前最值得优先补齐的证据短板——架构上的优势需要可复现的数值来兑现。

一句话定位：**dsh 是"Agent 操作系统"取向的开源 Harness，代表的是可替换性与可审计性路线；它的上限取决于生态能否在其强架构之上长出来，而它的当下取决于外部能否低成本地理解和采用它。**

---

## 附录

### A. 术语表

| 术语 | 含义 |
|---|---|
| Cordis | dsh 底层的插件/依赖注入框架，提供可逆的插件与上下文模型 |
| Profile | 启动组合模板，声明叠加的 bundle、树外插件与用户补丁 |
| Bundle | 携带 Cordis 配置行与代码的分发层，可被上层打补丁 |
| Patch | 覆盖层 YAML（`cordis.patch.yml`） |
| Seam（能力接缝） | Service Definition + Service Provider + Consumer 三角色的可替换能力 |
| Session 事件日志 | append-only 的持久事实日志，唯一事实源 |
| Projection（投影） | 折叠已提交事件得到的一致性客户端视图 |
| ToolStep | 一步开始时捕获的工具根注册表快照 |
| Waterfall | 中间件式事件，监听者需调用 `next()` 委派 |
| Turn / Step | 一轮 = 零到多个步骤；一步 = 一次模型请求 + 其工具调用 |
| `assistant/attempt` | 失败、重试、取消或流错误尝试的落定记录，不进入模型历史 |
| Compaction | 上下文压缩，通过 `agent/pre-step` 压力预检与 `agent/request-finish` 溢出恢复实现 |
| 权限预设 | 沙箱模式与审批策略的命名组合 |
| Experimental / Optional / Official | 实验 / 可选 / 官方维护三类成熟度与可见性标识 |

### B. 证据索引

| 编号 | 文件与位置 | 内容 |
|---|---|---|
| E1 | [README.md](file:///E:/Harness/final-harness/README.md#L5-L15) | 项目定位、everything-is-a-plugin、Cordis、developer preview |
| E2 | [architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L9-L11) | Cordis、插件贡献服务/事件/可逆副作用、无特权内核 |
| E3 | [architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L15-L46) | profile/bundle/patch、应用启动收口、Desktop 架构 |
| E4 | [architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L53-L73) | 核心包表、三类事件域 |
| E5 | [architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L81-L123) | turn/step 流程、重试、取消与压缩语义 |
| E6 | [architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L127-L143) | 会话日志、模型可见 ⟺ 已记录、投影接缝、能力接缝 |
| E7 | [architecture.md](file:///E:/Harness/final-harness/docs/architecture.md#L147-L171) | 新行为落点表 |
| E8 | [agent-lifecycle.md](file:///E:/Harness/final-harness/docs/agent-lifecycle.md#L8-L94) | 生命周期时序图与重试/压缩说明 |
| E9 | [tool-execution-pipeline.md](file:///E:/Harness/final-harness/docs/tool-execution-pipeline.md#L6-L64) | 工具执行管线与守卫顺序 |
| E10 | [persistence.md](file:///E:/Harness/final-harness/docs/subsystems/persistence.md#L7-L114) | 持久化接缝、`SessionHandle`、flush 检查点、崩溃恢复 |
| E11 | [session-format-status.md](file:///E:/Harness/final-harness/docs/session-format-status.md#L20-L49) | 写入器常量、落定 V4、发布 V4（`dsh-v0.2.0-rc.2`） |
| E12 | [core.md](file:///E:/Harness/final-harness/docs/subsystems/core.md#L7-L45) | 脊梁说明、Agent 创建/所有权、`setup` 语义 |
| E13 | [core.md](file:///E:/Harness/final-harness/docs/subsystems/core.md#L90-L139) | `Agent` 接口、cancel、whenIdle、runMaintenance |
| E14 | [runtime-types.ts](file:///E:/Harness/final-harness/packages/core/agent/src/runtime-types.ts#L133-L140) | `AgentStatus` 仅 `idle` / `running` |
| E15 | [types.ts](file:///E:/Harness/final-harness/packages/core/session/src/types.ts#L199-L234) | `TurnEndReasonMap` |
| E16 | [sandbox.md](file:///E:/Harness/final-harness/docs/subsystems/sandbox.md#L5-L75) | 沙箱接缝、模式、执行强度、逐调用策略 |
| E17 | [permission-presets.md](file:///E:/Harness/final-harness/docs/subsystems/permission-presets.md#L5-L45) | 权限预设、默认表、非法配置报错 |
| E18 | [subagent.md](file:///E:/Harness/final-harness/docs/subsystems/subagent.md#L5-L36) | 子 Agent 激活、并发容量、能力标志 |
| E19 | [agent-team.md](file:///E:/Harness/final-harness/docs/subsystems/agent-team.md#L54-L58) | 共享任务 DAG、revision、writeScopes |
| E20 | [testing.md](file:///E:/Harness/final-harness/docs/testing.md#L9-L55) | 测试层级、100% 覆盖、真实入口、快照要求、双 SDK 投影 |
| E21 | [packages/README.md](file:///E:/Harness/final-harness/packages/README.md#L27-L101) | 包组职责表、扩展依赖方向规则 |
| E22 | [SAFETY.md](file:///E:/Harness/final-harness/SAFETY.md#L7-L15) | 未审计、沙箱局限、责任使用 |
| E23 | [extensions.md](file:///E:/Harness/final-harness/docs/subsystems/extensions.md#L5-L78) | 运行时版本化插件与动态注册 |
| E24 | [experimental README](file:///E:/Harness/final-harness/packages/experimental/README.md#L24-L30) | experimental / optional / official 定义 |
| E25 | [capability-seams.md](file:///E:/Harness/final-harness/docs/capability-seams.md#L6) | 能力接缝图说明 |
| E26 | `package.json:8-9, 72, 241, 334-335` | 运行时约束、测试命令、`dsh` 启动入口 |

### C. 图目录

| 图 | 位置 | 类型 |
|---|---|---|
| 整体分层框架图 | §3.3 | Mermaid flowchart |
| Turn/Step 生命周期时序图 | §4.1 | Mermaid sequenceDiagram |
| 工具执行管线时序图 | §4.2 | Mermaid sequenceDiagram |
| 数据流图（DFD） | §4.3 | Mermaid flowchart |
| Turn/Step 状态机 | §4.4 | Mermaid stateDiagram-v2 |
| Agent 生命周期状态机 | §4.5 | Mermaid stateDiagram-v2 |
| 工具调用与审批状态机 | §4.6 | Mermaid stateDiagram-v2 |
| 开源 Harness 定位象限图 | §5.5 | Mermaid flowchart（2×2 象限分组） |

### D. 对比项目资料来源

- Hermes Agent 官方架构文档：<https://hermes-agent.nousresearch.com/docs/developer-guide/architecture>
- Hermes Agent 仓库：<https://github.com/NousResearch/hermes-agent>
- Hermes 第三方参考（C）：<https://blakecrosley.com/guides/hermes>、<https://innfactory.ai/en/ai-harness/hermes-agent/>
- Codex CLI 内部分析综述（转引 OpenAI 工程师博客，C）：<https://grapeot.me/share/codex-cli-internals-survey-en-20260314.html>
- Codex CLI 仓库：<https://github.com/openai/codex>
- OpenHands Events 文档：<https://docs.openhands.dev/sdk/arch/events>
- OpenHands SDK 论文：<https://arxiv.org/pdf/2511.03690>
- OpenHands 背景论文：<https://arxiv.org/pdf/2407.16741v2.pdf>
- Gemini CLI 架构文档：<https://google-gemini.github.io/gemini-cli/docs/architecture.html>
- Gemini CLI 沙箱文档：<https://geminicli.com/docs/cli/sandbox/>
- Gemini CLI 仓库说明：<https://raw.githubusercontent.com/google-gemini/gemini-cli/main/GEMINI.md>
- Gemini CLI 第三方分析（C）：<https://pyshine.com/gemini-cli/>、<https://agentvera.dev/en/blog/gemini-cli-vs-claude-code>、<https://fenbs.ai/blog/gemini-cli-best-practices>
- Trae Agent 仓库与 README：<https://github.com/bytedance/trae-agent>（Gitee 镜像：<https://gitee.com/ByteDance/trae-agent>）
- Trae Agent 关键源码文件（本地克隆 commit `e839e55`，2026-02-05 逐文件阅读）：`trae_agent/agent/base_agent.py`、`trae_agent/agent/trae_agent.py`、`trae_agent/agent/agent_basics.py`、`trae_agent/agent/docker_manager.py`、`trae_agent/agent/agent.py`、`trae_agent/cli.py`、`trae_agent/prompt/agent_prompt.py`、`trae_agent/tools/base.py`、`trae_agent/tools/bash_tool.py`、`trae_agent/tools/edit_tool.py`、`trae_agent/tools/sequential_thinking_tool.py`、`trae_agent/tools/mcp_tool.py`、`trae_agent/tools/docker_tool_executor.py`、`trae_agent/tools/run.py`、`trae_agent/tools/ckg_tool.py`、`trae_agent/utils/config.py`、`trae_agent/utils/trajectory_recorder.py`、`trae_agent/utils/lake_view.py`、`trae_agent/utils/mcp_client.py`、`trae_agent/utils/llm_clients/*.py`、`evaluation/run_evaluation.py`、`evaluation/patch_selection/**`、`docs/tools.md`、`docs/roadmap.md`、`docs/TRAJECTORY_RECORDING.md`、`server/Readme.md`、`pyproject.toml`、`Makefile`、`.pre-commit-config.yaml`、`.github/workflows/*`；GitHub API 仓库元数据（2026-12-24 读数：12,243 stars、1,377 forks、最后推送 2026-02-05）：<https://api.github.com/repos/bytedance/trae-agent>
- Trae Agent 技术报告：<https://arxiv.org/abs/2507.23370>
- TRAE 官方文档：<https://docs.trae.ai/ide/what-is-trae>；TRAE 官方博客（Trae Agent 开源与 SWE-bench 说明）：<https://www.trae.ai/blog/product_update_0625>
- Trae Agent 第三方源码解读（C）：<https://txtmix.com/posts/tech/ai-agent/trae-agent-llm-agent-guide/>、<https://kavinchan13.github.io/tech-notes/ai-native/trae_agent_architecture.html>
- TRAE 产品第三方评测（C）：<https://www.tomrochette.com/agents/surfaces/trae/>、<https://better-design.com/blog/trae-ai>
- CodeBuddy 官方文档：CLI 参考 <https://www.codebuddy.ai/docs/zh/cli/cli-reference>、TypeScript SDK <https://www.codebuddy.ai/docs/zh/cli/sdk-typescript>、Python SDK <https://www.codebuddy.ai/docs/zh/cli/sdk-python>、SDK 示例 <https://www.codebuddy.ai/docs/zh/cli/sdk-demos>
- CodeBuddy Code npm 包：<https://www.npmjs.com/package/@tencent-ai/codebuddy-code>；CNB 仓库（README/CHANGELOG/Issues）：<https://cnb.cool/codebuddy/codebuddy-code>；示例仓库：<https://cnb.cool/codebuddy/agent-sdk-demos>
- CodeBuddy 第三方评测与许可说明（C）：<https://quelleia.com/outils/codebuddy/>、<https://www.tencentcloud.com/document/product/1316/84478>

---

*报告完。文中所有关于 DeepSeekRuntime 的事实均以仓库源码与文档为准；对比项目信息以官方资料为主，第三方来源已标注 C 级。*
