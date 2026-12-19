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

## 素材

- **应用图标（`icon_512.png`、`icons/*.png`、`res/mipmap-*/ic_launcher.png`）与界面里的鲸鱼娘插画**：由本项目作者用即梦（Dreamina）AI 生成后使用/加工，随项目一并提供，不属于第三方开源素材；如再分发请保留来源说明。

## 其余代码

- `web/`（网页界面与解析规则）、`android/src/`（原生壳、无障碍服务、OCR 调度、屏幕解析器）、`android/tools/`、`android/build.ps1`：本项目原创，MIT。
