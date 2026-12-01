// src/ig/client.ts — Termux-native Instagram client with interactive login & email/2FA checkpoint
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import {
  IgApiClient,
  IgCheckpointError,
  IgLoginTwoFactorRequiredError,
} from "instagram-private-api";

export interface InboxThread {
  threadId: string;
  username: string;
  unread: boolean;
  lastMessageText: string;
  lastMessageFromMe: boolean;
}

export interface ThreadMessage {
  role: "user" | "assistant";
  content: string;
  imageUrl?: string;
}

export interface SendDMResult {
  ok: boolean;
  blocked?: boolean;
  rateLimited?: boolean;
  error?: string;
}

function askQuestion(prompt: string, hidden = false): Promise<string> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    if (!hidden) {
      rl.question(prompt, (ans) => {
        rl.close();
        resolve(ans.trim());
      });
      return;
    }
    // Masked password input
    process.stdout.write(prompt);
    const stdin = process.stdin;
    const onData = (charBuf: Buffer) => {
      const char = charBuf.toString("utf8");
      if (char === "\n" || char === "\r" || char === "\u0004") {
        stdin.setRawMode?.(false);
        stdin.removeListener("data", onData);
        process.stdout.write("\n");
      } else if (char === "\u0003") {
        process.exit(1);
      }
    };
    if (stdin.isTTY) stdin.setRawMode(true);
    stdin.on("data", onData);
    rl.question("", (ans) => {
      rl.close();
      resolve(ans.trim());
    });
  });
}

export class TermuxInstagramClient {
  private ig = new IgApiClient();
  private ownUserId = "";
  private ownUsername = "";

  constructor(private readonly sessionFilePath: string) {}

  async init(): Promise<void> {
    const absPath = path.resolve(this.sessionFilePath);
    if (fs.existsSync(absPath)) {
      try {
        const saved = JSON.parse(fs.readFileSync(absPath, "utf-8"));
        if (saved.username && saved.state) {
          this.ig.state.generateDevice(saved.username);
          await this.ig.state.deserialize(saved.state);
          const user = await this.ig.account.currentUser();
          this.ownUserId = String(user.pk);
          this.ownUsername = user.username;
          console.log(`[IG] Kayıtlı oturum yüklendi: @${this.ownUsername}`);
          return;
        }
      } catch {
        console.log("[IG] Kayıtlı oturum geçersiz, yeniden giriş yapılacak.");
      }
    }

    await this.interactiveLogin();
  }

  private async interactiveLogin(): Promise<void> {
    console.log("\n=== Instagram Girişi ===");
    const username = await askQuestion("Kullanıcı Adı: ");
    const password = await askQuestion("Şifre: ", true);

    this.ig.state.generateDevice(username);
    await this.ig.simulate.preLoginFlow().catch(() => {});

    try {
      const loggedIn = await this.ig.account.login(username, password);
      this.ownUserId = String(loggedIn.pk);
      this.ownUsername = loggedIn.username;
    } catch (err) {
      if (err instanceof IgCheckpointError) {
        console.log("\n[IG] Güvenlik doğrulaması (Checkpoint) istendi!");
        await this.ig.challenge.auto(true).catch(() => {});
        const state = await this.ig.challenge.state().catch(() => null) as {
          step_name?: string;
          step_data?: { choice?: string; phone_number?: string; email?: string };
        } | null;

        if (state?.step_name === "select_verify_method") {
          // Prefer WhatsApp ("2") -> SMS ("0") -> Email ("1")
          const preferred = state.step_data?.phone_number ? "0" : "1";
          console.log("[IG] Alternatif doğrulama yöntemi seçiliyor (WhatsApp / SMS)...");
          await this.ig.challenge.selectVerifyMethod("2").catch(async () => {
            await this.ig.challenge.selectVerifyMethod(preferred).catch(() => {});
          });
        }

        const code = await askQuestion("WhatsApp / SMS / E-posta ile gelen doğrulama kodunu girin: ");
        await this.ig.challenge.sendSecurityCode(code);
        const user = await this.ig.account.currentUser();
        this.ownUserId = String(user.pk);
        this.ownUsername = user.username;
      } else if (err instanceof IgLoginTwoFactorRequiredError) {
        console.log("\n[IG] İki faktörlü doğrulama (2FA) istendi!");
        const info = err.response.body.two_factor_info as {
          two_factor_identifier: string;
          totp_two_factor_on?: boolean;
          whatsapp_two_factor_on?: boolean;
          sms_two_factor_on?: boolean;
        };
        const verificationMethod = info.whatsapp_two_factor_on
          ? "4"
          : info.sms_two_factor_on
            ? "1"
            : info.totp_two_factor_on
              ? "0"
              : "1";
        console.log(`[IG] Doğrulama yöntemi: ${info.whatsapp_two_factor_on ? "WhatsApp" : info.sms_two_factor_on ? "SMS" : "2FA"}`);
        const code = await askQuestion("Gelen 2FA / WhatsApp / SMS kodunu girin: ");
        const loggedIn = await this.ig.account.twoFactorLogin({
          username,
          verificationCode: code,
          twoFactorIdentifier: info.two_factor_identifier,
          verificationMethod,
          trustThisDevice: "1",
        });
        this.ownUserId = String(loggedIn.pk);
        this.ownUsername = loggedIn.username;
      } else {
        throw err;
      }
    }

    await this.ig.simulate.postLoginFlow().catch(() => {});
    await this.saveSession(this.ownUsername);
    console.log(`[IG] Giriş başarılı: @${this.ownUsername}\n`);
  }

  private async saveSession(username: string): Promise<void> {
    const absPath = path.resolve(this.sessionFilePath);
    const dir = path.dirname(absPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const serialized = await this.ig.state.serialize();
    delete serialized.constants;
    fs.writeFileSync(absPath, JSON.stringify({ username, state: serialized }, null, 2), "utf-8");
  }

  async getInbox(): Promise<InboxThread[]> {
    const feed = this.ig.feed.directInbox();
    const threads = await feed.items();
    return threads.slice(0, 20).map((t) => {
      const otherUser = t.users[0];
      const lastItem = t.last_permanent_item;
      const fromMe = String(lastItem?.user_id || "") === this.ownUserId;
      const text =
        lastItem?.text ||
        (lastItem?.item_type === "media" ? "[Fotoğraf gönderdi]" : "");
      return {
        threadId: t.thread_id,
        username: otherUser?.username || t.thread_title || t.thread_id,
        unread: Boolean((t as unknown as { read_state?: number }).read_state === 1) || !fromMe,
        lastMessageText: text,
        lastMessageFromMe: fromMe,
      };
    });
  }

  async readThread(threadId: string): Promise<ThreadMessage[]> {
    const feed = this.ig.feed.directThread({ thread_id: threadId, oldest_cursor: "" });
    const items = await feed.items();
    const recent = items.slice(0, 15).reverse();
    const out: ThreadMessage[] = [];

    for (const item of recent) {
      const isMe = String(item.user_id) === this.ownUserId;
      let imageUrl: string | undefined;
      const mediaUrl =
        (item as unknown as { media?: { image_versions2?: { candidates?: Array<{ url: string }> } } })
          .media?.image_versions2?.candidates?.[0]?.url;

      if (mediaUrl && !isMe) {
        try {
          const resp = await fetch(mediaUrl);
          if (resp.ok) {
            const buf = Buffer.from(await resp.arrayBuffer());
            imageUrl = `data:image/jpeg;base64,${buf.toString("base64")}`;
          }
        } catch {
          // ignore media fetch failure
        }
      }

      const content = item.text || (imageUrl ? "Kullanıcı bu görseli gönderdi." : "");
      if (content || imageUrl) {
        out.push({ role: isMe ? "assistant" : "user", content, imageUrl });
      }
    }
    return out;
  }

  async sendDM(username: string, message: string, threadId?: string): Promise<SendDMResult> {
    try {
      if (threadId) {
        const thread = this.ig.entity.directThread(threadId);
        await thread.broadcastText(message);
        return { ok: true };
      }
      const userId = await this.ig.user.getIdByUsername(username);
      const thread = this.ig.entity.directThread([String(userId)]);
      await thread.broadcastText(message);
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/feedback_required|spam|rate|limit|wait a few minutes/i.test(msg)) {
        return { ok: false, rateLimited: true, error: msg };
      }
      if (/not found|blocked|restrict|cannot message/i.test(msg)) {
        return { ok: false, blocked: true, error: msg };
      }
      return { ok: false, error: msg };
    }
  }

  async discoverUsers(limit = 5): Promise<string[]> {
    try {
      const feed = this.ig.feed.discover();
      const items = await feed.items();
      const names = new Set<string>();
      for (const item of items) {
        const u = (item as unknown as { user?: { username?: string } }).user?.username;
        if (u && u.toLowerCase() !== this.ownUsername.toLowerCase()) {
          names.add(u);
          if (names.size >= limit) break;
        }
      }
      return Array.from(names);
    } catch {
      return [];
    }
  }

  async checkBlockStatus(username: string): Promise<{ blocked: boolean }> {
    try {
      await this.ig.user.getIdByUsername(username);
      return { blocked: false };
    } catch {
      return { blocked: true };
    }
  }

  async followUser(username: string): Promise<{ ok: boolean; error?: string }> {
    try {
      const pk = await this.ig.user.getIdByUsername(username);
      await this.ig.friendship.create(pk);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async unfollowUser(username: string): Promise<{ ok: boolean; error?: string }> {
    try {
      const pk = await this.ig.user.getIdByUsername(username);
      await this.ig.friendship.destroy(pk);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }
}
