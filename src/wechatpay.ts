import crypto from "crypto";
import { Config } from "./config.js";
import { IWeChatPayOrder, WeChatPayTradeState } from "./interface.js";

// WeChat Pay Native (scan-to-pay) demo client.
// It keeps the real v3 request shape but never talks to api.mch.weixin.qq.com:
// orders live in memory and are settled by the local mock notify server.
export class WeChatPayClient {
  private orders: Map<string, IWeChatPayOrder> = new Map();

  get isDemoMode(): boolean {
    return !Config.wechatPayMerchantID || !Config.wechatPayApiV3Key;
  }

  // build the v3 "JSAPI/Native prepay" request body, kept for reference and logging
  buildNativeOrderRequest(order: IWeChatPayOrder) {
    return {
      appid: Config.wechatPayAppID,
      mchid: Config.wechatPayMerchantID,
      description: order.description,
      out_trade_no: order.outTradeNo,
      notify_url: Config.wechatPayNotifyUrl,
      amount: { total: order.amountInCents, currency: "CNY" },
    };
  }

  // create a Native order and return the code_url to be rendered as a QR code
  async createNativeOrder(
    payerId: string,
    amountInCents: number,
    description: string
  ): Promise<IWeChatPayOrder> {
    const outTradeNo = `DEMO${Date.now()}${crypto
      .randomBytes(4)
      .toString("hex")}`;
    const order: IWeChatPayOrder = {
      outTradeNo,
      payerId,
      amountInCents,
      description,
      tradeState: WeChatPayTradeState.NotPay,
      codeUrl: `weixin://wxpay/bizpayurl?pr=${outTradeNo}`,
      createdAt: Date.now(),
    };
    this.orders.set(outTradeNo, order);
    console.log(
      `💰 Native order created${this.isDemoMode ? " (demo mode)" : ""}:`,
      this.buildNativeOrderRequest(order)
    );
    return order;
  }

  getOrder(outTradeNo: string): IWeChatPayOrder | undefined {
    return this.orders.get(outTradeNo);
  }

  ordersOfPayer(payerId: string): Array<IWeChatPayOrder> {
    return [...this.orders.values()].filter((o) => o.payerId === payerId);
  }

  // settle an order, as the WeChat Pay notify callback would do
  markAsPaid(outTradeNo: string): IWeChatPayOrder | undefined {
    const order = this.orders.get(outTradeNo);
    if (!order || order.tradeState === WeChatPayTradeState.Success) {
      return order;
    }
    order.tradeState = WeChatPayTradeState.Success;
    order.paidAt = Date.now();
    order.transactionId = `4200${crypto.randomBytes(8).toString("hex")}`;
    return order;
  }
}
