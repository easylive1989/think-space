import { hideKeys, imageModel, IMAGE_PROMPT_MAX, type AgentStart, type AssistantImage, type ImageProvider, type RequestKeys } from "@think/shared";
import { sizedSvg } from "../../domain/article-svg";
import { DomainError } from "../../domain/errors";
import type { AgentTool, ToolOutcome } from "../agent-loop";
import type { AiImages, Reserve } from "../ai-images";
import { ImageError, type ImageMaker } from "../image-maker";
import type { ImageSettingsService } from "../image-settings";

/** what AI 生成's pictures are made with (docs/superpowers/specs/2026-11-25-ai-agent-design.md 2.4–2.6) */
export interface AgentMedia {
  /** keeps a picture's bytes as one of the site's images (processImage, files) */
  images: AiImages;
  /** the 生圖 setting: which model draws, with which of the request's keys */
  imageSettings: Pick<ImageSettingsService, "forRunning">;
  makers: Partial<Record<ImageProvider, ImageMaker>>;
  /** an SVG rebuilt from what is allowed in one (svg-clean.ts), or null */
  cleanSvg(svg: string): string | null;
  /** room on the account's disk for these bytes, until release */
  reserve: Reserve;
}

/** a picture is waited on no longer than this */
const IMAGE_LIMIT_MS = 3 * 60_000;
/** pictures drawn at once on an account (they cost money and minutes) */
const IMAGES_AT_ONCE = 2;
/** an SVG the model writes, at most */
const SVG_MAX = 300_000;

/** each provider's name in what the tool tells the model (and the model the owner) */
const PROVIDER_NAMES: Record<ImageProvider, string> = { openai: "OpenAI", cloudflare: "Cloudflare" };
const FAILED: Record<ImageError["reason"], (provider: string) => string> = {
  invalid_key: (p) => p === "Cloudflare"
    ? "生圖的 key 不能用：請使用者到設定頁「AI」檢查 Cloudflare 的 Account ID 與 API Token（要有 Workers AI 的權限）。"
    : `生圖的 key 不能用：請使用者到設定頁「AI」檢查 ${p} 的 key。`,
  rate_limited: (p) => p === "Cloudflare"
    ? "生圖的用量到上限了：Cloudflare 今天的免費額度（Neurons）用完了，明天會重置。"
    : "生圖的用量到上限了，請使用者稍後再試。",
  refused: () => "生圖的供應商拒絕畫這張圖（可能違反它的使用規範）。",
  error: () => "生圖失敗了。",
};
const NO_ROOM: Record<"quota_exceeded" | "uploads_busy", string> = {
  quota_exceeded: "帳號的空間已滿，存不下新的圖片。請使用者先清出空間。",
  uploads_busy: "正在上傳的檔案太多了，請稍後再試。",
};

const fail = (content: string, summary: string): ToolOutcome => ({ content, isError: true, summary });
/** a picture's words as Markdown's alt text: one line, no brackets */
const altOf = (words: string) => words.replace(/\s+/g, " ").replace(/[[\]]/g, "").trim().slice(0, 80) || "圖片";

/**
 * The picture tools every AI 生成 host gives (an article's and a whiteboard's): generate_image draws with the 生圖
 * setting's model, draw_svg keeps an SVG the model wrote (cleaned, drawn by sharp: nothing of the SVG itself is kept),
 * save_attachment keeps a picture the owner attached. Each is a file of the site's, which the host's own tools put in
 * the article or on the whiteboard. A picture is never written past the account's quota.
 */
export function createAgentMedia(media: AgentMedia) {
  let drawing = 0;

  /** keeps bytes as a picture, within the quota; the tool's answer */
  const keep = async (bytes: Uint8Array, alt: string, summary: string): Promise<ToolOutcome> => {
    const room = media.reserve(bytes.byteLength);
    if (typeof room === "string") return fail(NO_ROOM[room], "空間已滿");
    try {
      const saved = await media.images.save(bytes);
      if (!saved) return fail("這張圖讀不出來，沒有存。", "圖讀不出來");
      return {
        content: JSON.stringify({ fileId: saved.fileId, width: saved.width, height: saved.height, markdown: `![${alt}](/api/files/${saved.fileId}/display)` }),
        summary,
      };
    } finally {
      room.release();
    }
  };

  return {
    /** the tools for one message: its attachments, its id (for the log) and the keys its request brought */
    tools(start: Pick<AgentStart, "files">, { keys, jobId }: { keys: RequestKeys; jobId: string }): AgentTool[] {
      const attached = start.files;
      const imageAt = (n: unknown): AssistantImage | string => {
        if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > attached.length) return `沒有第 ${String(n)} 個附件（這則訊息附了 ${attached.length} 個，從 1 數起）。`;
        const a = attached[n - 1]!;
        return a.kind === "image" ? { mediaType: a.mediaType, base64: a.base64 } : `第 ${n} 個附件（${a.name}）不是圖片。`;
      };
      const kept = new Map<number, ToolOutcome>();

      return [
        {
          spec: {
            name: "generate_image",
            description: "用「生圖」設定的模型畫一張圖（照片、插畫、寫實的圖）。圖表、流程圖、示意圖、icon 請改用 draw_svg。from 是要參考的附件（使用者這則訊息附的第幾張圖，從 1 數起）。畫好的圖存在網站上，回傳 fileId 與 markdown；要放進文章或白板，再用放東西的工具。",
            schema: {
              type: "object",
              properties: {
                prompt: { type: "string", description: "要畫什麼（越具體越好：主題、風格、構圖、橫或直）" },
                from: { type: "array", items: { type: "integer" }, maxItems: 5, description: "參考的附件編號" },
              },
              required: ["prompt"], additionalProperties: false,
            },
          },
          async run(input, signal) {
            const { prompt, from } = (input ?? {}) as { prompt?: unknown; from?: unknown };
            if (typeof prompt !== "string" || !prompt.trim()) return fail("prompt 要是不空的字串。", "生圖失敗");
            if (from !== undefined && !Array.isArray(from)) return fail("from 是附件編號的清單。", "生圖失敗");
            const images: AssistantImage[] = [];
            for (const n of (from as unknown[] | undefined) ?? []) {
              const image = imageAt(n);
              if (typeof image === "string") return fail(image, "生圖失敗");
              images.push(image);
            }
            let config: ReturnType<AgentMedia["imageSettings"]["forRunning"]>;
            try {
              config = media.imageSettings.forRunning(keys);
            } catch (err) {
              if (err instanceof DomainError && err.code === "no_api_key") return fail("生圖需要 OpenAI 或 Cloudflare 的 key（選了模型就是那一家的）：這台裝置還沒設。請告訴使用者到設定頁「AI」設定；圖表或示意圖可以改用 draw_svg。", "生圖需要 key");
              throw err;
            }
            const name = PROVIDER_NAMES[config.provider];
            const maker = media.makers[config.provider];
            if (!maker) return fail(`生圖需要 ${name} 的 key。`, "生圖需要 key");
            // Cloudflare's models draw from words alone: said before anything is paid for
            if (images.length && imageModel(config.model)?.fromImages === false) {
              return fail(`這個生圖模型（${name}）不能參考附件，只能照文字畫。可以不帶 from 再畫一次（把附件的樣子寫進 prompt），或告訴使用者到設定頁「AI」換成 OpenAI 的模型。`, "生圖模型不能參考附件");
            }
            // a full account is told before the provider is paid for a picture that cannot be kept
            const room = media.reserve(0);
            if (typeof room === "string") return fail(NO_ROOM[room], "空間已滿");
            room.release();
            if (drawing >= IMAGES_AT_ONCE) return fail("同時在畫的圖太多了，等一下再畫。", "生圖忙碌中");
            drawing++;
            let bytes: Uint8Array;
            try {
              bytes = await maker.make({ prompt: prompt.slice(0, IMAGE_PROMPT_MAX), ...(images.length ? { images } : {}) }, config,
                AbortSignal.any([signal, AbortSignal.timeout(IMAGE_LIMIT_MS)]));
            } catch (err) {
              if (signal.aborted) return fail("已停止。", "生圖停止");
              if (err instanceof ImageError) return fail(`${FAILED[err.reason](name)}${err.detail ? `（${hideKeys(err.detail, keys)}）` : ""}`, "生圖失敗");
              console.error(`AI 生成: drawing failed: message ${jobId}: ${hideKeys(String(err), keys)}`);
              return fail(FAILED.error(name), "生圖失敗");
            } finally {
              drawing--;
            }
            return keep(bytes, altOf(prompt), "畫了一張圖");
          },
        },
        {
          spec: {
            name: "draw_svg",
            description: "把你自己寫的 SVG 存成網站上的一張圖（圖表、流程圖、示意圖、icon 用這個，不花生圖的錢）。只用基本圖形、路徑、文字、漸層；script、事件、外部連結、<image>、<foreignObject> 會被拿掉。圖裡的字用繁體中文。回傳 fileId 與 markdown；要放進文章或白板，再用放東西的工具。",
            schema: {
              type: "object",
              properties: {
                svg: { type: "string", description: "完整的 <svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"…\">…</svg>" },
                title: { type: "string", description: "這張圖的說明（當圖片的替代文字）" },
              },
              required: ["svg"], additionalProperties: false,
            },
          },
          async run(input) {
            const { svg, title } = (input ?? {}) as { svg?: unknown; title?: unknown };
            if (typeof svg !== "string" || !svg.trim()) return fail("svg 要是一個 SVG 文件。", "SVG 失敗");
            if (svg.length > SVG_MAX) return fail("SVG 太大了（最多 300,000 字）。請畫簡單一點。", "SVG 太大");
            const clean = media.cleanSvg(svg);
            if (!clean) return fail("這不是能用的 SVG（要是一個 <svg> 元素）。", "SVG 失敗");
            return keep(Buffer.from(sizedSvg(clean)), altOf(typeof title === "string" ? title : "插圖"), "畫了一張 SVG 圖");
          },
        },
        {
          spec: {
            name: "save_attachment",
            description: "把使用者這則訊息附的一張圖存到網站上（附件本身不會存，要放進文章或白板就先用這個）。index 是第幾個附件，從 1 數起。回傳 fileId 與 markdown。",
            schema: { type: "object", properties: { index: { type: "integer" }, title: { type: "string" } }, required: ["index"], additionalProperties: false },
          },
          async run(input) {
            const { index, title } = (input ?? {}) as { index?: unknown; title?: unknown };
            const image = imageAt(index);
            if (typeof image === "string") return fail(image, "存附件失敗");
            const was = kept.get(index as number);
            if (was) return was;
            const name = attached[(index as number) - 1]!.name;
            const done = await keep(Buffer.from(image.base64, "base64"), altOf(typeof title === "string" ? title : name.replace(/\.[^.]+$/, "")), "存了附的圖");
            if (!done.isError) kept.set(index as number, done);
            return done;
          },
        },
      ];
    },
  };
}

export type AgentMediaTools = ReturnType<typeof createAgentMedia>;
