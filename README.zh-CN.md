<div align="center">

<img src="apps/macos/Assets/AppIcon.svg" width="112" alt="Toolery 图标">

# Toolery

**为 Mac 打造你自己的 AI 工具，再分享给所有人。**

Toolery 是一个开放的 macOS AI 小工具平台。<br>
每个工具都跑同一条流水线：**输入 → AI → 结果 → 追问**。它装在一个文件夹里，任何人都能写、能装、能分享。

[![License](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-macOS%2026%2B-lightgrey.svg)](#下载使用)
[![Release](https://img.shields.io/github/v/release/ymguo21/toolery?include_prereleases)](https://github.com/ymguo21/toolery/releases)

[English](README.md) · [写一个工具](#五分钟写一个工具) · [分享出去](#分享出去) · [社区工具](docs/community-tools.md) · [下载](#下载使用) · [文档](#文档)

</div>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/how-it-works-dark.webp">
    <img src="docs/images/how-it-works-light.webp" width="100%" alt="画成一台小控制台的 Toolery 核心。屏幕上是每个工具都走的流水线：输入（文字或截图）、AI（你自己的服务商）、结果（显示在面板里）、追问（提问、修改、撤销），追问又回到结果。屏幕下方是工具的按键：五个内置工具（翻译、英语语法检查、公式转 LaTeX、解释、提取表格）各一个，还有一个蓝色按键留给你自己的工具。">
  </picture>
</p>

每个人手头都有几件总要粘进聊天框的小事：总结一下、润色一下、解释这个报错、把表格转成 Markdown、把参考文献转成 BibTeX……它们都值得变成一个工具，在 Mac 的任何应用里，一个快捷键就能调出来。

Toolery 不去猜你需要哪些工具。它给你一套造工具的机器，让你造出正好想要的那几个；再给你一个分享的地方，让别人不必重复造一遍。

## 每个工具都是一条流水线

| 输入 | AI | 结果 | 追问 |
|---|---|---|---|
| 任何应用里选中的文字、手动输入的文字，或框选的截图 | 你自己的服务商，每个工具单独指定 | 显示在鼠标旁的面板里 | 就结果提问，或提出修改 |

- **输入。** 任何应用里选中的文字、在面板里输入的文字，或者框选的一块截图。文字工具天然支持截图：Toolery 会先做 OCR，也可以把图片一并交给模型。
- **AI。** 任何兼容 OpenAI 接口的服务、Anthropic 或 Gemini，也可以通过 Ollama 用本地模型。每个工具用哪个服务商、哪个模型，由用户决定。工具永远接触不到 API Key。
- **结果。** 实时流式显示在鼠标旁弹出的面板里，可以是带公式和代码的 Markdown、修订模式的逐条审阅，也可以是你自己写的 HTML 界面。点一下就能复制，或者直接替换掉选中的原文。
- **追问。** 在结果下方直接提问（“为什么改这个词？”），或提出修改（“更口语一些”）。修改会生成新版本的结果，并标出改动的地方，可以撤销。

流水线里的其他部分都由 Toolery 负责：快捷键、读取选区、截图、面板、流式输出、追问对话、各家服务商的适配，以及沙盒隔离。你只需要带来想法。

<table>
  <tr>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/images/screenshots/zh/list-dark.webp">
        <img src="docs/images/screenshots/zh/list-light.webp" width="100%" alt="选中文字后打开的 Toolery 面板，列出解释、公式转 LaTeX、英语语法检查、提取表格、翻译和总结，各自标着快捷键">
      </picture>
      <br><sub>一个快捷键，在鼠标旁打开你的所有工具。</sub>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/images/screenshots/zh/translate-dark.webp">
        <img src="docs/images/screenshots/zh/translate-light.webp" width="100%" alt="翻译：一句中文译成英文，追问“更口语一些”后改写，改动的词被标出">
      </picture>
      <br><sub>翻译后说一句“更口语一些”：改动的地方会标出来，一键就能撤销。</sub>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/images/screenshots/zh/grammar-dark.webp">
        <img src="docs/images/screenshots/zh/grammar-light.webp" width="100%" alt="英语语法检查：原文里标出四处编号的修改，下方逐条接受、拒绝或解释">
      </picture>
      <br><sub>英语语法检查：像修订模式一样，逐条接受或拒绝。</sub>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/images/screenshots/zh/formula-dark.webp">
        <img src="docs/images/screenshots/zh/formula-light.webp" width="100%" alt="公式转 LaTeX：渲染好的积分公式在上，可编辑的 LaTeX 源码在下，追问“上限改成 b”后已更新">
      </picture>
      <br><sub>公式转 LaTeX：实时预览，追问一句就能改。</sub>
    </td>
  </tr>
</table>

## 一个工具就是一个文件夹

最简单的工具一行代码都不用写，只需要一个清单文件加两份提示词：

```
summarize/
├── tool.json        工具接收什么输入、跑哪些步骤、怎么显示结果
└── prompts/
    ├── system.md    告诉 AI 要做什么
    └── user.md      用户的文字放在这里
```

```json
{
  "api": 0,
  "id": "summarize",
  "name": "Summarize",
  "version": "0.1.0",
  "input": ["text"],
  "steps": [
    {
      "id": "answer",
      "use": "core/llm",
      "with": {
        "systemFile": "prompts/system.md",
        "promptFile": "prompts/user.md",
        "vars": { "text": "$input.text" }
      }
    }
  ],
  "view": { "use": "core/markdown", "with": { "text": "$steps.answer.text" } },
  "actions": ["copy", "close"],
  "followUp": { "step": "answer" }
}
```

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/screenshots/zh/markdown-dark.webp">
  <img align="right" width="380" src="docs/images/screenshots/zh/markdown-light.webp" alt="只由两份提示词组成的工具：Markdown 回答里有列表、代码块和公式，下方是一次追问和它的回答">
</picture>

这就是一个完整的工具。它得到的就是右边这个面板：回答按 Markdown 渲染，代码和公式都能显示；下方是追问对话，因为 `followUp` 会把用户在那里输入的内容交回给 `answer` 这一步。

需要更多能力时，同一个文件夹可以继续扩展：

| 加上 | 你能得到 | 参考 |
|---|---|---|
| **参数** | 用户在设置里或面板工具栏上直接调整的选项 | 翻译的目标语言 |
| **图片** | 把截图直接交给视觉模型 | 公式转 LaTeX |
| **自己的步骤** | 在调用 AI 之前、之间或之后运行的 TypeScript / JavaScript | 翻译的提示词选择 |
| **事件** | 由界面发起的 AI 调用，例如按需给出解释 | 英语语法检查的“解释” |
| **自己的界面** | 任意 HTML 页面，显示在面板里 | 翻译、公式转 LaTeX |

<br clear="right">

## 五分钟写一个工具

不需要 Mac，也不需要 API Key，就能开始。

```sh
git clone https://github.com/ymguo21/toolery.git && cd toolery
npm install && npm run build:views
npm run toolery -- new summarize --dir my-tools
npm run dev
```

打开 <http://127.0.0.1:5317/>，在页面上选中一段文字，点 **Summarize**。开发宿主运行的是和应用相同的核心，每个流水线步骤、每一次 AI 请求和日志都看得见。没配置 Key 时，会由一个假的 AI 来回答，所以可以立刻开始调试。

调好之后，打开 Toolery 主窗口，点工具栏上的 **+**（**安装工具…**），选这个文件夹。它就有了自己的快捷键，在所有应用里都能用。

→ [Creating tools](docs/creating-tools.md)（英文）会一级一级带你从一份提示词做到自定义界面。

### 让编程 Agent 来写

仓库里写好了给编程 Agent 的说明，告诉它怎样正确地写一个工具：要守的规则（只改工具自己的文件夹、优先用核心提供的步骤和界面、不联网）、开发流程，以及每个细节在哪份文档里。把对应的说明复制到 `my-tools/`（Git 会忽略这个文件夹），然后在那里启动 Agent：

```sh
mkdir -p my-tools
cp docs/AGENTS.md my-tools/    # Codex、Cursor 等 Agent
cp docs/CLAUDE.md my-tools/    # Claude Code
```

然后描述你想要的工具，比如“一个把参考文献转成 BibTeX 的工具”。

## 分享出去

工具就是一个文件夹，分享起来很简单：

1. 把文件夹放进它自己的仓库。运行 `toolery check`；如果用了 TypeScript，再运行 `toolery build`。
2. 别人下载后，在 Toolery 里点“安装工具…”即可。
3. 提一个 Pull Request，在 **[社区工具列表](docs/community-tools.md)** 里加一行，让更多人找到它。

社区列表目前还是空的，你的工具可能就是第一个。这些点子还在等人来写：中文校对、粘进终端前先检查一条命令、换一种语气重写邮件、分享前隐去文字里的个人信息、给选中的消息起草回复。

### 放心安装别人的工具

别人写的工具运行时，受到严格且强制执行的限制（[完整的安全模型](SECURITY.md)）：

- **没有网络。** 步骤和界面都连不上互联网，唯一的出口是*你*给它选的那个 AI 服务商。
- **碰不到 Key。** API Key 从不进入 JavaScript。请求离开 JavaScript 之后，应用才附上 Key，而且只发往该服务商自己的地址。
- **读不到别的文件**，只能读工具自己的文件夹。
- **不会越权。** 工具只能执行清单里声明过的操作，安装时会全部列给你看。

## 自带的工具只是示例

Toolery 自带五个工具。它们没有任何特权：加载方式和你的工具完全相同，限制也一样，而且各自演示了一种不同的做法。

| 工具 | 能做什么 | 能学到什么 |
|---|---|---|
| 🌐 **翻译** | 翻译文字或截图；单个词只给一个可写回原文的译法 | 串联核心步骤、TypeScript 步骤、带工具栏参数的自定义界面 |
| ✅ **英语语法检查** | 纠正英语语法，混入的其他语言也当作错误改成英语，再像修订模式一样逐条接受或拒绝 | `core/diff-review` 界面，用事件触发“解释”，以及保留已做决定的追问，全程不写代码 |
| ∑ **公式转 LaTeX** | 把公式截图转成 LaTeX，并实时预览 | 图片输入、视觉模型、用 KaTeX 渲染的自定义界面、自己处理追问的步骤 |
| 💡 **解释** | 用你的语言解释选中的文字或截图是什么意思（术语、外语单词的词典释义、外语句子、代码、报错、命令、图表），可选通俗或专业 | 根据文字来源写提示词的步骤、带工具栏参数的 `core/markdown`、截图的图片随识别出的文字一起发送 |
| ▦ **提取表格** | 把表格截图，或复制后已经乱掉的表格文字，整理成干净的表格，可直接粘贴到 Numbers、Excel，或复制为 Markdown、CSV、LaTeX | 图片和文字两种输入、解析模型 Markdown 的步骤（代码与界面共用）、随回答逐行填出表格的界面、单元格上的修改标记 |

任何一个都可以复制一份，换个 `id`，然后随意改成你想要的样子。

## 为 Mac 而生

- **原生菜单栏应用**，用 Swift 编写，支持搭载 Apple 芯片、运行 macOS 26 及以上的 Mac，有三种配色，各有浅色和深色。
- **在任何应用里都能用**：Safari、邮件、备忘录、预览、你的编辑器……只要能选中文字就行。选不中的就截图，OCR 在本机完成。
- **鼠标旁的面板**，配原生工具栏，按 Esc 关闭。
- **你的 AI、你的账单、你的数据。** 不用注册账号，没有订阅，中间也没有 Toolery 的服务器。请求直接从你的 Mac 发到你的服务商。

## 下载使用

预编译的安装包可在 [GitHub Releases](https://github.com/ymguo21/toolery/releases) 下载；每次推送到 `main` 也会在 [GitHub Actions](https://github.com/ymguo21/toolery/actions) 自动构建并上传。

打开磁盘映像（`Toolery-<版本>.dmg`），把 **Toolery** 拖进“**应用程序**”文件夹。

预编译版本使用**临时签名（ad-hoc）**，未经过 Apple 公证，第一次打开时会被 macOS 拦下。打开“**系统设置 → 隐私与安全性**”，找到 Toolery 被阻止的提示，点“**仍要打开**”即可。（也可以在终端里执行一次 `xattr -cr /Applications/Toolery.app`。）

首次启动时会出现设置向导，带你完成剩下的步骤：如果还不在“应用程序”文件夹里就先移过去；授予**辅助功能**权限（必需，用来读取选中的文字并写回结果）和**屏幕录制**权限（可选，用来截图；较新的系统里叫“录屏与系统录音”）；连接一个 AI Provider；设一个打开面板的快捷键。之后可以在“设置 → 通用”里再次打开向导，也可以在“设置 → 系统权限”里补上授权。

所有快捷键见 [Keyboard shortcuts](docs/shortcuts.md)。

## 从源码构建

需要搭载 Apple 芯片的 macOS 26+、Xcode 26+ 和 Node.js 22.18+。

```sh
git clone https://github.com/ymguo21/toolery.git
cd toolery
npm install
cd apps/macos
./scripts/bundle-resources.sh
./scripts/build-app.sh
open build/Toolery.app
```

`build-app.sh` 默认做临时签名，所以每次重新构建后 macOS 都会要求重新授权。想保留授权，就用钥匙串里的签名身份：`TOOLERY_CODESIGN_IDENTITY="<身份名称>" ./scripts/build-app.sh`。应用内部结构、测试和命令行工具 `toolery-run` 见 [apps/macos/README.md](apps/macos/README.md)。

## 项目结构

核心和应用由项目维护，工具由大家来写、来分享。核心是模块化的，工具只通过工具格式和界面库与它打交道，所以写工具从来不需要改核心。

| 路径 | 内容 |
|---|---|
| `packages/` | 核心：各方之间的约定（`protocol`）、流水线运行器（`runtime`）、AI 服务商适配（`gateway`）、核心步骤（`steps-text`、`steps-diff`）、界面用的库和核心视图（`view-bridge`、`view-kit`）、应用实际运行的脚本（`core`），以及命令行工具 `toolery`（`cli`）。 |
| `tools/` | 自带的工具，同时也是示例。 |
| `apps/macos/` | macOS 应用（Swift）。 |
| `apps/dev-host/` | 开发宿主：在 Node 里运行同一套核心，用浏览器页面代替应用。 |
| `docs/` | 文档，以及给编程 Agent 的说明。 |

[Architecture](docs/architecture.md) 完整走了一遍从按下快捷键到显示结果、再到追问的过程。

## 状态

Toolery 还很年轻，正是参与塑造它的好时候。工具格式目前是 API 版本 0，在 1.0 之前可能会有不兼容的修改，到时工具需要跟着更新。应用支持搭载 Apple 芯片、运行 macOS 26 及以上的 Mac。每个版本的变化见 [Changes](CHANGELOG.md)。

欢迎贡献新工具、反馈、报告 bug 和提交 Pull Request，参见 [Contributing](CONTRIBUTING.md)。

## 文档

文档都是英文的：

- [Creating tools](docs/creating-tools.md)：写工具的指南
- [Tool reference](docs/tool-reference.md)：清单字段、引用、核心步骤和视图、步骤接口
- [Views](docs/views.md)：给工具写自己的界面
- [给编程 Agent 的说明](docs/AGENTS.md)（[Claude Code 版](docs/CLAUDE.md)）：Agent 怎样正确地写一个工具
- [Community tools](docs/community-tools.md)：其他作者写的工具，以及怎样把你的工具加进列表
- [Architecture](docs/architecture.md)：核心和应用是怎么组织起来的
- [Keyboard shortcuts](docs/shortcuts.md)：应用里的所有快捷键
- [Contributing](CONTRIBUTING.md)、[Security](SECURITY.md)、[Code of conduct](CODE_OF_CONDUCT.md)

## 许可证

Toolery 采用 [Apache License 2.0](LICENSE) 许可。其中包含的第三方软件见 [NOTICE](NOTICE)。
