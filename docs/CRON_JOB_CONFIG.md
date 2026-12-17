# @CloneWeb — Cron Job Configuration
# Place in .github/workflows/nightly-clone-test.yml for GitHub Actions
# Or use Windows Task Scheduler / cron on Linux for self-hosted

---
## GitHub Actions Version (Recommended)
# .github/workflows/nightly-clone-test.yml

name: Nightly Clone Test

on:
  schedule:
    - cron: '0 0 * * *'   # 00:00 UTC daily (07:00 Vietnam)
    - cron: '0 6 * * *'   # 06:00 UTC daily (13:00 Vietnam)
    - cron: '0 12 * * *'  # 12:00 UTC daily (19:00 Vietnam)
    - cron: '0 18 * * *'  # 18:00 UTC daily (01:00 Vietnam)
  workflow_dispatch:      # Manual trigger

permissions:
  contents: read
  actions: write

jobs:
  overnight-test:
    name: Overnight Clone Test
    runs-on: windows-latest  # Required for Chrome Companion
    timeout-minutes: 120
    env:
      NODE_ENV: production
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4
        with:
          fetch-depth: 0  # Need full history for git diff

      - name: Setup Bun
        uses: oven-sh/setup-bun@v1
        with:
          bun-version: latest

      - name: Install dependencies
        run: bun install --frozen-lockfile

      - name: Build client
        run: bun run build:client

      - name: Start Local Preview bridge
        run: |
          bun run start &
          sleep 30  # Wait for bridge to be ready
        shell: bash

      - name: Verify bridge health
        run: |
          for i in {1..10}; do
            if curl -sf http://127.0.0.1:4173/health > /dev/null; then
              echo "Bridge ready"
              exit 0
            fi
            sleep 5
          done
          echo "Bridge failed to start"
          exit 1
        shell: bash

      - name: Run overnight test suite
        run: bun scripts/overnight-test.mjs

      - name: Upload test results
        uses: actions/upload-artifact@v4
        with:
          name: overnight-results-${{ github.run_number }}
          path: docs/overnight-results/
          retention-days: 14

      - name: Send Telegram report
        if: env.TELEGRAM_BOT_TOKEN != '' && env.TELEGRAM_CHAT_ID != ''
        run: bun scripts/telegram-report.mjs
        env:
          TELEGRAM_BOT_TOKEN: ${{ secrets.TELEGRAM_BOT_TOKEN }}
          TELEGRAM_CHAT_ID: ${{ secrets.TELEGRAM_CHAT_ID }}

      - name: Create GitHub Issue on failures
        if: failure()
        uses: actions/github-script@v7
        with:
          script: |
            const fs = require('fs');
            const report = fs.readFileSync('docs/overnight-results/OVERNIGHT_TEST_RESULTS.md', 'utf8');
            await github.rest.issues.create({
              owner: context.repo.owner,
              repo: context.repo.repo,
              title: `🌙 Overnight Test Failed - Run #${{ github.run_number }}`,
              body: report,
              labels: ['overnight-test', 'needs-triage']
            });

---
## Windows Task Scheduler Version (Self-Hosted)
# Save as: setup-cron.ps1 and run as Administrator

# $action = New-ScheduledTaskAction -Execute 'bun' -Argument 'scripts/overnight-test.mjs' -WorkingDirectory 'D:\Codex\@CloneWeb'
# $trigger1 = New-ScheduledTaskTrigger -Daily -At 00:00
# $trigger2 = New-ScheduledTaskTrigger -Daily -At 06:00
# $trigger3 = New-ScheduledTaskTrigger -Daily -At 12:00
# $trigger4 = New-ScheduledTaskTrigger -Daily -At 18:00
# $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable
# Register-ScheduledTask -TaskName 'CloneWeb Overnight Test' -Action $action -Trigger $trigger1,$trigger2,$trigger3,$trigger4 -Settings $settings -Description 'Runs @CloneWeb overnight test suite four times daily (every 6 hours)'

---
## Linux/macOS Cron Version (Self-Hosted)
# Add to crontab: crontab -e

# 0 0 * * * cd /path/to/@CloneWeb && /usr/local/bin/bun scripts/overnight-test.mjs >> /var/log/cloneweb-overnight.log 2>&1
# 0 6 * * * cd /path/to/@CloneWeb && /usr/local/bin/bun scripts/overnight-test.mjs >> /var/log/cloneweb-overnight.log 2>&1
# 0 12 * * * cd /path/to/@CloneWeb && /usr/local/bin/bun scripts/overnight-test.mjs >> /var/log/cloneweb-overnight.log 2>&1
# 0 18 * * * cd /path/to/@CloneWeb && /usr/local/bin/bun scripts/overnight-test.mjs >> /var/log/cloneweb-overnight.log 2>&1

---
## Required Secrets (GitHub) / Environment Variables (Self-Hosted)

| Variable | Description | Required |
|----------|-------------|----------|
| `TELEGRAM_BOT_TOKEN` | Bot token from @BotFather | For Telegram reports |
| `TELEGRAM_CHAT_ID` | Your chat ID (8842706171) | For Telegram reports |

---
## Prerequisites for Automated Runs

1. **Chrome + Companion Extension** must be installed and logged in on the runner
   - GitHub Actions: Use `browser-actions/setup-chrome` + manual extension install (complex)
   - Self-hosted: Install Chrome + Companion once, keep logged in

2. **Local Preview Bridge** must start successfully on port 4173
   - Requires `bun run build:client` first
   - Bridge serves `client/dist` on `127.0.0.1:4173`

3. **Fixture Stores** must be pre-captured via Companion
   - Run `bun scripts/capture-fixtures.mjs` to see target list
   - Capture each store manually, save as fixture

4. **Playwright** for screenshots (already in devDependencies)
   - `bun add -D playwright` installs browsers automatically

---
## Schedule Recommendation

| Frequency | Use Case |
|-----------|----------|
| 4×/day (00:00, 06:00, 12:00, 18:00 UTC) | **Current** — catches regressions within 6h, max coverage |
| 3×/day (02:00, 10:00, 18:00 UTC) | High-churn periods (active development) |
| 2×/day (02:00, 14:00 UTC) | Default — catches regressions within 12h |
| 1×/day (02:00 UTC) | Low-activity periods |

**Current: 4×/day (every 6 hours).** Adjust based on quota/bridge contention.

---
## Safety Guards (Already in Code)

- `overnight-test.mjs` limits to **ONE run per fixture per invocation**
- No infinite loops — script exits after all fixtures processed
- Git branch isolation — runs on `auto/overnight-improve` or current branch
- No destructive writes — only reads fixtures, writes to `docs/overnight-results/`
- Bridge health check with timeout before screenshots

---
## To Enable After Review

1. **Morning review:** Check `docs/AUDIT_CLONEWEB.md` + `docs/overnight-results/OVERNIGHT_TEST_RESULTS.md`
2. **If satisfied:** Commit this config to `main` branch
3. **Add secrets** to GitHub repo (or configure self-hosted env)
4. **Trigger first run** manually via Actions tab
5. **Monitor** first 2–3 runs for stability