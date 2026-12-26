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

## 构建发行字库

脚本版本取自 `package.json`，决定发布标签。字库版本保存在[发行信息](../src/storage/glyph-release.ts)中，决定 ZIP 文件名、包内清单和还原缓存。每个脚本标签只附一个字库 ZIP，下载地址为 `releases/download/v<脚本版本>/esj-glyph-library-<字库版本>.zip`。

| 操作         | 命令                                     | 结果                                                                |
| ------------ | ---------------------------------------- | ------------------------------------------------------------------- |
| 只升级脚本   | `npm run build:glyph`                    | 更新发行信息中的标签地址，沿用字库版本、ZIP 字节和 SHA-256。        |
| 更新字库内容 | `npm run build:glyph -- --version x.y.z` | 将 `x.y.z` 换成新的字库版本。内容变化必须换号，包体相同则不能换号。 |
| 验证候选     | `npm run build:glyph -- --check`         | 重建并核对版本、字节数、SHA-256 及下载地址，不改写发行信息。        |

从仓库根目录运行，使用最新补丁的 Node.js 22 和 `npm ci` 安装的依赖。工具先用原字库版本重建并比对摘要。遇到意外差异，先核对索引、Worker、构建配置、依赖和随包许可证。确认要发布新内容后再换号，保留生成的发行信息，勿提交 `dist/`。

CI 和 Release 均执行校验。Release 使用校验步骤输出的 ZIP 路径上传文件。开发阶段脚本版本可能仍指向旧标签，新字库尚未上传时从 `dist/` 手动导入。发布后按脚本实际引用的地址下载并复核摘要。
