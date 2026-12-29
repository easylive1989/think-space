# 0127. 部署永遠放上 main 最新、測試通過的 commit，重啟也走部署腳本

- 狀態：採用
- 日期：2026-12-29
- 相關：[0100](0100-deploy-on-merge.md)、`deploy/pick-commit.sh`、`deploy/deploy.sh`、[docs/deploy.md](../deploy.md)

## 背景

連續合併時，測試先跑完的不一定是新的 commit，而 GitHub 只留最後一個排隊的部署：舊 commit 的部署可能擠掉新的，或在新的之後把網站換回舊版。文件教人用 `docker compose up -d` 重啟，那會把 image 標成 `latest`，下一次部署失敗就沒有版本可以回去，網站會停掉。compose 自己失敗時，主站也不會回滾。

## 決定與做法

- **輪到部署時才決定放哪個 commit**（`deploy/pick-commit.sh`）：main 上最新、`test` 通過的那個。網站已經在跑它、或跑的比它新就跳過；手動的一定部署。GitHub 沒回答就失敗，不用猜的。
- **`deploy.sh restart [名稱]`** 用現在跑的那一版重新啟動、等健康、檢查網址；文件都改用它。遇到 `latest` 會從 image 本身查出是哪一版。
- **compose 失敗也回滾**，主站和別人的網站一樣。
- **`.previous-tag` 等新版健康、網址通了才寫**：失敗過的部署不會變成 `rollback` 的對象。
