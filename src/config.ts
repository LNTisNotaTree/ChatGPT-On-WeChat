import * as dotenv from "dotenv";
dotenv.config();
import fs from "fs";
import { parse } from "yaml";
import { IConfig } from "./interface";

let configFile: any = {};

// get configurations from 'config.yaml' first
if (fs.existsSync("./config.yaml")) {
  const file = fs.readFileSync("./config.yaml", "utf8");
  configFile = parse(file);
}
// if 'config.yaml' not exist, read them from env
else {
  configFile = {
    openaiApiKey: process.env.OPENAI_API_KEY,
    openaiOrganizationID: process.env.OPENAI_ORGANIZATION_KEY,
    chatgptTriggerKeyword: process.env.CHATGPT_TRIGGER_KEYWORD,
    wechatPayAppID: process.env.WECHAT_PAY_APP_ID,
    wechatPayMerchantID: process.env.WECHAT_PAY_MERCHANT_ID,
    wechatPayApiV3Key: process.env.WECHAT_PAY_API_V3_KEY,
    wechatPayNotifyUrl: process.env.WECHAT_PAY_NOTIFY_URL,
    wechatPayNotifyPort: process.env.WECHAT_PAY_NOTIFY_PORT,
    wechatPayAmountInCents: process.env.WECHAT_PAY_AMOUNT_IN_CENTS,
    wechatPayQuotaPerOrder: process.env.WECHAT_PAY_QUOTA_PER_ORDER,
    freeQuota: process.env.FREE_QUOTA,
  };
}

// warning if no OpenAI API key found
if (configFile.openaiApiKey === undefined) {
  console.error(
    "⚠️ No OPENAI_API_KEY found in env, please export to env or configure in config.yaml"
  );
}

export const Config: IConfig = {
  openaiApiKey: configFile.openaiApiKey,
  openaiOrganizationID: configFile.openaiOrganizationID || "",
  chatgptTriggerKeyword: configFile.chatgptTriggerKeyword || "",
  wechatPayAppID: configFile.wechatPayAppID || "",
  wechatPayMerchantID: configFile.wechatPayMerchantID || "",
  wechatPayApiV3Key: configFile.wechatPayApiV3Key || "",
  wechatPayNotifyUrl:
    configFile.wechatPayNotifyUrl || "http://localhost:3000/wechatpay/notify",
  wechatPayNotifyPort: Number(configFile.wechatPayNotifyPort) || 3000,
  wechatPayAmountInCents: Number(configFile.wechatPayAmountInCents) || 100,
  wechatPayQuotaPerOrder: Number(configFile.wechatPayQuotaPerOrder) || 50,
  freeQuota: Number(configFile.freeQuota) || 10,
};
