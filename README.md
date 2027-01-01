<div align="center">
  <img src="build/inkleaf-icon.png" alt="Inkleaf logo" width="104" />

  <h1>墨页 · Inkleaf</h1>
  <p><strong>让文字，安静生长。</strong></p>
  <p>A quiet place to read and write Markdown.</p>

  <p>
    <a href="https://github.com/Fovercon/Inkleaf/releases/latest"><img src="https://img.shields.io/github/v/release/Fovercon/Inkleaf?style=flat-square&color=487052" alt="Latest release" /></a>
    <a href="https://github.com/Fovercon/Inkleaf/actions/workflows/linux.yml"><img src="https://github.com/Fovercon/Inkleaf/actions/workflows/linux.yml/badge.svg?branch=main" alt="Linux validation" /></a>
    <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Linux-487052?style=flat-square" alt="macOS and Linux" />
    <img src="https://img.shields.io/badge/built%20with-Electron%20%2B%20TypeScript-2C342E?style=flat-square" alt="Electron and TypeScript" />
  </p>

  <p>
    <a href="https://github.com/Fovercon/Inkleaf/releases/latest">下载安装</a> ·
    <a href="#功能亮点">功能亮点</a> ·
    <a href="docs/INSTALLATION.md">安装指南</a> ·
    <a href="CONTRIBUTING.md">构建与贡献</a> ·
    <a href="https://github.com/Fovercon/Inkleaf/issues">反馈问题</a>
  </p>
</div>

---

Inkleaf 是一款面向 macOS 与 Linux 的 Markdown 阅读与编辑器。暖白纸面、墨色文字与叶绿色点缀，让阅读、写作和整理笔记拥有一个舒适、专注的空间。

笔记以普通 Markdown 文件存放在本地。打开一个文件夹，即可把它作为书库；从一页文字开始，逐渐连接你的想法。

![墨页标准阅读布局，书库与大纲分列正文两侧](docs/images/workspace.png)

## 功能亮点

| | 功能 | 说明 |
| :-- | :-- | :-- |
| 📖 | 阅读与写作 | 实时预览、双向滚动同步、多标签页、自动保存与会话恢复 |
| 🌿 | 舒适排版 | 古朴书卷与现代简雅两种风格，可搭配八款纸色、五种落款色。日夜纸色可分别设置，字体、字号、行距、宽度与留白可调 |
| 🗂️ | 本地书库 | 首页最近文档与书库、每库会话恢复，沉浸阅读、标准阅读和创作工作区分别记忆面板布局 |
| 🔎 | 快速查找 | 文件快速切换、大小写/全字/正则搜索，路径与属性过滤，带预览的批量替换 |
| 🔗 | 连接笔记 | 嵌套标签、标签批量改名、反链上下文、未链接提及与断链创建 |
| 🧮 | 丰富内容 | GFM 表格、任务列表、代码高亮、KaTeX 公式、Mermaid、离线 Graphviz、可配置 PlantUML 图表与 callout |
| 🖼️ | 图片体验 | 本地图片预览、粘贴插图、缩放灯箱与加载失败提示 |
| 🕰️ | 历史与属性 | 本机自动快照、版本对比与恢复，保留注释的 YAML 属性编辑 |
| ✍️ | 写作工具 | 每日笔记、模板、表格行列编辑、图片/链接属性与正文目录 |
| ✨ | AI 阅读 | 划词翻译，直接提问或引用选文、章节和全文 |
| 📄 | 导出与扩展 | PDF、独立 HTML 导出，以及隔离运行的外部插件 |

<details>
<summary><strong>查看首页、午夜主题和插件中心</strong></summary>

![Inkleaf 欢迎页](docs/images/welcome.png)

![午夜主题下的创作工作区](docs/images/dark.png)

![插件中心的插件列表与详情](docs/images/plugins.png)

</details>

## 下载安装

前往 **[GitHub Releases](https://github.com/Fovercon/Inkleaf/releases/latest)**，选择与你的系统和处理器对应的附件。

| 系统 | 架构 | 安装包 | 使用方式 |
| :-- | :-- | :-- | :-- |
| macOS | Apple Silicon / ARM64 | `.zip` | 解压后将 `Inkleaf.app` 拖入「应用程序」 |
| Ubuntu / Debian | x64、ARM64 | `.deb` | 使用系统包管理器安装，推荐桌面用户使用 |
| Linux | x64、ARM64 | `.AppImage` | 赋予执行权限后运行 |

正式安装包的版本与可用平台以 Releases 附件为准。Ubuntu 22.04 x64、Ubuntu 24.04 x64 和 ARM64 纳入自动化验证；Debian 尚未单独实测。macOS 当前构建未经过 Developer ID 签名与公证，首次打开可能需要按系统安全提示授权。

完整命令、系统依赖和常见问题见 [安装指南](docs/INSTALLATION.md)。

## 开始使用

1. 在首页点击 **新建一页**，选择保存笔记的文件夹并命名。可以从空文件夹开始。已有笔记时，点击 **打开书库** 或 **打开文件**。
2. 从左侧文件树或 **最近打开** 选择文档。点击书库名称可新建或打开文件、切换书库。收起书库后，文件菜单会移到顶栏。点击 **布局** 切换编辑与阅读面板。
3. 使用 `[[文档名]]` 连接笔记，用标签和搜索定位内容。
4. 在菜单中导出 PDF 或 HTML，分享你的文字。

本地图片可使用相对路径、绝对路径或 `file://` 地址。将图片放在当前书库或已打开文档的文件夹内；遇到路径、权限或解码问题时，预览会显示具体原因。

点击右上角 **工具**，或按 `⌘ ⇧ J` / `Ctrl Shift J` 搜索工具与命令。输入“面板”可以切换大纲或反向链接，输入“导出”可以选择 PDF 或 HTML。操作方式、数据保留与恢复规则见 [创作与知识管理指南](docs/KNOWLEDGE.md)。

选择 **布局 → 沉浸阅读** 后，工具栏会自动收起。将指针移到窗口顶部或按 `F6` 可唤回工具栏。按 `Esc` 回到进入前的布局，切换文档或没有返回记录时回到标准阅读。点击 **排版** 可一边看正文，一边调整字体、行距、宽度和留白。调整会自动保存，按 `Esc` 可先收起排版面板，继续沉浸阅读。

在 **设置** 中可以分别选择界面气韵、纸色主题和落款点缀。开启 **跟随系统** 后，可以让墨页在日间使用宣纸，夜间切换为松烟。

用墨页打开 [交互手感练习](docs/INTERACTION.md)，可以边读边试标签排序、栏宽调整和大纲跳转，了解这些操作背后的设计。

共享模型连接和 PlantUML 服务也在 **设置** 中配置。Graphviz 在本机渲染。点击 **问询** 可以打开或继续本篇对话，有选区时也不会自动发送。收起后可在本窗口继续提问。可以直接提问，也可以引用选文、当前章节或全文。引用上限为 20000 个字符，章节和全文每次发送前都需要确认。改稿后点击 **更新引用** 可保留旧回答和草稿。拖动问询侧栏的左边缘可调整宽度，双击恢复自动宽度。点击模型名旁的 **用量与费率** 或累计数字，可查看服务上报的 Token 用量，按模型设置费率和提醒。详见 [阅读与服务指南](docs/READING-AND-SERVICES.md)。

## 常用快捷键

| 操作 | macOS | Linux |
| :-- | :-- | :-- |
| 打开文件 / 书库 | `⌘ O` / `⌘ ⇧ O` | `Ctrl O` / `Ctrl Shift O` |
| 新建一页 | `⌘ N` | `Ctrl N` |
| 保存 | `⌘ S` | `Ctrl S` |
| 快速切换文件 | `⌘ P` | `Ctrl P` |
| 搜索工具与命令 | `⌘ ⇧ J` | `Ctrl Shift J` |
| 当前文档查找（阅读或编辑区） | `⌘ F` | `Ctrl F` |
| 书库全文搜索 | `⌘ ⇧ F` | `Ctrl Shift F` |
| 新标签页打开文件 | `⌘ T` | `Ctrl T` |
| 关闭标签页 | `⌘ ⇧ W` | `Ctrl Shift W` |
| 显示 / 隐藏书库 | `⌘ \` | `Ctrl \` |
| 导出 PDF / HTML | `⌘ ⇧ P` / `⌘ ⇧ E` | `Ctrl Shift P` / `Ctrl Shift E` |
| 回到首页，保留打开的标签 | `⌘ ⇧ H` | `Ctrl Shift H` |
| 专注模式 | `⌘ ⇧ D` | `Ctrl Shift D` |

## 软件更新

在 **设置 → 检查更新** 中查看新版本。有可用更新时，设置按钮会显示小圆点。macOS 与 Linux AppImage 可在软件内下载正式新版本，确认后安装并重启。更新包会核对 SHA-256、应用标识、版本和处理器架构。

通过 `.deb` 安装的应用会提供新版下载入口，随后由系统包管理器完成更新。软件只读取已公开的正式 Release；草稿与预发布版本不会进入更新渠道。

## 插件中心

点击工具栏的 **插件**，或选择 **文件 → 插件中心**，在「已安装／发现插件／可用更新」中管理扩展。

- **发现与安装**：搜索、分类浏览官方目录，查看介绍、权限、可复制示例和版本记录；附带目录支持离线安装。
- **启停与卸载**：启停选择自动保存，预览即时更新；外部插件支持重载和卸载。
- **更新**：检查官方目录，确认版本与权限后逐个升级；也可从本地文件夹更新，保留启停状态。
- **内置提示块**：提供全部类型的效果预览；附带「阅读时间」与「外链标记」两个可安装扩展。

外部插件在隔离环境中运行。详情与目录维护方式见 [插件中心使用说明](docs/PLUGINS.md)。

## 从源码运行

需要 Node.js 22、npm 及对应系统的原生编译工具。

```bash
git clone --branch dev https://github.com/Fovercon/Inkleaf.git
cd Inkleaf
npm ci
npm start
```

`dev` 用于日常开发；`main` 用于整理与验证正式发布源码。测试、目录说明和分支协作方式见 [贡献指南](CONTRIBUTING.md)，维护者发布步骤见 [发布指南](docs/RELEASING.md)。

## 反馈与贡献

欢迎通过 [Issues](https://github.com/Fovercon/Inkleaf/issues) 提交问题或建议。报告问题时，请提供应用版本、系统与架构、复现步骤；分享截图和示例文件前，请移除私人内容。

技术基础：Electron、TypeScript、CodeMirror 6、markdown-it、DOMPurify、KaTeX、Mermaid 与 esbuild。

## 许可证

项目当前标记为 **UNLICENSED**，尚未采用开源许可证。仓库公开不代表授予使用、修改或分发授权；第三方依赖遵循各自的许可证。

---

<div align="center">
  <sub>Read slowly. Write freely.</sub>
</div>
