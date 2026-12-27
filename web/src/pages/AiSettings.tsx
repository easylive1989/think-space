import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  AI_PROVIDERS, cloudflareKey, effortFor, IMAGE_MODELS, IMAGE_PROVIDERS, imageModel, imageModelFor, readCloudflareKey,
  BRIEF_PROMPT_MAX, type AiChoiceInput, type AiChoiceView, type AiProvider, type BriefSettingsView, type ImageProvider, type ImageChoiceView, type KeyOwner,
} from "@think/shared";
import { api, ApiError } from "../api/client";
import { forgetKey, keepKey, useKeyHints } from "../settings/browser-keys";
import { Loading } from "../ui/Loading";
import { t } from "../i18n";
import { modelLabel } from "../i18n/names";
import { Segmented } from "../ui/Segmented";
import { confirmFirst } from "../ui/confirm";

const EFFORT_LABELS: Record<string, string> = {
  low: t("pages.effortLow"), medium: t("pages.effortMedium"), high: "high", xhigh: "xhigh", max: t("pages.effortMax"),
};

/** a key this page sets: the AI providers', and Cloudflare's (生圖 only, 2026-11-30) */
interface KeyRow { id: AiProvider | "cloudflare"; label: string; keyLabel: string; keyUrl: string }

/** Cloudflare Workers AI draws pictures (FLUX.1 Schnell, Stable Diffusion XL); its key is an account id and a token */
const CLOUDFLARE_ROW: KeyRow = {
  id: "cloudflare", label: "Cloudflare", keyLabel: "Cloudflare API Token", keyUrl: "https://dash.cloudflare.com/profile/api-tokens",
};
const KEY_ROWS: readonly KeyRow[] = [...AI_PROVIDERS, CLOUDFLARE_ROW];
/** the names 生圖's select and warnings use for each provider that draws */
const IMAGE_ROWS: Record<ImageProvider, KeyRow> = { openai: AI_PROVIDERS.find((p) => p.id === "openai")!, cloudflare: CLOUDFLARE_ROW };

/** what each provider's keys start with */
const PLACEHOLDERS: Partial<Record<KeyOwner, string>> = { anthropic: "sk-ant-…", openai: "sk-…" };

/** what the page says under the keys: where they are, and how far that protects them (no more than it does) */
const KEYS_IN_BROWSER_NOTE = t("pages.keyNote") + t("ui.sentenceSep") + t("pages.keyCrypto");

/** which notice about the keys the server deleted this browser has seen (the time they were deleted) */
const REMOVED_SEEN = "think.aiKeysRemovedSeen";

/**
 * 以前存在伺服器的 key 已刪除: said once in each browser after the upgrade (2026-11-18), until 知道了. A key that sat in a
 * database may still be in a backup for a while, so the real remedy is a new key at the provider.
 */
function KeysRemovedNotice() {
  const [removedAt, setRemovedAt] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    api.aiKeysRemoved().then((r) => {
      let seen: string | null = null;
      try { seen = localStorage.getItem(REMOVED_SEEN); } catch { /* shown again next time */ }
      if (live && r.removedAt !== null && seen !== String(r.removedAt)) setRemovedAt(r.removedAt);
    }, () => {});
    return () => { live = false; };
  }, []);
  if (removedAt === null) return null;
  const seen = () => {
    try { localStorage.setItem(REMOVED_SEEN, String(removedAt)); } catch { /* shown again next time */ }
    setRemovedAt(null);
  };
  return (
    <p className="ai-keys-removed" role="status">
      <span>{t("pages.keysRemoved")}</span>
      <button type="button" className="sm" onClick={seen}>{t("pages.gotIt")}</button>
    </p>
  );
}

/**
 * The settings page's AI section (docs/superpowers/specs/2026-11-07-multi-provider-ai-design.md): a key for each
 * provider (Claude, OpenAI), kept in this browser alone (2026-11-18: the server tries it and keeps nothing);
 * then AI 翻譯 and AI 生成 each choose a provider, model and effort (and 生圖 its model), which the server does keep.
 */
export function AiSettings() {
  const keys = useKeyHints();

  if (!keys) return <Loading size="sm" />;
  const hasKey = (p: KeyOwner) => !!keys.hints[p];

  return (
    <>
      <KeysRemovedNotice />
      <h3 className="ai-settings-heading">API key</h3>
      {!keys.available && <p className="settings-message error" role="alert">{t("pages.noVault")}</p>}
      <ul className="ai-keys">
        {KEY_ROWS.map((p) => (
          <ProviderKey key={p.id} info={p} hint={keys.hints[p.id]} canKeep={keys.available} />
        ))}
      </ul>
      <p className="ai-settings-foot muted">{KEYS_IN_BROWSER_NOTE}</p>
      <h3 className="ai-settings-heading">{t("pages.whichModel")}</h3>
      <div className="ai-choices">
        <AiChoice id="agent" name={t("pages.agent")} note={t("pages.agentHint")} hasKey={hasKey}
          load={api.agentSettings} save={api.saveAgentSettings} />
        <ImageChoice hasKey={hasKey} />
        <AiChoice id="ai" name={t("pages.translate")} note={t("pages.translateHint")} hasKey={hasKey}
          load={api.aiSettings} save={api.saveAiSettings} />
        <AiChoice id="brief" name={t("pages.brief")} note={t("pages.briefHint")} hasKey={hasKey}
          load={api.briefSettings} save={(input, view) => api.saveBriefSettings({ ...input, prompt: view.prompt })}
          extra={(view, saved) => <BriefPrompt view={view} onSaved={saved} />} />
      </div>
    </>
  );
}

/**
 * one provider's key in this browser: its hint with 更換 and 拿掉, or a field to set it (tried by the server first).
 * Cloudflare's has two fields, each with its own label: the account id and the token, kept as one `<account>:<token>`.
 */
function ProviderKey({ info, hint, canKeep }: { info: KeyRow; hint: string | undefined; canKeep: boolean }) {
  const view = { provider: info.id, configured: !!hint, keyHint: hint };
  const cloudflare = info.id === "cloudflare";
  const [editing, setEditing] = useState(false);
  const [token, setToken] = useState("");
  const [account, setAccount] = useState("");
  const key = cloudflare ? (account.trim() && token.trim() ? cloudflareKey(account, token) : "") : token.trim();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);
  const label = info.keyLabel;

  const save = async () => {
    if (cloudflare && !readCloudflareKey(key)) {
      setMessage({ error: true, text: t("pages.cloudflareFormat") });
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      // the server only tries it; it is kept here, and only when it works
      await api.checkAiKey(view.provider, key);
    } catch (err) {
      setMessage({ error: true, text: err instanceof ApiError && err.code === "invalid_key" ? t("pages.keyInvalid", { label }) : t("pages.keyCheckFailed") });
      setBusy(false);
      return;
    }
    try {
      await keepKey(view.provider, key);
      setToken("");
      setAccount("");
      setEditing(false);
      setMessage({ error: false, text: t("pages.keySaved", { label }) });
    } catch {
      setMessage({ error: true, text: t("pages.vaultFailed") });
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!(await confirmFirst(t("pages.removeKeyConfirm", { label, label2: info.label }), t("pages.remove")))) return;
    setBusy(true);
    try {
      await forgetKey(view.provider);
      setMessage(null);
    } catch {
      setMessage({ error: true, text: t("pages.removeFailed") });
    } finally {
      setBusy(false);
    }
  };

  const close = () => { setEditing(false); setToken(""); setAccount(""); setMessage(null); };
  const escape = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) close(); };
  return (
    <li className={`ai-key${editing ? " editing" : ""}`}>
      <div className="ai-key-row">
        <div className="ai-key-info">
          <strong className="ai-key-name">{info.label}</strong>
          <span className="ai-key-state">
            {view.configured
              ? <><span className="ai-key-ok">{t("pages.keyStored")}</span><code>{view.keyHint}</code></>
              : <><span className="muted">{t("pages.keyUnset")}</span><a href={info.keyUrl} target="_blank" rel="noreferrer">{t("pages.getKey")}</a></>}
          </span>
        </div>
        {!editing && (
          <div className="ai-key-actions">
            <button type="button" className="sm" disabled={busy || !canKeep} aria-label={`${view.configured ? t("pages.replace") : t("pages.set")} ${label}`}
              onClick={() => { setEditing(true); setMessage(null); }}>{view.configured ? t("pages.replace") : t("pages.setKey")}</button>
            {view.configured && <button type="button" className="sm danger" disabled={busy} aria-label={t("pages.removeKeyOf", { label })} onClick={remove}>{t("pages.remove")}</button>}
          </div>
        )}
      </div>
      {editing && (
        <form className={`ai-key-form${cloudflare ? " two" : ""}`} onSubmit={(e) => { e.preventDefault(); if (key) void save(); }}>
          {cloudflare ? (
            <>
              <label className="ai-key-field">
                <span>Account ID</span>
                <input type="text" autoComplete="off" spellCheck={false} autoCapitalize="off" autoFocus value={account}
                  onChange={(e) => setAccount(e.target.value)} onKeyDown={escape} />
              </label>
              <label className="ai-key-field">
                <span>API Token</span>
                <input type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} onKeyDown={escape} />
              </label>
            </>
          ) : (
            <input type="password" aria-label={label} placeholder={PLACEHOLDERS[view.provider] ?? ""} autoComplete="off" autoFocus value={token}
              onChange={(e) => setToken(e.target.value)} onKeyDown={escape} />
          )}
          <div className="ai-key-buttons">
            <button type="submit" className="primary" aria-label={t("pages.saveKeyOf", { label })} disabled={busy || !key}>{busy ? t("pages.checking") : t("ui.save")}</button>
            <button type="button" disabled={busy} onClick={close}>{t("ui.cancel")}</button>
          </div>
          {cloudflare && <p className="ai-key-help muted">{t("pages.cloudflareHelp")}</p>}
        </form>
      )}
      {message && <p className={`settings-message${message.error ? " error" : ""}`} role={message.error ? "alert" : "status"}>{message.text}</p>}
    </li>
  );
}

/**
 * 生圖: the model AI 生成 draws pictures with, OpenAI's or Cloudflare Workers AI's (2026-11-30). Claude does not draw;
 * Gemini was taken out 2026-11-25.
 */
function ImageChoice({ hasKey }: { hasKey: (p: KeyOwner) => boolean }) {
  const [view, setView] = useState<ImageChoiceView | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => { api.imageSettings().then(setView, () => setFailed(true)); }, []);
  if (failed) return <p className="muted">{t("pages.imageLoadFailed")}</p>;
  if (!view) return null;
  const model = imageModelFor(view.model, hasKey);
  const save = async (id: string) => {
    setBusy(true);
    setError(false);
    try {
      setView(await api.saveImageSettings(id));
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="ai-choice" aria-label={t("pages.image")}>
      <div>
        <div className="ai-choice-name">{t("pages.image")}</div>
        <div className="settings-note muted">{t("pages.imageNote")}</div>
      </div>
      <label className="ai-choice-field">
        <span>{t("pages.model")}</span>
        <select aria-label={t("pages.imageModel")} disabled={busy} value={view.model ?? ""} onChange={(e) => { if (e.target.value) void save(e.target.value); }}>
          {!view.model && <option value="">{t("pages.imageAuto")}</option>}
          {IMAGE_PROVIDERS.map((p) => {
            const info = IMAGE_ROWS[p];
            return (
              <optgroup key={p} label={hasKey(p) ? info.label : t("pages.noKeyFor", { label: info.label })}>
                {IMAGE_MODELS.filter((m) => m.provider === p).map((m) => <option key={m.id} value={m.id}>{modelLabel(m.label)}</option>)}
              </optgroup>
            );
          })}
        </select>
      </label>
      {!model && <p className="ai-choice-warn">{view.model ? t("pages.setKeyFirst", { key: String(IMAGE_ROWS[imageModel(view.model)?.provider ?? "openai"].keyLabel) }) : t("pages.setImageKeyFirst")}</p>}
      {error && <p className="settings-message error" role="alert">{t("pages.imageSaveFailed")}</p>}
    </section>
  );
}

/** a feature's model (grouped by provider; one without a key says so) and effort */
function AiChoice<V extends AiChoiceView>({ id, name, note, hasKey, load, save: send, extra }: {
  id: string; name: string; note: string; hasKey: (p: KeyOwner) => boolean;
  load: () => Promise<V>; save: (input: AiChoiceInput, view: V) => Promise<V>;
  /** more of the feature's settings, under its model (AI 簡介's prompt); saved: what the server now has */
  extra?: (view: V, saved: (view: V) => void) => ReactNode;
}) {
  const [view, setView] = useState<V | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    load().then(setView, () => setFailed(true));
  }, [load]);

  if (failed) return <p className="muted">{t("pages.choiceLoadFailed", { name })}</p>;
  if (!view) return null;

  const save = async (next: AiChoiceInput) => {
    setBusy(true);
    setError(false);
    try {
      setView(await send(next, view));
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };
  const provider = AI_PROVIDERS.find((p) => p.id === view.provider)!;
  // 翻譯的模型, AI 生成的模型
  const of = /[A-Za-z]$/.test(name) ? t("pages.ofLatin", { name }) : t("pages.of", { name });
  const keyed = hasKey(view.provider);

  return (
    <section className="ai-choice" aria-label={name}>
      <div>
        <div className="ai-choice-name">{name}</div>
        <div className="settings-note muted">{note}</div>
      </div>
      <label className="ai-choice-field">
        <span>{t("pages.model")}</span>
        <select id={`${id}-model`} aria-label={t("pages.modelOf", { of })} disabled={busy} value={`${view.provider}/${view.model}`}
          onChange={(e) => {
            const [p, ...rest] = e.target.value.split("/");
            const next = p as AiProvider;
            void save({ provider: next, model: rest.join("/"), effort: effortFor(next, view.effort) });
          }}>
          {AI_PROVIDERS.map((p) => (
            <optgroup key={p.id} label={hasKey(p.id) ? p.label : t("pages.noKeyFor", { label: p.label })}>
              {p.models.map((m) => <option key={m.id} value={`${p.id}/${m.id}`}>{modelLabel(m.label)}</option>)}
            </optgroup>
          ))}
        </select>
      </label>
      {!keyed && <p className="ai-choice-warn">{t("pages.setKeyFirst", { key: provider.keyLabel })}</p>}
      <div className="ai-choice-field">
        <span>{t("pages.effort")}</span>
        <Segmented role="group" aria-label={`${of} effort`}>
          {provider.efforts.map((e) => (
            <button key={e} type="button" aria-pressed={e === view.effort} title={EFFORT_LABELS[e] ?? e} disabled={busy}
              onClick={() => { if (e !== view.effort) void save({ provider: view.provider, model: view.model, effort: e }); }}>{e}</button>
          ))}
        </Segmented>
        <span className="ai-choice-hint muted">{t("pages.effortNote")}</span>
      </div>
      {error && <p className="settings-message error" role="alert">{t("pages.choiceSaveFailed", { of })}</p>}
      {extra?.(view, setView)}
    </section>
  );
}

/**
 * AI 簡介's prompt (docs/superpowers/specs/2026-12-03-inbox-ai-brief-design.md): saved as it is left (or a moment after
 * typing stops), never empty; 恢復預設 puts back the site's. What else goes to the AI is said under it.
 */
function BriefPrompt({ view, onSaved }: { view: BriefSettingsView; onSaved(view: BriefSettingsView): void }) {
  const [text, setText] = useState(view.prompt);
  const [state, setState] = useState<"idle" | "saving" | "saved" | "empty" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const latest = useRef(view);
  latest.current = view;
  useEffect(() => () => clearTimeout(timer.current), []);

  const save = async (prompt: string) => {
    clearTimeout(timer.current);
    if (!prompt.trim()) { setState("empty"); return; }
    if (prompt.trim() === latest.current.prompt) { setState((s) => (s === "empty" ? "idle" : s)); return; }
    setState("saving");
    try {
      const { provider, model, effort } = latest.current;
      const next = await api.saveBriefSettings({ provider, model, effort, prompt });
      onSaved(next);
      setState("saved");
    } catch (err) {
      setState(err instanceof ApiError && err.code === "invalid_prompt" ? "empty" : "failed");
    }
  };
  const edit = (next: string) => {
    setText(next);
    setState("idle");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void save(next), 1200);
  };
  // 逐段大意 written with a brief, or not: saved at once
  const [sections, setSections] = useState(view.sections);
  const saveSections = async (on: boolean) => {
    setSections(on);
    try {
      const { provider, model, effort, prompt } = latest.current;
      onSaved(await api.saveBriefSettings({ provider, model, effort, prompt, sections: on }));
    } catch {
      setSections(!on);
      setState("failed");
    }
  };
  const reset = () => {
    setText(view.defaultPrompt);
    void save(view.defaultPrompt);
  };

  return (
    <div className="ai-choice-field brief-prompt">
      <label htmlFor="brief-prompt">{t("pages.briefPrompt")}</label>
      <textarea id="brief-prompt" value={text} maxLength={BRIEF_PROMPT_MAX} rows={7}
        onChange={(e) => edit(e.target.value)} onBlur={() => void save(text)} />
      <div className="brief-prompt-foot">
        <span className="muted">{t("pages.briefCount", { n: text.length.toLocaleString(), max: BRIEF_PROMPT_MAX.toLocaleString() })}</span>
        <span role="status" className={state === "empty" || state === "failed" ? "error" : "muted"}>
          {state === "saving" ? t("pages.briefSaving") : state === "saved" ? t("pages.briefSaved")
            : state === "empty" ? t("pages.briefEmpty") : state === "failed" ? t("pages.briefSaveFailed") : ""}
        </span>
        <button type="button" className="sm ghost" disabled={text === view.defaultPrompt} onClick={reset}>{t("pages.briefReset")}</button>
      </div>
      <span className="ai-choice-hint muted">{t("pages.briefPromptHint")}</span>
      <label className="brief-sections">
        <input type="checkbox" checked={sections} onChange={(e) => void saveSections(e.target.checked)} />
        <span>{t("pages.briefSections")}<span className="ai-choice-hint muted">{t("pages.briefSectionsNote")}</span></span>
      </label>
      <details className="brief-prompt-sent">
        <summary>{t("pages.briefSent")}</summary>
        <ol>
          <li>{t("pages.briefSentRules")}</li>
          <li>{t("pages.briefSentPrompt")}</li>
          <li>{t("pages.briefSentArticle")}</li>
        </ol>
      </details>
    </div>
  );
}
