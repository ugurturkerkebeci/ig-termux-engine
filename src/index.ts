// src/index.ts — Entry point for ig-termux-engine
import { config } from "./config.js";
import { ConversationOrchestrator } from "./engine/orchestrator.js";
import { TermuxInstagramClient } from "./ig/client.js";
import { ExternalLLMClient } from "./llm/client.js";
import { RateLimiter } from "./safety/rate-limiter.js";
import { StateStore } from "./state/store.js";
import { startDashboard } from "./ui/dashboard.js";

async function main() {
  const ig = new TermuxInstagramClient(config.sessionFilePath);
  await ig.init();

  const store = new StateStore(config.stateFilePath);
  const llm = new ExternalLLMClient(config);
  const limiter = new RateLimiter(config, store);
  const orchestrator = new ConversationOrchestrator(config, ig, llm, limiter, store);

  startDashboard(orchestrator, config.dashboardPort);

  process.on("SIGINT", () => {
    console.log("\n[Engine] Kapatılıyor...");
    orchestrator.stop();
    process.exit(0);
  });

  await orchestrator.start();
}

main().catch((err) => {
  console.error("[Engine] Fatal:", err);
  process.exit(1);
});
