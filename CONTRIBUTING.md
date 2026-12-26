# 贡献指南

安装与构建见 [README](README.md#开发与构建)，按业务定位源码见[架构指南](docs/architecture.md)。

## 开发与提交

1. 从最新的 `dev` 创建功能分支。`dev` 用于日常开发与预发布，`main` 用于稳定版本；稳定版紧急修复合入后同步回 `dev`。
2. 在对应职责模块修改，检查调用者与退出路径。类型跟随规则所在模块，避免混入无关重构、格式化或版本升级。
3. 复用已有测试，只为尚未覆盖、能够可靠重现的业务边界增加用例。对照实现更新受影响的文档，用户可见变化同时核对两份 README。
4. 执行适用检查，按职责拆分提交。PR 默认指向 `dev`，只有经维护者确认的发布或紧急修复 PR 可以指向 `main`。PR 写明问题、改动、验证方式和未验证范围；较大的行为或缓存格式调整先通过 Issue 讨论。

本地迭代可用 `npm run watch`。`npm run format` 会修改文件，执行后检查差异。提交前的构建、压力测试和实页验收按[测试指南](docs/testing.md)执行。

## 代码与注释

- 沿用 TypeScript、ESLint 和 Prettier 配置。源码与测试的说明注释统一使用中文，工具指令保留原语法；测试文件名及 `describe` / `it` 用例名称使用英文。
- 说明性注释末尾不加中文或英文句号，保留句内标点。此约定也适用于 JSDoc 和模板中隐藏的填写提示。
- 导出声明、对外方法（含工厂返回的方法）需要说明时使用三行式 JSDoc。`/**` 和 `*/` 各占一行，中间用一句中文写清职责或调用契约。
- 内部函数、字段限制和过程说明使用 `//`，连续多行时每行都用 `//`。含义明确的声明无需补注释，长方法中必要的阶段、顺序和退出说明应保留。
- 注释使用实际对象和操作名称，写清必要前提、顺序与退出行为，不逐句复述代码，不写本地文档、任务编号或验收流水。
- UI 组件按状态归属、布局区域或交互职责拆分。简单节点和仅在一处使用的转发回调留在对应的组装代码中。
- 较长的 UI 组装按区域或交互职责加短注释。分组前留一行空白，注释紧贴代码；函数、代码块和数组开头不额外留空行。
- `zh-TW` 使用台湾常用软件用语人工本地化。小说正文、元数据、原始 URL 和站点协议提示保持原文。
- 简繁 i18n 文案的陈述句末不加句号。多句提示用逗号分句或分行，问句和进行状态保留问号、省略号。

## 测试数据与隐私

自动化测试使用合成数据与模拟 API，不访问实时站点、网络或生产 IndexedDB。不要提交完整小说正文、站点章节 HTML、认证信息、原站二进制或编码资源、原始缓存及未清理调用栈。分享诊断记录前确认书名、链接和失败章节信息可以公开。

## 提交信息与发布

Commit message 只保留一行 `type: subject`，不加 scope、body 或 footer。PR 标题沿用同一格式，例如：

```text
fix: prevent stale task cache writes
docs: clarify contribution workflow
```

提交说明应概括最终改动。需要记录提交整理的 SHA 映射时，写入任务或 PR。

- 普通改动不修改版本，不提交 `dist/`；版本、标签、推送与发布由维护者明确授权。
- `alpha`、`beta`、`rc` 从 `dev` 发布，稳定版从 `main` 发布。标签必须与 `package.json` 版本一致，并位于对应分支。
- 脚本和字库独立编号。按[字库维护说明](resources/README.md#构建发行字库)更新发行信息。只升级脚本时沿用字库版本和 ZIP 内容。Release 将 userscript 和校验过的字库 ZIP 上传到同一脚本标签。发布说明列出字库版本和更新内容，注明是否需要更新字库。用 Chrome + Tampermonkey 检查安装、下载和旧库复用。

## 维护项目 Skill

项目级 Skill 统一放在 `.agents/skills/`。开发、审查、文档维护、验证和发布任务使用 [`esj-downloader-dev`](.agents/skills/esj-downloader-dev/SKILL.md)。若 Agent 未自动加载，可直接读取该文件。

模块职责和验证规则分别维护在[架构指南](docs/architecture.md)和[测试指南](docs/testing.md)。任务流程或查阅入口变化时再更新 Skill。

保留 Skill 名称和自动发现设置。修改后校验 YAML 头和相对链接，确保 Codex 使用的 [`agents/openai.yaml`](.agents/skills/esj-downloader-dev/agents/openai.yaml) 中的描述和默认提示与正文一致。流程变化时用对应任务验证，纯措辞调整无需重走流程。

`npm run format` 和 `npm run format:check` 已覆盖 `.agents/skills/` 下的 Markdown 和 YAML 文件。
