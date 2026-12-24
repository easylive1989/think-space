// @vitest-environment node
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";

const CLAUDE = "sk-ant-api03-abcdefghijklmnopWXYZ";
const GROQ = "gsk_abcdefghijklmnop1234";

/** everything the vault's database holds, as someone looking through the browser's files would find it */
async function stored(): Promise<{ key: IDBValidKey; value: unknown }[]> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open("think-ai-keys");
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const out: { key: IDBValidKey; value: unknown }[] = [];
      const cursor = db.transaction("vault").objectStore("vault").openCursor();
      cursor.onsuccess = () => {
        const c = cursor.result;
        if (!c) return resolve(out);
        out.push({ key: c.key, value: c.value });
        c.continue();
      };
      cursor.onerror = () => reject(cursor.error);
    });
  } finally {
    db.close();
  }
}
const bytesOf = (v: unknown): string => {
  if (v instanceof ArrayBuffer) return Buffer.from(v).toString("latin1");
  if (ArrayBuffer.isView(v)) return Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString("latin1");
  if (v && typeof v === "object" && !(v instanceof CryptoKey)) return Object.values(v).map(bytesOf).join("|");
  return typeof v === "string" ? v : "";
};

/** a fresh browser, and the module as a page that just loaded has it */
async function freshVault() {
  globalThis.indexedDB = new IDBFactory();
  vi.resetModules();
  return import("../src/settings/ai-key-vault");
}

describe("the AI keys' vault in the browser", () => {
  let vault: Awaited<ReturnType<typeof freshVault>>;
  beforeEach(async () => { vault = await freshVault(); });

  it("starts empty, and gives back what was put in, whose it is", async () => {
    expect(await vault.getKeys()).toEqual({});
    await vault.setKey("anthropic", ` ${CLAUDE} `);
    await vault.setKey("groq", GROQ);
    expect(await vault.getKeys()).toEqual({ anthropic: CLAUDE, groq: GROQ });
    expect(await vault.hintOf("anthropic")).toBe("sk-ant-…WXYZ");
    expect(await vault.hintOf("openai")).toBeUndefined();
    expect(await vault.hints()).toEqual({ anthropic: "sk-ant-…WXYZ", groq: "gsk_…1234" });
  });

  it("keeps them after the page loads again", async () => {
    await vault.setKey("openai", "sk-proj-abcdefghijklmnop9999");
    vi.resetModules();
    const again = await import("../src/settings/ai-key-vault");
    expect(await again.getKeys()).toEqual({ openai: "sk-proj-abcdefghijklmnop9999" });
  });

  it("stores no key as it is: only what AES-GCM made of it, under a key that cannot be taken out", async () => {
    await vault.setKey("anthropic", CLAUDE);
    await vault.setKey("groq", GROQ);
    const rows = await stored();
    const all = rows.map((r) => `${String(r.key)}=${bytesOf(r.value)}`).join("\n");
    expect(all).not.toContain(CLAUDE);
    expect(all).not.toContain(GROQ);
    expect(all).not.toContain("WXYZ");
    const wrapping = rows.map((r) => r.value).find((v): v is CryptoKey => v instanceof CryptoKey)!;
    expect(wrapping).toMatchObject({ extractable: false, type: "secret" });
    expect(wrapping.algorithm).toMatchObject({ name: "AES-GCM", length: 256 });
    await expect(crypto.subtle.exportKey("raw", wrapping)).rejects.toThrow();
    // each key has an iv of its own, 12 bytes
    const ivs = rows.map((r) => (r.value as { iv?: Uint8Array }).iv).filter((iv): iv is Uint8Array => !!iv);
    expect(ivs.map((iv) => iv.byteLength)).toEqual([12, 12]);
    expect(Buffer.from(ivs[0]!).equals(Buffer.from(ivs[1]!))).toBe(false);
    // and a new one each time it is saved
    await vault.setKey("anthropic", CLAUDE);
    const after = (await stored()).map((r) => (r.value as { iv?: Uint8Array }).iv).filter((iv): iv is Uint8Array => !!iv);
    expect(after.some((iv) => Buffer.from(iv).equals(Buffer.from(ivs[0]!))) && after.some((iv) => Buffer.from(iv).equals(Buffer.from(ivs[1]!)))).toBe(false);
  });

  it("removes one, and clears them all (signing out)", async () => {
    await vault.setKey("anthropic", CLAUDE);
    await vault.setKey("groq", GROQ);
    await vault.removeKey("anthropic");
    expect(await vault.getKeys()).toEqual({ groq: GROQ });
    await vault.clearKeys();
    expect(await vault.getKeys()).toEqual({});
    expect(await stored()).toEqual([]);
    // and it works again after
    await vault.setKey("openai", "sk-proj-abcdefghijklmnopWXYZ");
    expect(await vault.getKeys()).toEqual({ openai: "sk-proj-abcdefghijklmnopWXYZ" });
  });

  it("forgets a Gemini key kept before Gemini was taken out (2026-11-25)", async () => {
    await vault.setKey("openai", "sk-proj-abcdefghijklmnopWXYZ");
    await vault.setKey("google" as never, "AIzaSyabcdefghijklmnopWXYZ");
    expect(await vault.getKeys()).toEqual({ openai: "sk-proj-abcdefghijklmnopWXYZ" });
    expect((await stored()).map((r) => String(r.key)).filter((k) => k.includes("google"))).toEqual([]);
  });

  it("tells who listens when the keys change", async () => {
    const heard: number[] = [];
    const stop = vault.onKeysChange(() => heard.push(1));
    await vault.setKey("groq", GROQ);
    await vault.removeKey("groq");
    await vault.clearKeys();
    expect(heard).toHaveLength(3);
    stop();
    await vault.setKey("groq", GROQ);
    expect(heard).toHaveLength(3);
  });

  it("asks the browser to keep its storage when a key is saved", async () => {
    const persist = vi.fn(async () => true);
    vi.stubGlobal("navigator", { storage: { persist } });
    try {
      await vault.setKey("groq", GROQ);
      expect(persist).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("is empty, and says it cannot keep a key, where IndexedDB is not to be had (a private window)", async () => {
    // @ts-expect-error a browser without it
    delete globalThis.indexedDB;
    vi.resetModules();
    const none = await import("../src/settings/ai-key-vault");
    expect(await none.vaultAvailable()).toBe(false);
    expect(await none.getKeys()).toEqual({});
    expect(await none.hints()).toEqual({});
    await expect(none.setKey("groq", GROQ)).rejects.toThrow();
    await expect(none.clearKeys()).resolves.toBeUndefined();
    globalThis.indexedDB = new IDBFactory();
    vi.resetModules();
    expect(await (await import("../src/settings/ai-key-vault")).vaultAvailable()).toBe(true);
  });

  it("drops a key it can no longer read, rather than failing every job", async () => {
    await vault.setKey("groq", GROQ);
    await vault.setKey("anthropic", CLAUDE);
    // the wrapping key is gone (the browser cleared part of its data): what it made is noise
    const db = await new Promise<IDBDatabase>((resolve) => { const o = indexedDB.open("think-ai-keys"); o.onsuccess = () => resolve(o.result); });
    const other = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    await new Promise<void>((resolve) => { const tx = db.transaction("vault", "readwrite"); tx.objectStore("vault").put(other, "wrapping-key"); tx.oncomplete = () => resolve(); });
    db.close();
    vi.resetModules();
    const again = await import("../src/settings/ai-key-vault");
    expect(await again.getKeys()).toEqual({});
  });
});
