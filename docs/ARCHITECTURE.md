# 汐账 · 技术架构与自动记账原理

本文写给想读源码 / 改规则 / 适配新 App 的人。界面与数据结构都是普通前端代码，难点在「自动记账」这一块。

## 1. 总览

```
┌──────────────────────────── 一台 Android 手机 ────────────────────────────┐
│                                                                            │
│  ┌──────────────┐   无障碍事件 / 截屏    ┌──────────────────────────────┐  │
│  │ 支付宝/微信/… │ ───────────────────▶ │ LedgerAccessibilityService   │  │
│  └──────────────┘                        │  · 事件闸门（只认支付相关页）  │  │
│                                          │  · 读屏文本扫描 / 调度截屏 OCR │  │
│                                          │  · PaymentScreenParser 判定    │  │
│                                          │  · 跨 App 去重 → 写待处理队列  │  │
│                                          └──────────────┬───────────────┘  │
│                                                         │ SharedPreferences │
│  ┌──────────────────────────────┐                        ▼                   │
│  │ MainActivity (WebView 壳)     │◀── JS Bridge `XiZhang` ── consumeAccess…  │
│  │  · 内嵌 web/ 网页界面          │                                           │
│  │  · 导出/导入/分享/通知/设置桥   │                                           │
│  └──────────────────────────────┘                                           │
│         │ file:///android_asset/web/index.html                              │
│         ▼                                                                   │
│  web/app.js + parser.js + style.css + index.html（数据存 localStorage）      │
└────────────────────────────────────────────────────────────────────────────┘
```

一句话：**原生无障碍服务负责「看到」支付结果；网页界面负责「记下来」**。两者通过一个很小的 JS Bridge 传递一段「待记账文本 + 金额 + 时间」。

## 2. 文件结构

```
xizhang-github/
├── web/                        网页版界面（也是 APK 里的 assets/web）
│   ├── index.html              页面骨架：账单 / 日历 / 报告 / 资产 + 弹层
│   ├── app.js                  状态、渲染、记账/账户/预算逻辑、自动记账桥接
│   ├── parser.js               文本解析：金额、商户、分类、日期时间、通知
│   ├── style.css               全部样式（含银行卡面、清水池日历、图表）
│   ├── icon.png / icons/*.png  界面图标
│   └── index.html              网页版可单独在桌面浏览器打开（手动记账）
├── android/
│   ├── AndroidManifest.xml     包名 com.xizhang.ledger，versionCode/versionName
│   ├── src/com/xizhang/ledger/
│   │   ├── MainActivity.java           WebView + Bridge（JS ↔ 原生）
│   │   ├── LedgerAccessibilityService.java  无障碍服务：事件闸门、读屏、OCR 调度、去重
│   │   ├── PaymentScreenParser.java   界面文本 → 是否支付/收款成功、金额、App 判定
│   │   ├── PaymentOcr.java            本机离线 OCR（Tesseract，截屏 → 文字）
│   │   ├── LedgerNotificationService.java  通知监听（备用记账来源）
│   │   └── LedgerGuardService.java    前台保活服务
│   ├── src/com/google/android/accessibility/selecttospeak/SelectToSpeakService.java
│   │                            无障碍服务的「壳」（沿用系统里已存在且 MIUI 信任的组件名）
│   ├── res/                    资源：图标、无障碍配置、字符串
│   ├── assets/tessdata/        离线 OCR 语言模型（chi_sim）
│   ├── libs/                   Tesseract4Android jar + arm64-v8a 的 .so
│   ├── tools/append_dex.py, append_libs.py  构建时把 dex / .so 追加进 APK
│   └── build.ps1               构建脚本（aapt2 → javac → d8 → 追加 → 对齐 → 签名）
├── release/                    预构建 APK（作者密钥签名）
├── screenshots/                演示截图
├── icon_512.png                应用图标源图（512×512）
├── LICENSE / THIRD_PARTY_NOTICES.md / docs/ARCHITECTURE.md
```

## 3. 自动记账流程

1. **事件来源**：无障碍服务开启后收到 `TYPE_WINDOW_STATE_CHANGED`（切到新页面）与 `TYPE_WINDOW_CONTENT_CHANGED`（页面内容变了）。服务里只对这些包名感兴趣（`res/xml/accessibility_service_config.xml` 的 `packageNames`）：
   微信 `com.tencent.mm`、支付宝 `com.eg.android.AlipayGphone`、云闪付 `com.unionpay`、饿了么 `me.ele`、淘宝 `com.taobao.taobao`、拼多多 `com.xunmeng.pinduoduo`、京东 `com.jingdong.app.mall`、高德 `com.autonavi.minimap`。
2. **闸门**（`LedgerAccessibilityService`）：不是所有页面都读。
   - 支付宝/云闪付/高德：只「收银台 / 支付结果 / 账单详情」这类页（activity 名/阶段词判断），高德另加「从支付 App 返回窗口」与 OCR 兜底；
   - 微信：只在支付/收款相关页面（`.remittance.`、`.wallet.` 等）时截屏 OCR；微信 8.0.81+ 起读屏节点被清空，所以微信以 OCR 为主；**v2.4.1 起：微信/淘宝等在支付页上弹出的「隐藏窗」（activity 类名不是 Activity，如 `android.widget.FrameLayout`）也会触发 OCR**——微信支付页会停留一会儿，`runOcr` 用 `isPayCashierPage(norm, cls)` 认出支付页、取到实付金额（如 36.26）后存 `pending_pay_amount` / `pending_pay_at`（TTL 2 分钟，日志「支付页暂存实付 …」）；
   - 淘宝/淘宝闪购/拼多多/京东：只有「支付完成后 25 秒内回到购物 App」或购物 App 自己的收银台/结果页 activity 才截屏 OCR，**历史订单不补记**；淘宝闪购的收银台不算成功，但会把收银台上 OCR 到的应付金额挂起（`pending_shop_amount`，TTL 2 分钟），**同时把收银台/确认订单整页文本存 `pending_shop_text`（≤1500 字符）**，等「下单成功」结果页出现时用这个金额入账（**若其间微信支付页存过 `pending_pay` 实付金额，则优先用 `pending_pay`**）、并把整页文本作为 `payload.ctx` 一起传给网页端（「下单成功」页只有「3元3件 / 下单成功 / 送你1元购机会 / 领取使用」这类促销文案，没有店名/商品名，商户/分类要用前面收银台那页的「骑手 / 闪购 / 备注 可向商家/骑手提出菜品与配送需求」来推）；**v2.4.2 起店名（`extractShopName`：「阿花煎饺店 闪购专送」）在任意淘宝 OCR 页面看到就记 `pending_shop_name`（`pending_shop_name_at`，TTL 2 分钟，日志「暂存店名 …」），「下单成功」入账时追加到 `ctx` 末尾**；
   - 饿了么：收银台/结果页读屏。
3. **取文本**：优先读无障碍节点树里所有可见文本（`readActiveScreen`）；读不到 / 需要兜底时，用 `AccessibilityService.takeScreenshot` 截屏 → `PaymentOcr`（Tesseract 离线 OCR）→ 文本。
4. **判定**（`PaymentScreenParser`）：
   - `extractAmount(raw)`：强标签（实付/付款金额/支付金额/交易金额/订单金额/消费金额）优先；**1a）「合计/总计/应付」行**（`isDiscountTotalLine` 排除「优惠合计」等折扣汇总行，`lastTotalAmount` 取行内最后一个非折扣金额、支持跨行；排在强标签之后、收银台之前 → 「合计 已优惠 *29.8 ¥33.36」取 33.36、「合计 已优惠 *29.8」换行 `¥33.36` 也取到 33.36）；弱标签（合计/总计）只在非优惠/余额行取；收银台的「使用密码 / 立即支付 / 确认付款 / 确认支付」后金额（`CASHIER_AMOUNT`）优先于商品价；优惠/抵扣类行（优惠合计/立减/可抵/淘金币/抽奖…）跳过；退化为「带 ¥ 的金额」「纯数字金额」，过滤订单号/时间/卡号等误命中；
   - 成功词：`isPaymentSuccess`（支付成功/付款成功/支付完成/付款完成/已支付/已付款）、`isAlipaySuccess`（支付宝/高德，强成功词，单「交易成功」不算）、`isOrderPlacedSuccess`（下单成功/订单已提交 等，供购物 App 用）；匹配前先 `stripPromo` 剥掉收银台促销语（「支付成功得绿色能量」等）；收银台页面（`isPayCashierPage`：mspcontainer/alipay/wechat/cashier/wxpay/fingerprint 等 activity 类名，或「使用密码/立即支付/确认付款/确认支付/请输入支付密码/请验证指纹」文本）不触发；**v2.4.2 起 `isPayCashierPage` 先 `stripPromo`，再对含 支付成功/付款成功/支付完成/付款完成/下单成功/订单已提交/订单提交成功/商家已接单/订单详情/查看订单/订单通知/备餐中/待收货/去评价/已支付/已付款 的页面直接返回 false（付完款后的支付成功/订单详情/订单通知弹窗不再被当收银台）**；**v2.6.1 起 `runOcr` 在 `normalizeOcr` 后先 `PaymentScreenParser.isOwnAppText(norm)`（含「已自动记好一笔 / 已自动记账 / 从支付文本识别 / 删除这笔 / 自动记账诊断 / 查看日志」→ 记日志「OCR 跳过(自己界面)」并 return：截到汐账自己的确认卡/设置页不会再记一笔，12-24 13:56 曾把确认卡上的「/ 来源」记成 14 元）**；
   - 收入词：`isIncomeSuccess`——`INCOME_WORDS`（你已收款/已收款/收款到账/收款成功/已收钱/存入零钱/退款成功/已退款…）或「账单详情上下文 + `BILL_INCOME_WORDS`（转账收款/收款到余额宝/收钱码收款/二维码收款/红包到账…）」；同时要求有金额，并排除「对方已收/收款方已收/待确认收款」等反向文案；
   - 退款 / 收款 / 支付做互斥判断，避免把「对方已收款」当收入。
5. **去重与上报**：`firePayload` 在服务内做跨 App 20 秒同金额去重；结果写入 `SharedPreferences("xizhang_access")` 的 `pending`；淘宝闪购收银台金额另存 `pending_shop_amount` / `pending_shop_at`、收银台整页文本 `pending_shop_text`（服务重启不丢）；**支付页（微信支付等）实付金额另存 `pending_pay_amount` / `pending_pay_at`（`rememberPendingPayAmount` / `freshPendingPayAmount` / `clearPendingPayAmount`，TTL 2 分钟）**；「下单成功」页触发时：先取 `pending_pay`（微信实付，`usedPay`），没有再取 `pending_shop`（收银台合计），`shopCtx = pendingShopText`，`firePayload(pkg, amount, norm, "ocr", now, ctx)` 把 `ctx` 写进 payload（≤1500 字符），随后 `clearPendingShopAmount()` 清掉挂起；**v2.4.2 起 `lastAnyPkg` 记录上次 fire 的 App，同额去重遇到「上次是支付 App、这次是商家 App（`isMerchantAppPkg`：淘宝闪购/高德）」放行（`merchantAfterPay`）；`OCRTEXT` 日志 300→800 字**。网页端 `pullAccessPayment()`（定时 + 事件触发）调用 Bridge `consumeAccessibility()` 取走，`handleAccessPayload()` 解析后：
   - 用 `fullText = rawText + '\n' + ctx` 做「分类 / 闪购判断 / 店名正则」的推理；**金额仍 `payload.amount`（收银台实付）优先**；**商户只从 `parsedRaw.merchant`（rawText）取**（**v2.6.1 起 junk 兜底再加 `返回商家|回首页|去首页|首页|关闭|查看详情|已自动记账|已自动记好一笔|^\/\s*来源|^分类$|^付款账户|^备注# 汐账 · 技术架构与自动记账原理

本文写给想读源码 / 改规则 / 适配新 App 的人。界面与数据结构都是普通前端代码，难点在「自动记账」这一块。

## 1. 总览

```
┌──────────────────────────── 一台 Android 手机 ────────────────────────────┐
│                                                                            │
│  ┌──────────────┐   无障碍事件 / 截屏    ┌──────────────────────────────┐  │
│  │ 支付宝/微信/… │ ───────────────────▶ │ LedgerAccessibilityService   │  │
│  └──────────────┘                        │  · 事件闸门（只认支付相关页）  │  │
│                                          │  · 读屏文本扫描 / 调度截屏 OCR │  │
│                                          │  · PaymentScreenParser 判定    │  │
│                                          │  · 跨 App 去重 → 写待处理队列  │  │
│                                          └──────────────┬───────────────┘  │
│                                                         │ SharedPreferences │
│  ┌──────────────────────────────┐                        ▼                   │
│  │ MainActivity (WebView 壳)     │◀── JS Bridge `XiZhang` ── consumeAccess…  │
│  │  · 内嵌 web/ 网页界面          │                                           │
│  │  · 导出/导入/分享/通知/设置桥   │                                           │
│  └──────────────────────────────┘                                           │
│         │ file:///android_asset/web/index.html                              │
│         ▼                                                                   │
│  web/app.js + parser.js + style.css + index.html（数据存 localStorage）      │
└────────────────────────────────────────────────────────────────────────────┘
```

一句话：**原生无障碍服务负责「看到」支付结果；网页界面负责「记下来」**。两者通过一个很小的 JS Bridge 传递一段「待记账文本 + 金额 + 时间」。

## 2. 文件结构

```
xizhang-github/
├── web/                        网页版界面（也是 APK 里的 assets/web）
│   ├── index.html              页面骨架：账单 / 日历 / 报告 / 资产 + 弹层
│   ├── app.js                  状态、渲染、记账/账户/预算逻辑、自动记账桥接
│   ├── parser.js               文本解析：金额、商户、分类、日期时间、通知
│   ├── style.css               全部样式（含银行卡面、清水池日历、图表）
│   ├── icon.png / icons/*.png  界面图标
│   └── index.html              网页版可单独在桌面浏览器打开（手动记账）
├── android/
│   ├── AndroidManifest.xml     包名 com.xizhang.ledger，versionCode/versionName
│   ├── src/com/xizhang/ledger/
│   │   ├── MainActivity.java           WebView + Bridge（JS ↔ 原生）
│   │   ├── LedgerAccessibilityService.java  无障碍服务：事件闸门、读屏、OCR 调度、去重
│   │   ├── PaymentScreenParser.java   界面文本 → 是否支付/收款成功、金额、App 判定
│   │   ├── PaymentOcr.java            本机离线 OCR（Tesseract，截屏 → 文字）
│   │   ├── LedgerNotificationService.java  通知监听（备用记账来源）
│   │   └── LedgerGuardService.java    前台保活服务
│   ├── src/com/google/android/accessibility/selecttospeak/SelectToSpeakService.java
│   │                            无障碍服务的「壳」（沿用系统里已存在且 MIUI 信任的组件名）
│   ├── res/                    资源：图标、无障碍配置、字符串
│   ├── assets/tessdata/        离线 OCR 语言模型（chi_sim）
│   ├── libs/                   Tesseract4Android jar + arm64-v8a 的 .so
│   ├── tools/append_dex.py, append_libs.py  构建时把 dex / .so 追加进 APK
│   └── build.ps1               构建脚本（aapt2 → javac → d8 → 追加 → 对齐 → 签名）
├── release/                    预构建 APK（作者密钥签名）
├── screenshots/                演示截图
├── icon_512.png                应用图标源图（512×512）
├── LICENSE / THIRD_PARTY_NOTICES.md / docs/ARCHITECTURE.md
```

## 3. 自动记账流程

1. **事件来源**：无障碍服务开启后收到 `TYPE_WINDOW_STATE_CHANGED`（切到新页面）与 `TYPE_WINDOW_CONTENT_CHANGED`（页面内容变了）。服务里只对这些包名感兴趣（`res/xml/accessibility_service_config.xml` 的 `packageNames`）：
   微信 `com.tencent.mm`、支付宝 `com.eg.android.AlipayGphone`、云闪付 `com.unionpay`、饿了么 `me.ele`、淘宝 `com.taobao.taobao`、拼多多 `com.xunmeng.pinduoduo`、京东 `com.jingdong.app.mall`、高德 `com.autonavi.minimap`。
2. **闸门**（`LedgerAccessibilityService`）：不是所有页面都读。
   - 支付宝/云闪付/高德：只「收银台 / 支付结果 / 账单详情」这类页（activity 名/阶段词判断），高德另加「从支付 App 返回窗口」与 OCR 兜底；
   - 微信：只在支付/收款相关页面（`.remittance.`、`.wallet.` 等）时截屏 OCR；微信 8.0.81+ 起读屏节点被清空，所以微信以 OCR 为主；**v2.4.1 起：微信/淘宝等在支付页上弹出的「隐藏窗」（activity 类名不是 Activity，如 `android.widget.FrameLayout`）也会触发 OCR**——微信支付页会停留一会儿，`runOcr` 用 `isPayCashierPage(norm, cls)` 认出支付页、取到实付金额（如 36.26）后存 `pending_pay_amount` / `pending_pay_at`（TTL 2 分钟，日志「支付页暂存实付 …」）；
   - 淘宝/淘宝闪购/拼多多/京东：只有「支付完成后 25 秒内回到购物 App」或购物 App 自己的收银台/结果页 activity 才截屏 OCR，**历史订单不补记**；淘宝闪购的收银台不算成功，但会把收银台上 OCR 到的应付金额挂起（`pending_shop_amount`，TTL 2 分钟），**同时把收银台/确认订单整页文本存 `pending_shop_text`（≤1500 字符）**，等「下单成功」结果页出现时用这个金额入账（**若其间微信支付页存过 `pending_pay` 实付金额，则优先用 `pending_pay`**）、并把整页文本作为 `payload.ctx` 一起传给网页端（「下单成功」页只有「3元3件 / 下单成功 / 送你1元购机会 / 领取使用」这类促销文案，没有店名/商品名，商户/分类要用前面收银台那页的「骑手 / 闪购 / 备注 可向商家/骑手提出菜品与配送需求」来推）；**v2.4.2 起店名（`extractShopName`：「阿花煎饺店 闪购专送」）在任意淘宝 OCR 页面看到就记 `pending_shop_name`（`pending_shop_name_at`，TTL 2 分钟，日志「暂存店名 …」），「下单成功」入账时追加到 `ctx` 末尾**；
   - 饿了么：收银台/结果页读屏。
3. **取文本**：优先读无障碍节点树里所有可见文本（`readActiveScreen`）；读不到 / 需要兜底时，用 `AccessibilityService.takeScreenshot` 截屏 → `PaymentOcr`（Tesseract 离线 OCR）→ 文本。
4. **判定**（`PaymentScreenParser`）：
   - `extractAmount(raw)`：强标签（实付/付款金额/支付金额/交易金额/订单金额/消费金额）优先；**1a）「合计/总计/应付」行**（`isDiscountTotalLine` 排除「优惠合计」等折扣汇总行，`lastTotalAmount` 取行内最后一个非折扣金额、支持跨行；排在强标签之后、收银台之前 → 「合计 已优惠 *29.8 ¥33.36」取 33.36、「合计 已优惠 *29.8」换行 `¥33.36` 也取到 33.36）；弱标签（合计/总计）只在非优惠/余额行取；收银台的「使用密码 / 立即支付 / 确认付款 / 确认支付」后金额（`CASHIER_AMOUNT`）优先于商品价；优惠/抵扣类行（优惠合计/立减/可抵/淘金币/抽奖…）跳过；退化为「带 ¥ 的金额」「纯数字金额」，过滤订单号/时间/卡号等误命中；
   - 成功词：`isPaymentSuccess`（支付成功/付款成功/支付完成/付款完成/已支付/已付款）、`isAlipaySuccess`（支付宝/高德，强成功词，单「交易成功」不算）、`isOrderPlacedSuccess`（下单成功/订单已提交 等，供购物 App 用）；匹配前先 `stripPromo` 剥掉收银台促销语（「支付成功得绿色能量」等）；收银台页面（`isPayCashierPage`：mspcontainer/alipay/wechat/cashier/wxpay/fingerprint 等 activity 类名，或「使用密码/立即支付/确认付款/确认支付/请输入支付密码/请验证指纹」文本）不触发；**v2.4.2 起 `isPayCashierPage` 先 `stripPromo`，再对含 支付成功/付款成功/支付完成/付款完成/下单成功/订单已提交/订单提交成功/商家已接单/订单详情/查看订单/订单通知/备餐中/待收货/去评价/已支付/已付款 的页面直接返回 false（付完款后的支付成功/订单详情/订单通知弹窗不再被当收银台）**；**v2.6.1 起 `runOcr` 在 `normalizeOcr` 后先 `PaymentScreenParser.isOwnAppText(norm)`（含「已自动记好一笔 / 已自动记账 / 从支付文本识别 / 删除这笔 / 自动记账诊断 / 查看日志」→ 记日志「OCR 跳过(自己界面)」并 return：截到汐账自己的确认卡/设置页不会再记一笔，12-24 13:56 曾把确认卡上的「/ 来源」记成 14 元）**；
   - 收入词：`isIncomeSuccess`——`INCOME_WORDS`（你已收款/已收款/收款到账/收款成功/已收钱/存入零钱/退款成功/已退款…）或「账单详情上下文 + `BILL_INCOME_WORDS`（转账收款/收款到余额宝/收钱码收款/二维码收款/红包到账…）」；同时要求有金额，并排除「对方已收/收款方已收/待确认收款」等反向文案；
   - 退款 / 收款 / 支付做互斥判断，避免把「对方已收款」当收入。
5. **去重与上报**：`firePayload` 在服务内做跨 App 20 秒同金额去重；结果写入 `SharedPreferences("xizhang_access")` 的 `pending`；淘宝闪购收银台金额另存 `pending_shop_amount` / `pending_shop_at`、收银台整页文本 `pending_shop_text`（服务重启不丢）；**支付页（微信支付等）实付金额另存 `pending_pay_amount` / `pending_pay_at`（`rememberPendingPayAmount` / `freshPendingPayAmount` / `clearPendingPayAmount`，TTL 2 分钟）**；「下单成功」页触发时：先取 `pending_pay`（微信实付，`usedPay`），没有再取 `pending_shop`（收银台合计），`shopCtx = pendingShopText`，`firePayload(pkg, amount, norm, "ocr", now, ctx)` 把 `ctx` 写进 payload（≤1500 字符），随后 `clearPendingShopAmount()` 清掉挂起；**v2.4.2 起 `lastAnyPkg` 记录上次 fire 的 App，同额去重遇到「上次是支付 App、这次是商家 App（`isMerchantAppPkg`：淘宝闪购/高德）」放行（`merchantAfterPay`）；`OCRTEXT` 日志 300→800 字**。网页端 `pullAccessPayment()`（定时 + 事件触发）调用 Bridge `consumeAccessibility()` 取走，`handleAccessPayload()` 解析后：
   - 用 `fullText = rawText + '\n' + ctx` 做「分类 / 闪购判断 / 店名正则」的推理；**金额仍 `payload.amount`（收银台实付）优先**；**），命中噪声词才回退（`你的【店名】`→店名；淘宝+fullText 含 `闪购|外卖|急送|骑手|商家已接单`→「淘宝闪购」；高德→「高德打车」；否则 App名+付款）；**v2.4.2 起兜底再加店名正则（`([\u4e00-\u9fa5…]{2,12}(?:店|铺|馆|坊|轩|居|堂|记|屋|家))\s*(?:闪购专送|专送|闪购)`，如「阿花煎饺店 闪购专送」→ 阿花煎饺店），顺序：`你的【店名】` → 店名 → 淘宝闪购**；分类 = `inferCategory(type, 最终商户, fullText)`（最终商户「淘宝闪购」带「闪购」→ 餐饮）；**v2.6.0 子分类**：`subcat = P.inferSubcat(type, category, merchant, fullText)`（AI订阅/其他 → AI 品牌表：DeepSeek/ChatGPT/Claude/Gemini/Kimi/通义/豆包/文心/智谱/讯飞星火/Copilot/Midjourney/Cursor/Perplexity/Sora；餐饮 → 外卖（`外卖|骑手|闪购|专送|急送|美团|饿了么|点餐|商家已接单|送达`）、咖啡奶茶（品牌词）、早餐（`早餐|早点|豆浆|油条|肠粉|煎饼|手抓饼|粥`），否则空；其余大类不猜）；dup 升级时 `dupT.subcat = subcat`；新 tx 带 `subcat`；`rawText` 存回时不带 `ctx`；
   - 在同 `(app, 金额, 文本, 日期, 时间)` 已存在时跳过（重开同一张账单页不会重复记）；**v2.5.0 起重复记账合并（`dupT`，窗口 90→180 秒）**：同类型且（金额相同，或金额不同但相差 ≤ `max(6, 金额×0.2)` 且「已有是 XX付款 兜底、新的是具体商户」）时只留一笔——已有记录是通配兜底（`微信付款`/`支付宝付款`…）而新商户更具体（如「淘宝闪购」/店名）时把旧记录升级（merchant/category/note/rawText；**金额：支付 App 先记的保留实付 `payGeneric` 命中，如 36.26；否则用新值并同步账户余额**；保留原 accountId 如微信零钱），`return dupT` 让弹层显示升级后的记录；否则 `return null` 不新增；
   - 自动猜账户（`guessAccountId`：先看文本 → 微信支付页「支付方式 零钱」优先返回「微信零钱」（`/微信/ && /零钱|零钱通/`），再看 App 名猜 支付宝/微信/云闪付/银行卡…，猜不到=不关联）；
   - 弹「已自动记账」确认卡（`#sheetTxn`，标题「已自动记账」，可改金额/分类/账户/日期/时间/备注），点保存才真正入账并更新账户余额；
   - 弹层不点保存直接关掉 = 不记。
6. **通知 / 粘贴 / 分享（备用）**：`LedgerNotificationService` 监听的通知文本经 `parser.js` 的 `parseNotification` 解析；用户也可以把支付文本粘贴或从别的 App 分享文本/图片进汐账（`MainActivity` 的 `SEND` intent-filter），手动确认后记账。

## 4. 网页端（`web/`）

- **页面**：`#pageBill` 账单（本月支出/收入/结余、近 7 日柱状图、明细，支持按月切换与全部/支出/收入/转账筛选）；`#pageCal` 日历（清水池月历：周一起始，每日显示支出，收入日显示 `+x`；点某天看当天流水，水波纹动效）；`#pageReport` 报告（支出+环比、收入/结余/日均、月预算进度、分类环形图、商户 Top6、近 6 个月双柱）；`#pageAssets` 资产（净资产/总资产/总负债 + 账户卡面列表，24 个银行/渠道品牌自动配色与徽标，名字里带「招商银行」「工行」「支付宝」「微信」等会自动匹配，写「尾号 1234」显示尾号；编辑账户弹层内实时预览卡面）。**v2.5.0 磨砂玻璃**：`#pageAssets::before` 三层径向光斑（绿/蓝/橙），`.asset-hero` / `.asset-split-cell` 用 `backdrop-filter: blur()` 半透明毛玻璃 + 白边 + 内高光，`.hero-amount` 渐变数字，`.bankcard` 白边 + 内高光 + 大投影，`.asset-tip` 磨砂胶囊。
- **记账弹层** `#sheetTxn`：支出/收入/转账 分段、金额、商户/来源、分类图标九宫格、入账账户 chips、日期时间、备注、保存/删除；自动记账时标题为「已自动记账」。选「转账」时隐藏分类/商户，显示「转出账户（钱从这出）」「转入账户（钱进这里）」两组 chips，记成 `type:'transfer'`（`accountId` 转出、`toAccountId` 转入、`category:'转账'`、`merchant:'A → B'`）；不计月收入/月支出，日历/报告/商户排行排除转账。
- **账户余额联动**：`applyAccountDelta(accountId, delta)`——支出减、收入加；编辑账目先回滚旧值再应用新值；删除账目回滚；删除账户会清空关联账目的 `accountId`。转账：`applyAccountDelta(accountId, -amount)` + `applyAccountDelta(toAccountId, +amount)`（信用卡等负债账户余额为负，转入=还款）；编辑转账先回滚旧两账户再应用新；删除转账 A 加回、B 减去；删账户时 `accountId`/`toAccountId` 置空、转账行名回退「转账 · 出/入账户名 → 转入账户」。
- **存储键**（`localStorage`）：`xizhang.transactions.v1`、`xizhang.accounts.v1`、`xizhang.settings.v1`、`xizhang.notify.seen.v1`。设置含 `autoNotify`、`autoAccess`、`monthlyBudget`。每条交易：`{id,type,amount,category,subcat,merchant,date,time,note,accountId,toAccountId,source,rawText,hash,createdAt}`，其中 `subcat` 可选（字符串 ≤24 字，v2.6.0）。
- **解析规则**（`parser.js`）：`EXPENSE_CATS` / `INCOME_CATS` 分类正则（餐饮/交通/购物/日用/娱乐/医疗/住房/通讯/学习/AI订阅/人情/其他 等；**AI订阅（v2.5.0）**：`ChatGPT|OpenAI|GPT Plus/Pro/会员/订阅/额度/充值|Claude|Anthropic|Gemini|Copilot|DeepSeek|Kimi|Midjourney|Cursor|Perplexity|通义|千问|文心|智谱|讯飞星火|AI 订阅/会员/付费`，插在「娱乐」前避免「会员」被娱乐抢，不含通用「订阅/续费/豆包」；餐饮含 汤包/煎饺/水饺/包子/馄饨/粥/豆浆/早点/盖饭/炒饭/炸鸡/汉堡/披萨/拉面…）；`extractAmount` 打分制（label 135 / 货币符号 100± / `xx元` 92 / 纯数字，优惠/抵扣/余额行扣分；**「合计/总计/应付」行 140 分取行内最后一个非折扣金额（v2.4.1）**；收银台「使用密码 / 立即支付 / 确认付款」按实付标签计；「3元3件」「元购」「送N元」「可抵/抵扣」「淘金币」「下单领福利」「抽奖」「券后」等促销行 `isPromo` 再 −60，总分 `<0` 丢弃 → 促销页返回 null，不会把 0.5/3/2.5 当金额）；`extractMerchant` 噪声过滤（`isCardOrAccountLine` 账号/卡号/银行行、`isNoiseMerchantValue` 营销/订单/促销文案，跳过「送至/配送至/收货地址/备注/餐具」行、**「猜你喜欢」等推荐区块整段 break（v2.4.1）**、带价商品行（`¥/￥` 后跟数字）不当商户，识别 `你的【店名】` 订单通知；**v2.6.1 噪声词加 `返回商家|回首页|去首页|首页|关闭|查看详情|已自动记账|已自动记好一笔|从支付文本识别|删除这笔`，`JUNK_TEXT_RE`、`isNoiseMerchantValue`（含「/ 来源」标签行）和兜底 `noiseRe` 三处都加 → 淘宝支付成功页取「淘宝平台商户」（不再取「返回商家」）**）；`inferCategory`（先剥「天天红包 / 红包雨 / 淘金币 / 爆红包 / 红包再减 / 超级红包 / 可爆涨…」再匹配，避免下单成功页被判「人情」）；**`EXPENSE_SUBCATS` / `INCOME_SUBCATS`（每大类预设子分类：AI订阅 → DeepSeek/ChatGPT/Claude/Gemini/Kimi/通义/豆包/其他；餐饮 → 外卖/堂食/早餐/午餐/晚餐/夜宵/咖啡奶茶/零食水果；…）与 `inferSubcat(type, category, merchant, text)`（v2.6.0，规则同上）**；`parsePayment` 判 income/expense 与分类；`parseNotification`。
- **原生桥**（`window.XiZhang`，仅 App 内存在）：`hasAccessibilityAccess`、`isAccessibilityConnected`、`getAccessLog`、`clearAccessLog`、`openAppSettings`、`setAutoAccess`、`openAccessibilitySettings`、`consumeAccessibility`、`hasNotificationAccess`、`openNotificationAccess`、`pullNotifications`、`openAppDetails`、`exportFile`/`shareText` 等（见 `MainActivity.Bridge`）。
- **网页版单独运行**：桌面浏览器直接打开 `web/index.html` 可手动记账、看日历/报告/资产（没有自动记账与原生导出）。

## 5. 数据与隐私

- 不注册、不登录、无云同步；全部账目/账户/设置都在本机 WebView 的 `localStorage`，卸载即清。
- App 代码里没有任何网络请求（`web/` 与 `android/src/` 均无 fetch/HttpURLConnection 调用）；`AndroidManifest.xml` 里保留的 `INTERNET` 权限是 WebView 壳的历史配置，目前未被使用。
- 无障碍只读取上述包名 App 的界面文字用于识别支付结果；截屏只用于本机 OCR，不保存、不上传（`PaymentOcr` 识别后即回收 bitmap）。
- 导出备份走系统文件选择器 / 分享，由用户自己决定存到哪里。

## 6. 调试与排障

- 应用内：设置 → 自动记账 → 查看日志（`getAccessLog`），或 `adb logcat -s XiZhang`（服务诊断日志 tag 也是 `XiZhang`）：`W 包名 页面 支付页=?`（切页闸门）、`SCAN 包名 … 跳过(非支付页) …`（被闸门拦）、`OCRTEXT …` / `SCAN … 成功=… 金额=…`（识别结果）、`C×n 门控=…`（内容变化是否放行）。
- 自动记账漏记排查顺序：①无障碍是否连着（顶部「自动记账中」）→ ②日志里有没有该页面的 `W`/`SCAN 跳过` → ③`OCRTEXT` 里有没有金额与成功词 → ④成功词/activity 名是否要放行 → ⑤是否被去重吃掉。
- 常被系统清掉授权：MIUI/HyperOS 上对汐账 `am force-stop` / 强行停止会清掉无障碍授权，需用户手动重开（设置 → 更多设置 → 辅助功能 → 通用 → 已下载的应用 → 汐账）；小米还需「后台弹出界面」权限允许自动弹出的确认卡。
- 构建：`android/build.ps1`，见 README「从源码构建」。

## 7. 想加一个新 App 的自动记账？

1. `res/xml/accessibility_service_config.xml` 的 `packageNames` 加包名；
2. `PaymentScreenParser.isTargetPackage` 加包名；
3. `LedgerAccessibilityService` 里为它加「哪些 activity/阶段算支付成功页」的判断与 OCR 兜底（参照微信/淘宝分支），成功词按需加到 `PaymentScreenParser`；
4. `web/app.js` 的 `ACCESS_APP_NAMES` / `SHOP_OCR_PKGS` 加来源名与猜账户规则（`guessAccountId`：购物 App 猜支付宝、微信猜微信零钱、高德猜支付宝；`handleAccessPayload` 里做商户校验与回退命名：淘宝闪购→「淘宝闪购」、高德→「高德打车」）；
5. `web/parser.js` 的分类正则补商户关键词（一般「购物/餐饮/交通」已覆盖）；
6. 用日志确认：进 App 首页不误报 → 走一遍真实支付 → 到账/支付结果页能弹「已自动记账」。
