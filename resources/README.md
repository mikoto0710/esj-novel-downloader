# 映射字体参考索引

`glyph-index.zip` 用于构建按需下载的字库。包内的 `profiles.json` 含七个字体字重的名称、来源指纹、字体单位、轮廓摘要、Unicode 候选和少量采样坐标。`normalized` 记录逐轮廓核实的等价写法，原候选保留在 `outlines` 中。

| 字体               | 字重           | 参考                             |
| ------------------ | -------------- | -------------------------------- |
| Microsoft JhengHei | Regular        | Microsoft Word 随附的 `MSJH.ttf` |
| Noto Sans CJK TC   | Light、Regular | 上游 `Sans2.004`                 |
| PingFang HK        | Light、Regular | macOS 随附的 `PingFang.ttc`      |
| Swei Sans CJK TC   | Light、Regular | 上游 Light 2.070、Regular 2.101  |

[Noto CJK 上游](https://github.com/notofonts/noto-cjk/tree/Sans2.004/Sans/OTF/TraditionalChinese) · [Swei Sans 上游](https://github.com/max32002/swei-sans/tree/52f4a145bb924487fe43f3c2ac2558d20d09da1b)

## 更新索引

按参考字体、字重和字体单位核对轮廓。新增数字、符号或归一规则时，用已知显示文字的样例复核，并保留等形但含义不同的候选。可以用下列命令检查源包和比较两个版本的 JSON。

```sh
shasum -a 256 resources/glyph-index.zip
unzip -p resources/glyph-index.zip profiles.json | python3 -m json.tool --sort-keys --no-ensure-ascii
```

### 字形索引的增量

字库 `v1` 包含以下索引增量。Worker 在未匹配时可附带字体内部名称和字重，采样容差仍为 3。旧版 Worker 缺少这些字段时，诊断显示未知。

仅使用与 `sourceSha256` 一致的参考字面。保留 1.5.4 的全部键、候选及归一记录。未采样的控制点需要另行核对。

- Microsoft JhengHei Regular 取 Big5 常用字区 A440–C67E 与 94 个可见 ASCII，在整份字体上检查同形码点。跳过已有键，只接收唯一候选或 NFC 归一到同一目标汉字的候选组，新增 2,776 个精确键，不加采样。
- Swei Sans CJK TC 将二次曲线升阶为三次曲线，控制点在线段内且共线时保留直线。反转各子轮廓的路径，保持子轮廓顺序及相对方向，坐标按 16.16 取整。下表最后一列只对首点为曲线外控制点的子轮廓将反转后的末段移到开头。

| 字重    | 精确键与采样                             | 仅精确键               | 仅闭合起点变体          |
| ------- | ---------------------------------------- | ---------------------- | ----------------------- |
| Light   | 唧紊操踢牠痕擅翼矗燃黎傲病炙耿嫉佩偷勾奔 | 風規皺褻鋼墳鐵寶鎖臉餓 | ю알d餘의우방g爐월동어명 |
| Regular | 摸令冷膝敲愉煽跨探技                     | 機數風觸伙珀餘覺       | 无                      |

用[匹配器](../tools/glyph-matcher.js)的指令序列和坐标规则复算 62 个精确键与 30 条采样。核查完整轮廓、同形候选、同字面采样冲突和容差 3／4 边界。实章回归分别统计补回、旧确定字丢失、改判和整章回退。只凭显示字形无法证明原始码点。

## 构建发行字库

以下操作由仓库维护者在[准备发布](../docs/testing.md#发布验收)时执行。向 `dev` 贡献索引或 Worker 改动时，保留现有版本和[发行信息](../src/storage/glyph-release.ts)。

字库从 `v1` 开始独立编号，文件名为 `esj-glyph-library-v1.zip`。包内清单的 `version` 是字符串 `"1"`，`format` 表示包格式。首次发布时，ZIP 随当次脚本标签上传。之后只要内容相同，脚本就继续使用这个地址，即使首发标签是预发布版。请保留仍被引用的标签、Release 和附件。

使用最新补丁的 Node.js 22 和 `npm ci` 安装的依赖。先确定 `package.json` 和锁文件中的脚本版本。在改动字库发行信息前，同步 Git 标签并核实原附件是否已公开。构建工具只检查本地标签。

| 场景                                       | 命令                                 | 结果                                                                 |
| ------------------------------------------ | ------------------------------------ | -------------------------------------------------------------------- |
| 仅升级脚本，或校验候选                     | `npm run build:glyph -- --check`     | 离线重建 ZIP，核对编号、字节数、SHA-256 及地址格式，保留原发行信息。 |
| 字库尚未发布，需调整内容或改用其他首发标签 | `npm run build:glyph -- --draft`     | 保留编号，更新摘要和首发地址。原标签和目标标签都必须尚未创建。       |
| 已发布的字库内容确需更新                   | `npm run build:glyph -- --version 2` | 示例从 `v1` 升到 `v2`。编号必须加一，包体未变时拒绝升号。            |

遇到意外的摘要变化，先检查索引、Worker、构建配置、依赖和许可证。修改发行信息后重新校验并提交生成的 `src/storage/glyph-release.ts`，勿提交 ZIP。测试同编号的不同草稿时，从 `dist/` 重新导入并刷新页面，避免复用上一次的还原结果。

向 `main` 提交 PR、推送到 `main` 或手动运行 CI 时执行离线校验。[发布工作流](../.github/workflows/release.yml)还会下载指定地址的附件，与重建包逐字节比对。内容一致时只上传脚本。仅当首发标签就是本次标签且附件返回 404 时才上传 ZIP。旧地址失效、内容不符或网络异常会中止发布。
