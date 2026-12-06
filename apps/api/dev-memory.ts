/**
 * Run the whole API on your computer without any accounts:
 *   npm run dev:memory   (in apps/api)
 * Data lives in memory (gone on restart), payments are in demo mode, staff PIN is 1234.
 * With ANTHROPIC_API_KEY set, the AI assistant uses the real Claude; otherwise a fixed fake answer.
 */
import { createServer } from "node:http";
import { createApp } from "./src/app";
import { menu, restaurantConfig } from "./src/config";
import { anthropicClient, type LlmClient } from "./src/llm";
import { memoryRepo } from "./test/helpers";

const fakeLlm: LlmClient = {
  async draftOrder() {
    return { lines: [{ itemId: "burger", qty: 2 }, { itemId: "cola", qty: 2 }, { itemId: "pizza", qty: 1 }], preferredTime: "12:30" };
  },
};
const key = process.env.ANTHROPIC_API_KEY;
const repo = memoryRepo();
const app = createApp({
  config: restaurantConfig,
  menu,
  repo,
  now: () => new Date(),
  staffPin: "1234",
  llm: key ? anthropicClient(key) : fakeLlm,
});
createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const body = chunks.length ? Buffer.concat(chunks) : undefined;
  const r = await app.fetch(new Request(`http://localhost${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, body: req.method === "GET" || req.method === "HEAD" ? undefined : body, duplex: "half" } as RequestInit));
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
}).listen(8787, () => console.log(`SlotBite API (memory mode) on http://localhost:8787 · AI: ${key ? "Claude" : "fake"} · staff PIN 1234`));
