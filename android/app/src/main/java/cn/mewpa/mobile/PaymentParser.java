package cn.mewpa.mobile;

import java.math.BigDecimal;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** 仅解析白名单内、具有明确交易结构和单笔人民币金额的简体中文通知。 */
final class PaymentParser {
    static final String WECHAT = "com.tencent.mm";
    static final String ALIPAY = "com.eg.android.AlipayGphone";
    private static final Pattern TITLE = Pattern.compile(
            "(?:微信支付(?:凭证)?|支付宝(?:交易提醒)?|交易提醒|消费提醒|支付成功|付款成功|转账成功|退款成功|退款到账)");
    private static final Pattern UNSAFE = Pattern.compile(
            "验证码|校验码|动态码|动态口令|密码|登录|身份验证|授权|付款码|收款码|风控|风险|安全验证|"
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

    static PaymentParser parse(String pkg, String title, String body) {
        if (!acceptsTitle(pkg, title) || body == null || body.length() > 180
                || UNSAFE.matcher(body).find() || body.indexOf('¤') >= 0) return null;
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
