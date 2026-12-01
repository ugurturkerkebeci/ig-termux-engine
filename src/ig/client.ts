// src/ig/client.ts — Termux Chromium (playwright-core) Instagram client with interactive login & checkpoint support
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { chromium, BrowserContext, Page } from "playwright-core";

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

function findChromiumExecutable(): string | undefined {
  if (process.env.CHROMIUM_PATH && fs.existsSync(process.env.CHROMIUM_PATH)) {
    return process.env.CHROMIUM_PATH;
  }
  const candidates = [
    "/data/data/com.termux/files/usr/bin/chromium",
    "/data/data/com.termux/files/usr/bin/chromium-browser",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome",
  ];
  return candidates.find((p) => fs.existsSync(p));
}

export class TermuxInstagramClient {
  private context: BrowserContext | null = null;
  private dmPage: Page | null = null;
  private profilePage: Page | null = null;
  private ownUsername = "";

  constructor(private readonly sessionFilePath: string) {}

  async init(): Promise<void> {
    const profileDir = path.resolve(path.dirname(this.sessionFilePath), "browser-profile");
    const executablePath = findChromiumExecutable();

    this.context = await chromium.launchPersistentContext(profileDir, {
      ...(executablePath ? { executablePath } : { channel: "chrome" }),
      headless: process.env.HEADLESS !== "false",
      viewport: { width: 1366, height: 860 },
      args: ["--no-sandbox", "--disable-dev-shm-usage"],
      ignoreDefaultArgs: ["--enable-automation"],
    });

    const pages = this.context.pages();
    this.dmPage = pages[0] ?? (await this.context.newPage());
    this.profilePage = pages[1] ?? (await this.context.newPage());

    await this.dmPage.goto("https://www.instagram.com/direct/inbox/", { waitUntil: "domcontentloaded" });
    await this.dmPage.waitForTimeout(3000);

    if (this.dmPage.url().includes("/accounts/login")) {
      await this.interactiveLogin();
    }

    this.ownUsername = await this.detectOwnUsername();
    console.log(`[IG] Tarayıcı oturumu hazır${this.ownUsername ? `: @${this.ownUsername}` : ""}`);
  }

  private async detectOwnUsername(): Promise<string> {
    if (!this.dmPage) return "";
    return this.dmPage.evaluate(() => {
      const link = document.querySelector('nav a[href^="/"] img[alt*="profile" i], nav a[href^="/"] img[alt*="profil" i]')
        ?.closest("a")
        ?.getAttribute("href") || "";
      const m = link.match(/^\/([a-zA-Z0-9._]{2,30})\/$/);
      return m ? m[1] : "";
    });
  }

  private async interactiveLogin(): Promise<void> {
    if (!this.context || !this.dmPage) return;

    console.log("\n=== Instagram Girişi (Termux Chromium) ===");
    console.log("1) Kullanıcı Adı + Şifre ile Giriş");
    console.log("2) Tarayıcı Session ID (Çerez) ile Giriş");
    const mode = await askQuestion("Seçiminiz (1 veya 2): ");

    if (mode === "2") {
      const sid = await askQuestion("Instagram sessionid çerezini yapıştırın: ");
      const rawSid = sid.replace(/^sessionid=/, "").trim();
      await this.context.addCookies([
        {
          name: "sessionid",
          value: rawSid,
          domain: ".instagram.com",
          path: "/",
          httpOnly: true,
          secure: true,
        },
      ]);
      await this.dmPage.goto("https://www.instagram.com/direct/inbox/", { waitUntil: "domcontentloaded" });
      await this.dmPage.waitForTimeout(3000);
      if (this.dmPage.url().includes("/accounts/login")) {
        throw new Error("Session ID geçersiz veya süresi dolmuş.");
      }
      return;
    }

    const username = await askQuestion("Kullanıcı Adı: ");
    const password = await askQuestion("Şifre: ", true);

    await this.dmPage.fill('input[name="username"]', username);
    await this.dmPage.fill('input[name="password"]', password);
    await this.dmPage.click('button[type="submit"]');
    await this.dmPage.waitForTimeout(5000);

    // Handle challenge / verification (WhatsApp / SMS / Email / Try Another Way)
    if (!this.dmPage.url().includes("/direct/") && !this.dmPage.url().endsWith("instagram.com/")) {
      const tryAnother = this.dmPage.getByText(/Başka bir yol dene|Try another way/i).first();
      if ((await tryAnother.count()) > 0) {
        await tryAnother.click();
        await this.dmPage.waitForTimeout(1500);
      }

      const waOrSms = this.dmPage.getByText(/WhatsApp|SMS|Kısa mesaj/i).first();
      if ((await waOrSms.count()) > 0) {
        await waOrSms.click();
        await this.dmPage.waitForTimeout(1000);
        const sendBtn = this.dmPage.locator('button[type="submit"], button:has-text("Devam"), button:has-text("Continue"), button:has-text("Gönder"), button:has-text("Send")').first();
        if ((await sendBtn.count()) > 0) {
          await sendBtn.click();
          await this.dmPage.waitForTimeout(2000);
        }
      }

      const codeInput = this.dmPage.locator('input[name="verificationCode"], input[name="security_code"], input[type="tel"], input[type="text"]').first();
      if ((await codeInput.count()) > 0) {
        const code = await askQuestion("WhatsApp / SMS / E-posta ile gelen doğrulama kodunu girin: ");
        await codeInput.fill(code);
        const confirmBtn = this.dmPage.locator('button[type="submit"], button:has-text("Onayla"), button:has-text("Confirm"), button:has-text("Devam"), button:has-text("Continue")').first();
        if ((await confirmBtn.count()) > 0) {
          await confirmBtn.click();
          await this.dmPage.waitForTimeout(4000);
        }
      }
    }

    await this.dmPage.goto("https://www.instagram.com/direct/inbox/", { waitUntil: "domcontentloaded" });
    await this.dmPage.waitForTimeout(3000);
    if (this.dmPage.url().includes("/accounts/login")) {
      throw new Error("Giriş tamamlanamadı. Session ID (Seçenek 2) ile tekrar deneyin.");
    }
  }

  async getInbox(): Promise<InboxThread[]> {
    if (!this.dmPage) return [];
    if (!this.dmPage.url().includes("/direct/")) {
      await this.dmPage.goto("https://www.instagram.com/direct/inbox/", { waitUntil: "domcontentloaded" });
      await this.dmPage.waitForTimeout(2000);
    }

    return this.dmPage.evaluate(() => {
      const ignored = new Set(["mesajlar", "messages", "i̇stekler", "istekler", "requests", "primary", "general", "birincil", "genel", "notun", "your note", "note", "yenilikler...", "what's new"]);
      const items = Array.from(document.querySelectorAll('[role="listitem"], [role="button"]'));
      return items
        .filter((el) => {
          const rect = el.getBoundingClientRect();
          return rect.top > 260 && rect.left < 420 && rect.height >= 52;
        })
        .slice(0, 20)
        .map((el, idx) => {
          const text = (el as HTMLElement).innerText || "";
          const lines = text.split("\n").map((s) => s.trim()).filter(Boolean);
          const username = lines[0] || "";
          const lastMsg = lines[1] || "";
          const hasUnreadDot =
            el.querySelector('[aria-label*="Unread" i], [aria-label*="Okunmamış" i]') !== null ||
            /yeni mesaj|new message/i.test(text);
          return {
            threadId: `thread_${idx}`,
            username,
            unread: hasUnreadDot,
            lastMessageText: lastMsg,
            lastMessageFromMe: lastMsg.startsWith("You:") || lastMsg.startsWith("Sen:"),
          };
        })
        .filter(
          (t) =>
            t.username &&
            !ignored.has(t.username.toLowerCase()) &&
            !/^(yazıyor|typing)\.{0,3}$/i.test(t.lastMessageText)
        );
    });
  }

  async readThread(threadName: string): Promise<{ realUsername?: string; messages: ThreadMessage[] }> {
    if (!this.dmPage) return { messages: [] };
    if (!this.dmPage.url().includes("/direct/")) {
      await this.dmPage.goto("https://www.instagram.com/direct/inbox/", { waitUntil: "domcontentloaded" });
      await this.dmPage.waitForTimeout(2000);
    }

    const item = this.dmPage.locator('[role="listitem"], [role="button"]').filter({ hasText: threadName }).first();
    if ((await item.count()) > 0) {
      await item.click();
      await this.dmPage.waitForTimeout(1500);
    }

    const result = await this.dmPage.evaluate(() => {
      const headerLink = Array.from(document.querySelectorAll('a[href^="/"]')).find((a) => {
        const r = a.getBoundingClientRect();
        const href = a.getAttribute("href") || "";
        return r.top < 140 && r.left > 400 && /^\/[a-zA-Z0-9._]{2,30}\/$/.test(href);
      });
      const realUsername = headerLink?.getAttribute("href")?.replace(/\//g, "") || undefined;

      const rows = Array.from(document.querySelectorAll('[role="row"], [data-testid="message-container"]')).slice(-15);
      const out: Array<{ role: "user" | "assistant"; content: string; hasImage?: boolean }> = [];

      for (const r of rows) {
        const bubble = (r.querySelector('div[dir="auto"], span[dir="auto"]') as HTMLElement) || (r as HTMLElement);
        const text = (r as HTMLElement).innerText?.trim() || "";
        const img = Array.from(r.querySelectorAll("img")).find((i) => {
          const ir = i.getBoundingClientRect();
          return ir.width > 64 && ir.height > 64;
        });

        const rect = (img || bubble).getBoundingClientRect();
        const centerX = rect.left + rect.width / 2;
        const isMe = centerX > window.innerWidth * 0.65;

        if ((text.length > 0 && !/^(yazıyor|typing|görüldü|seen)/i.test(text)) || img) {
          out.push({ role: isMe ? "assistant" : "user", content: text, hasImage: Boolean(img) });
        }
      }
      return { realUsername, messages: out };
    });

    const finalMessages: ThreadMessage[] = result.messages;
    const lastUserWithImg = [...finalMessages].reverse().find((m) => m.role === "user" && (m as { hasImage?: boolean }).hasImage);
    if (lastUserWithImg) {
      const imgs = this.dmPage.locator('[role="row"] img, [data-testid="message-container"] img');
      const count = await imgs.count();
      for (let i = count - 1; i >= 0; i--) {
        const el = imgs.nth(i);
        if (!(await el.isVisible())) continue;
        const alt = (await el.getAttribute("alt")) || "";
        if (/profile|profil/i.test(alt)) continue;
        const box = await el.boundingBox();
        if (box && box.width > 50 && box.height > 50 && box.x < 800) {
          try {
            const buf = await el.screenshot({ type: "jpeg", quality: 85 });
            if (buf.length > 500) {
              lastUserWithImg.imageUrl = `data:image/jpeg;base64,${buf.toString("base64")}`;
            }
            break;
          } catch {
            // ignore
          }
        }
      }
    }

    return { realUsername: result.realUsername, messages: finalMessages };
  }

  async sendDM(username: string, message: string, threadName?: string): Promise<SendDMResult> {
    if (!this.dmPage) return { ok: false, error: "DM sekmesi hazır değil" };
    if (!this.dmPage.url().includes("/direct/")) {
      await this.dmPage.goto("https://www.instagram.com/direct/inbox/", { waitUntil: "domcontentloaded" });
      await this.dmPage.waitForTimeout(2000);
    }

    if (threadName) {
      const item = this.dmPage.locator('[role="listitem"], [role="button"]').filter({ hasText: threadName }).first();
      if ((await item.count()) > 0) {
        await item.click();
        await this.dmPage.waitForTimeout(800);
      }
    } else {
      const newMsgBtn = this.dmPage
        .locator('[role="button"]:has(svg[aria-label*="Yeni mesaj" i]), [role="button"]:has(svg[aria-label*="New message" i]), [aria-label*="Yeni mesaj" i], [aria-label*="New message" i]')
        .first();
      if ((await newMsgBtn.count()) === 0) {
        return { ok: false, error: "Yeni mesaj butonu bulunamadı" };
      }
      await newMsgBtn.click();
      await this.dmPage.waitForTimeout(1000);

      const searchInput = this.dmPage.locator('[role="dialog"] input[name="queryBox"], [role="dialog"] input[placeholder*="Ara"], [role="dialog"] input[placeholder*="Search"]').first();
      await searchInput.fill(username);
      await this.dmPage.waitForTimeout(1800);

      const userOption = this.dmPage.locator('[role="dialog"]').getByText(username, { exact: false }).first();
      if ((await userOption.count()) === 0) {
        return { ok: false, error: `@${username} bulunamadı` };
      }
      await userOption.click({ force: true });
      await this.dmPage.waitForTimeout(600);

      const chatBtn = this.dmPage.locator('[role="dialog"] button, [role="dialog"] [role="button"]').filter({ hasText: /^(Chat|Sohbet|İleri|Next)$/i }).first();
      if ((await chatBtn.count()) > 0) await chatBtn.click();
    }

    const input = this.dmPage.locator('div[role="textbox"][contenteditable="true"], textarea[placeholder*="Message"], textarea[placeholder*="Mesaj"]').last();
    try {
      await input.waitFor({ state: "visible", timeout: 10000 });
    } catch {
      return { ok: false, error: "DM input box not found" };
    }

    await input.click();
    await this.dmPage.waitForTimeout(400);
    await this.dmPage.keyboard.type(message, { delay: 75 });
    await this.dmPage.waitForTimeout(400);
    await this.dmPage.keyboard.press("Enter");
    await this.dmPage.waitForTimeout(1000);
    return { ok: true };
  }

  async discoverUsers(limit = 5): Promise<string[]> {
    if (!this.profilePage) return [];
    await this.profilePage.goto("https://www.instagram.com/explore/people/", { waitUntil: "domcontentloaded" });
    await this.profilePage.waitForTimeout(2500);
    return this.profilePage.evaluate(
      ({ max, own }) => {
        const links = Array.from(document.querySelectorAll('main a[href^="/"]'));
        const names = new Set<string>();
        for (const a of links) {
          const href = a.getAttribute("href") || "";
          const m = href.match(/^\/([a-zA-Z0-9._]{2,30})\/$/);
          if (m && !["explore", "direct", "accounts", "reels"].includes(m[1]) && m[1].toLowerCase() !== own.toLowerCase()) {
            names.add(m[1]);
            if (names.size >= max) break;
          }
        }
        return Array.from(names);
      },
      { max: limit, own: this.ownUsername }
    );
  }

  async checkBlockStatus(username: string): Promise<{ blocked: boolean }> {
    if (!this.profilePage) return { blocked: false };
    await this.profilePage.goto(`https://www.instagram.com/${username}/`, { waitUntil: "domcontentloaded" });
    await this.profilePage.waitForTimeout(2000);
    const blocked = await this.profilePage.evaluate(() => {
      const body = document.body.innerText.toLowerCase();
      return (
        body.includes("sorry, this page isn't available") ||
        body.includes("üzgünüz, bu sayfaya ulaşılamıyor") ||
        body.includes("user not found")
      );
    });
    return { blocked };
  }

  async followUser(username: string): Promise<{ ok: boolean; error?: string }> {
    if (!this.profilePage) return { ok: false, error: "Profil sekmesi hazır değil" };
    await this.profilePage.goto(`https://www.instagram.com/${username}/`, { waitUntil: "domcontentloaded" });
    await this.profilePage.waitForTimeout(2000);
    const followBtn = this.profilePage.locator('button:has-text("Follow"), button:has-text("Takip Et")').first();
    if ((await followBtn.count()) === 0) return { ok: false, error: "Takip butonu bulunamadı" };
    await followBtn.click();
    await this.profilePage.waitForTimeout(1200);
    return { ok: true };
  }

  async unfollowUser(username: string): Promise<{ ok: boolean; error?: string }> {
    if (!this.profilePage) return { ok: false, error: "Profil sekmesi hazır değil" };
    await this.profilePage.goto(`https://www.instagram.com/${username}/`, { waitUntil: "domcontentloaded" });
    await this.profilePage.waitForTimeout(2000);
    const followingBtn = this.profilePage.locator('button, div[role="button"]').filter({ hasText: /^(Following|Takiptesin|Requested|İstek Gönderildi)/i }).first();
    if ((await followingBtn.count()) === 0) return { ok: false, error: "Kullanıcı takip edilmiyor" };
    await followingBtn.click();
    await this.profilePage.waitForTimeout(1000);
    const confirmBtn = this.profilePage.locator('[role="dialog"] button, [role="dialog"] div[role="button"], button, div[role="button"]').filter({ hasText: /^(Unfollow|Takibi Bırak)$/i }).first();
    if ((await confirmBtn.count()) > 0) {
      await confirmBtn.click();
      await this.profilePage.waitForTimeout(1000);
    }
    return { ok: true };
  }
}
