import { Config } from "./config.js";

// In-memory per-user message quota. A payment tops it up.
export class QuotaStore {
  private balances: Map<string, number> = new Map();

  balanceOf(userId: string): number {
    const balance = this.balances.get(userId);
    if (balance === undefined) {
      this.balances.set(userId, Config.freeQuota);
      return Config.freeQuota;
    }
    return balance;
  }

  hasQuota(userId: string): boolean {
    return this.balanceOf(userId) > 0;
  }

  consume(userId: string): boolean {
    const balance = this.balanceOf(userId);
    if (balance <= 0) {
      return false;
    }
    this.balances.set(userId, balance - 1);
    return true;
  }

  topUp(userId: string, messages: number): number {
    const balance = this.balanceOf(userId) + messages;
    this.balances.set(userId, balance);
    return balance;
  }
}
