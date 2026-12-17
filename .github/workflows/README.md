# GitHub Actions: Verify & Overnight Test

File: `.github/workflows/verify.yml`

## 🎯 Mục đích
Tự động chạy **mỗi ngày 9h sáng (ICT)** + **khi push lên `main`/`auto/**`**:
1. `bun install` + typecheck
2. `bun test` (unit tests)
3. `npm run verify` (full verify)
4. `bun scripts/overnight-test.mjs` (5 fixtures, visual diff)

## ⚡ Cách chạy

### 1. Tự động (không cần làm gì)
- Mỗi ngày **09:00 ICT** (02:00 UTC) tự chạy
- Push lên `main` hoặc branch `auto/**` → tự chạy
- Xem kết quả tại: **GitHub → Actions tab**

### 2. Thủ công (khi cần gấp)
Vào GitHub Actions tab → chọn workflow **"Verify & Overnight"** → **Run workflow** → **Run workflow**

### 3. AGY Audit (chỉ local)
Workflow chỉ in hướng dẫn. Bạn chạy local:
```powershell
# PowerShell Admin
cd D:\Codex\@CloneWeb
.\delegate_to_agy.ps1 -Model "carbon"
# Sau khi AGY xong:
# checkpoint:save post-master-execution
# git push
```

## 📊 Xem kết quả

| Nơi | Thông tin |
|-----|-----------|
| **Actions tab** | Log đầy đủ từng step, PASS/FAIL |
| **Artifacts** | `overnight-test-results` (log, screenshots, diff) - giữ 7 ngày |
| **PR comment** | Nếu trigger từ PR, bot comment summary overnight results |

## ⚙️ Tùy chỉnh

| Thay đổi | Sửa file |
|----------|----------|
| Giờ chạy cron | `.github/workflows/verify.yml` line 13: `cron: '0 2 * * *'` (UTC) |
| Thêm branch trigger | Line 10-11: `branches:` |
| Timeout mỗi job | `timeout-minutes:` |
| Env vars | `env:` section |

## 🔐 Yêu cầu
- Repo có **GitHub Actions enabled** (Settings → Actions → General → Allow all actions)
- `bun.lockb` commit sẵn (cho cache)
- `delegate_to_agy.ps1` + Codex CLI auth local cho AGY audit

---

**Done.** Mỗi sáng mở GitHub Actions → xem PASS/FAIL → không cần ngồi máy. 🌙➡️☀️