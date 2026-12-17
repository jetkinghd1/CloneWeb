#!/usr/bin/env python3
# scripts/vscode_codex_bridge.py
# VS Code Codex automation bridge - với auto-retry khi gặp 503

import time
import subprocess
import sys
import argparse
from pathlib import Path

try:
    import pyautogui
    import pyperclip
except ImportError:
    print("Installing required packages...")
    subprocess.run([sys.executable, "-m", "pip", "install", "pyautogui", "pyperclip"], check=True)
    import pyautogui
    import pyperclip

# ============================================================================
# Config
# ============================================================================
PROJECT_ROOT = Path(r"D:\Codex\@CloneWeb")
HANDOVER_DIR = PROJECT_ROOT / "HANDOVER"
TMP_DIR = PROJECT_ROOT / "tmp"
CURRENT_TASK_FILE = HANDOVER_DIR / "CURRENT_TASK.md"
DONE_FLAG_FILE = HANDOVER_DIR / "DONE.flag"
TURN_COUNT_FILE = TMP_DIR / "codex_turn_count.txt"

# VS Code window title patterns
VSCODE_TITLE_PATTERNS = [
    "@CloneWeb",
    "CloneWeb",
    "@CloneWeb - Visual Studio Code",
]

# Codex Extension Commands
CODEX_NEW_AGENT_CMD = "chatgpt.newCodexPanel"      # "New Codex Agent"
CODEX_OPEN_SIDEBAR_CMD = "chatgpt.openSidebar"     # "Open Codex Sidebar"
CODEX_NEW_CHAT_CMD = "chatgpt.newChat"              # "New Chat in ChatGPT Sidebar"
CODEX_FOCUS_CHAT_CMD = "chatgpt.addToThread"       # "Add to Codex Chat" (focus existing)

# Retry config for 503 errors
MAX_RETRIES = 2
RETRY_WAIT_SECONDS = 15
RETRY_TRIGGER_SECONDS = 90  # Nếu quá 90s chưa xong thì retry

# Timing
WINDOW_ACTIVATE_WAIT = 1.0
COMMAND_PALETTE_WAIT = 0.8
COMMAND_EXECUTE_WAIT = 1.5
PASTE_WAIT = 0.5
MAX_WAIT_SECONDS = 180  # 3 minutes
CHECK_INTERVAL = 2.0
MAX_TURNS_BEFORE_NEW_CHAT = 4

# ============================================================================
# Helpers
# ============================================================================
def find_vscode_window():
    """Find VS Code window for @CloneWeb project."""
    try:
        import pywinauto
        from pywinauto import Desktop
        windows = Desktop(backend="uia").windows()
        for win in windows:
            try:
                title = win.window_text()
                for pattern in VSCODE_TITLE_PATTERNS:
                    if pattern.lower() in title.lower():
                        print(f"✅ Found VS Code window: '{title}'")
                        return win
            except:
                continue
    except:
        pass
    print("❌ VS Code window not found")
    return None

def activate_window(win):
    """Bring window to foreground."""
    try:
        win.set_focus()
        win.maximize()
        time.sleep(WINDOW_ACTIVATE_WAIT)
        print("✅ Window activated")
        return True
    except Exception as e:
        print(f"❌ Failed to activate window: {e}")
        return False

def get_turn_count():
    """Read turn counter from file."""
    if TURN_COUNT_FILE.exists():
        try:
            return int(TURN_COUNT_FILE.read_text().strip())
        except:
            pass
    return 0

def save_turn_count(count):
    """Save turn counter to file."""
    TMP_DIR.mkdir(exist_ok=True)
    TURN_COUNT_FILE.write_text(str(count))

def reset_turn_count():
    """Reset turn counter to 1."""
    save_turn_count(1)
    print("🔄 Turn counter reset to 1")

def increment_turn_count():
    """Increment turn counter."""
    count = get_turn_count() + 1
    save_turn_count(count)
    print(f"📊 Turn count: {count}")
    return count

def run_vscode_command(command_id):
    """Run a VS Code command via Command Palette."""
    print(f"🎯 Running VS Code command: {command_id}")
    pyautogui.hotkey('ctrl', 'shift', 'p')
    time.sleep(0.8)
    pyautogui.write(f">{command_id}")
    time.sleep(0.5)
    pyautogui.press('enter')
    time.sleep(1.5)

def focus_codex_chat(new_chat=False, force_new=False):
    """
    Focus Codex chat input.
    - new_chat=True: create new agent/chat (--new-chat flag)
    - force_new=True: force new chat due to turn limit
    """
    if new_chat or force_new:
        print("🆕 Creating new Codex agent/chat...")
        run_vscode_command(CODEX_NEW_AGENT_CMD)
        time.sleep(1.0)
        print("💬 Focusing Codex chat input...")
        run_vscode_command(CODEX_FOCUS_CHAT_CMD)
        reset_turn_count()
    else:
        print("💬 Focusing existing Codex chat...")
        run_vscode_command(CODEX_FOCUS_CHAT_CMD)

def paste_task(task_text):
    """Paste task text via clipboard."""
    pyperclip.copy(task_text)
    time.sleep(0.2)
    pyautogui.hotkey('ctrl', 'v')
    time.sleep(0.5)
    print("📋 Task pasted")

def press_enter():
    pyautogui.press('enter')
    print("⏎ Enter pressed")

def wait_for_done_flag_with_retry(timeout=180, retry_wait=15, max_retries=2, trigger_seconds=90):
    """
    Wait for DONE.flag with auto-retry for 503-like stalls.
    - If no flag after trigger_seconds, focus chat and send "tiếp tục"
    - Max max_retries retries
    """
    print(f"⏳ Waiting for {DONE_FLAG_FILE} (max {timeout}s, retry after {trigger_seconds}s, max {max_retries} retries)...")
    
    start = time.time()
    retry_count = 0
    last_retry_time = 0
    
    while time.time() - start < timeout:
        # Check if DONE.flag exists
        if DONE_FLAG_FILE.exists():
            content = DONE_FLAG_FILE.read_text(encoding='utf-8').strip()
            print(f"✅ DONE.flag found: '{content}'")
            return True
        
        elapsed = time.time() - start
        
        # Check if we should trigger a retry
        if elapsed >= trigger_seconds and retry_count < max_retries and (elapsed - last_retry_time) >= trigger_seconds:
            retry_count += 1
            last_retry_time = elapsed
            print(f"🔄 Retry {retry_count}/{max_retries}: No response after {trigger_seconds}s, focusing Codex chat and sending 'tiếp tục'...")
            
            # Focus Codex chat
            run_vscode_command("chatgpt.addToThread")
            time.sleep(1.0)
            
            # Send "tiếp tục"
            pyperclip.copy("tiếp tục")
            pyautogui.hotkey('ctrl', 'v')
            time.sleep(0.3)
            pyautogui.press('enter')
            print("📤 Sent 'tiếp tục'")
            
            # Wait before next check
            time.sleep(retry_wait)
            continue
        
        time.sleep(2.0)
    
    print("❌ Timeout - DONE.flag not found")
    return False

# ============================================================================
# Main
# ============================================================================
def main():
    parser = argparse.ArgumentParser(description="VS Code Codex Bridge - Auto-retry cho 503")
    parser.add_argument("--new-chat", action="store_true", default=True,
                        help="Start new Codex chat/agent (default: True)")
    parser.add_argument("--no-new-chat", dest="new_chat", action="store_false",
                        help="Continue existing chat (for bug fixes)")
    parser.add_argument("--task", type=str, default=None,
                        help="Task text (default: read from CURRENT_TASK.md)")
    args = parser.parse_args()

    print("=" * 60)
    print("VS Code Codex Bridge - Auto-retry 503")
    print(f"   Mode: {'NEW CHAT' if args.new_chat else 'CONTINUE CHAT'}")
    print(f"   Retry: max {MAX_RETRIES}x sau {RETRY_TRIGGER_SECONDS}s")
    print("=" * 60)

    # 1. Prepare task
    if args.task:
        task_content = args.task
    else:
        task_content = "Chỉ tạo file HANDOVER/DONE.flag chứa chữ OK rồi dừng, không sửa file nào khác."
    
    CURRENT_TASK_FILE.write_text(task_content, encoding='utf-8')
    print(f"📝 Task written to {CURRENT_TASK_FILE}")

    # Remove old DONE.flag
    if DONE_FLAG_FILE.exists():
        DONE_FLAG_FILE.unlink()
        print("🗑️ Removed old DONE.flag")

    # 2. Check turn count for auto new-chat
    turn_count = get_turn_count()
    force_new = False
    if not args.new_chat and turn_count >= MAX_TURNS_BEFORE_NEW_CHAT:
        print(f"⚠️ Turn count ({turn_count}) >= {MAX_TURNS_BEFORE_NEW_CHAT}, forcing new chat")
        force_new = True

    # 3. Find and activate VS Code
    win = find_vscode_window()
    if not win:
        print("❌ Cannot proceed without VS Code window")
        return 1

    if not activate_window(win):
        return 1

    # 4. Focus Codex chat (new or continue)
    focus_codex_chat(new_chat=args.new_chat, force_new=force_new)

    # 5. Paste task and press Enter
    paste_task(f"Đọc và thực hiện {CURRENT_TASK_FILE}")
    press_enter()

    # 6. Increment turn count
    increment_turn_count()

    # 7. Wait for DONE.flag with auto-retry
    success = wait_for_done_flag_with_retry(
        timeout=180,
        retry_wait=15,
        max_retries=MAX_RETRIES,
        trigger_seconds=RETRY_TRIGGER_SECONDS
    )

    if success:
        print("\n🎉 SUCCESS - Codex executed task correctly")
        return 0
    else:
        print("\n❌ FAILED - DONE.flag not created in time")
        return 1

if __name__ == "__main__":
    pyautogui.FAILSAFE = True  # Failsafe: drag mouse to top-left corner to emergency stop
    pyautogui.PAUSE = 0.1
    sys.exit(main())