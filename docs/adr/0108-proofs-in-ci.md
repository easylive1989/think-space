# 0108. 證明放進 GitHub Actions，只回報

- 狀態：採用
- 日期：2026-12-25
- 相關：[0094 PDD Kit](0094-pdd-kit.md)、[0095 證明刪除舊版本的規則](0095-article-version-limits-proved.md)（部分取代：CI 還沒有檢查證明）、[0104 e2e 放進 CI](0104-e2e-in-ci.md)、[docs/pdd-kit.md](../pdd-kit.md)

## 背景

證明只在有人記得手動跑時才檢查，改壞了不會有人發現。而且只跑 `trust` 不夠：只改 TypeScript、沒有重新產生 Lean 時，它照樣說通過，證明的是舊的程式。

## 決定與做法

- `scripts/check-proofs.sh` 檢查所有有 `//@` 規格的檔案，本機與 CI 跑同一個。它自己找檔案，加新的證明不用改 CI。除了 `trust`，也檢查產生檔和程式一致、沒有不保證翻譯正確的寫法。
- `.github/workflows/proofs.yml` 在每個 PR 與 `main` 跑它。部署不等它：PDD Kit 是研究原型，它自己壞掉或下載不到時，不該擋住網站上線。PR 上失敗的照樣要先修好才合併。
- `pdd-kit` 用固定版本的 release 檔並核對 SHA-256，不跑 `main` 上的安裝程式；它再下載的驗證器由它自己核對。這個 job 只有讀取 repo 的權限，沒有任何秘密。
- 驗證器解開約 4 GB，每次重新下載、不放 GitHub 的 cache，免得擠掉 npm 的 cache。
