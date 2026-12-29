package cn.mewpa.mobile;

public class PaymentParserTest {
    static final String WECHAT="com.tencent.mm";
    static final String ALIPAY="com.eg.android.AlipayGphone";
    static int passed;

    private static void yes(String pkg, String title, String body, String kind, long amount, String name) {
        PaymentParser value = PaymentParser.parse(pkg, title, body);
        if (value == null || !kind.equals(value.kind) || !name.equals(value.merchant)
                || value.amountFen != amount || !(pkg.equals(WECHAT) ? "wechat" : "alipay").equals(value.source)) {
            throw new AssertionError("正常合成样本未通过 " + passed);
        }
        passed++;
    }

    private static void no(String pkg,String title,String body) {
        if (PaymentParser.parse(pkg,title,body) != null) {
            throw new AssertionError("非支付或歧义样本不应入账 " + passed);
        }
        passed++;
    }

    private static void delivery(String title, String text, String expanded, boolean message, String expected) {
        PaymentParser.Signal info = PaymentParser.assess(WECHAT, title, text, expanded, message);
        if (!info.state.equals(expected)) throw new AssertionError("通知未正确分类 " + passed + " " + info.state);
        if ((expected.equals("record") || expected.equals("review")) != (info.receipt != null)) {
            throw new AssertionError("隐藏消息不得生成零元收据");
        }
        if (expected.equals("review") && !"unknown".equals(info.receipt.kind)) throw new AssertionError("应核对");
        passed++;
    }

    public static void main(String[] args) {
        yes(WECHAT,"微信支付","你已向北街咖啡支付12.30元","expense",1230,"北街咖啡");
        yes(WECHAT,"微信支付凭证","支付金额：￥1,230.50\n收款方：测试商家","expense",123050,"测试商家");
        yes(WECHAT,"微信支付","微信支付成功，付款金额：¥16.5","expense",1650,"微信支付");
        yes(ALIPAY,"支付宝","你已付款6.00元给公交公司","expense",600,"公交公司");
        yes(ALIPAY,"支付成功","付款金额：20.00元，商家：书店","expense",2000,"书店");
        yes(WECHAT,"微信支付","你已向张同学转账50.00元","transfer",5000,"张同学");
        yes(ALIPAY,"转账成功","转账金额：188元","transfer",18800,"支付宝");
        yes(ALIPAY,"退款成功","退款金额：1.01元","refund",101,"支付宝");
        yes(WECHAT,"微信支付","退款到账0.01元","refund",1,"微信支付");

        no("evil.sample","微信支付","支付成功 188元");
        no(WECHAT,"新消息","支付成功 188元");
        no(WECHAT,"微信支付","你收到转账 100 元");
        no(ALIPAY,"支付宝","你已收款 1000 元");
        no(WECHAT,"微信支付","向好友转账100元，待确认");
        no(WECHAT,"微信支付","支付成功 30元，另享优惠5元");
        no(ALIPAY,"支付成功","99.00元，验证码123456");
        no(ALIPAY,"支付宝","付款成功 1234");
        no(WECHAT,"微信支付","付款成功 ￥0");
        no(WECHAT,"微信支付","付款成功 1.999元");
        no(WECHAT,"微信支付","支付失败 5元");
        no(ALIPAY,"退款申请","退款 50元");
        no(ALIPAY,"支付宝","登录验证码 955099");
        no(ALIPAY,"支付宝","您支付了20元，未付款");
        no(WECHAT,"微信支付","账单月报：本月消费 992元");
        no(ALIPAY,"支付宝","给好友发送了一个红包");
        no(WECHAT,"微信群","某某：支付成功 12元");
        no(WECHAT,"微信支付","服务通知");
        no(WECHAT,"微信支付","向小林付款30.00元");
        no(ALIPAY,"支付宝","向小林转账50.00元");
        no(ALIPAY,"支付成功","退款金额：0.50元");
        no(WECHAT,"微信支付","你已向好友转账15.00元，待收取");
        no(ALIPAY,"支付宝","订单优惠后付款50元");
        no(ALIPAY,"支付宝","请授权向xx付款10元");
        no(WECHAT,"微信支付","转账成功 30元，已退还");
        no(ALIPAY,"支付宝","向测试商户支付 -12.3元");
        no(ALIPAY,"支付宝","你已付款0.5元给商户，交易号123456789");

        yes(WECHAT,"微信支付","付款码支付成功，支付金额：￥26.80，商户：青柠超市","expense",2680,"青柠超市");
        yes(WECHAT,"微信支付凭证","付款码付款，付款金额：¥12.30\n收款方：北街咖啡","expense",1230,"北街咖啡");
        yes(WECHAT,"微信支付","你已使用付款码向北街咖啡支付18.50元","expense",1850,"北街咖啡");
        yes(WECHAT,"微信支付","你已通过付款码向便利店付款￥12.34","expense",1234,"便利店");
        yes(WECHAT,"微信支付","付款码付款成功 9.99元","expense",999,"微信支付");
        yes(WECHAT,"微信支付凭证","微信支付凭证\n支付金额：¥20.01\n收款方：测试店铺\n支付方式：零钱","expense",2001,"测试店铺");
        yes(WECHAT,"微信支付","你向小店付款 8.01 元，付款成功","expense",801,"小店");
        yes(WECHAT,"微信支付","支付成功：￥18.50\n收款方：咖啡小店","expense",1850,"咖啡小店");
        no(WECHAT,"微信支付","付款码 1234 5678 9012 3456");
        no(WECHAT,"微信支付","出示付款码，支付￥11.00");
        no(WECHAT,"微信支付","请使用付款码向某某支付9.90元");
        no(WECHAT,"微信支付","付款码收款成功￥9.50");
        no(WECHAT,"微信支付","付款码支付失败 9.99元");
        no(WECHAT,"微信支付","付款码支付成功，支付金额 ¥20.00，优惠 2元");
        no(WECHAT,"微信支付","你已使用付款码向小店付款￥10元，验证码123456");
        no(WECHAT,"微信支付","付款码付款中 9.99元");
        no(WECHAT,"微信支付","付款码付款 6.00元");
        no(WECHAT,"微信支付","你已向朋友收款12元");
        no(WECHAT,"微信支付","付款码已更新，30秒内有效");
        delivery("微信", "收到一条消息", "", true, "masked");
        delivery("微信", "你收到了一条消息", "", false, "masked");
        delivery("微信支付", "收到一条消息", "", true, "hint");
        delivery("微信支付凭证", "支付金额：****元", "", false, "hint");
        delivery("微信支付", "微信支付成功，金额已隐藏", "", false, "hint");
        delivery("微信支付", "请查看微信支付凭证", "你已使用付款码向茶铺支付15.00元", false, "record");
        delivery("微信支付", "付款码支付成功18元", "通知详情已隐藏", false, "record");
        delivery("微信支付", "付款码支付成功18元", "付款成功16元", false, "ignore");
        delivery("微信支付", "你已向便利店付款12元", "", true, "review");
        delivery("微信支付", "付款码支付成功￥12.33", "", true, "review");
        delivery("微信支付", "付款码支付成功￥12.33", "付款失败", false, "ignore");
        delivery("微信", "微信支付：付款码支付成功 ¥12.33", "", true, "review");
        delivery("微信", "微信支付：收到一条消息", "", true, "hint");
        delivery("微信", "好友：支付成功 10 元", "", true, "ignore");
        delivery("小王", "收到一条消息", "", true, "ignore");
        delivery("微信支付", "你收到转账1元", "", false, "ignore");
        delivery("微信支付", "你有一笔待收款的转账", "", false, "ignore");
        delivery("微信支付", "验证码 123456", "", true, "ignore");
        delivery("微信支付", "付款码支付失败，金额已隐藏", "", false, "ignore");
        delivery("微信支付", "微信收款到账，金额已隐藏", "", false, "ignore");
        delivery("微信支付", "你已付款12元", "验证码请保密", false, "ignore");
        delivery("微信支付", "你已向茶铺支付12元", "你已向茶铺支付12元", false, "record");
        delivery("微信支付","微信支付凭证","",false,"hint");
        delivery("微信","微信支付：微信支付凭证","",true,"hint");
        delivery("微信支付凭证","","",false,"hint");
        delivery("微信支付","付款码支付成功","",false,"hint");
        delivery("微信支付","退款成功","",false,"ignore");
        delivery("微信支付","收款成功","",false,"ignore");
        delivery("微信","收到一条消息","",true,"masked");
        delivery("微信支付","付款码支付成功","付款成功 ¥8.50",false,"record");
        delivery("微信支付","付款码支付成功 10 元","付款码支付成功，另返 8 元",false,"ignore");
        delivery("微信支付", "微信支付凭证", "微信支付凭证\n支付金额：¥28.70\n收款方：北街咖啡", false, "record");
        delivery("微信支付", "微信支付凭证", "微信支付凭证\n支付金额：¥28.70\n收款方：北街咖啡", true, "review");
        delivery("微信支付", "支付成功，金额已隐藏", "退款成功", false, "ignore");
        delivery("微信支付", "收到一条消息", "本月消费 1,281.00 元", true, "ignore");
        delivery("微信", "内容已隐藏", "", true, "masked");
        delivery("微信", "你收到了一条新消息。", "", true, "masked");
        delivery("微信支付", "付款码支付成功，金额：¥**.**", "", false, "hint");
        delivery("微信支付", "付款码支付成功，实付金额已隐藏", "", false, "hint");
        delivery("微信支付", "付款码支付成功，金额：¥**.**", "你已向北街咖啡支付12.30元", false, "record");
        delivery("微信支付", "支付金额已隐藏", "转账等待确认", true, "ignore");
        delivery("微信支付", "支付成功，金额已隐藏", "收到转账20元", false, "ignore");
        delivery("微信", "微信支付：付款码支付成功，金额已隐藏", "", true, "hint");
        delivery("微信支付凭证", "已隐藏通知内容", "", false, "hint");
        delivery("微信", "支付成功，金额已隐藏", "", false, "masked");
        delivery("微信", "你已付款¥800.00", "", true, "ignore");
        System.out.println("支付通知解析测试通过 " + passed + " 项");
    }
}
