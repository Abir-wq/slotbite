import { createApp } from "./app";
import { menu, restaurantConfig } from "./config";
import { anthropicClient } from "./llm";
import { supabaseRepo } from "./repo.supabase";

interface Env {
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  /** Optional. Without it the AI order assistant (POST /assistant) is switched off. */
  ANTHROPIC_API_KEY?: string;
  /** Optional model override, e.g. "claude-sonnet-5-5". */
  ANTHROPIC_MODEL?: string;
}

// Cloudflare Workers entry point. Secrets are set with `wrangler secret put`.
export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const app = createApp({
      config: restaurantConfig,
      menu,
      repo: supabaseRepo(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY),
      now: () => new Date(),
      llm: env.ANTHROPIC_API_KEY ? anthropicClient(env.ANTHROPIC_API_KEY, env.ANTHROPIC_MODEL) : undefined,
    });
    return app.fetch(request, env, ctx);
  },
};
