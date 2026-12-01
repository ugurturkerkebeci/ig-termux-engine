// src/state/store.ts — Persistent JSON state for contacts, blocks, and rate counters
import fs from "node:fs";
import path from "node:path";

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  imageUrl?: string;
  timestamp: number;
}

export interface ContactRecord {
  username: string;
  threadId?: string;
  status: "active" | "blocked" | "opted_out" | "completed";
  firstContactedAt: number;
  lastMessageAt: number;
  lastCheckedAt: number;
  history: ChatMessage[];
}

export interface ActionTimestamps {
  newOutreach: number[];
  replies: number[];
  cooldownUntil: number;
}

export interface EngineState {
  contacts: Record<string, ContactRecord>;
  actions: ActionTimestamps;
  lastOutreachAt: number;
}

const DEFAULT_STATE: EngineState = {
  contacts: {},
  actions: { newOutreach: [], replies: [], cooldownUntil: 0 },
  lastOutreachAt: 0,
};

export class StateStore {
  private state: EngineState;
  private readonly filePath: string;

  constructor(filePath: string) {
    this.filePath = path.resolve(filePath);
    this.state = this.load();
  }

  private load(): EngineState {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, "utf-8");
        return { ...DEFAULT_STATE, ...JSON.parse(raw) };
      }
    } catch {
      // fallback
    }
    return structuredClone(DEFAULT_STATE);
  }

  save(): void {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(this.filePath, JSON.stringify(this.state, null, 2), "utf-8");
  }

  getContact(username: string): ContactRecord | undefined {
    return this.state.contacts[username.toLowerCase()];
  }

  getAllContacts(): ContactRecord[] {
    return Object.values(this.state.contacts).sort((a, b) => b.lastMessageAt - a.lastMessageAt);
  }

  upsertContact(record: ContactRecord): void {
    this.state.contacts[record.username.toLowerCase()] = record;
    this.save();
  }

  deleteContact(username: string): void {
    delete this.state.contacts[username.toLowerCase()];
    this.save();
  }

  clearAllContacts(): void {
    this.state.contacts = {};
    this.save();
  }

  markBlocked(username: string): void {
    const key = username.toLowerCase();
    const existing = this.state.contacts[key];
    if (existing) {
      existing.status = "blocked";
      existing.lastCheckedAt = Date.now();
    } else {
      this.state.contacts[key] = {
        username,
        status: "blocked",
        firstContactedAt: Date.now(),
        lastMessageAt: Date.now(),
        lastCheckedAt: Date.now(),
        history: [],
      };
    }
    this.save();
  }

  isBlockedOrOptedOut(username: string): boolean {
    const c = this.getContact(username);
    return c?.status === "blocked" || c?.status === "opted_out";
  }

  getActions(): ActionTimestamps {
    return this.state.actions;
  }

  recordAction(type: "newOutreach" | "replies"): void {
    const now = Date.now();
    this.state.actions[type].push(now);
    if (type === "newOutreach") this.state.lastOutreachAt = now;
    const oneDayAgo = now - 86_400_000;
    this.state.actions.newOutreach = this.state.actions.newOutreach.filter((t) => t > oneDayAgo);
    this.state.actions.replies = this.state.actions.replies.filter((t) => t > oneDayAgo);
    this.save();
  }

  setCooldown(untilMs: number): void {
    this.state.actions.cooldownUntil = Math.max(this.state.actions.cooldownUntil, untilMs);
    this.save();
  }

  getLastOutreachAt(): number {
    return this.state.lastOutreachAt;
  }
}
