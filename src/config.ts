// src/config.ts — Termux Engine configuration, .env persistence
import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ENV_PATH = path.resolve(__dirname, "../.env");
dotenv.config({ path: ENV_PATH });

export interface EngineConfig {
  llm: {
    baseUrl: string;
    apiKey: string;
    model: string;
    temperature: number;
    maxTokens: number;
  };
  persona: {
    name: string;
    systemPrompt: string;
    language: string;
  };
  schedule: {
    inboxPollIntervalMs: number;
    newOutreachIntervalMs: number;
    jitterMs: [number, number];
    activeHours: [number, number];
  };
  limits: {
    maxNewOutreachPerHour: number;
    maxNewOutreachPerDay: number;
    maxRepliesPerHour: number;
    maxRepliesPerDay: number;
    warningCooldownMs: number;
  };
  features: {
    autoOutreachEnabled: boolean;
    autoReplyEnabled: boolean;
    followBeforeDM: boolean;
  };
  stateFilePath: string;
  sessionFilePath: string;
  dashboardPort: number;
}

export const config: EngineConfig = {
  llm: {
    baseUrl: process.env.LLM_BASE_URL || "https://generativelanguage.googleapis.com/v1beta/openai",
    apiKey: process.env.LLM_API_KEY || "",
    model: process.env.LLM_MODEL || "gemini-3.5-flash-lite",
    temperature: Number(process.env.LLM_TEMPERATURE ?? 0.75),
    maxTokens: Number(process.env.LLM_MAX_TOKENS ?? 1024),
  },
  persona: {
    name: process.env.PERSONA_NAME || "Deniz",
    language: process.env.PERSONA_LANGUAGE || "tr",
    systemPrompt:
      process.env.PERSONA_PROMPT ||
      "Sen samimi, doğal ve saygılı bir insansın. Kısa, akıcı ve günlük dille mesajlaş. Asla robotik veya spam gibi konuşma.",
  },
  schedule: {
    inboxPollIntervalMs: Number(process.env.INBOX_POLL_MS ?? 5_000),
    newOutreachIntervalMs: Number(process.env.NEW_OUTREACH_MS ?? 600_000),
    jitterMs: [2_000, 8_000],
    activeHours: [
      Number(process.env.ACTIVE_START_HOUR ?? 9),
      Number(process.env.ACTIVE_END_HOUR ?? 2),
    ],
  },
  limits: {
    maxNewOutreachPerHour: Number(process.env.MAX_NEW_PER_HOUR ?? 4),
    maxNewOutreachPerDay: Number(process.env.MAX_NEW_PER_DAY ?? 20),
    maxRepliesPerHour: Number(process.env.MAX_REPLIES_PER_HOUR ?? 60),
    maxRepliesPerDay: Number(process.env.MAX_REPLIES_PER_DAY ?? 200),
    warningCooldownMs: Number(process.env.WARNING_COOLDOWN_MS ?? 3_600_000),
  },
  features: {
    autoOutreachEnabled: process.env.AUTO_OUTREACH === "true",
    autoReplyEnabled: process.env.AUTO_REPLY !== "false",
    followBeforeDM: process.env.FOLLOW_BEFORE_DM === "true",
  },
  stateFilePath: process.env.STATE_FILE_PATH || path.resolve(__dirname, "../data/engine-state.json"),
  sessionFilePath: process.env.SESSION_FILE_PATH || path.resolve(__dirname, "../data/ig-session.json"),
  dashboardPort: Number(process.env.DASHBOARD_PORT ?? 3333),
};
