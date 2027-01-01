package com.xizhang.ledger;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.AccessibilityServiceInfo;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.hardware.HardwareBuffer;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;

import org.json.JSONObject;

import java.util.ArrayDeque;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Watches WeChat / Alipay / UnionPay payment-success screens. When a completed payment is
 * detected it drops a pending payload for the WebView UI and brings 汐账 to the front so the
 * transaction can be saved and shown immediately.
 *
 * Battery note: WeChat chat pages emit TYPE_WINDOW_CONTENT_CHANGED several times per second.
 * Reading the whole window tree on every one of those events is the main drain. So a content
 * event is only allowed to schedule a tree read when (a) the event text itself looks like a
 * payment cue, or (b) the current activity is a known payment/wallet/webview surface. A window
 * state change (opening any new page) still always schedules one read.
 */
public class LedgerAccessibilityService extends AccessibilityService {
    private static final long SETTLE_MS = 300L;
    private static final long SAME_PAGE_GUARD_MS = 300000L;
    private static final int MAX_NODES = 600;
    private static final int MAX_CHARS = 8000;

    /** Fast-path cues carried by a content-change event of a payment screen. */
    private static final String[] PAYMENT_CUES = {
        "支付成功", "付款成功", "支付完成", "付款完成", "交易成功", "转账成功",
        "已支付", "已付款", "已收钱", "收款到账", "收款成功", "对方已收",
        "实付", "支付金额", "付款金额", "交易金额", "交易单号", "收款方", "付款方式",
        "实付价", "立即支付", "确认付款", "¥", "￥"
    };

    /** WeChat / Alipay / UnionPay activities that can actually show a payment result. */
    private static final String[] WECHAT_PAY_ACTIVITY_HINTS = {
        ".wallet.", ".wallet_core.", ".remittance.", ".wxpay.", ".webview.ui.tools."
    };

    private final Handler handler = new Handler(Looper.getMainLooper());
    private Runnable pendingScan;
    private String pendingPkg = "";
    private String lastSignature = "";
    private long lastFiredAt = 0L;

    /** Latest activity class seen per window and per package (from WINDOW_STATE_CHANGED). */
    private final Map<Integer, String> windowClass = new HashMap<>();
    private final Map<String, String> packageClass = new HashMap<>();

    /** True while the system has this accessibility service bound (updated in onServiceConnected/onUnbind). */
    private static volatile boolean CONNECTED = false;
    private static final ArrayDeque<String> LOG = new ArrayDeque<>();
    private static final int LOG_MAX = 120;
    private static final long CONTENT_LOG_WINDOW_MS = 2000L;
    /** Keeps the last few hundred trace lines on disk so a process restart doesn't lose the evidence. */
    private static Context appCtx;
    private static final String LOG_FILE = "a11y.log";
    private static final int LOG_FILE_MAX_LINES = 300;

    private boolean lastScanSuccess = false;
    private String lastReadDebug = "";
    /** Cross-app dedupe: Alipay's transient result page and 淘宝闪购's OCR page describe one payment. */
    private static final long CROSS_APP_DEDUPE_MS = 20000L;
    private String lastAnyAmount = "";
    private long lastAnyFireAt = 0L;
    private String lastAnyPkg = "";

    // ---- OCR fallback (WeChat 8.0.81+ hides its view tree from third-party accessibility) ----
    private static final long OCR_MIN_INTERVAL_MS = 500L;
    private static final long OCR_CONTENT_INTERVAL_MS = 1000L;
    private static final long OCR_TEXT_GUARD_MS = 120000L;
    private static final long OCR_AMOUNT_GUARD_MS = 10000L;
    private static final int OCR_MAX_WIDTH = 720;
    /** WeChat pages that can carry a payment result (besides the generic UIPageFragmentActivity). */
    private static final String[] WECHAT_OCR_ACTIVITY_HINTS = {
        ".wallet.", ".wallet_core.", ".remittance.", ".wxpay.", ".webview.ui.tools.", ".lucky"
    };
    /** 淘宝闪购 (me.ele) H5 containers that may show a payment result page. */
    private static final String[] MEELE_OCR_ACTIVITY_HINTS = {
        "EleTMSActivity", "AppUCWebActivity", "WeexTransparentActivity", "Order"
    };
    private static final String MEELE_PKG = "me.ele";
    /**
     * Shopping apps whose payment result page lives in the app itself (H5 / custom views whose
     * accessibility tree has no text): 淘宝闪购、淘宝、拼多多、京东. After a payment app (or the
     * app's own cashier) was in front, the returned page is screenshotted and OCR'd.
     */
    private static final String[] SHOP_OCR_PKGS = {
        "me.ele", "com.taobao.taobao", "com.xunmeng.pinduoduo", "com.jingdong.app.mall"
    };
    /** In-app cashier / payment-phase activity hints of the shopping apps. */
    private static final String[] SHOP_PAY_PHASE_HINTS = {
        "pay", "cashier", "cashdesk", "alipay", "msp", "wallet", "unionpay",
        "verifyidentity", "fingerprint", "cmbchina", "pluto"
    };
    /** After returning from Alipay/UnionPay/WeChat or the in-app cashier, OCR the shop page this long. */
    private static final long SHOP_OCR_WINDOW_MS = 25000L;
    /**
     * 高德打车 (amap): ride fees auto-settle through 支付宝一键付款. The result page may be a native
     * page (tree readable -> text scan) or an embedded Alipay / H5 page (empty tree -> OCR), and its
     * activity is usually the app shell SplashActivity, so gating leans on payment cues.
     */
    private static final String AMAP_PKG = "com.autonavi.minimap";
    /** 高德 page-class hints for "a ride payment is in progress / the result is showing". */
    private static final String[] AMAP_PAY_PHASE_HINTS = {
        "alipay", "msp", "cashier", "pay", "trade", "order", "ride", "taxi", "trip", "wallet"
    };
    private long lastPayAppAt = 0L;
    private long shopOcrUntil = 0L;
    /**
     * 收银台页面上拿到的应付金额。淘宝闪购「下单成功」页不带实付金额（只有淘金币「可抵 x 元」），
     * 所以先在收银台（使用密码/验证指纹/msp 收银台）把金额记下来，等真的「下单成功」再入账。
     * 存进 SharedPreferences：小米下无障碍服务会被重建（2026-12-20 15:10:20 服务断开→已连接）。
     */
    private static final long PENDING_SHOP_TTL_MS = 120000L;
    private static final String SP_PENDING_AMOUNT = "pending_shop_amount";
    private static final String SP_PENDING_AT = "pending_shop_at";
    private static final String SP_PENDING_TEXT = "pending_shop_text";
    private String pendingShopAmount = "";
    private long pendingShopAt = 0L;
    /** 收银台/确认订单页的整页文字：下单成功页没有商品/店铺信息，用它在 web 侧补分类/商户。 */
    private String pendingShopText = "";

    private void rememberPendingShopAmount(String amount, String text) {
        pendingShopAmount = amount;
        pendingShopText = text == null ? "" : (text.length() > 1500 ? text.substring(0, 1500) : text);
        pendingShopAt = System.currentTimeMillis();
        try {
            getSharedPreferences("xizhang_access", Context.MODE_PRIVATE).edit()
                    .putString(SP_PENDING_AMOUNT, amount).putString(SP_PENDING_TEXT, pendingShopText)
                    .putLong(SP_PENDING_AT, pendingShopAt).commit();
        } catch (Throwable ignored) {
        }
        log("收银台暂存金额 " + amount);
    }

    private String freshPendingShopAmount() {
        long now = System.currentTimeMillis();
        try {
            SharedPreferences sp = getSharedPreferences("xizhang_access", Context.MODE_PRIVATE);
            String a = sp.getString(SP_PENDING_AMOUNT, "");
            long at = sp.getLong(SP_PENDING_AT, 0L);
            if (!a.isEmpty() && now - at <= PENDING_SHOP_TTL_MS) {
                pendingShopAmount = a;
                pendingShopAt = at;
                pendingShopText = sp.getString(SP_PENDING_TEXT, "");
                return a;
            }
        } catch (Throwable ignored) {
        }
        return "";
    }

    private void clearPendingShopAmount() {
        pendingShopAmount = "";
        pendingShopAt = 0L;
        pendingShopText = "";
        try {
            getSharedPreferences("xizhang_access", Context.MODE_PRIVATE).edit()
                    .remove(SP_PENDING_AMOUNT).remove(SP_PENDING_AT).remove(SP_PENDING_TEXT).commit();
        } catch (Throwable ignored) {
        }
    }

    /**
     * 支付 App（微信/支付宝/云闪付/银行）自己收银台上的「实付金额」：淘宝闪购里选微信支付时，
     * 淘宝收银台写的是优惠后的合计，而微信支付页显示真正要付的钱（2026-12-22：淘宝合计 ¥33.36，
     * 微信支付页 ¥36.26 = 合计 + 2.90 买的红包）。在支付 App 的收银台页 OCR 时先记下来，
     * 回到购物 App「下单成功」时优先用它入账；没抓到就用购物 App 收银台的合计兜底。
     */
    private static final String SP_PENDING_PAY = "pending_pay_amount";
    private static final String SP_PENDING_PAY_AT = "pending_pay_at";
    private String pendingPayAmount = "";
    private long pendingPayAt = 0L;

    private void rememberPendingPayAmount(String amount) {
        pendingPayAmount = amount;
        pendingPayAt = System.currentTimeMillis();
        try {
            getSharedPreferences("xizhang_access", Context.MODE_PRIVATE).edit()
                    .putString(SP_PENDING_PAY, amount).putLong(SP_PENDING_PAY_AT, pendingPayAt).commit();
        } catch (Throwable ignored) {
        }
        log("支付页暂存实付 " + amount);
    }

    private String freshPendingPayAmount() {
        long now = System.currentTimeMillis();
        try {
            SharedPreferences sp = getSharedPreferences("xizhang_access", Context.MODE_PRIVATE);
            String a = sp.getString(SP_PENDING_PAY, "");
            long at = sp.getLong(SP_PENDING_PAY_AT, 0L);
            if (!a.isEmpty() && now - at <= PENDING_SHOP_TTL_MS) {
                pendingPayAmount = a;
                pendingPayAt = at;
                return a;
            }
        } catch (Throwable ignored) {
        }
        return "";
    }

    private void clearPendingPayAmount() {
        pendingPayAmount = "";
        pendingPayAt = 0L;
        try {
            getSharedPreferences("xizhang_access", Context.MODE_PRIVATE).edit()
                    .remove(SP_PENDING_PAY).remove(SP_PENDING_PAY_AT).commit();
        } catch (Throwable ignored) {
        }
    }

    /**
     * 抖音商城（com.ss.android.ugc.aweme）：收银台是商品详情页里的半屏（Activity 仍是
     * ProductDetailV2Activity，文字可读），点「立即支付」后经过 CJPay/DyPay 的加载页，最终落在
     * AnnieXHostActivity 的 H5 成功页（无障碍树没有文字，只能 OCR）。成功页只写「支付成功」，
     * 不显示实付金额，旁边还混着推荐商品的价格——所以金额只认收银台暂存的应付金额。
     */
    private static final String DOUYIN_PKG = "com.ss.android.ugc.aweme";
    private static final long PENDING_DOUYIN_TTL_MS = 10 * 60 * 1000L;
    private static final String SP_PENDING_DOUYIN_AMOUNT = "pending_douyin_amount";
    private static final String SP_PENDING_DOUYIN_AT = "pending_douyin_at";
    private static final String SP_PENDING_DOUYIN_TEXT = "pending_douyin_text";
    private String pendingDouyinAmount = "";
    private long pendingDouyinAt = 0L;
    private String pendingDouyinText = "";

    private void rememberPendingDouyinAmount(String amount, String text) {
        pendingDouyinAmount = amount;
        pendingDouyinText = text == null ? "" : (text.length() > 1500 ? text.substring(0, 1500) : text);
        pendingDouyinAt = System.currentTimeMillis();
        try {
            getSharedPreferences("xizhang_access", Context.MODE_PRIVATE).edit()
                    .putString(SP_PENDING_DOUYIN_AMOUNT, amount)
                    .putString(SP_PENDING_DOUYIN_TEXT, pendingDouyinText)
                    .putLong(SP_PENDING_DOUYIN_AT, pendingDouyinAt).commit();
        } catch (Throwable ignored) {
        }
        log("抖音收银台暂存金额 " + amount);
    }

    private String freshPendingDouyinAmount() {
        long now = System.currentTimeMillis();
        try {
            SharedPreferences sp = getSharedPreferences("xizhang_access", Context.MODE_PRIVATE);
            String a = sp.getString(SP_PENDING_DOUYIN_AMOUNT, "");
            long at = sp.getLong(SP_PENDING_DOUYIN_AT, 0L);
            if (!a.isEmpty() && now - at <= PENDING_DOUYIN_TTL_MS) {
                pendingDouyinAmount = a;
                pendingDouyinAt = at;
                pendingDouyinText = sp.getString(SP_PENDING_DOUYIN_TEXT, "");
                return a;
            }
        } catch (Throwable ignored) {
        }
        return "";
    }

    private void clearPendingDouyinAmount() {
        pendingDouyinAmount = "";
        pendingDouyinAt = 0L;
        pendingDouyinText = "";
        try {
            getSharedPreferences("xizhang_access", Context.MODE_PRIVATE).edit()
                    .remove(SP_PENDING_DOUYIN_AMOUNT).remove(SP_PENDING_DOUYIN_AT)
                    .remove(SP_PENDING_DOUYIN_TEXT).commit();
        } catch (Throwable ignored) {
        }
    }

    private static boolean sameMoney(String a, String b) {
        if (a == null || b == null || a.isEmpty() || b.isEmpty()) return false;
        try {
            double x = Double.parseDouble(a.replace(",", ""));
            double y = Double.parseDouble(b.replace(",", ""));
            return Math.abs(x - y) < 0.005;
        } catch (Exception e) {
            return false;
        }
    }

    /**
     * 外卖/闪购店名（「阿花煎饺店 闪购专送」）：只在付完款后的订单详情/通知页出现，
     * 收银台与「下单成功」页都没有。看到就暂存，下单成功入账时随 ctx 带给网页端当商户。
     */
    private static final String SP_PENDING_NAME = "pending_shop_name";
    private static final String SP_PENDING_NAME_AT = "pending_shop_name_at";
    private String pendingShopName = "";
    private long pendingShopNameAt = 0L;

    private void rememberPendingShopName(String name) {
        if (name == null || name.isEmpty()) return;
        pendingShopName = name;
        pendingShopNameAt = System.currentTimeMillis();
        try {
            getSharedPreferences("xizhang_access", Context.MODE_PRIVATE).edit()
                    .putString(SP_PENDING_NAME, name).putLong(SP_PENDING_NAME_AT, pendingShopNameAt).commit();
        } catch (Throwable ignored) {
        }
        log("暂存店名 " + name);
    }

    private String freshPendingShopName() {
        long now = System.currentTimeMillis();
        try {
            SharedPreferences sp = getSharedPreferences("xizhang_access", Context.MODE_PRIVATE);
            String n = sp.getString(SP_PENDING_NAME, "");
            long at = sp.getLong(SP_PENDING_NAME_AT, 0L);
            if (!n.isEmpty() && now - at <= PENDING_SHOP_TTL_MS) {
                pendingShopName = n;
                pendingShopNameAt = at;
                return n;
            }
        } catch (Throwable ignored) {
        }
        pendingShopName = "";
        return "";
    }

    private void clearPendingShopName() {
        pendingShopName = "";
        pendingShopNameAt = 0L;
        try {
            getSharedPreferences("xizhang_access", Context.MODE_PRIVATE).edit()
                    .remove(SP_PENDING_NAME).remove(SP_PENDING_NAME_AT).commit();
        } catch (Throwable ignored) {
        }
    }
    private final ExecutorService ocrExec = Executors.newSingleThreadExecutor();
    private boolean ocrBusy = false;
    private long ocrLastStartAt = 0L;
    private long ocrLastContentAt = 0L;
    private int ocrGen = 0;
    private int ocrDoneGen = -1;
    private int ocrVerifyGen = -1;
    private String ocrLastSig = "";
    private String ocrLastPkg = "";
    private String ocrLastAmount = "";
    private long ocrLastFiredAt = 0L;

    private long contentBucketAt = 0L;
    private int contentBucketCount = 0;
    private String contentBucketSample = "";
    private boolean contentBucketGate = false;

    /** Diagnostic: is the accessibility service actually bound right now? */
    public static boolean isServiceConnected() {
        return CONNECTED;
    }

    /** Diagnostic: recent accessibility trace lines, newest last. */
    public static String getLogText() {
        synchronized (LOG) {
            if (!LOG.isEmpty()) {
                StringBuilder sb = new StringBuilder();
                for (String s : LOG) sb.append(s).append('\n');
                return sb.toString();
            }
        }
        return readLogFile();
    }

    public static void clearLog() {
        synchronized (LOG) {
            LOG.clear();
        }
        try {
            if (appCtx != null) {
                java.io.File f = new java.io.File(appCtx.getFilesDir(), LOG_FILE);
                if (f.exists()) f.delete();
            }
        } catch (Exception ignored) {
        }
    }

    private static String readLogFile() {
        try {
            if (appCtx == null) return "";
            java.io.File f = new java.io.File(appCtx.getFilesDir(), LOG_FILE);
            if (!f.exists() || f.length() <= 0) return "";
            byte[] buf = new byte[(int) Math.min(f.length(), 200_000L)];
            java.io.FileInputStream in = new java.io.FileInputStream(f);
            try {
                int off = 0;
                while (off < buf.length) {
                    int n = in.read(buf, off, buf.length - off);
                    if (n < 0) break;
                    off += n;
                }
            } finally {
                try {
                    in.close();
                } catch (Exception ignored) {
                }
            }
            return new String(buf, "UTF-8");
        } catch (Exception e) {
            return "";
        }
    }

    private static void appendLogFile(String full) {
        try {
            if (appCtx == null) return;
            java.io.File f = new java.io.File(appCtx.getFilesDir(), LOG_FILE);
            if (f.exists() && f.length() > 80_000L) {
                // trim the file to the newest lines
                byte[] old = new byte[(int) f.length()];
                java.io.FileInputStream in = new java.io.FileInputStream(f);
                try {
                    int off = 0;
                    while (off < old.length) {
                        int n = in.read(old, off, old.length - off);
                        if (n < 0) break;
                        off += n;
                    }
                } finally {
                    try {
                        in.close();
                    } catch (Exception ignored) {
                    }
                }
                String[] lines = new String(old, "UTF-8").split("\n");
                int from = Math.max(0, lines.length - LOG_FILE_MAX_LINES);
                StringBuilder sb = new StringBuilder();
                for (int i = from; i < lines.length; i++) {
                    if (lines[i].trim().isEmpty()) continue;
                    sb.append(lines[i]).append('\n');
                }
                java.io.FileOutputStream out = new java.io.FileOutputStream(f, false);
                try {
                    out.write(sb.toString().getBytes("UTF-8"));
                } finally {
                    try {
                        out.close();
                    } catch (Exception ignored) {
                    }
                }
            }
            java.io.FileOutputStream out = new java.io.FileOutputStream(f, true);
            try {
                out.write((full + "\n").getBytes("UTF-8"));
            } finally {
                try {
                    out.close();
                } catch (Exception ignored) {
                }
            }
        } catch (Exception ignored) {
        }
    }

    private static String clock() {
        long t = (System.currentTimeMillis() + 8 * 3600_000L) % 86_400_000L;
        int h = (int) (t / 3_600_000L);
        int m = (int) ((t / 60_000L) % 60L);
        int s = (int) ((t / 1000L) % 60L);
        return String.format(Locale.US, "%02d:%02d:%02d", h, m, s);
    }

    private static void log(String line) {
        String full = clock() + " " + line;
        synchronized (LOG) {
            LOG.addLast(full);
            while (LOG.size() > LOG_MAX) LOG.removeFirst();
            appendLogFile(full);
        }
        try {
            Log.i("XiZhang", full);
        } catch (Exception ignored) {
        }
    }

    private static String cut(String s, int max) {
        if (s == null) return "";
        s = s.replace('\n', ' ').replace('\r', ' ').replaceAll("\\s+", " ").trim();
        return s.length() > max ? s.substring(0, max) + "…" : s;
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        if (event == null) return;
        CharSequence p = event.getPackageName();
        String pkg = p == null ? "" : p.toString();
        if (!PaymentScreenParser.isTargetPackage(pkg)) return;
        int type = event.getEventType();

        if (type == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) {
            String cls = className(event);
            if (!cls.isEmpty()) {
                windowClass.put(event.getWindowId(), cls);
                // WINDOW_STATE_CHANGED also fires for plain views (android.widget.FrameLayout,
                // android.view.View) on some roms; those must not replace the package's activity,
                // or the payment-page gate in scanNow would reject real payment pages.
                if (isActivityClass(cls) && (!DOUYIN_PKG.equals(pkg) || isDouyinRealActivityClass(cls))) {
                    packageClass.put(pkg, cls);
                }
            }
            long wNow = SystemClock.uptimeMillis();
            if ("com.eg.android.AlipayGphone".equals(pkg) || "com.unionpay".equals(pkg)) {
                // Only a real payment/cashier page starts the post-payment window; Alipay's home
                // feed must not open it for a shopping app the user visits 20s later.
                if (isPaymentActivity(pkg, cls)) lastPayAppAt = wNow;
            } else if ("com.tencent.mm".equals(pkg)) {
                if (shouldOcrOnState(pkg, cls)) lastPayAppAt = wNow;
            }
            if (DOUYIN_PKG.equals(pkg)) {
                // 抖音商城：收银台（可读树）→ CJPay/DyPay 支付中 → AnnieXHostActivity 的 H5 成功页/订单页（空树，需 OCR）。
                // 半屏收银台/弹层会以 PlatformPanelStyleDialog 等对话框窗口出现，W 事件里的 cls
                // 不是 Activity；用 activityFor 回退到最近的真实 Activity（商品详情/SplashActivity）。
                String act = activityFor(pkg, event.getWindowId());
                boolean overlay = isDouyinOverlayClass(cls) || isDouyinOverlayClass(act);
                boolean payPhase = isDouyinPayPhase(act);
                boolean checkout = isDouyinCheckoutActivity(act) || overlay;
                if (payPhase) lastPayAppAt = wNow;
                boolean returning = lastPayAppAt > 0 && wNow - lastPayAppAt < SHOP_OCR_WINDOW_MS;
                boolean doOcr = isDouyinOcrActivity(act) && (returning || payPhase);
                log("W " + pkg + " " + cls + " act=" + act + " win=" + event.getWindowId()
                        + " 支付阶段=" + payPhase + " 收银台=" + checkout
                        + " 返回窗=" + returning + " OCR=" + doOcr);
                if (doOcr) {
                    shopOcrUntil = wNow + 9000L;
                    scheduleOcr(pkg, cls);
                } else {
                    ocrGen++;
                }
                if (checkout || payPhase || doOcr) {
                    scheduleScan(pkg);
                    scheduleFollowUps(pkg);
                }
                return;
            }
            if (AMAP_PKG.equals(pkg)) {
                // 高德打车: pages render inside the app shell (SplashActivity) and the tree is
                // readable, so tree scans are the primary path; OCR is the fallback for an
                // embedded Alipay / H5 result page or a return from the Alipay app.
                boolean payPhase = isAmapPayPhase(cls);
                if (payPhase) lastPayAppAt = wNow;
                boolean returning = lastPayAppAt > 0 && wNow - lastPayAppAt < SHOP_OCR_WINDOW_MS;
                boolean doOcr = isAmapOcrActivity(cls) && (returning || payPhase);
                log("W " + pkg + " " + cls + " win=" + event.getWindowId()
                        + " 支付阶段=" + payPhase + " 返回窗=" + returning + " OCR=" + doOcr);
                scheduleScan(pkg);
                scheduleFollowUps(pkg);
                if (doOcr) {
                    shopOcrUntil = wNow + 9000L;
                    scheduleOcr(pkg, cls);
                } else {
                    ocrGen++;
                }
                return;
            }
            if (isShopPackage(pkg)) {
                // 淘宝闪购 / 淘宝 / 拼多多 / 京东 render payment pages in H5 or custom views (the
                // view tree has no text), so OCR the screenshot after a payment: either returning
                // from a payment app, or leaving the app's own cashier page.
                boolean payPhase = isShopPayPhase(pkg, cls);
                if (payPhase) lastPayAppAt = wNow;
                boolean returning = lastPayAppAt > 0 && wNow - lastPayAppAt < SHOP_OCR_WINDOW_MS;
                boolean doOcr = isShopOcrActivity(pkg, cls) && (returning || payPhase);
                log("W " + pkg + " " + cls + " win=" + event.getWindowId()
                        + " 支付阶段=" + payPhase + " 返回窗=" + returning + " OCR=" + doOcr);
                if (doOcr) {
                    shopOcrUntil = wNow + 9000L;
                    scheduleOcr(pkg, cls);
                } else {
                    ocrGen++;
                }
                return;
            }
            log("W " + pkg + " " + cls + " win=" + event.getWindowId()
                    + " 支付页=" + isPaymentActivity(pkg, cls));
            scheduleScan(pkg);
            scheduleFollowUps(pkg);
            // WeChat hides its payment page from accessibility; fall back to a screenshot + local OCR.
            if (shouldOcrOnState(pkg, cls)) {
                scheduleOcr(pkg, cls);
            } else if (cls.contains("LauncherUI") || cls.contains(".ui.chatting.")) {
                // Left the payment page: cancel pending OCR retries so a chat page is never OCR'd.
                ocrGen++;
            } else if ("com.tencent.mm".equals(pkg) && !isActivityClass(cls)) {
                // 2026-12-22 20:13：微信把支付页的 Activity 类名藏成 android.widget.FrameLayout 这类
                // 视图类（win=21193 支付页=false），按类名认不出来 → 隐藏窗直接截屏 OCR，靠页面
                // 文字里的「立即支付 / 确认支付 / ¥金额」认收银台并暂存实付。
                lastPayAppAt = wNow;
                scheduleOcr(pkg, cls);
            }
            return;
        }
        if (type != AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED) return;

        // Cheap gate before touching the window tree.
        boolean gate = shouldScanOnContent(event, pkg);
        long now = SystemClock.uptimeMillis();
        if (now - contentBucketAt >= CONTENT_LOG_WINDOW_MS) {
            if (contentBucketCount > 0) {
                log("C×" + contentBucketCount + " " + activityFor(pkg, event.getWindowId())
                        + " 门控=" + contentBucketGate + " 样例[" + cut(contentBucketSample, 40) + "]");
            }
            contentBucketAt = now;
            contentBucketCount = 0;
            contentBucketSample = "";
        }
        contentBucketCount++;
        if (contentBucketSample.isEmpty()) contentBucketSample = eventText(event);
        contentBucketGate = gate;
        if (!gate) return;
        if (DOUYIN_PKG.equals(pkg)) {
            // 抖音：只在收银台/支付阶段扫树（读收银台上的实付金额），成功页在短窗口内走 OCR。
            String act = activityFor(pkg, event.getWindowId());
            long cNow = SystemClock.uptimeMillis();
            boolean payPhase = isDouyinPayPhase(act);
            boolean checkout = isDouyinCheckoutActivity(act) || isDouyinOverlayClass(act);
            if (payPhase) lastPayAppAt = cNow;
            boolean recent = cNow < shopOcrUntil
                    || (lastPayAppAt > 0 && cNow - lastPayAppAt < SHOP_OCR_WINDOW_MS);
            if (recent && isDouyinOcrActivity(act)) {
                if (cNow >= shopOcrUntil) shopOcrUntil = cNow + 9000L;
                maybeScheduleOcrContent(pkg, act);
            }
            if (checkout || payPhase) scheduleScan(pkg);
            return;
        }
        if (AMAP_PKG.equals(pkg)) {
            // 高德打车: tree scan on payment cues (gate) plus an OCR fallback in the payment window.
            String act = activityFor(pkg, event.getWindowId());
            long cNow = SystemClock.uptimeMillis();
            if (isAmapPayPhase(act)) lastPayAppAt = cNow;
            boolean recent = cNow < shopOcrUntil
                    || (lastPayAppAt > 0 && cNow - lastPayAppAt < SHOP_OCR_WINDOW_MS);
            if (recent && isAmapOcrActivity(act)) {
                if (cNow >= shopOcrUntil) shopOcrUntil = cNow + 9000L;
                maybeScheduleOcrContent(pkg, act);
            }
            scheduleScan(pkg);
            return;
        }
        if (isShopPackage(pkg)) {
            // Shopping app H5 pages: OCR only inside the short post-payment window; never tree-scan.
            String act = activityFor(pkg, event.getWindowId());
            long cNow = SystemClock.uptimeMillis();
            if (isShopPayPhase(pkg, act)) lastPayAppAt = cNow;
            boolean recent = cNow < shopOcrUntil
                    || (lastPayAppAt > 0 && cNow - lastPayAppAt < SHOP_OCR_WINDOW_MS);
            if (recent && isShopOcrActivity(pkg, act)) {
                if (cNow >= shopOcrUntil) shopOcrUntil = cNow + 9000L;
                if (shouldOcrOnContent(pkg, act)) maybeScheduleOcrContent(pkg, act);
            }
            return;
        }
        // A payment app on its cashier/result page keeps the post-payment window fresh while the
        // user enters a password / fingerprint (otherwise a slow checkout outlives the window).
        String actCur = activityFor(pkg, event.getWindowId());
        long cNow = SystemClock.uptimeMillis();
        if (("com.eg.android.AlipayGphone".equals(pkg) || "com.unionpay".equals(pkg))
                && isPaymentActivity(pkg, actCur)) {
            lastPayAppAt = cNow;
        } else if ("com.tencent.mm".equals(pkg) && shouldOcrOnState(pkg, actCur)) {
            lastPayAppAt = cNow;
        }
        if ("com.tencent.mm".equals(pkg)) {
            String act = activityFor(pkg, event.getWindowId());
            if (shouldOcrOnContent(pkg, act)) maybeScheduleOcrContent(pkg, act);
        }
        scheduleScan(pkg);
    }

    /** A few extra scans after a page change: the success text often renders a bit late. */
    private void scheduleFollowUps(final String pkg) {
        handler.postDelayed(new Runnable() {
            @Override
            public void run() {
                if (!lastScanSuccess) scheduleScan(pkg);
            }
        }, 900L);
        handler.postDelayed(new Runnable() {
            @Override
            public void run() {
                if (!lastScanSuccess) scheduleScan(pkg);
            }
        }, 1800L);
    }

    // ---------------------------------------------------------------------
    // OCR fallback for WeChat payment pages (screenshot + on-device Tesseract)
    // ---------------------------------------------------------------------

    /** WeChat / shopping-app page whose screenshot may show a payment result. */
    private static boolean shouldOcrOnState(String pkg, String cls) {
        if (cls == null || cls.isEmpty()) return false;
        if (isShopPackage(pkg)) return isShopOcrActivity(pkg, cls);
        if (!"com.tencent.mm".equals(pkg)) return false;
        if (cls.startsWith("android.") || cls.startsWith("com.android.") || cls.startsWith("androidx.")) {
            return false;
        }
        if (cls.contains("LauncherUI") || cls.contains(".ui.chatting.")) return false;
        if (cls.equals("com.tencent.mm.framework.app.UIPageFragmentActivity")) return true;
        if (cls.contains("WxaLiteApp")) return true;
        return hasWechatOcrHint(cls);
    }

    /** Content changes trigger OCR on payment-specific pages, plus UIPageFragmentActivity (transfer results). */
    private static boolean shouldOcrOnContent(String pkg, String cls) {
        if (cls == null || cls.isEmpty()) return false;
        if (isShopPackage(pkg)) return isShopOcrActivity(pkg, cls);
        if (!"com.tencent.mm".equals(pkg)) return false;
        if (cls.contains("LauncherUI") || cls.contains(".ui.chatting.")) return false;
        if (cls.contains("WxaLiteApp")) return false;
        if (cls.equals("com.tencent.mm.framework.app.UIPageFragmentActivity")) return true;
        return hasWechatOcrHint(cls);
    }

    private static boolean hasWechatOcrHint(String cls) {
        for (String hint : WECHAT_OCR_ACTIVITY_HINTS) {
            if (cls.contains(hint)) return true;
        }
        return false;
    }

    /** 淘宝闪购 (me.ele): H5 / Weex / order pages that can show a payment result. */
    private static boolean isMeElePayActivity(String cls) {
        if (cls == null || cls.isEmpty()) return false;
        if (cls.contains(".Launcher")) return false;
        for (String hint : MEELE_OCR_ACTIVITY_HINTS) {
            if (cls.contains(hint)) return true;
        }
        return false;
    }

    /** 商家 App（淘宝闪购/高德）：自己也会报「下单成功」带商户/分类的账单。 */
    private static boolean isMerchantAppPkg(String pkg) {
        return isShopPackage(pkg) || AMAP_PKG.equals(pkg) || DOUYIN_PKG.equals(pkg);
    }

    private static boolean isShopPackage(String pkg) {
        if (pkg == null) return false;
        for (String p : SHOP_OCR_PKGS) {
            if (p.equals(pkg)) return true;
        }
        return false;
    }

    /** In-app cashier / payment-phase class of a shopping app (embedded Alipay msp, JD pay, PDD pay ...). */
    private static boolean isShopPayPhase(String pkg, String cls) {
        if (cls == null || cls.isEmpty()) return false;
        String lc = cls.toLowerCase(Locale.US);
        for (String h : SHOP_PAY_PHASE_HINTS) {
            if (lc.contains(h)) return true;
        }
        return false;
    }

    /**
     * Shopping-app pages worth OCR-ing during a post-payment window. me.ele keeps its tested
     * hint list; for 淘宝 / 拼多多 / 京东 the result page activity is unknown (H5 containers,
     * order pages, main frame...), so allow any non-launcher page - the short window after a
     * payment is what keeps ordinary browsing and old orders out.
     */
    private static boolean isShopOcrActivity(String pkg, String cls) {
        if (cls == null || cls.isEmpty()) return false;
        if (MEELE_PKG.equals(pkg)) return isMeElePayActivity(cls);
        String lc = cls.toLowerCase(Locale.US);
        if (lc.contains("launcher") || lc.contains("welcome") || lc.contains("splash")) return false;
        return true;
    }

    /** 高德打车: pages render inside the app shell SplashActivity, so any non-view page counts. */
    private static boolean isAmapOcrActivity(String cls) {
        if (cls == null || cls.isEmpty()) return false;
        if (cls.startsWith("android.") || cls.startsWith("androidx.") || cls.startsWith("com.android.")) {
            return false;
        }
        return !cls.contains("Launcher");
    }

    /** 高德: embedded Alipay cashier pages or ride/order pages where the payment result shows. */
    private static boolean isAmapPayPhase(String cls) {
        if (cls == null || cls.isEmpty()) return false;
        String lc = cls.toLowerCase(Locale.US);
        if (cls.startsWith("com.alipay.")) return true;
        for (String h : AMAP_PAY_PHASE_HINTS) {
            if (lc.contains(h)) return true;
        }
        return false;
    }

    /**
     * 抖音可读树的收银台宿主：商品详情页里的半屏收银台（ProductDetailV2Activity），
     * 以及「再买一单 / 我的订单」走主壳 SplashActivity / MainActivity 弹出的同款半屏收银台。
     * 主壳平常也在这些 Activity 里，scanDouyinTree 会用「立即支付 + 实付价/抖音支付」确认，
     * 不会把普通商品页/feed 当收银台。
     */
    private static boolean isDouyinCheckoutActivity(String cls) {
        if (cls == null || cls.isEmpty()) return false;
        String lc = cls.toLowerCase(Locale.US);
        return lc.contains("productdetail") || lc.contains("splashactivity")
                || lc.contains("mainactivity");
    }

    /** 抖音自己的收银台/支付中页面（CJPay、DyPay 等）。 */
    private static boolean isDouyinPayPhase(String cls) {
        if (cls == null || cls.isEmpty()) return false;
        String lc = cls.toLowerCase(Locale.US);
        return lc.contains("cjpay") || lc.contains("dypay") || lc.contains("cashier");
    }

    /**
     * 抖音的窗口事件里混有 Dialog / 自绘 View 的类名（PlatformPanelStyleDialog、
     * CustomRelativeLayout 等），它们不是 Activity，不能覆盖或冒充页面 Activity。
     * 抖音这边只认类名里带 activity 的真实页面，其余回退到最近一次真实 Activity。
     */
    private static boolean isDouyinRealActivityClass(String cls) {
        if (cls == null || cls.isEmpty()) return false;
        String lc = cls.toLowerCase(Locale.US);
        return lc.contains("activity") && !lc.contains("dialog");
    }

    /** 抖音半屏收银台/付款弹层常以 Dialog 窗口出现（如 PlatformPanelStyleDialog）。 */
    private static boolean isDouyinOverlayClass(String cls) {
        if (cls == null || cls.isEmpty()) return false;
        String lc = cls.toLowerCase(Locale.US);
        return lc.contains("dialog") || lc.contains("popupwindow") || lc.contains("panelstyle");
    }

    /** 抖音的 H5/自绘容器：支付成功页、付款后的订单详情页都在 AnnieXHostActivity 里。 */
    private static boolean isDouyinOcrActivity(String cls) {
        if (cls == null || cls.isEmpty()) return false;
        String lc = cls.toLowerCase(Locale.US);
        return lc.contains("anniex");
    }

    /** Try OCR shortly after a payment page opens, retrying a few times while it animates in. */
    private void scheduleOcr(final String pkg, final String cls) {
        final int gen = ++ocrGen;
        long[] delays = (isShopPackage(pkg) || AMAP_PKG.equals(pkg) || DOUYIN_PKG.equals(pkg))
                ? new long[]{500L, 1100L, 1900L, 2900L, 4200L}
                : new long[]{700L, 1700L, 3000L};
        for (final long d : delays) {
            handler.postDelayed(new Runnable() {
                @Override
                public void run() {
                    if (gen != ocrGen || gen == ocrDoneGen || ocrBusy) return;
                    captureForOcr(pkg, cls, gen, true);
                }
            }, d);
        }
    }

    /** After a fingerprint / verification page, the result page usually appears within ~1-2s. */
    private void scheduleOcrVerifyFollowUps(final String pkg, final String cls, final int gen) {
        if (ocrVerifyGen == gen) return;
        ocrVerifyGen = gen;
        long[] delays = {800L, 1500L, 2300L, 3200L};
        for (final long d : delays) {
            handler.postDelayed(new Runnable() {
                @Override
                public void run() {
                    if (gen != ocrGen || gen == ocrDoneGen || ocrBusy) return;
                    captureForOcr(pkg, cls, gen, true);
                }
            }, d);
        }
    }

    private void maybeScheduleOcrContent(final String pkg, final String cls) {
        long now = SystemClock.uptimeMillis();
        if (ocrBusy || ocrDoneGen == ocrGen) return;
        if (now - ocrLastContentAt < OCR_CONTENT_INTERVAL_MS) return;
        if (now - ocrLastStartAt < OCR_MIN_INTERVAL_MS) return;
        ocrLastContentAt = now;
        final int gen = ocrGen;
        handler.postDelayed(new Runnable() {
            @Override
            public void run() {
                if (gen != ocrGen || gen == ocrDoneGen || ocrBusy) return;
                captureForOcr(pkg, cls, gen, false);
            }
        }, 450L);
    }

    private void captureForOcr(final String pkg, final String cls, final int gen, final boolean force) {
        if (Build.VERSION.SDK_INT < 30) {
            log("OCR 需安卓11+");
            return;
        }
        long now = SystemClock.uptimeMillis();
        if (!force && now - ocrLastStartAt < OCR_MIN_INTERVAL_MS) return;
        ocrBusy = true;
        ocrLastStartAt = now;
        try {
            takeScreenshot(0, getMainExecutor(), new TakeScreenshotCallback() {
                @Override
                public void onSuccess(ScreenshotResult result) {
                    Bitmap bmp = null;
                    try {
                        HardwareBuffer hb = result.getHardwareBuffer();
                        Bitmap hw = Bitmap.wrapHardwareBuffer(hb, result.getColorSpace());
                        if (hw != null) bmp = hw.copy(Bitmap.Config.ARGB_8888, false);
                        if (hb != null) hb.close();
                    } catch (Throwable t) {
                        log("OCR 转图失败 " + t.getClass().getSimpleName());
                    }
                    final Bitmap fb = bmp;
                    ocrExec.execute(new Runnable() {
                        @Override
                        public void run() {
                            runOcr(pkg, cls, gen, fb);
                        }
                    });
                }

                @Override
                public void onFailure(int errorCode) {
                    ocrBusy = false;
                    log("OCR 截图失败 " + errorCode);
                }
            });
        } catch (Throwable t) {
            ocrBusy = false;
            log("OCR 截图异常 " + t.getClass().getSimpleName());
        }
    }

    /** Downscale a screenshot to OCR_MAX_WIDTH and recognize it. Takes ownership of bmp. */
    private Bitmap prepareForOcr(Bitmap bmp) {
        int w = bmp.getWidth();
        int h = bmp.getHeight();
        if (w <= OCR_MAX_WIDTH) return bmp;
        int th = Math.max(1, (int) (h * (OCR_MAX_WIDTH / (float) w)));
        Bitmap s = Bitmap.createScaledBitmap(bmp, OCR_MAX_WIDTH, th, true);
        if (s != null && s != bmp) {
            try {
                bmp.recycle();
            } catch (Throwable ignored) {
            }
            return s;
        }
        return bmp;
    }

    private void runOcr(String pkg, String cls, int gen, Bitmap bmp) {
        long t0 = SystemClock.uptimeMillis();
        try {
            if (bmp == null) {
                log("OCR 取图失败");
                return;
            }
            if (!PaymentOcr.init(getApplicationContext())) {
                log("OCR 初始化失败");
                return;
            }
            bmp = prepareForOcr(bmp);
            String text = PaymentOcr.recognize(bmp);
            long cost = SystemClock.uptimeMillis() - t0;
            if (text == null || text.trim().isEmpty()) {
                log("OCR 空 耗时=" + cost + " " + cls);
                return;
            }
            String norm = PaymentScreenParser.normalizeOcr(text);
            // 截到的是汐账自己的界面（确认卡/账单页/设置页）→ 不能当成支付页再记一笔
            if (PaymentScreenParser.isOwnAppText(norm)) {
                log("OCR 跳过(自己界面) " + cut(norm, 60));
                return;
            }
            if ("com.eg.android.AlipayGphone".equals(pkg) && PaymentScreenParser.isAlipayBillList(norm)) {
                log("OCR 跳过(支付宝账单列表) " + cut(norm, 60));
                return;
            }
            // Shop pages use the order-result words only (no bare 「交易成功」), so an old order
            // list that happens to be on screen inside the window cannot book a record.
            boolean income = false;
            boolean ok;
            boolean shopPkg = isShopPackage(pkg);
            boolean douyinPkg = DOUYIN_PKG.equals(pkg);
            // 店名（「阿花煎饺店 闪购专送」）只在订单详情/通知页出现：看到就记下，下单成功时随 ctx 传走
            if (shopPkg) {
                String shopName = PaymentScreenParser.extractShopName(norm);
                if (shopName != null) rememberPendingShopName(shopName);
            }
            String amount;
            String douyinCtx = "";
            if (shopPkg) {
                ok = PaymentScreenParser.isOrderPlacedSuccessPage(norm);
                amount = PaymentScreenParser.extractAmount(norm);
            } else if (AMAP_PKG.equals(pkg)) {
                ok = PaymentScreenParser.isAlipaySuccess(norm);
                amount = PaymentScreenParser.extractAmount(norm);
            } else if (douyinPkg) {
                // 抖音支付成功页是 H5（无障碍树为空），只能 OCR；而且成功页本身不显示实付金额
                // （页面下方还混着推荐商品的价格）。金额只认刚才在收银台读到的应付金额；
                // 若成功页没截到，付款后的订单详情页有「实付 ¥x」且与暂存金额一致也可入账。
                String pending = freshPendingDouyinAmount();
                boolean successPage = PaymentScreenParser.isDouyinSuccessPage(norm);
                boolean orderPage = PaymentScreenParser.isDouyinOrderPaidPage(norm);
                // 订单页顶部先出现商品原价 ¥24.80，底部才是「实付 ¥7.80」：只认实付
                String orderAmount = orderPage ? PaymentScreenParser.extractDouyinOrderAmount(norm) : null;
                if (successPage && !pending.isEmpty()) {
                    ok = true;
                    amount = pending;
                    douyinCtx = pendingDouyinText == null ? "" : pendingDouyinText;
                } else if (orderPage && !pending.isEmpty() && sameMoney(orderAmount, pending)) {
                    ok = true;
                    amount = pending;
                    douyinCtx = pendingDouyinText == null ? "" : pendingDouyinText;
                } else {
                    ok = false;
                    amount = null;
                }
                log("OCR 抖音 成功页=" + successPage + " 订单页=" + orderPage
                        + " 暂存=" + pending + " 订单金额=" + orderAmount);
            } else {
                ok = PaymentScreenParser.isPaymentSuccess(norm);
                if (!ok) {
                    // 收款/退款到账页面（微信「你已收款，资金已存入零钱」等）也是完成页，记成收入
                    income = PaymentScreenParser.isIncomeSuccess(norm);
                    ok = income;
                }
                amount = PaymentScreenParser.extractAmount(norm);
            }
            // 收银台（还没付款）：先记下应付金额 + 当页文字，等真的「下单成功」再入账/补分类
            boolean cashier = shopPkg && !ok && amount != null
                    && PaymentScreenParser.isPayCashierPage(norm, cls);
            if (cashier) rememberPendingShopAmount(amount, norm);
            // 支付 App（微信/支付宝/云闪付/银行）自己的收银台页：记下真正要付的实付金额，
            // 回到购物 App「下单成功」时优先用它入账（2026-12-22：淘宝合计 ¥33.36，微信支付页 ¥36.26）
            boolean payPage = !shopPkg && !AMAP_PKG.equals(pkg) && !douyinPkg && !ok && amount != null
                    && PaymentScreenParser.isPayCashierPage(norm, cls);
            if (payPage) rememberPendingPayAmount(amount);
            // 淘宝闪购「下单成功」页没有实付金额（只有淘金币「可抵 0.5 元」），用收银台金额入账；
            // 同时带上收银台页文字，让 web 侧从「汤包/骑手/闪购」等补出分类（商户来源不再取促销语）
            String shopCtx = douyinCtx;
            if (ok && shopPkg) {
                String pay = freshPendingPayAmount();
                boolean usedPay = false;
                if (!pay.isEmpty()) {
                    amount = pay;
                    usedPay = true;
                    clearPendingPayAmount();
                }
                String pending = freshPendingShopAmount();
                if (!pending.isEmpty()) {
                    if (!usedPay) amount = pending;
                    shopCtx = pendingShopText == null ? "" : pendingShopText;
                    clearPendingShopAmount();
                }
                String nm = freshPendingShopName();
                if (!nm.isEmpty()) {
                    shopCtx = shopCtx.isEmpty() ? nm : shopCtx + "\n" + nm;
                    clearPendingShopName();
                }
            }
            if (ok && douyinPkg) clearPendingDouyinAmount();
            log("OCR " + cls + " 耗时=" + cost + " len=" + text.length() + " 成功=" + ok
                    + (income ? " 进账" : "") + (cashier ? " 收银台" : "") + (payPage ? " 支付页" : "")
                    + " 金额=" + amount + " 头[" + cut(norm, 60) + "]");
            if (ok || isShopPackage(pkg) || AMAP_PKG.equals(pkg) || douyinPkg || payPage) {
                log("OCRTEXT " + pkg + " " + cut(norm, 800));
            }
            if (!ok || amount == null) {
                if (norm.contains("指纹") || norm.contains("验证")) {
                    scheduleOcrVerifyFollowUps(pkg, cls, gen);
                }
                return;
            }
            ocrDoneGen = gen;
            if (isShopPackage(pkg) || AMAP_PKG.equals(pkg) || douyinPkg) {
                // One record per payment window: the user browsing order lists / an old order
                // right after must not book a second record.
                lastPayAppAt = 0L;
                shopOcrUntil = 0L;
            }

            long now = System.currentTimeMillis();
            String compact = norm.replaceAll("\\s+", "");
            String sig = pkg + "|" + amount + "|" + Integer.toHexString(compact.hashCode());
            if (sig.equals(ocrLastSig) && now - ocrLastFiredAt < OCR_TEXT_GUARD_MS) return;
            if (pkg.equals(ocrLastPkg) && amount.equals(ocrLastAmount)
                    && now - ocrLastFiredAt < OCR_AMOUNT_GUARD_MS) return;
            ocrLastSig = sig;
            ocrLastPkg = pkg;
            ocrLastAmount = amount;
            ocrLastFiredAt = now;
            firePayload(pkg, amount, norm, "ocr", now, shopCtx);
        } catch (Throwable t) {
            log("OCR 异常 " + t.getClass().getSimpleName());
        } finally {
            try {
                if (bmp != null && !bmp.isRecycled()) bmp.recycle();
            } catch (Throwable ignored) {
            }
            ocrBusy = false;
        }
    }

    /**
     * Deliver a pending auto-bookkeeping payload and bring 汐账 to the front. Any thread.
     * A 淘宝闪购 payment can surface twice: Alipay's brief result page (tree scan) and the
     * 淘宝闪购 order page right after (OCR). The same amount within 20s is one purchase.
     */
    private void firePayload(String pkg, String amount, String text, String source, long now, String ctx) {
        // 支付 App（微信/支付宝）先报「微信付款/支付宝付款」，商家 App（淘宝闪购/高德）随后报
        // 同额的「下单成功」：后者带商户/分类，要放行让网页端把前一条升级合并，不能当重复丢掉。
        boolean merchantAfterPay = isMerchantAppPkg(pkg) && !isMerchantAppPkg(lastAnyPkg);
        if (amount != null && amount.equals(lastAnyAmount)
                && now - lastAnyFireAt < CROSS_APP_DEDUPE_MS && !merchantAfterPay) {
            log("去重 跳过 " + pkg + " " + amount + "（" + ((now - lastAnyFireAt) / 1000) + "s 前已记）");
            return;
        }
        lastAnyAmount = amount == null ? "" : amount;
        lastAnyFireAt = now;
        lastAnyPkg = pkg == null ? "" : pkg;
        try {
            JSONObject payload = new JSONObject();
            payload.put("pkg", pkg);
            payload.put("amount", amount);
            payload.put("text", text.length() > MAX_CHARS ? text.substring(0, MAX_CHARS) : text);
            if (ctx != null && !ctx.isEmpty()) {
                payload.put("ctx", ctx.length() > 1500 ? ctx.substring(0, 1500) : ctx);
            }
            payload.put("time", now);
            payload.put("source", source);
            SharedPreferences sp = getSharedPreferences("xizhang_access", Context.MODE_PRIVATE);
            sp.edit().putString("pending", payload.toString()).putLong("pendingAt", now).commit();
        } catch (Exception ignored) {
            return;
        }
        handler.post(new Runnable() {
            @Override
            public void run() {
                try {
                    Intent intent = new Intent(LedgerAccessibilityService.this, MainActivity.class);
                    intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                    intent.putExtra(MainActivity.EXTRA_ACCESS_PAYMENT, true);
                    startActivity(intent);
                } catch (Exception ignored) {
                    // payload is saved; it will be picked up next time the activity loads
                }
            }
        });
    }

    private static String className(AccessibilityEvent event) {
        CharSequence c = event.getClassName();
        return c == null ? "" : c.toString();
    }

    /** True for real activity class names; generic view classes must not replace the activity. */
    private static boolean isActivityClass(String cls) {
        if (cls == null || cls.isEmpty()) return false;
        if (cls.startsWith("android.") || cls.startsWith("androidx.") || cls.startsWith("com.android.")) {
            return false;
        }
        return cls.indexOf('.') > 0;
    }

    /**
     * True only when a content change is worth a tree read: the event text carries a payment
     * cue, or the current activity is a payment/wallet/webview surface. Chat/list churn on
     * ordinary WeChat/Alipay pages stays excluded.
     */
    private boolean shouldScanOnContent(AccessibilityEvent event, String pkg) {
        String activity = activityFor(pkg, event.getWindowId());
        if (DOUYIN_PKG.equals(pkg)) {
            if (isDouyinPayPhase(activity) || isDouyinOcrActivity(activity)) return true;
            return looksLikePaymentText(eventText(event));
        }
        if (AMAP_PKG.equals(pkg)) {
            // 高德 pages live in the app shell (SplashActivity), so gate on payment cues or a
            // payment-phase page; ordinary map/ride browsing stays out.
            if (isAmapPayPhase(activity)) return true;
            return looksLikePaymentText(eventText(event));
        }
        if (isPaymentActivity(pkg, activity)) return true;
        if ("com.eg.android.AlipayGphone".equals(pkg) && isAlipayIncomeActivity(activity)) return true;
        if (isShopPackage(pkg)) {
            long now = SystemClock.uptimeMillis();
            boolean recent = now < shopOcrUntil
                    || (lastPayAppAt > 0 && now - lastPayAppAt < SHOP_OCR_WINDOW_MS);
            if (recent && isShopOcrActivity(pkg, activity)) return true;
        }
        return looksLikePaymentText(eventText(event));
    }

    private String activityFor(String pkg, int windowId) {
        // Prefer the real activity class in either bucket; view classes (FrameLayout etc.) must
        // not shadow the page class recorded by an earlier W event.
        String cls = windowClass.get(windowId);
        if (cls != null && !cls.isEmpty() && isActivityClass(cls)
                && (!DOUYIN_PKG.equals(pkg) || isDouyinRealActivityClass(cls))) {
            return cls;
        }
        String pkgCls = packageClass.get(pkg);
        if (pkgCls != null && !pkgCls.isEmpty()) return pkgCls;
        return cls == null ? "" : cls;
    }

    private static String eventText(AccessibilityEvent event) {
        StringBuilder sb = new StringBuilder();
        List<CharSequence> parts = event.getText();
        if (parts != null) {
            for (CharSequence cs : parts) {
                if (cs != null) sb.append(cs).append('\n');
            }
        }
        CharSequence cd = event.getContentDescription();
        if (cd != null) sb.append(cd);
        return sb.toString();
    }

    private static boolean looksLikePaymentText(String text) {
        if (text == null || text.isEmpty()) return false;
        for (String cue : PAYMENT_CUES) {
            if (text.contains(cue)) return true;
        }
        return false;
    }

    private static boolean isPaymentActivity(String pkg, String cls) {
        if ((cls == null || cls.isEmpty()) && !DOUYIN_PKG.equals(pkg)) return false;
        if ("com.tencent.mm".equals(pkg)) {
            if (cls.equals("com.tencent.mm.framework.app.UIPageFragmentActivity")
                    || cls.equals("com.tencent.mm.plugin.lite.ui.WxaLiteAppTransparentLiteUI")
                    || cls.equals("com.tencent.mm.plugin.lite.ui.WxaLiteAppLiteUI")) {
                return true;
            }
            if (cls.startsWith("com.tencent.mm.plugin.")) {
                for (String hint : WECHAT_PAY_ACTIVITY_HINTS) {
                    if (cls.contains(hint)) return true;
                }
            }
            return false;
        }
        if ("com.eg.android.AlipayGphone".equals(pkg)) {
            return isAlipayPayActivity(cls);
        }
        if ("com.unionpay".equals(pkg)) {
            return cls.startsWith("com.unionpay.");
        }
        if (MEELE_PKG.equals(pkg)) {
            return isMeElePayActivity(cls);
        }
        if (isShopPackage(pkg)) {
            return isShopPayPhase(pkg, cls);
        }
        if (DOUYIN_PKG.equals(pkg)) {
            // 进店/短视频商品页路径可能弹出自绘 Dialog 窗口，W 里拿不到真实 Activity 时
            // 仍放行读树；scanDouyinTree 只在「立即支付 + 实付价/抖音支付」同时出现时才暂存。
            return isDouyinCheckoutActivity(cls) || isDouyinPayPhase(cls)
                    || isDouyinOcrActivity(cls) || isDouyinOverlayClass(cls)
                    || cls == null || cls.isEmpty();
        }
        if (AMAP_PKG.equals(pkg)) {
            // 高德 pages render inside the app shell SplashActivity; the result is recognised by
            // scanNow's isPaymentSuccess gate on the tree text.
            return true;
        }
        return false;
    }

    /**
     * Alipay activities that can show a payment result. Alipay's home page (AlipayLogin) and
     * its share/splash/assistant pages must never count as payment pages: the home feed carries
     * promo cards with 「支付成功」 and prices, which caused a false record (¥2.9 松开刷新).
     * Only the cashier/H5 render containers and native pay/transfer/identity activities pass.
     */
    private static boolean isAlipayPayActivity(String cls) {
        String lc = cls.toLowerCase(Locale.US);
        if (lc.contains("alipaylogin") || lc.contains("launcher") || lc.contains("splash")
                || lc.contains("share") || lc.contains("stubactivity") || lc.contains("webview")) {
            return false;
        }
        if (cls.startsWith("com.alipay.android.msp.")) return true;
        if (cls.startsWith("com.alipay.android.app.flybird.")) return true;
        if (cls.startsWith("com.alipay.mobile.phone.antcloudrender.")) return true;
        String[] hints = {"verifyidentity", "fingerprint", "payresult", "paysuccess", "payment",
                "cashier", "trade", "transfer", "remittance", "confirmpay", "payconfirm",
                "payee", "billdetail", "payactivity"};
        for (String h : hints) {
            if (lc.contains(h)) return true;
        }
        return false;
    }

    /**
     * Alipay pages that can show a 收款/退款到账 (money in) result: 收款码/收款到账、转账到账、
     * 红包/退款详情，以及内嵌的 msp/H5 渲染容器。账单明细（billdetail）和首页不能算：账单里的
     * 旧「收款成功」不是新到账，首页 feed 也不能触发任何扫描。
     * 注意：支付宝「账单详情」是 XRiverActivity（H5 容器，见 2026-12-19 朋友转账 ¥1 到余额宝那条
     * 「商品说明 转账收款到余额宝」），所以 xriver/nebulacore 也要放行；是否真的到账由
     * PaymentScreenParser.isIncomeSuccess 的账单上下文（交易成功/账单详情/订单号/创建时间）把关。
     */
    private static boolean isAlipayIncomeActivity(String cls) {
        String lc = cls.toLowerCase(Locale.US);
        if (lc.isEmpty()) return false;
        if (lc.contains("alipaylogin") || lc.contains("launcher") || lc.contains("splash")
                || lc.contains("share") || lc.contains("stubactivity") || lc.contains("billdetail")
                || lc.contains("webview")) {
            return false;
        }
        if (cls.startsWith("com.alipay.android.msp.")) return true;
        if (cls.startsWith("com.alipay.android.app.flybird.")) return true;
        if (cls.startsWith("com.alipay.mobile.phone.antcloudrender.")) return true;
        String[] hints = {"payee", "receipt", "collect", "income", "arrive", "arrival",
                "remittance", "transfer", "hongbao", "redpacket", "envelope", "refund",
                "receive", "incoming", "qrcode", "gathering", "xriver", "nebulacore"};
        for (String h : hints) {
            if (lc.contains(h)) return true;
        }
        return false;
    }

    private void scheduleScan(String pkg) {
        pendingPkg = pkg;
        if (pendingScan == null) {
            pendingScan = new Runnable() {
                @Override
                public void run() {
                    pendingScan = null;
                    scanNow(pendingPkg);
                }
            };
            handler.postDelayed(pendingScan, SETTLE_MS);
        }
    }

    private void scanNow(String pkg) {
        SharedPreferences prefs = getSharedPreferences("xizhang_prefs", Context.MODE_PRIVATE);
        if (!prefs.getBoolean("autoAccess", true)) return;
        String act = activityFor(pkg, -1);
        // 支付宝的收款/退款到账页（收款码、转账到账、红包、退款详情）也放行；账单明细/首页不放行
        boolean alipayIncome = "com.eg.android.AlipayGphone".equals(pkg) && isAlipayIncomeActivity(act);
        if (!isPaymentActivity(pkg, act) && !alipayIncome) {
            // Ordinary pages (WeChat chats, Alipay home feed, 淘宝闪购 browsing) carry success
            // words and prices in unrelated text; only read the tree on a payment surface.
            lastScanSuccess = false;
            lastSignature = "";
            log("SCAN " + pkg + " 跳过(非支付页) " + (act.isEmpty() ? "?" : act));
            return;
        }
        String text = readActiveScreen(pkg);
        if (text == null || text.trim().isEmpty()) {
            lastScanSuccess = false;
            log("SCAN " + pkg + " 空屏 " + lastReadDebug);
            return;
        }
        if (DOUYIN_PKG.equals(pkg)) {
            scanDouyinTree(pkg, act, text);
            return;
        }
        if ("com.eg.android.AlipayGphone".equals(pkg) && PaymentScreenParser.isAlipayBillList(text)) {
            // 账单列表页是整月流水摘要（还有「收入/支出/退款」合计），只认点进去的单笔详情
            lastScanSuccess = false;
            lastSignature = "";
            log("SCAN " + pkg + " 跳过(支付宝账单列表) " + cut(text, 70));
            return;
        }

        // Alipay bill details / 高德 old ride records say 「交易成功」 for old transactions;
        // that word alone must not fire.
        boolean payOk = ("com.eg.android.AlipayGphone".equals(pkg) || AMAP_PKG.equals(pkg))
                ? PaymentScreenParser.isAlipaySuccess(text)
                : PaymentScreenParser.isPaymentSuccess(text);
        // 收款/退款到账（钱进账）也算完成页：微信/支付宝的收款到账、退款成功等。
        // 支付宝只认到账类页面（收款/转账/红包/退款），账单明细里的旧「收款成功」不算新到账。
        boolean incomeOk = PaymentScreenParser.isIncomeSuccess(text)
                && (!"com.eg.android.AlipayGphone".equals(pkg) || alipayIncome);
        boolean ok = payOk || incomeOk;
        String amount = PaymentScreenParser.extractAmount(text);
        log("SCAN " + pkg + " len=" + text.length() + " 成功=" + ok + " 金额=" + amount
                + " 头[" + cut(text, 70) + "]");
        lastScanSuccess = ok && amount != null;
        if (!ok) {
            // leaving or still on a non-success screen: allow the same amount later
            lastSignature = "";
            return;
        }
        if (amount == null) {
            lastSignature = "";
            return;
        }
        log("SCANTEXT " + pkg + " " + cut(text, 500));

        long now = System.currentTimeMillis();
        String compact = text.replaceAll("\\s+", "");
        String signature = pkg + "|" + amount + "|" + Integer.toHexString(compact.hashCode());
        if (signature.equals(lastSignature) && now - lastFiredAt < SAME_PAGE_GUARD_MS) return;
        lastSignature = signature;
        lastFiredAt = now;

        firePayload(pkg, amount, text, "accessibility", now, "");
    }

    /**
     * 抖音商城收银台读树：把「立即支付」旁的实付金额和下单页文字暂存，等 OCR 截到 H5 的
     * 「支付成功」页时再由 runOcr 入账。这里绝不直接入账（商品页本身就有「实付价」）。
     */
    private void scanDouyinTree(String pkg, String act, String text) {
        String compact = text.replaceAll("[\\s\\u00a0]+", "");
        long upNow = SystemClock.uptimeMillis();
        boolean cashier = PaymentScreenParser.isPayCashierPage(compact, act)
                || PaymentScreenParser.isPayCashierPage(text, act);
        if (!cashier && compact.contains("立即支付")
                && (compact.contains("实付价") || compact.contains("实付") || compact.contains("抖音支付"))) {
            // 商品详情页里的半屏收银台：Activity 仍是 ProductDetailV2Activity，类名不在收银台
            // 提示词里，靠「立即支付 + 实付价/抖音支付」确认。
            cashier = true;
        }
        String amount = null;
        if (cashier) {
            amount = PaymentScreenParser.extractAmount(compact);
            if (amount != null) rememberPendingDouyinAmount(amount, compact);
        } else {
            // 用户打开收银台后又退出去（没付款）：清掉暂存的金额，避免之后在旧成功页/旧订单页
            // 误把收银台金额当成新支付。支付进行中（15 秒内见过 CJPay/DyPay 或收银台支付文案）
            // 不清；订单详情（含订单编号）也不清，留给 OCR 做兜底。
            boolean payingRecently = lastPayAppAt > 0 && upNow - lastPayAppAt < 15000L;
            boolean orderLike = compact.contains("订单编号") && compact.contains("实付");
            String stale = freshPendingDouyinAmount();
            if (!payingRecently && !orderLike && !stale.isEmpty()) {
                log("SCAN " + pkg + " 离开抖音收银台，清除暂存金额 " + stale);
                clearPendingDouyinAmount();
            }
        }
        lastScanSuccess = false;
        lastSignature = "";
        log("SCAN " + pkg + " len=" + text.length() + " 抖音收银台=" + cashier
                + " 暂存=" + (amount == null ? "" : amount) + " 头[" + cut(text, 70) + "]");
    }

    private String readActiveScreen(String pkg) {
        lastReadDebug = "";
        try {
            AccessibilityNodeInfo root = getRootInActiveWindow();
            String rootPkg = root == null ? "null" : String.valueOf(root.getPackageName());
            lastReadDebug = "root=" + rootPkg;
            if (root != null) {
                CharSequence rp = root.getPackageName();
                if (rp != null && !pkg.equals(rp.toString())) root = null;
            }
            int winCount = -1;
            if (root == null) {
                List<AccessibilityWindowInfo> windows = getWindows();
                if (windows != null) {
                    winCount = windows.size();
                    for (AccessibilityWindowInfo w : windows) {
                        if (w == null) continue;
                        if (w.getType() != AccessibilityWindowInfo.TYPE_APPLICATION) continue;
                        AccessibilityNodeInfo r = w.getRoot();
                        if (r == null) continue;
                        CharSequence rp = r.getPackageName();
                        if (rp == null || !pkg.equals(rp.toString())) continue;
                        root = r;
                        break;
                    }
                }
            }
            lastReadDebug += " win=" + winCount;
            if (root == null) return null;
            StringBuilder out = new StringBuilder();
            int[] state = new int[]{0, 0}; // nodes, chars
            collect(root, out, state, 0);
            lastReadDebug += " nodes=" + state[0] + " chars=" + state[1];
            return out.toString();
        } catch (Exception e) {
            lastReadDebug += " ex=" + e.getClass().getSimpleName() + ":" + e.getMessage();
            return null;
        }
    }

    private void collect(AccessibilityNodeInfo node, StringBuilder out, int[] state, int depth) {
        if (node == null || depth > 40 || state[0] >= MAX_NODES || state[1] >= MAX_CHARS) return;
        state[0]++;
        try {
            addLine(out, state, node.getText());
            addLine(out, state, node.getContentDescription());
            int count = node.getChildCount();
            for (int i = 0; i < count; i++) {
                collect(node.getChild(i), out, state, depth + 1);
                if (state[0] >= MAX_NODES || state[1] >= MAX_CHARS) break;
            }
        } catch (Exception ignored) {
        }
    }

    private void addLine(StringBuilder out, int[] state, CharSequence cs) {
        if (cs == null || state[1] >= MAX_CHARS) return;
        String s = cs.toString().trim();
        if (s.isEmpty() || s.length() > 400) return;
        // collapse identical consecutive lines (parents often expose the same text as their child)
        int len = out.length();
        if (len > 0) {
            int lastNl = out.lastIndexOf("\n", len - 2);
            String prev = out.substring(lastNl + 1, len - 1);
            if (prev.equals(s)) return;
        }
        out.append(s).append('\n');
        state[1] += s.length();
    }

    @Override
    public void onInterrupt() {
    }

    @Override
    public void onServiceConnected() {
        super.onServiceConnected();
        CONNECTED = true;
        appCtx = getApplicationContext();
        log("服务已连接");
        AccessibilityServiceInfo info = getServiceInfo();
        if (info != null) {
            // keep the manifest values; nothing else to configure here
        }
        try {
            Intent guard = new Intent(this, LedgerGuardService.class);
            if (Build.VERSION.SDK_INT >= 26) startForegroundService(guard);
            else startService(guard);
        } catch (Exception e) {
            log("保活启动失败 " + e.getClass().getSimpleName());
        }
    }

    /** Tell the user when the system turns auto-bookkeeping off, so they know to switch it back on. */
    private void postDisabledNotification() {
        try {
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (nm == null) return;
            if (Build.VERSION.SDK_INT >= 26) {
                nm.createNotificationChannel(new NotificationChannel(
                        LedgerGuardService.CHANNEL_ID, "自动记账运行中",
                        NotificationManager.IMPORTANCE_LOW));
            }
            PendingIntent pi = PendingIntent.getActivity(this, 1,
                    new Intent(this, MainActivity.class),
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            Notification.Builder b = Build.VERSION.SDK_INT >= 26
                    ? new Notification.Builder(this, LedgerGuardService.CHANNEL_ID)
                    : new Notification.Builder(this);
            b.setSmallIcon(R.drawable.ic_stat_guard)
                    .setContentTitle("汐账自动记账被关了")
                    .setContentText("点这里重新打开无障碍，不然付款不会自动记")
                    .setContentIntent(pi)
                    .setAutoCancel(true);
            nm.notify(7002, b.build());
        } catch (Exception ignored) {
        }
    }

    @Override
    public boolean onUnbind(Intent intent) {
        CONNECTED = false;
        log("服务断开");
        try {
            stopService(new Intent(this, LedgerGuardService.class));
        } catch (Exception ignored) {
        }
        postDisabledNotification();
        return super.onUnbind(intent);
    }

    @Override
    public void onDestroy() {
        CONNECTED = false;
        log("服务销毁");
        try {
            stopService(new Intent(this, LedgerGuardService.class));
        } catch (Exception ignored) {
        }
        try {
            ocrExec.shutdownNow();
        } catch (Throwable ignored) {
        }
        try {
            PaymentOcr.release();
        } catch (Throwable ignored) {
        }
        super.onDestroy();
    }
}
