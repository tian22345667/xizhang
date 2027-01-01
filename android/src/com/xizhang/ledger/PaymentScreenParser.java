package com.xizhang.ledger;

import java.util.Calendar;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Pure-Java parsing of a payment-success screen (kept Android-free so it can be unit tested). */
public final class PaymentScreenParser {
    private PaymentScreenParser() {}

    private static final String[] TARGETS = {
        "com.tencent.mm",              // 微信
        "com.eg.android.AlipayGphone", // 支付宝
        "com.unionpay",                // 云闪付
        "me.ele",                      // 淘宝闪购（原饿了么）
        "com.taobao.taobao",           // 淘宝
        "com.xunmeng.pinduoduo",       // 拼多多
        "com.jingdong.app.mall",       // 京东
        "com.autonavi.minimap",        // 高德打车
        "com.ss.android.ugc.aweme"     // 抖音（商城/支付）
    };

    private static final Pattern LABEL_AMOUNT = Pattern.compile(
        "(?:实付价?款?|付款金额|支付金额|交易金额|订单金额|消费金额|合计|总计)[:：]?[¥￥]?([0-9][0-9,]*(?:\\.[0-9]{1,2})?)");
    /**
     * 收银台页上的应付金额：淘宝/闪购的确认页会在「使用密码 / 立即支付 / 确认付款」旁标出实付金额
     * （2026-12-20 淘宝闪购：商品区先出现 ¥2.98、收银台区才是「使用密码 ¥15.00」，取错成商品价）。
     */
    private static final Pattern CASHIER_AMOUNT = Pattern.compile(
        "(?:使用密码|立即支付|确认付款)[:：]?[¥￥]?([0-9][0-9,]*(?:\\.[0-9]{1,2})?)");
    /**
     * Strong amount labels (实付 / 付款金额 / 支付金额 …) are unambiguous and win over weak
     * summary labels (合计 / 总计), because a discount summary line like「优惠合计 ¥0.03」also
     * contains 合计 — that once produced a 0.03 record for a ¥27.06 payment.
     */
    private static final Pattern STRONG_LABEL_AMOUNT = Pattern.compile(
        "(?:实付价?款?|付款金额|支付金额|交易金额|订单金额|消费金额)[:：]?[¥￥]?([0-9][0-9,]*(?:\\.[0-9]{1,2})?)");
    private static final Pattern CURRENCY_AMOUNT = Pattern.compile(
        "[¥￥]\\s*([0-9][0-9,]*(?:\\.[0-9]{1,2})?)");
    private static final Pattern YUAN_AMOUNT = Pattern.compile(
        "([0-9][0-9,]*(?:\\.[0-9]{1,2})?)\\s*元");
    private static final Pattern PURE_AMOUNT = Pattern.compile(
        "^[¥￥]?[-+]?([0-9][0-9,]*(?:\\.[0-9]{1,2})?)$");

    private static final String[] SUCCESS_WORDS = {
        "支付成功", "付款成功", "支付完成", "付款完成", "交易成功", "已支付", "已付款"
    };
    /**
     * 收款/退款到账页面（钱进账）：微信「你已收款，资金已存入零钱」、转账被收下后的详情页、
     * 退款成功等。只认明确的到账字样（已收款/收款到账/收款成功/已到账/已存入零钱…），
     * 不会把支付成功页里的「收款方」当成收入；「对方已收」是付款方视角，另行排除。
     */
    private static final String[] INCOME_WORDS = {
        "你已收款", "已收款", "收款到账", "收款成功", "已收钱",
        "资金已存入零钱", "已存入零钱", "已存入余额",
        "退款成功", "已退款", "退款到账", "已退回",
        "到账成功", "到账提醒", "收款提醒", "已收到", "收到一笔", "收款入账"
    };
    /**
     * 支付宝/微信「账单详情」里的收款描述：朋友转账到余额宝「商品说明 转账收款到余额宝」、
     * 收钱码/二维码收款、红包到账等。这类词也会出现在收钱码/理财等普通页面，所以必须同时
     * 带账单上下文（交易成功 / 账单详情 / 订单号 / 创建时间）才算到账，避免误记。
     */
    private static final String[] BILL_INCOME_WORDS = {
        "转账收款", "转账到余额", "收款到余额宝", "收款到余额", "收钱码收款", "收款码收款",
        "二维码收款", "收款码到账", "红包到账", "收到红包"
    };
    private static final String[] FAIL_WORDS = {
        "支付失败", "付款失败", "交易失败", "交易关闭", "支付取消", "取消支付",
        "确认付款", "确认支付", "立即支付", "请输入支付密码", "请输入密码", "待支付", "等待付款", "未支付", "订单已关闭"
    };
    /**
     * 购物 App（淘宝闪购/淘宝/拼多多/京东）付完款后的页面可能写「下单成功 / 订单提交成功」
     * 而不是「支付成功」。故意不含单独的「交易成功」——订单列表里的旧订单会写这个词。
     */
    private static final String[] ORDER_SUCCESS_WORDS = {
        "下单成功", "订单提交成功", "已下单", "订单已提交", "支付成功", "付款成功",
        "支付完成", "付款完成", "已支付", "已付款"
    };
    private static final String[] DISCOUNT_WORDS = {
        "优惠", "立减", "红包", "抵扣", "折扣", "积分", "手续费", "原价", "省", "返现", "满减", "券",
        // 2026-12-20 淘宝闪购：下单成功页没有实付金额，淘金币「可抵 0.5 元」被当成金额（多记一笔 ¥0.5）
        "可抵", "淘金币", "抽奖", "可抽", "领取", "再下"
    };
    private static final String[] BALANCE_WORDS = {
        "余额", "零钱", "银行卡", "花呗", "信用", "额度", "可用"
    };

    public static boolean isTargetPackage(String pkg) {
        if (pkg == null) return false;
        for (String t : TARGETS) if (t.equals(pkg)) return true;
        return false;
    }

    private static boolean containsAny(String text, String[] words) {
        for (String w : words) if (text.contains(w)) return true;
        return false;
    }

    private static String compact(String raw) {
        return raw == null ? "" : raw.replaceAll("[\\s\\u00a0]+", "");
    }

    private static final Pattern OCR_Y = Pattern.compile("(?<![A-Za-z0-9])[Yy](?=\\s*[0-9])");
    private static final Pattern OCR_UNIT = Pattern.compile("[半羊](?=\\s*[0-9])");

    /**
     * Fix common OCR confusions of the currency symbol before parsing. Tesseract often reads
     * "¥0.01" as "Y0.01" / "￥0.01" / "半0.00", which the strict currency regexes would miss.
     */
    public static String normalizeOcr(String raw) {
        if (raw == null) return null;
        String s = raw.replace('￥', '¥');
        s = OCR_UNIT.matcher(s).replaceAll("¥");
        s = OCR_Y.matcher(s).replaceAll("¥");
        // "收款" is sometimes read as 收坎 / 收欵; keep the merchant text right.
        s = s.replace("收坎", "收款").replace("收欵", "收款");
        return s;
    }

    /**
     * 汐账自己的界面文字（确认卡「已自动记账」、账单页、设置页「自动记账诊断」…）。
     * OCR 在页面切换的瞬间可能截到自己的界面，不能把它当成支付页再记一笔：
     * 2026-12-24 13:56 微信支付后确认卡被 OCR 到，把「商户 / 来源」「返回商家」记成了一笔 14 元。
     */
    public static boolean isOwnAppText(String s) {
        if (s == null || s.isEmpty()) return false;
        return s.contains("已自动记好一笔") || s.contains("已自动记账") || s.contains("已自动记帐")
                || s.contains("从支付文本识别") || s.contains("删除这笔") || s.contains("自动记账诊断")
                || s.contains("查看日志");
    }

    /**
     * 收银台的促销文案里带「支付成功」字样——2026-12-20 淘宝闪购：支付宝收银台写着「支付成功得绿色能量5g」，
     * 还没按密码就被当成支付成功 → 提前弹确认卡并把汐账切到前台，把付款页顶掉。匹配成功词前先删掉这类促销语。
     */
    private static final Pattern PROMO_SUCCESS = Pattern.compile(
        "支付成功(?:得|获得|获|可|享|立减|领|再领|赠)[^\\s，。！？,;、]{0,12}");

    private static String stripPromo(String compacted) {
        return PROMO_SUCCESS.matcher(compacted).replaceAll("");
    }

    private static boolean isDiscountLine(String s) {
        return containsAny(s, DISCOUNT_WORDS);
    }

    private static boolean isBalanceLine(String s) {
        return containsAny(s, BALANCE_WORDS);
    }

    private static String cleanNumber(String n) {
        if (n == null) return null;
        String v = n.replace(",", "").trim();
        // reject a trailing dot or strange fragments; regex already limits to 1-2 decimals
        try {
            double d = Double.parseDouble(v);
            if (!(d > 0d) || d > 100000000d || Double.isNaN(d) || Double.isInfinite(d)) return null;
        } catch (Exception e) {
            return null;
        }
        return v;
    }

    /** 「优惠合计 / 折扣总额 / 满减合计」这类折扣汇总行不是应付合计。 */
    private static final Pattern DISCOUNT_TOTAL = Pattern.compile(
        "(?:优惠|折扣|立减|减免|满减|红包|券|抵扣|节省|共省|已省)\\s*(?:合计|总额|金额|总计)");
    private static final Pattern NUM_DEC = Pattern.compile("[0-9][0-9,]*\\.[0-9]{1,2}");
    private static final String[] DISCOUNT_PREFIX_ENDINGS = {
        "优惠", "立减", "满减", "抵扣", "红包", "折扣", "减免", "节省", "共省", "已省", "券", "减"
    };

    private static boolean isDiscountTotalLine(String compacted) {
        return DISCOUNT_TOTAL.matcher(compacted).find();
    }

    /** 这个数字前面是不是「优惠/立减/红包…」（是的话它是折扣额，不是合计）。 */
    private static boolean isDiscountPrefixed(String line, int start) {
        int from = Math.max(0, start - 10);
        String p = line.substring(from, start).replaceAll("[¥￥*\\s,，]", "");
        if (p.isEmpty()) return false;
        for (String e : DISCOUNT_PREFIX_ENDINGS) {
            if (p.endsWith(e)) return true;
        }
        return false;
    }

    /**
     * 「合计 / 总计 / 应付」行里的最后一个非折扣金额。金额可能和「已优惠」写在同一行
     * （「合计 已优惠 ¥2.90 ¥33.36」），也可能被 OCR 拆到下一行（「合计 已优惠 *29.8」/「¥33.36」）。
     */
    private static String lastTotalAmount(String rawLine) {
        if (rawLine == null) return null;
        String line = rawLine.trim();
        if (line.isEmpty()) return null;
        java.util.List<int[]> spans = new java.util.ArrayList<int[]>();
        java.util.List<String> vals = new java.util.ArrayList<String>();
        Matcher m = CURRENCY_AMOUNT.matcher(line);
        while (m.find()) { spans.add(new int[]{m.start(1), m.end(1)}); vals.add(m.group(1)); }
        if (vals.isEmpty()) {
            m = YUAN_AMOUNT.matcher(line);
            while (m.find()) { spans.add(new int[]{m.start(1), m.end(1)}); vals.add(m.group(1)); }
        }
        if (vals.isEmpty()) {
            m = NUM_DEC.matcher(line);
            while (m.find()) { spans.add(new int[]{m.start(), m.end()}); vals.add(m.group()); }
        }
        for (int i = vals.size() - 1; i >= 0; i--) {
            int[] sp = spans.get(i);
            if (isDiscountPrefixed(line, sp[0])) continue;
            String v = cleanNumber(vals.get(i));
            if (v != null) return v;
        }
        return null;
    }

    /** Extract the paid amount from a page's text; null when no reliable amount is present. */
    public static String extractAmount(String raw) {
        if (raw == null || raw.trim().isEmpty()) return null;
        String[] lines = raw.split("\\r?\\n");

        // 1) explicit amount labels are the most reliable: strong labels first, then
        //    weak「合计 / 总计」lines — but never a discount / balance summary line
        //    (「优惠合计 ¥0.03」must not beat the real「实付 ¥27.06」).
        for (String line : lines) {
            String s = compact(line);
            if (s.isEmpty()) continue;
            Matcher m = STRONG_LABEL_AMOUNT.matcher(s);
            if (m.find()) {
                String v = cleanNumber(m.group(1));
                if (v != null) return v;
            }
        }
        // 1a) 「合计 / 总计 / 应付」行：金额常和「已优惠」写在同一行
        //     （2026-12-22 淘宝闪购：「合计 已优惠 ¥2.90 ¥33.36」——旧逻辑把这一行当优惠行跳过，
        //     结果取了下面的促销数字 30.26）。取该行最后一个金额；「优惠合计 ¥0.03」这类折扣
        //     汇总行不算合计；金额被 OCR 拆到下一行时看下一行。
        for (int li = 0; li < lines.length; li++) {
            String s = compact(lines[li]);
            if (s.isEmpty() || isDiscountTotalLine(s)) continue;
            if (!(s.contains("合计") || s.contains("总计") || s.contains("应付"))) continue;
            String v = lastTotalAmount(lines[li]);
            if (v == null) {
                for (int lj = li + 1; lj < lines.length && lj <= li + 2; lj++) {
                    String ns = compact(lines[lj]);
                    if (ns.isEmpty()) continue;
                    // 下一行如果是「使用密码 ¥30.26」这类收银台应付，不当合计用
                    if (ns.contains("使用密码") || ns.contains("立即支付") || ns.contains("确认付款")
                            || ns.contains("确认支付")) continue;
                    v = lastTotalAmount(lines[lj]);
                    if (v != null) break;
                }
            }
            if (v != null) return v;
        }
        // 1b) 收银台应付金额（「使用密码 ¥15.00」）：页面里常同时出现商品标价，先取收银台那笔
        for (String line : lines) {
            String s = compact(line);
            if (s.isEmpty()) continue;
            Matcher m = CASHIER_AMOUNT.matcher(s);
            if (m.find()) {
                String v = cleanNumber(m.group(1));
                if (v != null) return v;
            }
        }
        String prev1 = "";
        for (String line : lines) {
            String s = compact(line);
            if (s.isEmpty()) { prev1 = ""; continue; }
            boolean afterDisc = (isDiscountLine(prev1))
                    && !STRONG_LABEL_AMOUNT.matcher(s).find();
            boolean skip = isDiscountLine(s) || isBalanceLine(s) || afterDisc;
            prev1 = s;
            if (skip) continue;
            Matcher m = LABEL_AMOUNT.matcher(s);
            if (m.find()) {
                String v = cleanNumber(m.group(1));
                if (v != null) return v;
            }
        }

        // 2) currency-prefixed values, skipping discount / balance lines and numbers that
        //    sit right under a discount / balance label（「优惠合计」换行后的「¥0.03」）
        String prev2 = "";
        for (String line : lines) {
            String s = compact(line);
            if (s.isEmpty()) { prev2 = ""; continue; }
            boolean afterDisc = (isDiscountLine(prev2))
                    && !STRONG_LABEL_AMOUNT.matcher(s).find();
            boolean skip = isDiscountLine(s) || isBalanceLine(s) || afterDisc;
            prev2 = s;
            if (skip) continue;
            Matcher m = CURRENCY_AMOUNT.matcher(s);
            if (m.find()) {
                String v = cleanNumber(m.group(1));
                if (v != null) return v;
            }
        }

        // 3) "xx元" values
        String prev3 = "";
        for (String line : lines) {
            String s = compact(line);
            if (s.isEmpty()) { prev3 = ""; continue; }
            boolean afterDisc = (isDiscountLine(prev3))
                    && !STRONG_LABEL_AMOUNT.matcher(s).find();
            boolean skip = isDiscountLine(s) || isBalanceLine(s) || afterDisc;
            prev3 = s;
            if (skip) continue;
            Matcher m = YUAN_AMOUNT.matcher(s);
            if (m.find()) {
                String v = cleanNumber(m.group(1));
                if (v != null) return v;
            }
        }

        // 4) a standalone number line (the big amount is sometimes rendered without a symbol)
        String prev4 = "";
        for (String line : lines) {
            String s = compact(line);
            if (s.isEmpty()) { prev4 = ""; continue; }
            boolean afterDisc = (isDiscountLine(prev4))
                    && !STRONG_LABEL_AMOUNT.matcher(s).find();
            boolean skip = isDiscountLine(s) || isBalanceLine(s) || afterDisc;
            prev4 = s;
            if (skip) continue;
            Matcher m = PURE_AMOUNT.matcher(s);
            if (m.matches()) {
                String num = m.group(1);
                // require a decimal point or a short integer to avoid picking order ids / years
                if (num.contains(".") || num.length() <= 6) {
                    String v = cleanNumber(num);
                    if (v != null) return v;
                }
            }
        }
        return null;
    }

    /**
     * 外卖/闪购类 H5 订单页：付完款后不一定写「支付成功」，可能写「下单成功」「订单已提交」。
     * 同样要求没有待支付/失败字样并且能取到金额，只在支付 App 返回后的 OCR 窗口里使用。
     */
    public static boolean isOrderPlacedSuccess(String raw) {
        if (!isOrderPlacedSuccessPage(raw)) return false;
        return extractAmount(raw) != null;
    }

    /**
     * 「下单成功」页本身（不一定带实付金额：淘宝闪购下单成功后只写「下单成功，商家已接单」+ 淘金币）。
     * 金额由服务端用收银台暂存的实付金额补上；没有金额时调用方不应入账。
     */
    public static boolean isOrderPlacedSuccessPage(String raw) {
        if (raw == null) return false;
        String s = compact(raw);
        if (s.isEmpty()) return false;
        s = stripPromo(s);
        if (containsAny(s, FAIL_WORDS)) return false;
        return containsAny(s, ORDER_SUCCESS_WORDS);
    }

    /**
     * True when the page is a payment cashier still waiting for the user (使用密码 / 验证指纹 /
     * 内嵌支付宝 msp 收银台 …). The shop flow caches the payable amount from here, because the
     * 「下单成功」page after the real payment carries no paid amount.
     */
    public static boolean isPayCashierPage(String raw, String cls) {
        String lc = cls == null ? "" : cls.toLowerCase(Locale.US);
        String s = stripPromo(compact(raw));
        // 2026-12-22 淘宝闪购 + 支付宝：付完款后弹出的「支付成功 / 订单详情」页（android.app.Dialog /
        // 订单通知 FrameLayout）也带「付款方式」「使用密码」之类的字，旧逻辑把它当收银台，
        // 把实测的 36.36 读成 306.36 后又覆盖了收银台暂存的金额 → 记成 306.36。
        // 已成功/订单详情/订单通知页一律不是收银台。
        if (s.contains("支付成功") || s.contains("付款成功") || s.contains("支付完成")
                || s.contains("付款完成") || s.contains("下单成功") || s.contains("订单已提交")
                || s.contains("订单提交成功") || s.contains("商家已接单") || s.contains("订单详情")
                || s.contains("查看订单") || s.contains("订单通知") || s.contains("备餐中")
                || s.contains("待收货") || s.contains("去评价") || s.contains("已支付") || s.contains("已付款")) {
            return false;
        }
        if (lc.contains("mspcontainer") || lc.contains("alipay") || lc.contains("wechat")
                || lc.contains("tencent.mm") || lc.contains("cashier") || lc.contains("wxpay")
                || lc.contains("fingerprint")) {
            return true;
        }
        return s.contains("使用密码") || s.contains("立即支付") || s.contains("确认付款")
                || s.contains("确认支付") || s.contains("付款方式") || s.contains("请输入支付密码")
                || s.contains("请验证指纹") || s.contains("正在校验指纹");
    }

    /**
     * 外卖/闪购页面上的店名：「阿花煎饺店 闪购专送」「XX 闪购专送」等。
     * 2026-12-22 淘宝闪购：收银台和「下单成功」页都不带店名，只有付完款弹出的订单详情 /
     * 订单通知里有「阿花煎饺店 闪购专送」——OCR 时顺手记下来，随 payload.ctx 带给网页端当商户。
     */
    private static final Pattern SHOP_NAME = Pattern.compile(
        "([\\u4e00-\\u9fa5A-Za-z0-9·&（）()]{2,12}(?:店|铺|馆|坊|轩|居|堂|记|屋|家))\\s*(?:闪购专送|专送|闪购)");

    public static String extractShopName(String raw) {
        if (raw == null || raw.isEmpty()) return null;
        String s = raw.replaceAll("[\\s\\u00a0]+", " ");
        Matcher m = SHOP_NAME.matcher(s);
        while (m.find()) {
            String n = m.group(1) == null ? "" : m.group(1).trim();
            if (n.length() >= 2) return n;
        }
        return null;
    }

    /**
     * Alipay old-bill detail pages say 「交易成功」; that word alone must not book a record, so
     * Alipay tree scans require a real success phrase (or 「转账成功」).
     */
    private static final String[] ALIPAY_STRONG_SUCCESS_WORDS = {
        "支付成功", "付款成功", "支付完成", "付款完成", "转账成功", "已支付", "已付款"
    };

    public static boolean isAlipaySuccess(String raw) {
        return isAlipaySuccess(raw, System.currentTimeMillis());
    }

    public static boolean isAlipaySuccess(String raw, long nowMs) {
        if (raw == null) return false;
        String s = compact(raw);
        if (s.isEmpty()) return false;
        s = stripPromo(s);
        if (containsAny(s, FAIL_WORDS)) return false;
        // 高德打车等「免密支付」的扣款结果不写「支付成功」，而是在支付宝账单详情里写
        // 「自动扣款成功」。只认带精确「支付时间」且足够新的详情页，绝不凭账单列表/旧账单记账。
        if (isAlipayAutoDebitSuccess(raw, nowMs)) return true;
        if (!containsAny(s, ALIPAY_STRONG_SUCCESS_WORDS)) return false;
        return extractAmount(raw) != null;
    }

    /** 支付宝账单详情里的「支付时间 2026-12-31 16:15:00」。 */
    private static final Pattern AUTO_DEBIT_TIME = Pattern.compile(
        "支付时间\\s*[:：]?\\s*(20\\d{2})[-/年.](\\d{1,2})[-/月.](\\d{1,2})日?\\s*(\\d{1,2}):(\\d{2})");
    private static final long AUTO_DEBIT_FRESH_PAST_MS = 2 * 60 * 60 * 1000L;
    private static final long AUTO_DEBIT_CLOCK_SKEW_MS = 10 * 60 * 1000L;

    /**
     * 支付宝免密扣款（高德打车等）的账单详情成功判定：
     * 页面必须出现「自动扣款成功 / 扣款成功 / 代扣成功」，带精确「支付时间」，且支付时间在
     * 最近 2 小时内。账单列表只有「昨天 16:15」这类相对时间，旧账单也超过 2 小时，都不会入账。
     */
    public static boolean isAlipayAutoDebitSuccess(String raw) {
        return isAlipayAutoDebitSuccess(raw, System.currentTimeMillis());
    }

    public static boolean isAlipayAutoDebitSuccess(String raw, long nowMs) {
        if (raw == null) return false;
        String s = compact(raw);
        if (s.isEmpty()) return false;
        s = stripPromo(s);
        if (!(s.contains("自动扣款成功") || s.contains("扣款成功") || s.contains("代扣成功"))) return false;
        if (containsAny(s, FAIL_WORDS)) return false;
        Matcher m = AUTO_DEBIT_TIME.matcher(raw);
        if (!m.find()) return false;
        try {
            int y = Integer.parseInt(m.group(1));
            int mo = Integer.parseInt(m.group(2));
            int d = Integer.parseInt(m.group(3));
            int h = Integer.parseInt(m.group(4));
            int mi = Integer.parseInt(m.group(5));
            Calendar cal = Calendar.getInstance();
            cal.setLenient(false);
            cal.set(y, mo - 1, d, h, mi, 0);
            cal.set(Calendar.MILLISECOND, 0);
            long payAt = cal.getTimeInMillis();
            long delta = nowMs - payAt;
            if (delta < -AUTO_DEBIT_CLOCK_SKEW_MS || delta > AUTO_DEBIT_FRESH_PAST_MS) return false;
        } catch (Exception e) {
            return false;
        }
        return extractAmount(raw) != null;
    }

    private static final String[] DOUYIN_FAIL_WORDS = {
        "支付失败", "付款失败", "交易失败", "交易关闭", "支付取消", "取消支付",
        "待支付", "待付款", "等待付款", "未支付", "订单已关闭"
    };

    /**
     * 支付宝「账单」列表页（XRiverActivity）：一整页交易摘要，既有本月合计也有别的订单/退款。
     * 这一页绝不能整页扫描入账，只认点进去后的单笔账单详情。
     */
    public static boolean isAlipayBillList(String raw) {
        if (raw == null) return false;
        String s = compact(raw);
        if (s.isEmpty()) return false;
        return s.contains("搜索交易记录") || s.contains("我的账单贴纸")
                || (s.contains("全部") && s.contains("支出") && s.contains("转账") && s.contains("退款")
                    && s.contains("订单") && s.contains("筛选"));
    }

    /**
     * 抖音支付成功页（H5，读不到无障碍文字，只能 OCR）：核心文案是「支付成功」，
     * 但金额不在成功页上——成功页还混有推荐商品的价格，绝不能从这一页提取金额。
     */
    public static boolean isDouyinSuccessPage(String raw) {
        if (raw == null) return false;
        String s = stripPromo(compact(raw));
        if (s.isEmpty()) return false;
        if (containsAny(s, DOUYIN_FAIL_WORDS)) return false;
        return s.contains("支付成功") || s.contains("付款成功");
    }

    /**
     * 抖音付款后的订单详情页（同样常是 H5/自绘，只能 OCR）：「实付 ¥7.80」+ 打包中/待发货等。
     * 不把「申请退款」「7天无理由退货」当失败或收入；调用方还要求金额与收银台暂存金额一致。
     */
    public static boolean isDouyinOrderPaidPage(String raw) {
        if (raw == null) return false;
        String s = compact(raw);
        if (s.isEmpty()) return false;
        if (containsAny(s, DOUYIN_FAIL_WORDS)) return false;
        // 必须同时有订单页特征：成功页的「订单报销 · 订单实付¥19.9」也会出现「实付」二字，
        // 不能把成功页误当成订单页。
        boolean orderCue = s.contains("订单编号") || s.contains("打包中")
                || s.contains("待发货") || s.contains("待收货");
        if (!orderCue) return false;
        boolean paidStatus = s.contains("打包中") || s.contains("待发货")
                || (s.contains("订单编号") && (s.contains("已支付") || s.contains("支付成功") || s.contains("付款成功")));
        if (!paidStatus) return false;
        return extractDouyinOrderAmount(raw) != null;
    }

    private static final Pattern DOUYIN_ORDER_PAID_AMOUNT = Pattern.compile(
        "(?<!订单)实付款?(?:金额)?\\s*[:：]?\\s*[¥￥]?\\s*([0-9][0-9,]*(?:\\.[0-9]{1,2})?)");

    /**
     * 抖音订单详情页的实付金额。页面顶部先有商品原价（如 ¥24.80），底部才写「实付 ¥7.80」；
     * 通用 extractAmount 会先抓到原价，所以这里只认「实付」后面的金额，避免用错金额。
     */
    public static String extractDouyinOrderAmount(String raw) {
        if (raw == null) return null;
        String s = compact(raw);
        if (s.isEmpty()) return null;
        Matcher m = DOUYIN_ORDER_PAID_AMOUNT.matcher(s);
        if (!m.find()) return null;
        return cleanNumber(m.group(1));
    }

    /** True when the page is a completed 收款 / 退款到账 (money in) page with a usable amount. */
    public static boolean isIncomeSuccess(String raw) {
        if (raw == null) return false;
        String s = compact(raw);
        if (s.isEmpty()) return false;
        // 付款方详情页会写「对方已收款 / 收款方已收到」，那是自己付出去的钱，不是进账
        if (s.contains("对方已收") || s.contains("收款方已收")) return false;
        s = stripPromo(s);
        // 「转账成功」是付款方的转账结果（有的会随一句「对方已收」），不单独算进账；
        // 收款方页面通常带 已收款/收款到账/已存入/到账成功 等字样。
        if (containsAny(s, FAIL_WORDS)) return false;
        boolean billLike = s.contains("交易成功") || s.contains("账单详情") || s.contains("订单号")
                || s.contains("创建时间");
        boolean strong = containsAny(s, INCOME_WORDS);
        boolean bill = billLike && containsAny(s, BILL_INCOME_WORDS);
        if (!strong && !bill) return false;
        return extractAmount(raw) != null;
    }

    /** True when the page looks like a completed payment page with a usable amount. */
    public static boolean isPaymentSuccess(String raw) {
        if (raw == null) return false;
        String s = compact(raw);
        if (s.isEmpty()) return false;
        s = stripPromo(s);
        if (containsAny(s, FAIL_WORDS)) return false;
        if (!containsAny(s, SUCCESS_WORDS)) return false;
        return extractAmount(raw) != null;
    }
}
