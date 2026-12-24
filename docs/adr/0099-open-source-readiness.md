# 0099. 開源前的調整：部署要明確打開、公開的 log 不印容器內容、connector 註冊有上限

- 狀態：採用
- 日期：2026-12-24
- 相關：[0033](0033-claude-connector.md)（connector）、[0098](0098-no-owner-defaults-trust-proxy.md)

## 背景

開源前請兩個獨立的 reviewer 各審一輪。沒有找到憑證，但有幾處在程式公開後會出問題：複製出去的 repo 會自己試著部署、部署失敗會把容器的 log 印進公開的 Actions log、文件的指令會把別人的 token 送到作者的網站，以及不用登入的 `POST /api/oauth/register` 可以把資料庫塞滿。

## 決定與做法

- **部署要打開才有**：`deploy.yml` 只在 repo 變數 `DEPLOY_ENABLED=true` 時部署。Tailscale 的識別碼改放 repo variables；VPS 的 tailnet 位址放 secret，公開的 log 才會遮住它。
- **在 GitHub Actions 部署失敗時不印容器的 log**（`deploy.sh` 的 `show_logs`），只說到主機上看；從本機部署照舊印最後 80 行。
- **connector 註冊的上限**（`domain/oauth.ts`）：一個 redirect URI 最多 512 個字元；沒連上過的 client 最多留 1000 個，超過時忘掉最舊的。不用「滿了就拒絕」：那樣任何人都能讓擁有者連不上。連上過的不受影響。
- **第三方授權**：pdf.js 的字型、cMap、解碼器連同它們的 LICENSE 一起輸出；foliate-js 內嵌的 zip.js 與 fflate 列進授權頁。
- **文件**：指令裡的網址改成 `https://<你的網址>`；`docs/deploy.md` 說明它是作者自己網站的手冊；README 寫明對外開放前要換密碼、拿掉 `COOKIE_SECURE=false`、改寫隱私權頁。
- **只維護一個公開的 repo，測試與部署都在那裡跑**（開發者的決定）；原本的 private repo 封存，只留作歷史。金鑰在 GitHub Secrets，fork 的 PR 拿不到；Tailscale 的 trust credential 只認公開 repo 的 `main`。
- **公開的 repo 從一份快照開始**，不帶舊的 git 歷史：舊 commit 裡有主機的公網 IP 與不該公開的信箱。快照用 `git archive` 產生，不從工作目錄加檔案。
- 測試：`server/test/http-oauth.test.ts`、`deploy/test-deploy-failures.sh`（2b）、`web/test/licenses.test.ts`。
