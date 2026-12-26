# ESJ Novel Downloader

![Stable](https://img.shields.io/github/v/release/mikoto710/esj-novel-downloader?label=stable) ![Pre-release](https://img.shields.io/github/v/release/mikoto710/esj-novel-downloader?include_prereleases&filter=v*-*&sort=semver&label=pre-release) ![License](https://img.shields.io/github/license/mikoto710/esj-novel-downloader) ![Language](https://img.shields.io/badge/language-TypeScript-blue)

简体中文 | [繁體中文](README.zh-TW.md)

一个用于 **ESJZone** 的 Tampermonkey 脚本。  
支持 **TXT / EPUB / HTML 下载**，并适配多种页面类型 (小说详情页 / 单章阅读页 / 论坛列表页)。

## 功能特性

- 📚 **多格式导出**: 全本支持 TXT、EPUB 和 HTML，单章支持 TXT 和 HTML。
- 📖 **章节自选下载**: 在详情页或论坛列表页浏览原目录，勾选连续或非连续章节，按目录顺序合并导出 TXT、EPUB 或 HTML。
- ⚡ **并发抓取与断点续传**: 支持配置并发数，下载中断后可从已缓存的章节继续。
- 🛡️ **完整性检查与重试**: 下载后检查缺失章节和异常图片，并自动尝试补抓异常内容。
- 🔒 **密码章节处理**: 适配网站加密章节，支持在全本下载过程中识别和解锁。
- 🖼️ **导出内容增强**: 全本 EPUB / HTML 支持封面与正文插图，EPUB 支持书籍元数据和标签。
- 🧾 **下载管理**: 提供缓存管理和下载记录。

> 💡 抓取逻辑部分参考自 [ESJ-novel-backup](https://github.com/ZALin/ESJ-novel-backup)，感谢原项目作者提供的抓取思路

## 页面支持

| 页面类型       | 支持功能                          | 链接格式示例             |
| :------------- | :-------------------------------- | :----------------------- |
| **小说详情页** | 🟢 全本／自选下载 (TXT/EPUB/HTML) | `.../detail/123.html`    |
| **论坛列表页** | 🟢 全本／自选下载 (TXT/EPUB/HTML) | `.../forum/123/456/`     |
| **单章阅读页** | 🔵 单章导出 (TXT/HTML)            | `.../forum/123/456.html` |

## 安装方式

### 1. 安装脚本管理器

- [Tampermonkey](https://www.tampermonkey.net/) (推荐)
- Violentmonkey

### 2. 安装脚本

已安装旧版的用户请按下方“旧用户升级”操作，避免重复安装。

[👉 **点击这里直接安装最新版**](https://github.com/mikoto710/esj-novel-downloader/releases/latest/download/esj-novel-downloader.user.js)

或前往 [GreasyFork 发布页](https://greasyfork.org/zh-CN/scripts/562046-esjzone-%E5%85%A8%E6%9C%AC%E4%B8%8B%E8%BD%BD) / 本 GitHub 仓库的 [Releases 页面](https://github.com/mikoto710/esj-novel-downloader/releases) 手动下载。

### 3. 旧用户升级

在 Tampermonkey 管理面板对原有脚本执行“检查更新”，不要卸载或重新安装。使用其他管理器时先备份，并确认更新原条目；若已重复安装，停用新副本，保留原条目更新。

## 使用方法

### 全本与自选下载

1. 在小说详情页或论坛列表页点击“下载”。
2. 选择“全本下载”，或使用“自选章节”勾选所需章节；可修改文件名。
3. 点击“开始下载”或“下载所选 N 项”，完成后选择 TXT、EPUB 或 HTML 导出。

> 当前页已有成功结果时，可在下载窗口点击“再次导出”。

### 单章导出

在单章阅读页顶部，点击下载箭头导出 TXT，点击代码图标 `</>` 导出保留排版的 HTML。

### 映射字体章节

部分章节使用特殊字体。HTML 和 EPUB 默认选择「嵌入原字体」，保留网页上的字形。如果 EPUB 阅读器显示乱码，或需要复制、搜索正文，可以改用「还原为文字（实验）」。无法还原的章节仍会嵌入原字体。

首次还原时可在线下载字库。下载时显示已接收的大小，总量已知时也显示百分比。校验并保存成功后即可使用。下载失败时可以重试，也可以复制地址，手动下载并导入指定版本的字库 ZIP。

字库和脚本分别更新。更新脚本后，已有字库仍可离线使用。可以在「字体设置」手动更新字库，更新失败会保留旧库。

这类章节导出的 TXT 是校对稿，疑字用 `□` 标出。批量导出时，如果有章节无法还原，可以保存包含全部所选章节的 EPUB，也可以查看跳过的章名，确认后导出其余章节的 TXT。

### 脚本设置

在小说详情页或论坛列表页，点击「下载」旁的齿轮打开设置。

| 设置项           | 用途                                                                           |
| ---------------- | ------------------------------------------------------------------------------ |
| 下载线程数       | 同时下载的章节数，可设为 1–10，默认 5。                                        |
| 界面语言         | 跟随网站，或手动选择简体中文、繁体中文。仅影响脚本界面。                       |
| 下载正文插图     | 在 EPUB 和 HTML 中保留正文插图。开启后下载时间更长，文件也更大。               |
| 生成 EPUB 标签页 | 在 EPUB 中单独列出作品标签。关闭后仍可在书籍信息中查看标签。                   |
| 批量下载兼容模式 | 批量抓取章节时提示未登录，可开启后重试。默认关闭。                             |
| 映射字体         | 在「字体设置」选择 HTML 和 EPUB 的默认导出方式，可下载、导入、更新或移除字库。 |
| 下载缓存         | 查看已缓存的书籍和章节，或清除指定书籍的缓存。                                 |
| 下载记录         | 查看、筛选或清理以往的导出记录。                                               |
| 诊断与反馈       | 点击「诊断日志」查看任务状态和错误信息。                                       |

### 问题反馈

遇到问题时，可在错误弹窗或「脚本设置 → 诊断与反馈 → 诊断日志」复制摘要或下载诊断文件。还原记录包含字库版本、还原和疑字统计、回退与跳过章数，以及能识别到的未匹配字体名和字重。反馈时请附上操作步骤和实际结果，分享前请检查其中的书名、章节名和链接。

## 已知问题

- 使用映射字体的章节，嵌入原字体后可以正常阅读，但复制、搜索或朗读的文字可能与画面不同。使用实验性文字还原时，正文可能有错字。
- 旧版导出的章节若显示乱码，请更新脚本，在「下载缓存」中清除该书缓存，再重新下载。
- 下载进度保存在当前浏览器中。清除站点数据、更换浏览器配置文件或关闭隐私窗口后，原进度可能无法继续使用。

## 开发与构建

推荐使用 **Node.js 22** 的最新补丁版本。

```bash
# 1. 安装依赖
npm ci

# 2. 开发模式：监听文件变更并自动构建
npm run watch

# 3. 使用 Prettier 格式化源码、测试和文档
npm run format

# 4. 类型检查并快速生成本地迭代用 userscript
npm run build:fast

# 5. 完整检查并生成 userscript（提交前执行）
npm run build
```

产物位于 `dist/esj-novel-downloader.user.js`。

开发命令与规范见[贡献指南](CONTRIBUTING.md)，模块职责见[架构说明](docs/architecture.md)，验证场景见[测试指南](docs/testing.md)。
