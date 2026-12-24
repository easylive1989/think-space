/**
 * Which AI an authorization goes back to, by its redirect address (the server only lets these through:
 * server/src/domain/oauth.ts). Only for words on the page: the name a client gives itself can be anything, so Claude
 * and ChatGPT are named by where the code goes, and only a program on this computer by its own name.
 */
export function appName(redirectUri: string | null | undefined): "Claude" | "ChatGPT" | "Muse" | undefined {
  if (!redirectUri) return undefined;
  let url: URL;
  try { url = new URL(redirectUri); } catch { return undefined; }
  if (url.protocol !== "https:") return undefined;
  if (url.host === "claude.ai" || url.host === "claude.com") return "Claude";
  if (url.host === "chatgpt.com") return "ChatGPT";
  if (url.host === "agent.meta.ai" || url.host === "muse.ai" || url.host === "platform.muse.ai") return "Muse";
  return undefined;
}
