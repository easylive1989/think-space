# PDD Kit（形式驗證）

[PDD Kit](https://github.com/githubnext/pdd-kit)（Proof-Driven Development Kit，GitHub Next 與 Microsoft Research 的研究原型，MIT）是 Claude Code 的 plugin：和開發者一起把「程式應該怎麼做」寫成規格（spec），再用驗證器證明程式符合規格。TypeScript 用 LemmaScript。決定的來由見 [ADR 0094](adr/0094-pdd-kit.md)。

## 專案裡裝了什麼

`.claude/settings.json` 宣告 PDD Kit 的 marketplace（`githubnext/pdd-kit`）並啟用 `pdd-kit@pdd-kit` plugin。在這個 repo 開 Claude Code、信任這個資料夾後，Claude Code 會問要不要裝這個 plugin。

plugin 的 MCP server 與 hook 要用到每台電腦上的 `pdd-kit` 指令，這個指令不在 repo 裡，每台電腦要裝一次。

## 每台電腦裝一次

需要 Node.js（目前的 LTS）與 `npm` 在 `PATH` 上。macOS、Linux：

```bash
curl -fsSL https://raw.githubusercontent.com/githubnext/pdd-kit/main/scripts/install.sh | bash -s -- --minimal
```

`--minimal` 只裝 `pdd-kit` 指令，不改使用者層級的 Claude Code 設定，plugin 交給這個 repo 的 `.claude/settings.json`。裝完重開 Claude Code，在 repo 根目錄跑 `claude mcp list`，`plugin:pdd-kit:pdd-kit` 與 `plugin:pdd-kit:pldb` 都要是 `✔ Connected`。

- 更新：`pdd-kit update`；plugin 本身：`claude plugin marketplace update pdd-kit`、`claude plugin update pdd-kit@pdd-kit`。
- 不想在這個 repo 用：在自己的 `.claude/settings.local.json` 寫 `"enabledPlugins": { "pdd-kit@pdd-kit": false }`。

## 怎麼用

在 Claude Code 說要驗證哪個函式、什麼規則，例如「證明 `shared/src/…` 的某個函式對每個輸入都…」。大一點的工作 PDD Kit 會在 repo 根目錄寫 `plans/` 與 `research/`，`Status: ready to prove` 而且規則對了再說「Prove the plan.」。`/pdd-status` 看進度。

- 驗證器（LemmaScript 等）在第一次用到時才下載到 `~/.pdd-kit/tools`，不進 repo。
- PDD Kit 要把證明加進 CI 時（`pdd-ship`），照一般的工作流程：先給開發者確認、開 PR、測試全過才合併。
- 規格只證明寫進去的規則；合併前照樣看過規格與它的假設。

## 已經證明的

| 檔案 | 證明了什麼 |
|---|---|
| [server/src/domain/article-version-limits.ts](../server/src/domain/article-version-limits.ts) | 文章的版本歷史刪哪些版本：最新的一定留、從最舊的刪、最多 30 版與 2,000,000 bytes、不多刪 |
| [server/src/domain/viewer.ts](../server/src/domain/viewer.ts) | 這幾個函式的回答：請求算擁有者的就是擁有者，其他都是訪客；問「看得到白板、文章、書、畫線嗎」，只有擁有者是「可以」。不包含請求算不算擁有者的判斷（登入、token），也不包含呼叫端有沒有照著做；API 擋訪客靠的是 `requireOwner`，由 e2e `privacy` 測 |
| [server/src/domain/folder-loop.ts](../server/src/domain/folder-loop.ts) | 資料夾能不能搬到另一個底下：原本沒有循環的樹，放行的搬移之後也沒有；擋下的一定會造成循環；樹已經壞掉時也會結束。不包含 `moveFolder` 有沒有照著擋（`server/test/domain/folder.test.ts` 測），也不包含兩個搬移同時發生（都在同一個 SQLite transaction 裡讀和寫） |
| [server/src/domain/resent-files.ts](../server/src/domain/resent-files.ts) | AI 對話重送以前的附件時送哪些：某個附件會送，若且唯若它放得下（算上新訊息的附件，以及比它新而且會送的）；只要有重送，合計最多 20 個檔、20,000,000 bytes；每個附件都有答案。新訊息自己就超過上限時不重送，上限由別處擋。不包含 `pickResent` 怎麼把答案換成附件的 id |

規則是函式上面的 `//@ ensures`，用到的定義與證明在旁邊的 `.spec.lean`、`.proof.lean`（`.types.lean`、`.def.lean` 是產生的，不要手改）。Lean 的設定是 `server/lakefile.lean`、`server/lean-toolchain`。

改了這些檔案就重新檢查。每個 checkout（新的 clone、worktree）第一次先在 `server/` 跑 `pdd-kit tool lemmascript install`：驗證器約 4 GB，在 `~/.pdd-kit/tools`，每台電腦只下載一次；`server/.lake/` 的設定不進 git，每個 checkout 都要產生，沒有就會看到 `missing manifest`、每個函式都是 `UNPROVEN`。再在 repo 根目錄跑：

```bash
pdd-kit tool lemmascript trust server/src/domain/article-version-limits.ts
```

每個函式都是 `proven`、最後是 `trust account: justified` 才算通過。改了 TypeScript 的寫法時，再跑 `pdd-kit tool lemmascript report <檔案>`，不能有 `UNFAITHFUL`（這種寫法不保證翻譯正確，`trust` 不會擋）。CI 還沒有跑這個檢查。

- 證明的檔案要放在自己的檔案裡（檔案裡的每個函式都要證明），而且只用 LemmaScript 支援的寫法；`pdd-kit tool backend <檔案>` 會說支不支援。
- 證明不包含呼叫它的 SQL，也假設 LemmaScript 把 TypeScript 翻成 Lean 時沒有翻錯。

## 雲端的 Claude Code

Claude Code on the web 的 session 不會從 repo 加 marketplace，所以雲端的 session 用不到這個 plugin，要用時在自己的電腦上用。
