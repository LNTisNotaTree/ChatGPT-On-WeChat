import http from "http";
import QRCode from "qrcode";
import { FileBox } from "file-box";
import { ContactInterface, RoomInterface } from "wechaty/impls";
import { Config } from "./config.js";
import { IWeChatPayOrder, WeChatPayTradeState } from "./interface.js";
import { QuotaStore } from "./quota.js";
import { WeChatPayClient } from "./wechatpay.js";

const PAY_COMMAND = "/pay";
const QUOTA_COMMAND = "/quota";

// Chat-side WeChat Pay demo: `/pay` returns a Native QR code, the mock notify
// server settles the order and tops up the payer's message quota.
export class PaymentBot {
  private payClient = new WeChatPayClient();
  private quota = new QuotaStore();
  private talkers: Map<string, ContactInterface> = new Map();
  private notifyServer?: http.Server;

  get quotaStore(): QuotaStore {
    return this.quota;
  }

  isPaymentCommand(text: string): boolean {
    const command = text.trim().toLowerCase();
    return command.startsWith(PAY_COMMAND) || command.startsWith(QUOTA_COMMAND);
  }

  async onPaymentCommand(
    talker: ContactInterface,
    room: RoomInterface | undefined,
    text: string
  ): Promise<void> {
    const target = room || talker;
    const command = text.trim().toLowerCase();
    this.talkers.set(talker.id, talker);
    if (command.startsWith(QUOTA_COMMAND)) {
      await target.say(
        `🤖️：你还剩 ${this.quota.balanceOf(talker.id)} 条对话额度，发送 ${PAY_COMMAND} 充值`
      );
      return;
    }
    const order = await this.payClient.createNativeOrder(
      talker.id,
      Config.wechatPayAmountInCents,
      `ChatGPT ${Config.wechatPayQuotaPerOrder} 条对话额度`
    );
    await target.say(this.orderMessage(order));
    await target.say(await this.orderQrCode(order));
    if (this.payClient.isDemoMode) {
      await target.say(
        `🧪 演示模式：二维码无法真实支付，请调用 ${this.demoPayUrl(order)} 模拟支付回调`
      );
    }
  }

  private orderMessage(order: IWeChatPayOrder): string {
    const amount = (order.amountInCents / 100).toFixed(2);
    return [
      "🤖️：请使用微信扫码支付",
      `订单号：${order.outTradeNo}`,
      `商品：${order.description}`,
      `金额：¥${amount}`,
    ].join("\n");
  }

  private async orderQrCode(order: IWeChatPayOrder): Promise<FileBox> {
    const buffer = await QRCode.toBuffer(order.codeUrl);
    return FileBox.fromBuffer(buffer, `${order.outTradeNo}.png`);
  }

  private demoPayUrl(order: IWeChatPayOrder): string {
    return `http://localhost:${Config.wechatPayNotifyPort}/wechatpay/demo-pay/${order.outTradeNo}`;
  }

  // settle an order and notify the payer in WeChat
  private async settleOrder(outTradeNo: string): Promise<boolean> {
    const order = this.payClient.getOrder(outTradeNo);
    if (!order) {
      return false;
    }
    const alreadyPaid = order.tradeState === WeChatPayTradeState.Success;
    this.payClient.markAsPaid(outTradeNo);
    if (alreadyPaid) {
      return true;
    }
    const balance = this.quota.topUp(
      order.payerId,
      Config.wechatPayQuotaPerOrder
    );
    console.log(`✅ Order ${outTradeNo} paid, ${order.payerId} has ${balance}`);
    const talker = this.talkers.get(order.payerId);
    if (talker) {
      await talker.say(
        `🤖️：支付成功，订单 ${outTradeNo}，当前剩余 ${balance} 条对话额度`
      );
    }
    return true;
  }

  // local server standing in for the WeChat Pay notify callback
  startNotifyServer(): void {
    if (this.notifyServer) {
      return;
    }
    this.notifyServer = http.createServer(async (request, response) => {
      const url = request.url || "";
      const demoPayMatch = url.match(/^\/wechatpay\/demo-pay\/(\w+)$/);
      const outTradeNo = demoPayMatch
        ? demoPayMatch[1]
        : url === "/wechatpay/notify"
        ? await this.readOutTradeNo(request)
        : undefined;
      if (!outTradeNo) {
        response.writeHead(404).end();
        return;
      }
      const settled = await this.settleOrder(outTradeNo);
      response
        .writeHead(settled ? 200 : 404, { "Content-Type": "application/json" })
        .end(
          JSON.stringify(
            settled ? { code: "SUCCESS" } : { code: "ORDER_NOT_EXIST" }
          )
        );
    });
    this.notifyServer.listen(Config.wechatPayNotifyPort, () => {
      console.log(
        `💰 WeChat Pay notify server listening on ${Config.wechatPayNotifyPort}`
      );
    });
  }

  private async readOutTradeNo(
    request: http.IncomingMessage
  ): Promise<string | undefined> {
    const chunks: Array<Buffer> = [];
    for await (const chunk of request) {
      chunks.push(chunk as Buffer);
    }
    try {
      const body = JSON.parse(Buffer.concat(chunks).toString());
      return body?.out_trade_no || body?.resource?.out_trade_no;
    } catch (e) {
      console.error(`❌ Invalid notify payload: ${e}`);
      return undefined;
    }
  }
}
