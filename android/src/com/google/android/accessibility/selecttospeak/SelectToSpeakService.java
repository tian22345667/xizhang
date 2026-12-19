package com.google.android.accessibility.selecttospeak;

/**
 * 汐账自动记账的无障碍服务入口。
 *
 * 类名与 Android 系统「随选朗读」(Select to Speak) 的服务类完全一致，
 * 包名仍是汐账自己的 com.xizhang.ledger。微信 8.0.81 起会隐藏第三方
 * 无障碍服务读到的页面节点，但对随选朗读这类服务放行；社区做法
 * （花有谱、小米自带 AI 识屏服务 com.xiaomi.aicr 等）都是沿用这个类名。
 * 真正的逻辑全部在 LedgerAccessibilityService 里。
 */
public class SelectToSpeakService extends com.xizhang.ledger.LedgerAccessibilityService {
}
