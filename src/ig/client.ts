// src/ig/client.ts — Pure Node.js Instagram Web API client for Termux (Cookie / Interactive Login)
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";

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

const UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const IG_APP_ID = "936619743392459";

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
  private sessionid = "";
  private csrftoken = "";
  private ownUserId = "";
  private ownUsername = "";

  constructor(private readonly sessionFilePath: string) {}

  async init(): Promise<void> {
    const absPath = path.resolve(this.sessionFilePath);
    if (fs.existsSync(absPath)) {
      try {
        const saved = JSON.parse(fs.readFileSync(absPath, "utf-8"));
        if (saved.sessionid && saved.csrftoken) {
          this.sessionid = saved.sessionid;
          this.csrftoken = saved.csrftoken;
          this.ownUserId = saved.ownUserId || "";
          this.ownUsername = saved.ownUsername || "";
          if (await this.verifySession()) {
            console.log(`[IG] Kayıtlı oturum doğrulandı: @${this.ownUsername}`);
            return;
          }
        }
      } catch {
        // fall through to login
      }
    }

    await this.interactiveLogin();
  }

  private async verifySession(): Promise<boolean> {
    try {
      const res = await this.apiGet("/api/v1/accounts/current_user/?edit=true");
      if (res?.user?.username) {
        this.ownUsername = res.user.username;
        this.ownUserId = String(res.user.pk);
        return true;
      }
    } catch {
      // invalid session
    }
    return false;
  }

  private async interactiveLogin(): Promise<void> {
    console.log("\n=== Instagram Girişi (Termux) ===");
    console.log("1) Kullanıcı Adı + Şifre ile Giriş");
    console.log("2) Tarayıcı Session ID (Çerez) ile Giriş [En Stabil]");
    const mode = await askQuestion("Seçiminiz (1 veya 2): ");

    if (mode === "2") {
      await this.loginWithSessionId();
      return;
    }

    const username = await askQuestion("Kullanıcı Adı: ");
    const password = await askQuestion("Şifre: ", true);

    const r1 = await fetch("https://www.instagram.com/accounts/login/", {
      headers: { "User-Agent": UA, Accept: "text/html" },
    });
    const html = await r1.text();
    const cookies1 = r1.headers.getSetCookie?.() || [];
    let csrf = cookies1.map((c) => c.split(";")[0]).find((c) => c.startsWith("csrftoken="))?.split("=")[1] || "";
    if (!csrf) {
      const m = html.match(/"csrf_token":"([^"]+)"/);
      csrf = m ? m[1] : "";
    }

    const ts = Math.floor(Date.now() / 1000);
    const form = new URLSearchParams({
      enc_password: `#PWD_INSTAGRAM_BROWSER:0:${ts}:${password}`,
      username,
      queryParams: "{}",
      optIntoOneTap: "false",
    });

    const r2 = await fetch("https://www.instagram.com/api/v1/web/accounts/login/ajax/", {
      method: "POST",
      headers: {
        "User-Agent": UA,
        "X-IG-App-ID": IG_APP_ID,
        "X-CSRFToken": csrf,
        "X-Requested-With": "XMLHttpRequest",
        "Content-Type": "application/x-www-form-urlencoded",
        Cookie: cookies1.map((c) => c.split(";")[0]).join("; ") || `csrftoken=${csrf}`,
        Referer: "https://www.instagram.com/accounts/login/",
        Origin: "https://www.instagram.com",
      },
      body: form.toString(),
    });

    const data = (await r2.json().catch(() => ({}))) as {
      authenticated?: boolean;
      userId?: string;
      message?: string;
      error_type?: string;
    };
    const cookies2 = r2.headers.getSetCookie?.() || [];
    const sid = cookies2.map((c) => c.split(";")[0]).find((c) => c.startsWith("sessionid="))?.split("=")[1] || "";

    if (data.authenticated && sid) {
      this.sessionid = decodeURIComponent(sid);
      this.csrftoken = csrf;
      this.ownUserId = data.userId || "";
      this.ownUsername = username;
      await this.verifySession();
      this.saveSession();
      console.log(`[IG] Giriş başarılı: @${this.ownUsername}\n`);
      return;
    }

    console.log(`\n[IG] Doğrudan şifreli giriş Instagram güvenlik duvarına takıldı (${data.error_type || data.message || r2.status}).`);
    console.log("Tarayıcıdan Instagram'a girip 'sessionid' çerezini kopyalayarak devam edebilirsin.");
    await this.loginWithSessionId();
  }

  private async loginWithSessionId(): Promise<void> {
    const sid = await askQuestion("Instagram sessionid çerezini yapıştırın: ");
    this.sessionid = sid.replace(/^sessionid=/, "").trim();
    this.ownUserId = this.sessionid.split(/%3A|:/)[0] || "";

    const r1 = await fetch("https://www.instagram.com/", {
      headers: { "User-Agent": UA, Cookie: `sessionid=${this.sessionid}` },
    });
    const html = await r1.text();
    const cookies = r1.headers.getSetCookie?.() || [];
    let csrf = cookies.map((c) => c.split(";")[0]).find((c) => c.startsWith("csrftoken="))?.split("=")[1] || "";
    if (!csrf) {
      const m = html.match(/"csrf_token":"([^"]+)"/);
      csrf = m ? m[1] : "missing";
    }
    this.csrftoken = csrf;

    const ok = await this.verifySession();
    if (!ok) {
      throw new Error("Geçersiz veya süresi dolmuş sessionid.");
    }
    this.saveSession();
    console.log(`[IG] Oturum doğrulandı: @${this.ownUsername}\n`);
  }

  private saveSession(): void {
    const absPath = path.resolve(this.sessionFilePath);
    const dir = path.dirname(absPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      absPath,
      JSON.stringify(
        {
          sessionid: this.sessionid,
          csrftoken: this.csrftoken,
          ownUserId: this.ownUserId,
          ownUsername: this.ownUsername,
        },
        null,
        2
      ),
      "utf-8"
    );
  }

  private headers(): Record<string, string> {
    return {
      "User-Agent": UA,
      "X-IG-App-ID": IG_APP_ID,
      "X-CSRFToken": this.csrftoken,
      "X-Requested-With": "XMLHttpRequest",
      "Sec-Fetch-Site": "same-origin",
      "Sec-Fetch-Mode": "cors",
      "Sec-Fetch-Dest": "empty",
      Cookie: `sessionid=${this.sessionid}; csrftoken=${this.csrftoken}; ds_user_id=${this.ownUserId}`,
      Referer: "https://www.instagram.com/",
      Origin: "https://www.instagram.com",
    };
  }

  private async apiGet(endpoint: string): Promise<any> {
    const res = await fetch(`https://www.instagram.com${endpoint}`, { headers: this.headers() });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  private async apiPost(endpoint: string, params: Record<string, string>): Promise<any> {
    const res = await fetch(`https://www.instagram.com${endpoint}`, {
      method: "POST",
      headers: { ...this.headers(), "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(params).toString(),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((data as { message?: string }).message || `HTTP ${res.status}`);
    return data;
  }

  async getInbox(): Promise<InboxThread[]> {
    const data = await this.apiGet("/api/v1/direct_v2/inbox/?limit=20");
    const threads = data?.inbox?.threads || [];
    return threads.map((t: any) => {
      const otherUser = t.users?.[0];
      const lastItem = t.last_permanent_item;
      const fromMe = String(lastItem?.user_id || "") === this.ownUserId;
      const text =
        lastItem?.text ||
        (lastItem?.item_type === "media" ? "[Fotoğraf gönderdi]" : "");
      return {
        threadId: t.thread_id,
        username: otherUser?.username || t.thread_title || t.thread_id,
        unread: t.read_state === 1 || !fromMe,
        lastMessageText: text,
        lastMessageFromMe: fromMe,
      };
    });
  }

  async readThread(threadId: string): Promise<ThreadMessage[]> {
    const data = await this.apiGet(`/api/v1/direct_v2/threads/${threadId}/?limit=15`);
    const items = (data?.thread?.items || []).slice(0, 15).reverse();
    const out: ThreadMessage[] = [];

    for (const item of items) {
      const isMe = String(item.user_id) === this.ownUserId;
      let imageUrl: string | undefined;
      const mediaUrl = item.media?.image_versions2?.candidates?.[0]?.url;

      if (mediaUrl && !isMe) {
        try {
          const resp = await fetch(mediaUrl);
          if (resp.ok) {
            const buf = Buffer.from(await resp.arrayBuffer());
            imageUrl = `data:image/jpeg;base64,${buf.toString("base64")}`;
          }
        } catch {
          // ignore
        }
      }

      const content = item.text || (imageUrl ? "Kullanıcı bu görseli gönderdi." : "");
      if (content || imageUrl) {
        out.push({ role: isMe ? "assistant" : "user", content, imageUrl });
      }
    }
    return out;
  }

  private async getUserId(username: string): Promise<string> {
    const data = await this.apiGet(`/api/v1/users/web_profile_info/?username=${encodeURIComponent(username)}`);
    const id = data?.data?.user?.id;
    if (!id) throw new Error(`Kullanıcı bulunamadı: @${username}`);
    return String(id);
  }

  async sendDM(username: string, message: string, threadId?: string): Promise<SendDMResult> {
    try {
      let targetThreadId = threadId;
      if (!targetThreadId) {
        const userId = await this.getUserId(username);
        const created = await this.apiPost("/api/v1/direct_v2/create_group_thread/", {
          recipient_users: JSON.stringify([userId]),
        });
        targetThreadId = created?.thread_id;
      }
      if (!targetThreadId) return { ok: false, error: "Sohbet ID oluşturulamadı" };

      await this.apiPost("/api/v1/direct_v2/threads/broadcast/text/", {
        thread_ids: JSON.stringify([targetThreadId]),
        text: message,
        action: "send_item",
      });
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/feedback_required|spam|rate|limit|429/i.test(msg)) {
        return { ok: false, rateLimited: true, error: msg };
      }
      if (/not found|blocked|restrict|cannot message|404/i.test(msg)) {
        return { ok: false, blocked: true, error: msg };
      }
      return { ok: false, error: msg };
    }
  }

  async discoverUsers(limit = 5): Promise<string[]> {
    try {
      const data = await this.apiGet("/api/v1/discover/ayml/");
      const groups = data?.suggested_users?.suggestions || [];
      const names: string[] = [];
      for (const s of groups) {
        const u = s?.user?.username;
        if (u && u.toLowerCase() !== this.ownUsername.toLowerCase()) {
          names.push(u);
          if (names.length >= limit) break;
        }
      }
      return names;
    } catch {
      return [];
    }
  }

  async checkBlockStatus(username: string): Promise<{ blocked: boolean }> {
    try {
      await this.getUserId(username);
      return { blocked: false };
    } catch {
      return { blocked: true };
    }
  }

  async followUser(username: string): Promise<{ ok: boolean; error?: string }> {
    try {
      const id = await this.getUserId(username);
      await this.apiPost(`/api/v1/friendships/create/${id}/`, {});
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async unfollowUser(username: string): Promise<{ ok: boolean; error?: string }> {
    try {
      const id = await this.getUserId(username);
      await this.apiPost(`/api/v1/friendships/destroy/${id}/`, {});
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }
}
