// src/engine/orchestrator.ts — Main loop: queued replies, paced outreach, direct commands, .env persistence
import fs from "node:fs";
import { EngineConfig, ENV_PATH } from "../config.js";
import { TermuxInstagramClient } from "../ig/client.js";
import { ExternalLLMClient } from "../llm/client.js";
import { RateLimiter } from "../safety/rate-limiter.js";
import { ContactRecord, StateStore } from "../state/store.js";

export class ConversationOrchestrator {
  private running = false;
  private paused = true;
  private autoOutreachEnabled: boolean;
  private autoReplyEnabled: boolean;
  private followBeforeDM: boolean;
  private replyQueue: Array<{ threadId: string; username: string; lastMessageText: string }> = [];
  private logs: string[] = [];

  constructor(
    private readonly config: EngineConfig,
    private readonly ig: TermuxInstagramClient,
    private readonly llm: ExternalLLMClient,
    private readonly limiter: RateLimiter,
    private readonly store: StateStore
  ) {
    this.autoOutreachEnabled = config.features.autoOutreachEnabled;
    this.autoReplyEnabled = config.features.autoReplyEnabled;
    this.followBeforeDM = config.features.followBeforeDM;
  }

  private log(msg: string): void {
    const line = `[${new Date().toLocaleTimeString()}] ${msg}`;
    this.logs.push(line);
    if (this.logs.length > 60) this.logs.shift();
    console.log(line);
  }

  async start(): Promise<void> {
    this.running = true;
    this.log(`Engine ready (paused) as "${this.config.persona.name}"`);

    while (this.running) {
      if (!this.paused) {
        try {
          await this.tick();
        } catch (err) {
          this.log(`Tick error: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      await new Promise((r) => setTimeout(r, this.config.schedule.inboxPollIntervalMs));
    }
  }

  stop(): void {
    this.running = false;
  }

  setPaused(p: boolean): void {
    this.paused = p;
    this.log(p ? "Motor duraklatıldı." : "Motor başlatıldı.");
  }

  setAutoOutreach(v: boolean): void {
    this.autoOutreachEnabled = v;
    this.saveEnvKeys({ AUTO_OUTREACH: String(v) });
    this.log(`Oto yeni mesaj: ${v ? "AÇIK" : "KAPALI"}`);
  }

  setAutoReply(v: boolean): void {
    this.autoReplyEnabled = v;
    this.saveEnvKeys({ AUTO_REPLY: String(v) });
    this.log(`Oto DM yanıt: ${v ? "AÇIK" : "KAPALI"}`);
  }

  setFollowBeforeDM(v: boolean): void {
    this.followBeforeDM = v;
    this.saveEnvKeys({ FOLLOW_BEFORE_DM: String(v) });
    this.log(`Oto takip: ${v ? "AÇIK" : "KAPALI"}`);
  }

  updateOutreachIntervalMinutes(minutes: number): void {
    if (minutes >= 1) {
      this.config.schedule.newOutreachIntervalMs = minutes * 60_000;
      this.saveEnvKeys({ NEW_OUTREACH_MS: String(this.config.schedule.newOutreachIntervalMs) });
      this.log(`Yeni mesaj aralığı: ${minutes} dk`);
    }
  }

  updatePersona(data: {
    name?: string;
    language?: string;
    systemPrompt?: string;
    baseUrl?: string;
    apiKey?: string;
    model?: string;
    temperature?: number;
  }): void {
    if (data.name !== undefined) this.config.persona.name = data.name.trim() || this.config.persona.name;
    if (data.language !== undefined) this.config.persona.language = data.language.trim() || this.config.persona.language;
    if (data.systemPrompt !== undefined) this.config.persona.systemPrompt = data.systemPrompt.trim() || this.config.persona.systemPrompt;
    if (data.baseUrl !== undefined && data.baseUrl.trim()) this.config.llm.baseUrl = data.baseUrl.trim();
    if (data.apiKey !== undefined && data.apiKey.trim()) this.config.llm.apiKey = data.apiKey.trim();
    if (data.model !== undefined) this.config.llm.model = data.model.trim() || this.config.llm.model;
    if (typeof data.temperature === "number" && !Number.isNaN(data.temperature)) {
      this.config.llm.temperature = Math.min(1.5, Math.max(0, data.temperature));
    }
    this.saveEnvKeys({
      LLM_BASE_URL: this.config.llm.baseUrl,
      LLM_API_KEY: this.config.llm.apiKey,
      LLM_MODEL: this.config.llm.model,
      PERSONA_NAME: this.config.persona.name,
      PERSONA_LANGUAGE: this.config.persona.language,
      PERSONA_PROMPT: this.config.persona.systemPrompt.replace(/\r?\n/g, " "),
    });
    this.log(`Persona & API kaydedildi: "${this.config.persona.name}" (${this.config.llm.model})`);
  }

  updateLimits(data: { maxNewPerHour?: number; maxNewPerDay?: number; activeStart?: number; activeEnd?: number }): void {
    if (typeof data.maxNewPerHour === "number" && data.maxNewPerHour >= 1) this.config.limits.maxNewOutreachPerHour = data.maxNewPerHour;
    if (typeof data.maxNewPerDay === "number" && data.maxNewPerDay >= 1) this.config.limits.maxNewOutreachPerDay = data.maxNewPerDay;
    if (typeof data.activeStart === "number") this.config.schedule.activeHours[0] = data.activeStart;
    if (typeof data.activeEnd === "number") this.config.schedule.activeHours[1] = data.activeEnd;
    this.saveEnvKeys({
      MAX_NEW_PER_HOUR: String(this.config.limits.maxNewOutreachPerHour),
      MAX_NEW_PER_DAY: String(this.config.limits.maxNewOutreachPerDay),
      ACTIVE_START_HOUR: String(this.config.schedule.activeHours[0]),
      ACTIVE_END_HOUR: String(this.config.schedule.activeHours[1]),
    });
    this.log("Limitler ve aktif saatler kaydedildi.");
  }

  getStatus() {
    const actions = this.store.getActions();
    const now = Date.now();
    return {
      running: this.running,
      paused: this.paused,
      autoOutreachEnabled: this.autoOutreachEnabled,
      autoReplyEnabled: this.autoReplyEnabled,
      followBeforeDM: this.followBeforeDM,
      persona: { ...this.config.persona },
      llm: {
        baseUrl: this.config.llm.baseUrl,
        apiKeyMasked: this.config.llm.apiKey ? `${this.config.llm.apiKey.slice(0, 6)}...${this.config.llm.apiKey.slice(-4)}` : "",
        model: this.config.llm.model,
        temperature: this.config.llm.temperature,
      },
      schedule: {
        outreachIntervalMin: Math.round(this.config.schedule.newOutreachIntervalMs / 60_000),
        activeHours: this.config.schedule.activeHours,
      },
      limits: { ...this.config.limits },
      hourlyOutreach: actions.newOutreach.filter((t) => t > now - 3_600_000).length,
      dailyOutreach: actions.newOutreach.filter((t) => t > now - 86_400_000).length,
      hourlyReplies: actions.replies.filter((t) => t > now - 3_600_000).length,
      dailyReplies: actions.replies.filter((t) => t > now - 86_400_000).length,
      cooldownActive: now < actions.cooldownUntil,
      contacts: this.store.getAllContacts(),
      logs: this.logs,
    };
  }

  async sendDirectCommand(username: string, customMessage?: string): Promise<{ ok: boolean; error?: string }> {
    const cleanUser = username.replace(/^@/, "").trim();
    if (!cleanUser) return { ok: false, error: "Kullanıcı adı gerekli" };
    if (this.store.isBlockedOrOptedOut(cleanUser)) {
      return { ok: false, error: `@${cleanUser} engelli/hariç tutuldu` };
    }

    if (this.followBeforeDM) {
      await this.ig.followUser(cleanUser);
    }

    const text = customMessage?.trim()
      ? customMessage.trim()
      : await this.llm.generateReply(cleanUser, [], true);

    const res = await this.ig.sendDM(cleanUser, text);
    if (res.ok) {
      this.store.upsertContact({
        username: cleanUser,
        status: "active",
        firstContactedAt: Date.now(),
        lastMessageAt: Date.now(),
        lastCheckedAt: Date.now(),
        history: [{ role: "assistant", content: text, timestamp: Date.now() }],
      });
      this.limiter.record("newOutreach");
      this.log(`Direkt DM gönderildi -> @${cleanUser}`);
    } else {
      this.log(`Direkt DM hatası (@${cleanUser}): ${res.error}`);
      if (res.blocked) this.store.markBlocked(cleanUser);
      if (res.rateLimited) this.limiter.triggerWarningCooldown(res.error || "Rate limit");
    }
    return res;
  }

  async followUser(username: string) {
    const clean = username.replace(/^@/, "").trim();
    const res = await this.ig.followUser(clean);
    this.log(res.ok ? `Takip edildi: @${clean}` : `Takip hatası @${clean}: ${res.error}`);
    return res;
  }

  async unfollowUser(username: string) {
    const clean = username.replace(/^@/, "").trim();
    const res = await this.ig.unfollowUser(clean);
    this.log(res.ok ? `Takipten çıkıldı: @${clean}` : `Çıkma hatası @${clean}: ${res.error}`);
    return res;
  }

  deleteContactHistory(username: string): void {
    this.store.deleteContact(username);
    this.log(`Sohbet verisi silindi: @${username}`);
  }

  clearAllContactHistory(): void {
    this.store.clearAllContacts();
    this.log("Tüm sohbet verileri temizlendi.");
  }

  private async tick(): Promise<void> {
    await this.processIncomingMessages();
    await this.processNewOutreach();
  }

  private async processIncomingMessages(): Promise<void> {
    if (!this.autoReplyEnabled) return;
    const threads = await this.ig.getInbox();

    for (const thread of threads) {
      if (this.paused || !this.running) return;
      if (thread.lastMessageFromMe) continue;
      if (this.store.isBlockedOrOptedOut(thread.username)) continue;

      const existing = this.store.getContact(thread.username);
      const lastRecordedUserMsg = existing?.history.filter((m) => m.role === "user").pop()?.content;
      const hasNewMessage = thread.unread || (thread.lastMessageText && thread.lastMessageText !== lastRecordedUserMsg);
      if (!hasNewMessage) continue;

      if (!this.replyQueue.some((q) => q.username.toLowerCase() === thread.username.toLowerCase())) {
        this.replyQueue.push({
          threadId: thread.threadId,
          username: thread.username,
          lastMessageText: thread.lastMessageText,
        });
      }
    }

    while (this.replyQueue.length > 0) {
      if (this.paused || !this.running) return;
      const next = this.replyQueue.shift()!;

      const check = this.limiter.canPerform("replies");
      if (!check.allowed) {
        this.replyQueue.unshift(next);
        this.log(`Yanıt atlandı (@${next.username}): ${check.reason}`);
        break;
      }

      const threadData = await this.ig.readThread(next.username);
      const domMessages = threadData.messages;
      if (domMessages.length > 0 && domMessages[domMessages.length - 1].role === "assistant") {
        continue;
      }

      const canonicalUser = threadData.realUsername || next.username;
      const existing = this.store.getContact(canonicalUser) ?? this.store.getContact(next.username);
      if (threadData.realUsername && threadData.realUsername.toLowerCase() !== next.username.toLowerCase()) {
        this.store.deleteContact(next.username);
      }
      const record: ContactRecord = existing ?? {
        username: canonicalUser,
        threadId: next.threadId,
        status: "active",
        firstContactedAt: Date.now(),
        lastMessageAt: Date.now(),
        lastCheckedAt: Date.now(),
        history: [],
      };
      record.username = canonicalUser;
      record.threadId = next.threadId;
      record.history.push({ role: "user", content: next.lastMessageText, timestamp: Date.now() });

      const historyForLLM = domMessages.length > 0
        ? domMessages.map((m) => ({ ...m, timestamp: Date.now() }))
        : record.history;

      const replyText = await this.llm.generateReply(canonicalUser, historyForLLM, false);
      const sendResult = await this.ig.sendDM(canonicalUser, replyText, next.username);

      if (sendResult.blocked) {
        this.store.markBlocked(canonicalUser);
        continue;
      }
      if (sendResult.rateLimited) {
        this.limiter.triggerWarningCooldown(sendResult.error || "Rate limit");
        break;
      }
      if (!sendResult.ok) {
        this.log(`Yanıt hatası (@${canonicalUser}): ${sendResult.error}`);
        continue;
      }

      record.history.push({ role: "assistant", content: replyText, timestamp: Date.now() });
      record.lastMessageAt = Date.now();
      this.store.upsertContact(record);
      this.limiter.record("replies");
      this.log(`Yanıtlandı -> @${canonicalUser} (kuyruk: ${this.replyQueue.length})`);
    }
  }

  private async processNewOutreach(): Promise<void> {
    if (!this.autoOutreachEnabled) return;
    const check = this.limiter.canPerform("newOutreach");
    if (!check.allowed) return;

    const candidates = await this.ig.discoverUsers(5);
    const target = candidates.find(
      (u) => !this.store.getContact(u) && !this.store.isBlockedOrOptedOut(u)
    );
    if (!target) return;

    const blockCheck = await this.ig.checkBlockStatus(target);
    if (blockCheck.blocked) {
      this.store.markBlocked(target);
      return;
    }

    if (this.followBeforeDM) {
      await this.ig.followUser(target);
      await this.limiter.waitWithJitter();
    }

    const opener = await this.llm.generateReply(target, [], true);
    if (this.paused || !this.running) return;
    await this.limiter.waitWithJitter();
    if (this.paused || !this.running) return;

    const sendResult = await this.ig.sendDM(target, opener);
    if (sendResult.blocked) {
      this.store.markBlocked(target);
      return;
    }
    if (sendResult.rateLimited) {
      this.limiter.triggerWarningCooldown(sendResult.error || "Rate limit");
      return;
    }
    if (!sendResult.ok) {
      this.log(`Yeni mesaj hatası (@${target}): ${sendResult.error}`);
      this.store.upsertContact({
        username: target,
        status: "opted_out",
        firstContactedAt: Date.now(),
        lastMessageAt: Date.now(),
        lastCheckedAt: Date.now(),
        history: [],
      });
      return;
    }

    this.store.upsertContact({
      username: target,
      status: "active",
      firstContactedAt: Date.now(),
      lastMessageAt: Date.now(),
      lastCheckedAt: Date.now(),
      history: [{ role: "assistant", content: opener, timestamp: Date.now() }],
    });
    this.limiter.record("newOutreach");
    this.log(`Yeni tanışma mesajı gönderildi -> @${target}`);
  }

  private saveEnvKeys(updates: Record<string, string>): void {
    try {
      let content = fs.existsSync(ENV_PATH) ? fs.readFileSync(ENV_PATH, "utf-8") : "";
      for (const [k, v] of Object.entries(updates)) {
        const re = new RegExp(`^${k}=.*$`, "m");
        if (re.test(content)) content = content.replace(re, `${k}=${v}`);
        else content += `\n${k}=${v}`;
      }
      fs.writeFileSync(ENV_PATH, content, "utf-8");
    } catch {
      // ignore
    }
  }
}
