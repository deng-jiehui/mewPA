package cn.mewpa.mobile;

import java.math.BigDecimal;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** 仅解析白名单内、具有明确交易结构和单笔人民币金额的简体中文通知。 */
final class PaymentParser {
    static final String WECHAT = "com.tencent.mm";
    static final String ALIPAY = "com.eg.android.AlipayGphone";
    private static final Pattern TITLE = Pattern.compile(
            "(?:微信支付(?:凭证|通知)?|支付宝(?:交易提醒)?|交易提醒|消费提醒|支付成功|付款成功|转账成功|退款成功|退款到账)");
    private static final Pattern UNSAFE = Pattern.compile(
            "验证码|校验码|动态码|动态口令|密码|登录|身份验证|授权|收款码|风控|风险|安全验证|付款码已|出示|请求付款|"
            + "失败|待确认|待收款|待支付|等待|处理中|未付款|未支付|未完成|退还|已退回|撤销|取消|申请|"
            + "点击|链接|红包|优惠|账单|月报|账户余额|剩余|交易号|订单号|转账给你|收款成功|"
            + "收款到账|到账通知|收到了?转账|向你|向您|://|@|\\[|\\]|\\p{Cf}");
    private static final String NUM = "(?:[0-9]{1,3}(?:,[0-9]{3}){1,2}|[0-9]{1,8})(?:\\.[0-9]{1,2})?";
    private static final Pattern MONEY = Pattern.compile(
            "(?<![\\d.,+\\-])(?:[￥¥]\\s*(" + NUM + ")(?:[ \\t]*元)?|(" + NUM + ")\\s*元)(?![\\d.])");
    private static final String NAME = "([^,，。;；\\r\\n：:￥¥]{1,42}?)";
    private static final String WHO = "(?:你|您)?(?:已|已经|成功)?";
    private static final String ACTION = "(?:支付|付款|转账)";
    private static final Pattern DIRECT = Pattern.compile(
            "^" + WHO + "向" + NAME + "(?:成功)?" + ACTION + "(?:了|成功)?[:：]?¤$");
    private static final Pattern PAYEE = Pattern.compile(
            "^" + WHO + ACTION + "(?:了|成功)?[:：]?¤给" + NAME + "$");
    private static final Pattern STANDARD = Pattern.compile(
            "^(?:(?:(?:微信|支付宝)?(?:付款|支付|转账|退款)(?:到账|成功)[，,]?)?"
            + "(?:支付金额|付款金额|转账金额|退款金额|金额)?[:：]?¤)"
            + "(?:[，,](?:收款方|商户|商家|对方)[:：]?" + NAME + ")?$");
    private static final Pattern PAID = Pattern.compile(
            "^(?:你|您)?(?:已|成功)(?:付款|支付|转账)[:：]?¤$");

    final String source;
    final String kind;
    final String merchant;
    final long amountFen;

    private PaymentParser(String source, String kind, long amountFen, String merchant) {
        this.source = source;
        this.kind = kind;
        this.amountFen = amountFen;
        this.merchant = merchant;
    }

    static boolean supports(String pkg) {
        return WECHAT.equals(pkg) || ALIPAY.equals(pkg);
    }

    static boolean acceptsTitle(String pkg, String title) {
        if (!supports(pkg) || title == null || title.length() > 24) return false;
        if (WECHAT.equals(pkg) && !title.startsWith("微信支付")) return false;
        if (ALIPAY.equals(pkg) && title.startsWith("微信")) return false;
        return TITLE.matcher(title).matches();
    }

    static final class Signal {
        final String state;
        final PaymentParser receipt;
        Signal(String state, PaymentParser receipt) {
            this.state = state;
            this.receipt = receipt;
        }
    }

    private static final Pattern HIDDEN = Pattern.compile(
            "(?:你|您)?(?:已)?收到(?:了)?(?:一|[0-9]+)?条?(?:新)?消息[。！!]?|(?:通知|消息)(?:内容|详情)?已隐藏|内容已隐藏|已隐藏(?:通知|消息)内容|"
            + "(?:微信)?(?:付款码)?(?:支付|付款)?(?:成功)?[，,：:]?(?:支付金额|付款金额|实付金额|金额)?(?:已隐藏|[：:]?[¥￥]?[*＊•]{2,}(?:[.][*＊•]{1,2})?元?)");
    private static final Pattern NO_AMOUNT = Pattern.compile(
            "微信支付凭证|(?:微信)?(?:付款码)?(?:支付|付款)成功[。！!]?");
    private static final Pattern PREFIX = Pattern.compile("^(微信支付凭证|微信支付)[：:]\\s*");
    private static final Signal IGNORED = new Signal("ignore", null);

    static boolean genericTitle(String pkg, String title) {
        return WECHAT.equals(pkg) && ("微信".equals(title) || "".equals(title))
                || ALIPAY.equals(pkg) && "支付宝".equals(title);
    }

    // 仅在支付来源明确时提示核对。完全匿名的微信消息只标记“内容隐藏”，不创建候选账目。
    private static boolean emptyOrMasked(String value) {
        return value.isEmpty() || NO_AMOUNT.matcher(value).matches() || HIDDEN.matcher(value).matches();
    }

    static Signal assess(String pkg, String title, String text, String expanded, boolean message) {
        if (!supports(pkg) || title == null) return IGNORED;
        boolean generic = genericTitle(pkg, title);
        if (!generic && !acceptsTitle(pkg, title)) return IGNORED;
        String a = text == null ? "" : text.trim();
        String b = expanded == null ? "" : expanded.trim();
        if (a.length() > 180 || b.length() > 180) return IGNORED;
        String label = title;
        if (generic && WECHAT.equals(pkg)) {
            Matcher x = PREFIX.matcher(a), y = PREFIX.matcher(b);
            if (x.find() || y.find()) {
                label = a.startsWith("微信支付凭证") || b.startsWith("微信支付凭证") ? "微信支付凭证" : "微信支付";
                if (!PREFIX.matcher(a).find() && !a.isEmpty() && !HIDDEN.matcher(a).matches()) return IGNORED;
                if (!PREFIX.matcher(b).find() && !b.isEmpty() && !HIDDEN.matcher(b).matches()) return IGNORED;
                a = PREFIX.matcher(a).replaceFirst("");
                b = PREFIX.matcher(b).replaceFirst("");
                message = true;
            } else {
                return HIDDEN.matcher(a).matches() || HIDDEN.matcher(b).matches()
                        ? new Signal("masked", null) : IGNORED;
            }
        }
        if (UNSAFE.matcher(a).find() || UNSAFE.matcher(b).find()) return IGNORED;
        PaymentParser first = parse(pkg, label, a), full = parse(pkg, label, b);
        if (first != null && full != null && (first.amountFen != full.amountFen
                || !first.kind.equals(full.kind))) return IGNORED;
        PaymentParser hit = full != null ? full : first;
        if (hit != null) {
            String other = full != null ? a : b;
            if ((first == null || full == null) && MONEY.matcher(other).find()) return IGNORED;
            // 聊天样式的通知不能证明真实交易。仅提取金额让本人核对，不留聊天名称。
            if (message) return new Signal("review", new PaymentParser(hit.source, "unknown",
                    hit.amountFen, WECHAT.equals(pkg) ? "微信支付" : "支付宝"));
            return new Signal("record", hit);
        }
        // 两段文本都要符合脱敏或凭证格式，避免将消费汇总等其他消息变成补记提醒。
        if (!emptyOrMasked(a) || !emptyOrMasked(b)) return IGNORED;
        boolean hint = NO_AMOUNT.matcher(a).matches() || NO_AMOUNT.matcher(b).matches()
                || (label.equals("微信支付凭证") && a.isEmpty() && b.isEmpty());
        if (hint && WECHAT.equals(pkg)) return new Signal("hint", null);
        if (HIDDEN.matcher(a).matches() || HIDDEN.matcher(b).matches()) {
            if (generic && !WECHAT.equals(pkg)) return new Signal("masked", null);
            if (label.startsWith("微信支付") || label.equals("支付成功") || label.equals("付款成功"))
                return new Signal("hint", null);
        }
        return IGNORED;
    }

    static PaymentParser parse(String pkg, String title, String body) {
        if (!acceptsTitle(pkg, title) || body == null || body.length() > 180
                || UNSAFE.matcher(body).find() || body.indexOf('¤') >= 0) return null;
        if (WECHAT.equals(pkg)) {
            String content = body.trim();
            if (content.startsWith("微信支付凭证")) {
                title = "微信支付凭证";
                content = content.replaceFirst("^微信支付凭证[\\s，,：:]*", "");
            }
            // “付款码”仅在有付款成功依据的固定句式中是渠道描述。码值和待付款提示一律不处理。
            content = content.replaceFirst("^((?:你|您)?(?:已|已经))(?:通过|使用)付款码(?=向)", "$1")
                    .replaceFirst("^(?:微信)?付款码(?=(?:支付|付款)成功)", "")
                    .replaceFirst("^(支付成功|付款成功)[:：]", "$1，")
                    .replaceFirst("^(你|您)向([^，,。\\r\\n]{1,42})((?:付款|支付).+)[，,](?:付款|支付)成功[。！!]?$", "$1已向$2$3");
            if ("微信支付凭证".equals(title)) {
                content = content.replaceFirst("^付款码(?:付款|支付)[，,\\s]+(?=付款金额|支付金额)", "")
                        .replaceFirst("[，,\\r\\n]+支付方式[：:]?(?:零钱|零钱通|银行卡|信用卡|储蓄卡)[。！!]?$", "");
            }
            body = content;
        }
        if (body.contains("付款码")) return null;
        Matcher money = MONEY.matcher(body);
        if (!money.find()) return null;
        String number = money.group(1) != null ? money.group(1) : money.group(2);
        int start = money.start(), end = money.end();
        if (money.find()) return null;
        long cents = new BigDecimal(number.replace(",", "")).movePointRight(2).longValueExact();
        if (cents < 1 || cents >= 10000000000L) return null;
        String simplified = (body.substring(0, start) + "¤" + body.substring(end))
                .trim().replaceAll("[\\r\\n]+", "，").replaceAll("\\s+", "")
                .replaceAll("[。！!]$", "");
        Matcher a = DIRECT.matcher(simplified), b = PAYEE.matcher(simplified), c = STANDARD.matcher(simplified);
        String merchant = null;
        if (a.matches() || b.matches()) {
            boolean confirmed = simplified.startsWith("你已") || simplified.startsWith("您已")
                    || simplified.startsWith("已") || simplified.contains("成功")
                    || title.endsWith("成功") || title.equals("微信支付凭证");
            if (!confirmed) return null;
        }
        if (a.matches()) {
            merchant = a.group(1);
        } else if (b.matches()) {
            merchant = b.group(1);
        } else if (c.matches()) {
            String proof = title + simplified;
            if (!(proof.contains("成功") || proof.contains("退款到账") || title.equals("微信支付凭证"))) {
                return null;
            }
            merchant = c.group(1);
        } else if (!PAID.matcher(simplified).matches()) {
            return null;
        }
        if (merchant != null && (merchant.matches(".*[0-9]{5,}.*") || merchant.contains("¤"))) return null;
        boolean wechat = WECHAT.equals(pkg);
        if (merchant == null) merchant = wechat ? "微信支付" : "支付宝";
        String words = title + simplified;
        if (words.contains("退款") && (title.equals("支付成功") || title.equals("付款成功")
                || title.equals("转账成功"))) return null;
        String kind = words.contains("退款") ? "refund" : words.contains("转账") ? "transfer" : "expense";
        return new PaymentParser(wechat ? "wechat" : "alipay", kind, cents, merchant);
    }
}
