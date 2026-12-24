# 0069. 一人一個容器

- 狀態：採用
- 日期：2026-12-10
- 相關：設計文件 [2026-12-10-instances-design.md](../superpowers/specs/2026-12-10-instances-design.md)（[#321](https://github.com/easylive1989/think-space/pull/321)，2026-12-10）

## 背景

幫別人開的網站各是獨立的容器。

## 決定與做法

**一人一個容器（2026-12-10，「一個網站一個擁有者」的 Task 2）：** 開發者幫別人開的網站各是一個獨立的容器，和開發者的並排在同一台主機：`think-space-<名稱>`（compose project 同名，`deploy/compose.instance.yml`，service 叫 `site`；預設記憶體 1 GB、1.5 顆 CPU，改在那個資料夾的 `limits.env`；compose 一律帶 `--env-file`，不讀 `.env` 來填設定，值才不會被印進 log）、自己的 volume 與 `~/think-space/instances/<名稱>/.env`（自己的 `SESSION_SECRET`、`OWNER_EMAIL`、`QUOTA_BYTES`、`PRIMARY_HOSTS=<名稱>.thinkspace.page`、R2 bucket），大家用同一個 image。開發者的容器、資料夾、volume 照舊，只多一個網路別名 `think-space-paul`：Caddy 把 `<名稱>.thinkspace.page` 轉到 `think-space-<名稱>`（`deploy/Caddyfile.think-space`，沒有那個容器的子網域是 Caddy 的 502）。`deploy/deploy.sh`：`add <名稱> --email --quota`（`.env` 在主機上建，秘密不經過本機、不印出來）、`up`、`stop`（留下 `.stopped`，部署不碰）、`rollback <名稱>`；`deploy` 先換開發者的（失敗就回滾、不碰別人的），再一個一個換別人的，失敗的只回滾那一個、最後以失敗結束並寫出名稱。**有哪些人、email 是什麼只在主機上，不進 repo。** 不改網站的程式。檢查在 `deploy/test-deploy.sh`、`deploy/test-deploy-failures.sh`。步驟見 `docs/deploy.md`「幫別人開一個網站」，設計見 [docs/superpowers/specs/2026-12-10-instances-design.md](../superpowers/specs/2026-12-10-instances-design.md)。
