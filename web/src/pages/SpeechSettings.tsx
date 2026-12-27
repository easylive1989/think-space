import { useEffect, useState } from "react";
import { SPEECH_MODELS, SPEECH_PROVIDER_NAMES, speechProviderOf, type SpeechModel, type SpeechProvider, type SpeechSettingsView } from "@think/shared";
import { api, ApiError } from "../api/client";
import { forgetKey, keepKey, useKeyHints } from "../settings/browser-keys";
import { Loading } from "../ui/Loading";
import { t } from "../i18n";
import { modelLabel } from "../i18n/names";
import { confirmFirst } from "../ui/confirm";

/**
 * The settings page's speech to text section, for podcast transcripts: the Groq API key, kept in this browser alone
 * (2026-11-18: the server tries it and keeps nothing), and the Whisper model (Groq's, or OpenAI's whisper-1 with the
 * AI section's OpenAI key), which the server keeps.
 */
export function SpeechSettings() {
  const [view, setView] = useState<SpeechSettingsView | null>(null);
  const keys = useKeyHints();
  const [failed, setFailed] = useState(false);
  const [editingKey, setEditingKey] = useState(false);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);

  useEffect(() => {
    api.speechSettings().then(setView, () => setFailed(true));
  }, []);

  if (failed) return <p className="muted">{t("pages.speechLoadFailed")}</p>;
  if (!view || !keys) return <Loading size="sm" />;
  const groqHint = keys.hints.groq;
  const has: Record<SpeechProvider, boolean> = { groq: !!groqHint, openai: !!keys.hints.openai };

  const saveModel = async (model: SpeechModel) => {
    setBusy(true);
    setMessage(null);
    try {
      setView(await api.saveSpeechSettings({ model }));
    } catch {
      setMessage({ error: true, text: t("pages.speechSaveFailed") });
    } finally {
      setBusy(false);
    }
  };

  const saveKey = async (apiKey: string) => {
    setBusy(true);
    setMessage(null);
    try {
      // the server only tries it; it is kept here, and only when it works
      await api.checkSpeechKey(apiKey);
    } catch (err) {
      setMessage({ error: true, text: err instanceof ApiError && err.code === "invalid_key" ? t("pages.groqKeyBad") : t("pages.keyCheckFailed") });
      setBusy(false);
      return;
    }
    try {
      await keepKey("groq", apiKey);
      setKey("");
      setEditingKey(false);
      setMessage({ error: false, text: t("pages.groqKeyStored") });
    } catch {
      setMessage({ error: true, text: t("pages.vaultFailed") });
    } finally {
      setBusy(false);
    }
  };

  const removeKey = async () => {
    if (!(await confirmFirst(t("pages.removeGroqConfirm"), t("pages.remove")))) return;
    setBusy(true);
    try {
      await forgetKey("groq");
      setMessage(null);
    } catch {
      setMessage({ error: true, text: t("pages.removeFailed") });
    } finally {
      setBusy(false);
    }
  };

  const showKeyInput = !groqHint || editingKey;
  return (
    <>
      <div className="settings-row">
        <div>
          <div className="settings-label">Groq API key</div>
          <div className="settings-note muted">{t("pages.speechKeyNote")}</div>
        </div>
        {!showKeyInput && (
          <div className="settings-key">
            <span className="ai-key-ok">{t("pages.keyStored")}</span>
            <code>{groqHint}</code>
            <button type="button" aria-label={t("pages.replaceGroqKey")} disabled={busy} onClick={() => { setEditingKey(true); setMessage(null); }}>{t("pages.replace")}</button>
            <button type="button" aria-label={t("pages.removeGroqKey")} className="danger" disabled={busy} onClick={removeKey}>{t("pages.remove")}</button>
          </div>
        )}
      </div>
      {!keys.available && <p className="settings-message error" role="alert">{t("pages.noVaultShort")}</p>}
      {showKeyInput && keys.available && (
        <form className="settings-key-form" onSubmit={(e) => {
          e.preventDefault();
          if (key.trim()) void saveKey(key.trim());
        }}>
          <input type="password" aria-label="Groq API key" placeholder="gsk_…" autoComplete="off" value={key}
            onChange={(e) => setKey(e.target.value)} />
          <button type="submit" aria-label={t("pages.saveGroqKey")} disabled={busy || !key.trim()}>{busy ? t("pages.checking") : t("ui.save")}</button>
          {editingKey && <button type="button" disabled={busy} onClick={() => { setEditingKey(false); setKey(""); setMessage(null); }}>{t("ui.cancel")}</button>}
        </form>
      )}
      {message && <p className={`settings-message${message.error ? " error" : ""}`} role={message.error ? "alert" : "status"}>{message.text}</p>}
      <div className="settings-row">
        <div>
          <label className="settings-label" htmlFor="speech-model">{t("pages.speechModel")}</label>
          <div className="settings-note muted">{t("pages.perHourNote", { prices: SPEECH_MODELS.map((m) => t("pages.perHourItem", { provider: m.provider === "openai" ? "OpenAI" : m.id.endsWith("turbo") ? "Groq turbo" : "Groq v3", perHour: m.perHour })).join(t("ui.listSep")) })}</div>
          {speechProviderOf(view.model) === "openai" && !has.openai
            && <p className="settings-message error" role="alert">{t("pages.needOpenaiKey")}</p>}
        </div>
        <select id="speech-model" disabled={busy} value={view.model}
          onChange={(e) => void saveModel(e.target.value as SpeechModel)}>
          {(["groq", "openai"] as SpeechProvider[]).map((provider) => (
            <optgroup key={provider} label={SPEECH_PROVIDER_NAMES[provider]}>
              {SPEECH_MODELS.filter((m) => m.provider === provider).map((m) => (
                <option key={m.id} value={m.id}>
                  {modelLabel(m.label)}{has[provider] ? "" : t("pages.noKeySuffix")}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </div>
    </>
  );
}
