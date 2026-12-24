import { Hono } from "hono";
import type { AppDeps, AppEnv } from "./app";
import { requireOwner } from "./space-routes";
import { DomainError } from "../domain/errors";
import { aiChoiceBody, aiKeyBody, briefSettingsBody, imageChoiceBody, aiProviderParam, parseBody, smallBodyLimit, speechSettingsBody } from "./validation";

/**
 * the owner's settings kept on the server: the provider, model and effort of AI 翻譯 and 白板 AI, the speech model, the
 * backup's state. No key is kept here (2026-11-18): the browser keeps them, and asks here only whether one works
 */
export function settingsRoutes({ services: { aiKeys, aiSettings, agentSettings, briefSettings, imageSettings, speechSettings, backup } }: AppDeps) {
  const routes = new Hono<AppEnv>();
  routes.use("*", requireOwner);

  // each provider's key: tried for the browser, which keeps it; nothing of it stays here, and whatever went wrong the answer
  // is the same invalid_key (a provider's own error could hold the key, so it is neither sent back nor logged)
  // whether this account's database kept keys that the upgrade deleted (the page says once to make new ones)
  routes.get("/ai-keys/removed", (c) => c.json({ removedAt: aiKeys.removedAt() }));

  routes.post("/ai-keys/:provider/check", smallBodyLimit, async (c) => {
    const provider = aiProviderParam.safeParse(c.req.param("provider"));
    const body = await parseBody(c, aiKeyBody);
    if (!provider.success || !body) return c.json({ error: "invalid_body" }, 400);
    try {
      await aiKeys.check(provider.data, body.apiKey);
      return c.json({ ok: true });
    } catch {
      return c.json({ error: "invalid_key" }, 400);
    }
  });

  // AI 翻譯 and AI 生成: which provider, model and effort each uses (/assistant and /writer: AI 生成's, until 白板 AI and
  // 文章 AI are taken out)
  for (const [path, settings] of [["/ai", aiSettings], ["/agent", agentSettings]] as const) {
    routes.get(path, (c) => c.json(settings.view()));
    routes.put(path, smallBodyLimit, async (c) => {
      const body = await parseBody(c, aiChoiceBody);
      if (!body) return c.json({ error: "invalid_body" }, 400);
      try {
        return c.json(settings.update(body));
      } catch (err) {
        if (err instanceof DomainError && err.code === "invalid_model") return c.json({ error: "invalid_model" }, 400);
        throw err;
      }
    });
  }

  // AI 簡介 (2026-12-03): its model and the owner's prompt
  routes.get("/brief", (c) => c.json(briefSettings.view()));
  routes.put("/brief", smallBodyLimit, async (c) => {
    const body = await parseBody(c, briefSettingsBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    try {
      return c.json(briefSettings.update(body));
    } catch (err) {
      if (err instanceof DomainError && (err.code === "invalid_model" || err.code === "invalid_prompt")) return c.json({ error: err.code }, 400);
      throw err;
    }
  });

  // 文章 AI's pictures: which model draws them (none chosen: the first provider with a key in the browser)
  routes.get("/image", (c) => c.json(imageSettings.view()));
  routes.put("/image", smallBodyLimit, async (c) => {
    const body = await parseBody(c, imageChoiceBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    try {
      return c.json(imageSettings.update(body.model));
    } catch (err) {
      if (err instanceof DomainError && err.code === "invalid_model") return c.json({ error: "invalid_model" }, 400);
      throw err;
    }
  });

  routes.get("/groq", (c) => c.json(speechSettings.view()));

  routes.put("/groq", smallBodyLimit, async (c) => {
    const body = await parseBody(c, speechSettingsBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    return c.json(speechSettings.update(body));
  });

  // a Groq key tried for the browser, as the providers' are
  routes.post("/groq/check", smallBodyLimit, async (c) => {
    const body = await parseBody(c, aiKeyBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    try {
      await speechSettings.check(body.apiKey);
      return c.json({ ok: true });
    } catch {
      return c.json({ error: "invalid_key" }, 400);
    }
  });

  // how the backup to R2 is doing; only read here, set up in the VPS's .env (docs/deploy.md)
  routes.get("/backup", (c) => c.json(backup.view()));

  return routes;
}
