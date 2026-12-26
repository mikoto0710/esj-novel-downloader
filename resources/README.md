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

字库 1.5.6 沿用开发版字库 1.5.5 的索引。Worker 在未匹配时可附带字体内部名称和字重，原有的匹配结果及采样容差 3 不变。旧版 Worker 缺少这些字段时，诊断显示未知。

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

脚本版本取自 `package.json`，决定发布标签。字库版本保存在[发行信息](../src/storage/glyph-release.ts)中，决定 ZIP 文件名、包内清单和还原缓存。每个脚本标签只附一个字库 ZIP，下载地址为 `releases/download/v<脚本版本>/esj-glyph-library-<字库版本>.zip`。

| 操作         | 命令                                     | 结果                                                                |
| ------------ | ---------------------------------------- | ------------------------------------------------------------------- |
| 只升级脚本   | `npm run build:glyph`                    | 更新发行信息中的标签地址，沿用字库版本、ZIP 字节和 SHA-256。        |
| 更新字库内容 | `npm run build:glyph -- --version x.y.z` | 将 `x.y.z` 换成新的字库版本。内容变化必须换号，包体相同则不能换号。 |
| 验证候选     | `npm run build:glyph -- --check`         | 重建并核对版本、字节数、SHA-256 及下载地址，不改写发行信息。        |

从仓库根目录运行，使用最新补丁的 Node.js 22 和 `npm ci` 安装的依赖。工具先用原字库版本重建并比对摘要。遇到意外差异，先核对索引、Worker、构建配置、依赖和随包许可证。确认要发布新内容后再换号，保留生成的发行信息，勿提交 `dist/`。

向 `main` 提交 PR、推送到 `main` 或手动运行 CI 时执行离线校验。Release 使用校验步骤输出的 ZIP 路径上传文件。开发阶段脚本版本可能仍指向旧标签，新字库尚未上传时从 `dist/` 手动导入。发布后按脚本实际引用的地址下载并复核摘要。
