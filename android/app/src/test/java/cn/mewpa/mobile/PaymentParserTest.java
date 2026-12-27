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
        System.out.println("支付通知解析测试通过 " + passed + " 项");
    }
}
