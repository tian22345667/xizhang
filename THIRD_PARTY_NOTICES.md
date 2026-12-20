# 第三方组件与素材说明

汐账本身以 MIT 许可证发布（见 `LICENSE`）。下列组件/素材来自第三方或 AI 生成，随本仓库或安装包一并提供：

## 随 APK 打包的第三方库

| 组件 | 用途 | 许可证 | 来源 |
| --- | --- | --- | --- |
| Tesseract4Android（`android/libs/tesseract4android-classes.jar`） | 离线 OCR 的 Java 封装（`TessBaseAPI`） | Apache License 2.0 | https://github.com/adaptech-cz/Tesseract4Android |
| Tesseract OCR / libtesseract（`libtesseract.so`） | OCR 引擎 | Apache License 2.0 | https://github.com/tesseract-ocr/tesseract |
| Leptonica（`libleptonica.so`） | 图像处理（Tesseract 依赖） | BSD 2-Clause | http://www.leptonica.org/ |
| libpng / libjpeg（`libpngx.so`、`libjpeg.so`） | 图片编解码（随 Tesseract4Android 预编译库提供） | libpng License / IJG License | https://github.com/adaptech-cz/Tesseract4Android |
| 简体中文语言模型（`android/assets/tessdata/chi_sim.traineddata`） | 中文 OCR 识别 | Apache License 2.0（tessdata_fast） | https://github.com/tesseract-ocr/tessdata_fast |

以上二进制库与语言模型的完整许可证文本以各自上游仓库为准。

## 角色形象与素材（非商业 · CC BY-NC-SA 4.0）

应用图标和界面/宣传素材里的「鲸鱼娘 / 大肥鱼」形象**不是本项目原创**，是社区同人角色「鲸鱼娘」的二创。按创作链，原作者与署名如下：

| 角色 / 贡献 | 作者 | 主页 | 许可 |
| --- | --- | --- | --- |
| 鲸鱼娘角色原型、原创 OC「溟月」 | 上善无形 | https://space.bilibili.com/4456176 | CC BY-NC-SA 4.0 |
| 「女仆鲸鱼娘 / 大肥鱼」二创设计（在「溟月」基础上加入 DeepSeek 女仆元素） | ZipZipPipe（胖次狐） | https://space.bilibili.com/4168597 | CC BY-NC-SA 4.0 |

- 本项目的应用图标（`icon_512.png`、`web/icon.png`、`web/icons/*.png`、`res/mipmap-*/ic_launcher.png`）与界面/宣传素材里的鲸鱼娘插画，是作者以上述角色形象为基础、用即梦（Dreamina）等 AI 工具生成并加工的同人二创（**经过修改**，非原作原图），随仓库与 APK 一并提供，按 **CC BY-NC-SA 4.0（署名—非商业性使用—相同方式共享）** 使用与再分发。
- 你可以自由使用、修改这些角色素材用于**非商业**用途，但必须：
  1. **署名**：保留上表两位作者的署名与主页链接（可放在 README、关于页面、致谢、随附说明，或视频/图片的发布说明里）；
  2. **注明修改**：说明素材经过修改/再创作；
  3. **相同方式共享**：基于这些角色素材的衍生作品同样以 CC BY-NC-SA 4.0 发布；
  4. 不得暗示原作者或 DeepSeek 官方为汐账背书。
- 汐账是社区第三方软件，与 DeepSeek 官方**无隶属或背书关系**。
- 上述角色形象**不在**本项目的 MIT 许可覆盖范围内；`web/`、`android/src/` 等代码与文档仍以 MIT 发布。
- 若计划将汐账用于**商业目的**（收费、付费下载、广告、商业化运营等），请改用自己原创或已获授权的图标/插画，不要直接使用本仓库的鲸鱼娘素材。

## 其余代码

- `web/`（网页界面与解析规则）、`android/src/`（原生壳、无障碍服务、OCR 调度、屏幕解析器）、`android/tools/`、`android/build.ps1`：本项目原创，MIT。
