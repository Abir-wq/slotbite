import { createApp } from "./app";
import { menu, restaurantConfig } from "./config";
import { supabaseRepo } from "./repo.supabase";

interface Env {
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
}

// Cloudflare Workers entry point. Secrets are set with `wrangler secret put`.
export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const app = createApp({
      config: restaurantConfig,
      menu,
      repo: supabaseRepo(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY),
      now: () => new Date(),
    });
    return app.fetch(request, env, ctx);
  },
};
