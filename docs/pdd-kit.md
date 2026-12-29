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
| [server/src/domain/folder-loop.ts](../server/src/domain/folder-loop.ts) | 資料夾能不能搬到另一個底下：原本沒有循環的樹，放行的搬移之後也沒有；擋下的一定會造成循環；樹已經壞掉時也會結束。不包含 `moveFolder` 有沒有照著擋（`server/test/domain/folder.test.ts` 測），也不包含兩個搬移同時發生（都在同一個 SQLite transaction 裡讀和寫） |
| [server/src/domain/resent-files.ts](../server/src/domain/resent-files.ts) | AI 對話重送以前的附件時送哪些：某個附件會送，若且唯若它放得下（算上新訊息的附件，以及比它新而且會送的）；只要有重送，合計最多 20 個檔、20,000,000 bytes；每個附件都有答案。新訊息自己就超過上限時不重送，上限由別處擋。不包含 `pickResent` 怎麼把答案換成附件的 id |
| [shared/src/mind-parents.ts](../shared/src/mind-parents.ts) | 心智圖的每個節點掛在哪：每個節點往上都連得到中心，所以不會有節點不見；中心以外的節點都掛在圖裡的節點上；上層在圖裡、自己也不在循環裡的節點，照它記的上層；其他的掛到中心。不包含一個循環只剪一處（`shared/test/mind-map.test.ts` 測），也不包含 `mindTree` 怎麼選中心、怎麼排順序 |
| [shared/src/mind-declined.ts](../shared/src/mind-declined.ts) | 心智圖只同意部分提議時，還有哪些修改要一起不做：你拒絕的一定不做；白板原本沒有循環，寫入後也沒有；白板原本沒有節點掛在不存在的節點上，寫入後也沒有；只拒絕你選的就沒問題時，不會多拒絕別的。不包含 `declinedWith` 怎麼從提議與白板組出它的輸入，也不包含其他白板的規則（`shared/test/board-proposal.test.ts` 測） |
| [server/src/domain/save-versions.ts](../server/src/domain/save-versions.ts) | 白板存檔時每個元素寫不寫、寫成第幾版：版本和伺服器不同的一定拒絕，相同的一定不拒絕；每次寫入版本剛好加一；`atomic` 時有一個被拒絕就全部不寫；沒被拒絕的一定會寫。不包含讀寫 SQLite，也不包含 `planSave` 怎麼把答案換成要寫的元素、別的白板的元素（`server/test/domain/canvas.test.ts` 測） |
| [shared/src/block-pick.ts](../shared/src/block-pick.ts) | 文章只套用選到的修改：找到的不同之處以外，兩邊的段落都一樣；選的換成新的，沒選的與中間的不動；全不選是原本的，全選是提議的。不包含文章怎麼切成段落、怎麼組回文字（`shared/test/article-diff.test.ts` 測） |
| [shared/src/mind-undo.ts](../shared/src/mind-undo.ts) | 復原 AI 對心智圖的修改時哪些節點維持現在的樣子：圖原本沒有循環，復原後也沒有；留下的節點不會掛在被復原刪掉的節點上；AI 刪掉的節點一定放回來（圖上的節點都掛在圖裡的節點上，而且要放回的彼此沒有循環時）；不會多留。不包含 `undoBoard` 怎麼決定哪些元素可以復原（`server/test/http-agent-mind.test.ts` 測） |

規則是函式上面的 `//@ ensures`，用到的定義與證明在旁邊的 `.spec.lean`、`.proof.lean`（`.types.lean`、`.def.lean` 是產生的，不要手改）。好幾個證明共用的引理在 `shared/src/ways.lean`（往上走的路、循環）。Lean 的設定在各個 workspace：`server/`、`shared/` 的 `lakefile.lean`、`lean-toolchain`；新的檔案要加進 `lakefile.lean` 的 `roots`。

改了這些檔案就重新檢查：

```bash
bash scripts/check-proofs.sh
```

它自己找出所有有 `//@` 規格的檔案，每個 workspace 都是 `PASS` 才算通過。檢查三件事：

- 每個函式都有證明（`pdd-kit tool lemmascript trust`，最後是 `trust account: justified`）。
- `.def.lean`、`.types.lean` 和現在的程式一致。`trust` 不看這個：只改 TypeScript、沒有重新產生時，它照樣說通過。重新產生用 `lsc gen --backend=lean <檔案>`（`eval "$(pdd-kit tool env)"` 之後在 workspace 裡跑）。
- 程式只用保證翻譯正確的寫法（`report` 沒有 `UNFAITHFUL`）。

第一次會下載驗證器（約 4 GB，在 `~/.pdd-kit/tools`，每台電腦一次）。`.lake/` 的設定不進 git，每個 checkout（新的 clone、worktree）由腳本產生；直接跑 `trust` 看到 `missing manifest`、每個函式都是 `UNPROVEN`，就是還沒產生，在那個 workspace 跑 `pdd-kit tool lemmascript install`。

CI（`.github/workflows/proofs.yml`）在每個 PR 與 `main` 跑同一個腳本，只回報，部署不等它。`pdd-kit` 的版本與 SHA-256 寫死在那裡，換版本時一起改。

- 證明的檔案要放在自己的檔案裡（檔案裡的每個函式都要證明），而且只用 LemmaScript 支援的寫法；`pdd-kit tool backend <檔案>` 會說支不支援。
- 證明不包含呼叫它的 SQL，也假設 LemmaScript 把 TypeScript 翻成 Lean 時沒有翻錯。

## 雲端的 Claude Code

Claude Code on the web 的 session 不會從 repo 加 marketplace，所以雲端的 session 用不到這個 plugin，要用時在自己的電腦上用。
