# 一人一個容器的部署工具（2026-12-10）

「一個網站一個擁有者」（[2026-12-09-single-owner-design.md](2026-12-09-single-owner-design.md)）六個 task 的 Task 2。Paul 2026-12-10 確認了做法與測試案例。

## 1. 目標

Paul 在自己的主機上幫別人各跑一個**完全獨立**的 Think Space：自己的容器、資料 volume、`SESSION_SECRET`、擁有者、空間上限、備份。Paul 自己的網站不搬、不改。有哪些人、email 是什麼只存在主機上，不進這個（公開的）repo。

不改網站的程式與畫面：伺服器已經是一個網站一個擁有者（`OWNER_EMAIL`、`QUOTA_BYTES`、`PRIMARY_HOSTS`）。

## 2. 主機上的樣子

```
~/think-space/                    Paul 的網站（照舊）：.env、compose.yml、.previous-tag
~/think-space/compose.instance.yml
~/think-space/instances/<名稱>/   別人的網站，一人一個資料夾
    .env                          600，手動或 deploy.sh add 建
    .previous-tag                 上一版，給回滾
    .stopped                      有這個檔案：停著，部署不碰它
```

| | Paul | 別人 |
| --- | --- | --- |
| compose project | `think-space` | `think-space-<名稱>` |
| 容器 | `think-space`（`edge` 網路上另有別名 `think-space-paul`） | `think-space-<名稱>` |
| volume | `think-space_think-data` | `think-space-<名稱>_think-data` |
| 網址 | `paul.thinkspace.page` | `<名稱>.thinkspace.page` |
| 資源 | 沒有上限 | 記憶體 1 GB、1.5 顆 CPU（那個資料夾的 `limits.env` 的 `THINK_MEMORY`、`THINK_CPUS` 可改） |

名稱：小寫英數與 `-`，1 到 30 個字，頭尾不是 `-`；`paul`、`try`、`www`、`admin`、`invite` 保留。

大家用同一個 image（`think-space:<commit>`），只 build 一次。

## 3. 指令（`deploy/deploy.sh`）

- `add <名稱> --email <email> --quota <大小>`：在主機上建 `instances/<名稱>/.env`（`umask 077`）。`OWNER_EMAIL`、`QUOTA_BYTES`（`500M`、`2G` 或 bytes，1 到 2^40）、`PRIMARY_HOSTS=<名稱>.thinkspace.page`；`SESSION_SECRET` 用主機上的 `openssl rand -hex 32`；`GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET` 在主機上從 Paul 的 `.env` 用 `grep` 直接寫進新檔案。秘密不經過本機、不印出來。`R2_*` 留空，由 Paul 手動填。資料夾已經在就拒絕；名稱、email、上限不合格在本機就拒絕，不連主機。不啟動容器。
- `up <名稱>`：用 Paul 的容器正在跑的那一版啟動（拿掉 `.stopped`），等健康、檢查網址；不行就印 log，照下面 `deploy` 的規則回到上一版、停掉或留著。
- `stop <名稱>`：`docker compose down`（volume 留著），留下 `.stopped`。
- `rollback [名稱]`：沒有名稱是 Paul 的（照舊）；有名稱只換那一個。
- `status`：照舊，再列出每個人的網站與停著的。
- `deploy`：build 一次；先換 Paul 的，不健康或網址不通就照舊回滾並結束，**別人的完全不碰**；再照名稱順序一個一個換（停著的跳過）：記下上一版、換版、等健康、檢查 `https://<名稱>.thinkspace.page/api/auth/me`。某一個不行（compose 起不來、不健康、網址不通）就只回滾那一個，繼續下一個；最後有任何一個不行就以失敗結束、寫出名稱。沒有上一版可回時：第一次啟動就不健康的停掉，其他的（健康但網址不通、原本就在跑這一版）留著不動，不把還能用的容器拿走。清舊 image 時，還有容器在用的、任何 `.previous-tag` 記著的不刪；清不掉只說一聲，不蓋掉失敗的名單。

主機上沒有 `instances/` 時，`deploy` 跑的指令和以前一樣（只多了 `--env-file /dev/null`，見下）。

Review 之後（2026-12-10）：
- 別人的 compose service 叫 `site`，不叫 `think-space`：service 名稱也是 `edge` 網路上的名字，叫 `think-space` 的話舊網址那一段 Caddy（`reverse_proxy think-space:8787`）會輪流轉到別人的容器。舊網址那一段也改成 `think-space-paul:8787`。
- compose 一律帶 `--env-file`：Paul 的是 `/dev/null`，別人的是那個資料夾的 `limits.env`（`add` 建好，只放 `THINK_MEMORY`、`THINK_CPUS`）。不這樣 compose 會讀 `.env` 來填 `${…}`，遇到值裡有 `$` 就把值的後半印成警告，進到公開的 Actions log。容器照舊從 `env_file` 拿到整份 `.env`。
- 問主機「有哪些網站」「這個容器在跑哪一版」時，連不上不等於「沒有」：清單最後一行是 `.`，沒有就算失敗；問不到版本就不碰那個網站。
- GitHub Actions 的 log 是公開的：在那裡每個名稱先用 `::add-mask::` 遮掉再做事。
- `rollback <名稱>` 不啟動停著的網站，換回去之後一樣檢查網址。

## 4. 入口

- DNS 與 cloudflared 已經是 `*.thinkspace.page` 的萬用字元，不用動。
- Caddy（在 vm-ops，Paul 套用；參考副本 `deploy/Caddyfile.think-space`）改一次：`*.thinkspace.page` 轉到 `think-space-{labels.2}:8787`，所以 `alice.thinkspace.page` 到容器 `think-space-alice`，`paul.thinkspace.page` 到別名 `think-space-paul`。沒有那個容器的子網域連不上，Caddy 回 502（原本想用 `handle_errors` 改成 404，但容器換版的那幾秒也是 502，改成 404 的話開著的網頁會以為東西不見了，所以不改）。之後加人不用動 Caddy。**順序：先部署這一版（有別名），再改 Caddy。**
- Google：每個人的網站是自己的登入主機，Paul 在 Google Cloud 多登記一條 `https://<名稱>.thinkspace.page/api/auth/google/callback`。

## 5. 備份

一人一個 R2 bucket 與只給那個 bucket 的 token（Paul 選的）：程式不用改，token 讀不到別人的備份。Paul 建 bucket、token、`snapshots/` 7 天的 lifecycle rule，填進那個 `.env` 後 `up`。沒填就沒有備份（設定頁的同步狀態點是黃的）。

## 6. 測試

不改畫面與網站的程式，沒有新的網頁 e2e；合併前照舊跑完整 e2e。

`deploy/test-deploy.sh`（dry run）：

1. 沒有別人時，部署的指令和以前一樣（沒有 `instances/` 的 compose 指令）。
2. 有兩個人時：只 build 一次，先 Paul、再依序每個人，各用自己的資料夾、project、容器的健康檢查與網址。
3. `add`：`umask 077`、secret 在主機上產生（指令裡是沒展開的 `$(openssl …)`）、Google 的設定用 `grep` 寫進檔案；名稱不合規則、保留的名稱、email 或上限不對都在本機拒絕、不連主機。
4. 任何指令都不把 `.env` 的內容讀回或複製到本機。
8. `rollback <名稱>` 只動那一個；`status` 列出每一個。
10. `compose.instance.yml` 算出來的設定：project、容器、volume 名稱帶名稱，有記憶體與 CPU 上限，`.env` 裡有 `$` 的值照原樣；Paul 的 compose 有別名 `think-space-paul`。

`deploy/test-deploy-failures.sh`（假的 ssh、docker、curl）：

5. 某個人的容器不健康：只回滾那一個，其他人照常換版，最後失敗並寫出名稱。
6. 某個人的網址打不通：同上。
7. Paul 的容器不健康：回滾 Paul 的，別人的完全不碰。
9. 清舊 image 時排除還有容器在用的。
- `add` 已經存在的名稱：失敗，什麼都不改。停著的不被部署啟動。

11. A 網站簽的 session 在 B 網站無效：`server/test/auth.test.ts` 已經有（wrong secret）。

## 7. 不做

- 自己架的文件與 compose（Task 3）、拿掉多帳號的底層（Task 5）。
- 刪掉一個人的網站沒有指令：`stop` 之後手動 `docker volume rm` 與刪 R2 bucket（寫在 `docs/deploy.md`）。
- GitHub Actions 的「已經是這個 commit 就跳過」只看 Paul 的容器；某個人被回滾時，隔天的排程不會自己重試，要手動 Run workflow 或 `up <名稱>`。
