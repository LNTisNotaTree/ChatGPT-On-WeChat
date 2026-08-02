export interface IConfig {
  openaiApiKey: string;
  openaiOrganizationID?: string;
  chatgptTriggerKeyword: string;
  wechatPayAppID: string;
  wechatPayMerchantID: string;
  wechatPayApiV3Key: string;
  wechatPayNotifyUrl: string;
  wechatPayNotifyPort: number;
  wechatPayAmountInCents: number;
  wechatPayQuotaPerOrder: number;
  freeQuota: number;
}

export enum WeChatPayTradeState {
  NotPay = "NOTPAY",
  Success = "SUCCESS",
  Closed = "CLOSED",
}

export interface IWeChatPayOrder {
  outTradeNo: string;
  payerId: string;
  amountInCents: number;
  description: string;
  tradeState: WeChatPayTradeState;
  codeUrl: string;
  createdAt: number;
  paidAt?: number;
  transactionId?: string;
}
