// src/safety/rate-limiter.ts — Anti-ban rate limiting, active hours, jitter, and cooldown
import { EngineConfig } from "../config.js";
import { StateStore } from "../state/store.js";

export type ActionType = "newOutreach" | "replies";

export class RateLimiter {
  constructor(
    private readonly config: EngineConfig,
    private readonly store: StateStore
  ) {}

  isWithinActiveHours(): boolean {
    const hour = new Date().getHours();
    const [start, end] = this.config.schedule.activeHours;
    if (start <= end) return hour >= start && hour < end;
    return hour >= start || hour < end;
  }

  canPerform(type: ActionType): { allowed: boolean; reason?: string } {
    const now = Date.now();
    const actions = this.store.getActions();

    if (now < actions.cooldownUntil) {
      const remainingSec = Math.ceil((actions.cooldownUntil - now) / 1000);
      return { allowed: false, reason: `Cooldown aktif (${remainingSec}sn kaldı)` };
    }

    if (!this.isWithinActiveHours()) {
      return { allowed: false, reason: "Aktif saatler dışında" };
    }

    const oneHourAgo = now - 3_600_000;
    const oneDayAgo = now - 86_400_000;
    const timestamps = actions[type];

    const lastHourCount = timestamps.filter((t) => t > oneHourAgo).length;
    const lastDayCount = timestamps.filter((t) => t > oneDayAgo).length;

    const maxHour = type === "newOutreach" ? this.config.limits.maxNewOutreachPerHour : this.config.limits.maxRepliesPerHour;
    const maxDay = type === "newOutreach" ? this.config.limits.maxNewOutreachPerDay : this.config.limits.maxRepliesPerDay;

    if (lastHourCount >= maxHour) {
      return { allowed: false, reason: `Saatlik limit doldu (${lastHourCount}/${maxHour})` };
    }
    if (lastDayCount >= maxDay) {
      return { allowed: false, reason: `Günlük limit doldu (${lastDayCount}/${maxDay})` };
    }

    if (type === "newOutreach") {
      const elapsed = now - this.store.getLastOutreachAt();
      if (elapsed < this.config.schedule.newOutreachIntervalMs) {
        return { allowed: false, reason: "Outreach bekleme süresi dolmadı" };
      }
    }

    return { allowed: true };
  }

  record(type: ActionType): void {
    this.store.recordAction(type);
  }

  triggerWarningCooldown(reason: string): void {
    const until = Date.now() + this.config.limits.warningCooldownMs;
    this.store.setCooldown(until);
    console.warn(`[SAFETY] Cooldown (${reason}) -> ${new Date(until).toISOString()}`);
  }

  async waitWithJitter(): Promise<void> {
    const [min, max] = this.config.schedule.jitterMs;
    const delay = Math.floor(Math.random() * (max - min + 1)) + min;
    await new Promise((resolve) => setTimeout(resolve, delay));
  }
}
