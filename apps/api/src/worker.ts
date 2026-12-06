import { createApp } from "./app";
import { menu, restaurantConfig } from "./config";
import { anthropicClient } from "./llm";
import { supabaseRepo } from "./repo.supabase";
import { stripeClient } from "./stripe";

interface Env {
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  /** Optional. Stripe test key (sk_test_...). Without it, orders are confirmed without payment (demo mode). */
  STRIPE_SECRET_KEY?: string;
  /** Optional. Signing secret of the webhook endpoint (whsec_...). */
  STRIPE_WEBHOOK_SECRET?: string;
  /** PIN for the staff screens (check-in, stock). */
  STAFF_PIN?: string;
  /** Website address allowed to call the API, e.g. https://slotbite.vercel.app */
  ALLOWED_ORIGIN?: string;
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
      payments: env.STRIPE_SECRET_KEY ? stripeClient(env.STRIPE_SECRET_KEY, env.STRIPE_WEBHOOK_SECRET ?? "") : undefined,
      staffPin: env.STAFF_PIN,
      allowedOrigin: env.ALLOWED_ORIGIN,
    });
    return app.fetch(request, env, ctx);
  },
};
