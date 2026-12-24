# 一人一個容器的部署工具：實作計畫

設計：[../specs/2026-12-10-instances-design.md](../specs/2026-12-10-instances-design.md)。TDD：每一步先在檢查腳本加會失敗的案例。

1. `deploy/compose.instance.yml` 與 Paul 的 compose 的別名；`test-deploy.sh` 案例 10。
2. `deploy.sh`：容器名稱與資料夾參數化（`wait_healthy`、`up`、回滾），行為不變；現有檢查照過。
3. `deploy` 逐一換每個人的網站、清 image 排除在用的；案例 1、2、5、6、7、9 與停著的。
4. `add`、`up`、`stop`、`rollback <名稱>`、`status`；案例 3、4、8。
5. `deploy/Caddyfile.think-space`、`deploy/env.example`、`docs/deploy.md`（「幫別人開一個網站」）、`CLAUDE.md`。
6. 全部單元測試、typecheck、部署腳本檢查、完整 e2e；獨立 review；PR。
