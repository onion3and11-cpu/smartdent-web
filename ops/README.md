# SmartDent 後台排程

這個資料夾給 GitHub Actions 使用（`.github/workflows/account-closures.yml`），網站不會載入。

- `auto-close.mjs`：每天處理已滿 7 天的帳號註銷申請，刪除後寄信通知本人。
- `seed-demo.mjs`：評審展示帳號，放入最近 7 天的示範紀錄（Actions → seed-demo → Run workflow）。
- `closure-admin.mjs`：刪除步驟，與主專案 `server/closure-admin.mjs` 相同，修改時兩邊要一起改。

裡面沒有任何金鑰。金鑰與郵件密碼只存在 GitHub Secrets。
