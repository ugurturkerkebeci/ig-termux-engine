// src/llm/client.ts — External OpenAI-compatible LLM client with multimodal & retry support
import { EngineConfig } from "../config.js";
import { ChatMessage } from "../state/store.js";

export class ExternalLLMClient {
  constructor(private readonly config: EngineConfig) {}

  async generateReply(
    username: string,
    history: ChatMessage[],
    isFirstOutreach: boolean
  ): Promise<string> {
    if (!this.config.llm.apiKey) {
      throw new Error("LLM_API_KEY ayarlı değil. Panelden API Key girin.");
    }

    type MessageContent = string | Array<{ type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }>;
    const messages: Array<{ role: "system" | "user" | "assistant"; content: MessageContent }> = [
      {
        role: "system",
        content: `${this.config.persona.systemPrompt}\n\nKarakter adın: ${this.config.persona.name}. Dil: ${this.config.persona.language}.`,
      },
    ];

    if (isFirstOutreach) {
      messages.push({
        role: "user",
        content: `Instagram'da @${username} adlı yeni bir kullanıcıya ilk tanışma mesajını yaz. Doğal, kısa ve samimi bir açılış yap.`,
      });
    } else {
      for (const msg of history.slice(-12)) {
        if (msg.imageUrl && msg.role === "user") {
          messages.push({
            role: "user",
            content: [
              { type: "text", text: msg.content || "Kullanıcı bu görseli gönderdi. Görseldeki metni veya sahneyi dikkatlice oku ve buna göre doğal yanıt ver." },
              { type: "image_url", image_url: { url: msg.imageUrl } },
            ],
          });
        } else {
          messages.push({ role: msg.role, content: msg.content });
        }
      }
    }

    const endpoint = `${this.config.llm.baseUrl.replace(/\/+$/, "")}/chat/completions`;
    const body = JSON.stringify({
      model: this.config.llm.model,
      messages,
      temperature: this.config.llm.temperature,
      max_tokens: this.config.llm.maxTokens,
    });

    let response: Response | null = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        response = await fetch(endpoint, {
          method: "POST",
          signal: AbortSignal.timeout(30_000),
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${this.config.llm.apiKey}`,
          },
          body,
        });
        if (response.status !== 503 && response.status !== 429) break;
      } catch (err) {
        if (attempt === 3) throw err;
      }
      await new Promise((r) => setTimeout(r, 2000 * attempt));
    }

    if (!response) throw new Error("LLM isteği başarısız.");
    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`LLM API hatası (${response.status}): ${errText}`);
    }

    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const reply = (data.choices?.[0]?.message?.content || "").trim();
    if (!reply) throw new Error("LLM boş yanıt döndürdü.");
    return reply;
  }
}
