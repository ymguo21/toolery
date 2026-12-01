# Toolery

[English](README.md)

Toolery 是一个常驻 macOS 菜单栏的应用，用 AI 小工具处理你选中的文字或截下的图。每个工具都是同一种流水线：

    输入（选中的文字、截图或手动输入的文字）  →  AI  →  渲染好的结果

按下某个工具的快捷键，或者在鼠标旁弹出的面板里挑一个工具，结果就显示在这个面板里，可以复制，也可以直接替换掉原来选中的文字。AI 由你自己提供：你可以配置一个或多个服务商（任何兼容 OpenAI 接口的服务、Anthropic 或 Gemini，用你自己的 API Key），再给每个工具指定用哪一个。Key 只保存在应用里，工具接触不到。

一个工具就是一个文件夹。最简单的工具只有一个 `tool.json` 和一份提示词；复杂一些的可以加上用 TypeScript 或 JavaScript 写的步骤，以及自己的界面。任何人都可以写工具，并分享给别人。

## 自带的工具

- **翻译**（`tools/translate`）：把选中的文字或截图翻译成你的语言；单个词或短语给出简短的词典释义。可以修改原文后重新翻译。
- **语法纠正**（`tools/grammar-review`）：纠正语法、拼写和标点，把每处修改标在原文里，逐条接受或拒绝，需要时可以让 AI 解释原因，最后写回原文。
- **公式转 LaTeX**（`tools/formula-latex`）：把公式截图转成 LaTeX 源码，也可以直接渲染你选中或输入的 LaTeX，旁边实时预览。

它们和你自己安装的工具没有区别，加载方式完全相同，同时也是写工具时可以参考的完整示例。

## 下载使用

预编译的通用 macOS 安装包（macOS 13+，同时支持 Apple Silicon 与 Intel）可在 [GitHub Releases](https://github.com/ymguo21/toolery/releases) 下载；每次推送到 `main` 也会在 [GitHub Actions](https://github.com/ymguo21/toolery/actions) 自动构建并上传产物。

预编译版本使用**临时签名（ad-hoc）**，未经过 Apple 公证。解压并将 `Toolery.app` 移入 `/Applications` 后，首次打开前请先清除隔离属性：

```sh
xattr -cr /Applications/Toolery.app
```

## 从源码构建和运行

需要 macOS 13 或更高版本、Xcode 16 或更高版本，以及 Node.js 22.18 或更高版本。

```sh
git clone https://github.com/ymguo21/toolery.git
cd toolery
npm install
cd apps/macos
./scripts/bundle-resources.sh
./scripts/build-app.sh
open build/Toolery.app
```

Toolery 会出现在菜单栏里。还没有配置任何 AI 服务商时，它启动后会打开主窗口，在那里添加服务商、启用工具、设置快捷键。应用需要两项权限，在“系统设置 → 隐私与安全性”里授予：“辅助功能”用来读取选中的文字并写回结果，“屏幕录制”（较新的系统里叫“录屏与系统录音”）用来截图。

`build-app.sh` 默认做临时签名（ad hoc），所以每次重新构建后 macOS 都会要求重新授权。想保留授权，就用钥匙串里的某个签名身份：`TOOLERY_CODESIGN_IDENTITY="<身份名称>" ./scripts/build-app.sh`。应用内部的结构、测试和命令行工具 `toolery-run` 见 [apps/macos/README.md](apps/macos/README.md)。

没有 Mac，或者正在写工具时，可以用开发宿主：它在 Node 里运行同一套核心，用一个浏览器页面代替应用：

```sh
npm run build:views
npm run dev
```

然后打开 <http://127.0.0.1:5317/>。

## 写第一个工具

```sh
npm run toolery -- new summarize --dir my-tools
```

这会生成 `my-tools/summarize/`：一个 `tool.json`，把文字交给 AI 并把回答按 Markdown 显示出来，外加两份等你修改的提示词。启动开发宿主（`npm run dev`），在页面上选中一段文字，再点 **Summarize**。没有 API Key 时会由一个假的 AI 来回答，所以马上就能试。要在应用里使用，打开主窗口（菜单栏菜单里的“设置…”），在“工具”页点列表下方的 **+**（“安装工具…”），选这个文件夹即可。

接下来的内容见[《Creating tools》](docs/creating-tools.md)（英文）：参数、截图、自己写步骤、事件、逐条审阅的界面、构建和分享。

## 仓库结构

| 路径 | 内容 |
|---|---|
| `packages/` | 核心：各方之间的约定（`protocol`）、流水线运行器（`runtime`）、AI 服务商适配（`gateway`）、核心步骤（`steps-text`、`steps-diff`）、界面用的库和核心视图（`view-bridge`、`view-kit`）、应用实际运行的脚本（`core`），以及命令行工具 `toolery`（`cli`）。 |
| `tools/` | 三个自带的工具。 |
| `apps/macos/` | macOS 应用（Swift）。 |
| `apps/dev-host/` | 开发宿主。 |
| `docs/` | 文档。 |

## 状态

工具格式目前是 api 版本 0：在 1.0 之前可能会有不兼容的修改，到时工具需要跟着更新。应用只支持 macOS。

## 文档

文档都是英文的：

- [Creating tools](docs/creating-tools.md)：写工具的指南
- [Tool reference](docs/tool-reference.md)：清单字段、引用、核心步骤和视图、步骤接口
- [Views](docs/views.md)：给工具写自己的界面
- [Architecture](docs/architecture.md)：核心和应用是怎么组织起来的
- [Community tools](docs/community-tools.md)：其他作者写的工具，以及怎样把你的工具加进列表
- [Contributing](CONTRIBUTING.md)、[Security](SECURITY.md)、[Code of conduct](CODE_OF_CONDUCT.md)

## 许可证

Toolery 采用 [Apache License 2.0](LICENSE) 许可。其中包含的第三方软件见 [NOTICE](NOTICE)。
