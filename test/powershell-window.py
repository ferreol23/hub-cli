"""Exercise the installed hub-cli in a real, separate Windows PowerShell window.

Uses the classic Windows console, not ConPTY. Keys go only to this console;
the window stays at the edge of the screen without taking keyboard focus.
All skills, sessions and configuration belong to a temporary HOME.
"""
import ctypes as c
from ctypes import wintypes as w
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import time

if os.name != "nt":
    raise SystemExit("Windows only")

from PIL import Image

repo = Path(__file__).resolve().parent.parent
root = Path(tempfile.mkdtemp(prefix="hub-powershell-window-", dir=Path(os.environ["LOCALAPPDATA"]) / "Temp/opencode"))
shim = Path(os.environ["APPDATA"]) / "npm/hub-cli.ps1"
assert (shim.parent / "node_modules/hub-cli").resolve() == repo.resolve()
k = c.WinDLL("kernel32", use_last_error=True)
u = c.WinDLL("user32", use_last_error=True)
g = c.WinDLL("gdi32", use_last_error=True)


def bind(dll, name, args, result=w.BOOL):
    fn = getattr(dll, name)
    fn.argtypes, fn.restype = args, result
    return fn


class COORD(c.Structure):
    _fields_ = [("x", w.SHORT), ("y", w.SHORT)]


class SMALL_RECT(c.Structure):
    _fields_ = [("left", w.SHORT), ("top", w.SHORT), ("right", w.SHORT), ("bottom", w.SHORT)]


class SCREEN_INFO(c.Structure):
    _fields_ = [("size", COORD), ("cursor", COORD), ("attributes", w.WORD), ("window", SMALL_RECT), ("maximum", COORD)]


class KEY(c.Structure):
    _fields_ = [("down", w.BOOL), ("repeat", w.WORD), ("vk", w.WORD), ("scan", w.WORD), ("char", w.WCHAR), ("state", w.DWORD)]


class INPUT(c.Structure):
    _fields_ = [("type", w.WORD), ("padding", w.WORD), ("key", KEY)]

class PLACEMENT(c.Structure):
    _fields_ = [("length", w.UINT), ("flags", w.UINT), ("show", w.UINT),
                ("minimum", w.POINT), ("maximum", w.POINT), ("normal", w.RECT)]


open_file = bind(k, "CreateFileW", [w.LPCWSTR, w.DWORD, w.DWORD, c.c_void_p, w.DWORD, w.DWORD, w.HANDLE], w.HANDLE)
close = bind(k, "CloseHandle", [w.HANDLE])
attach = bind(k, "AttachConsole", [w.DWORD])
detach = bind(k, "FreeConsole", [])
console_window = bind(k, "GetConsoleWindow", [], w.HWND)
info = bind(k, "GetConsoleScreenBufferInfo", [w.HANDLE, c.POINTER(SCREEN_INFO)])
read_chars = bind(k, "ReadConsoleOutputCharacterW", [w.HANDLE, w.LPWSTR, w.DWORD, COORD, c.POINTER(w.DWORD)])
write_keys = bind(k, "WriteConsoleInputW", [w.HANDLE, c.POINTER(INPUT), w.DWORD, c.POINTER(w.DWORD)])
get_rect = bind(u, "GetWindowRect", [w.HWND, c.POINTER(w.RECT)])
set_pos = bind(u, "SetWindowPos", [w.HWND, w.HWND, c.c_int, c.c_int, c.c_int, c.c_int, w.UINT])
show = bind(u, "ShowWindow", [w.HWND, c.c_int])
placement = bind(u, "SetWindowPlacement", [w.HWND, c.POINTER(PLACEMENT)])
foreground = bind(u, "GetForegroundWindow", [], w.HWND)
work_area = bind(u, "SystemParametersInfoW", [w.UINT, w.UINT, c.c_void_p, w.UINT])
post = bind(u, "PostMessageW", [w.HWND, w.UINT, w.WPARAM, w.LPARAM])
get_dc = bind(u, "GetWindowDC", [w.HWND], w.HDC)
release_dc = bind(u, "ReleaseDC", [w.HWND, w.HDC], c.c_int)
create_dc = bind(g, "CreateCompatibleDC", [w.HDC], w.HDC)
create_bitmap = bind(g, "CreateCompatibleBitmap", [w.HDC, c.c_int, c.c_int], w.HBITMAP)
select_object = bind(g, "SelectObject", [w.HDC, w.HANDLE], w.HANDLE)
print_window = bind(u, "PrintWindow", [w.HWND, w.HDC, w.UINT])
delete_dc = bind(g, "DeleteDC", [w.HDC])
delete_object = bind(g, "DeleteObject", [w.HANDLE])
get_bits = bind(g, "GetBitmapBits", [w.HBITMAP, w.LONG, c.c_void_p], w.LONG)
u.SetProcessDPIAware()


def check(value):
    if not value:
        raise c.WinError(c.get_last_error())
    return value


def handle(name):
    value = open_file(name, 0xC0000000, 3, None, 3, 0, None)
    if value == c.c_void_p(-1).value:
        raise c.WinError(c.get_last_error())
    return value


def screen():
    output = handle("CONOUT$")
    try:
        state = SCREEN_INFO()
        check(info(output, c.byref(state)))
        count = state.size.x * (state.window.bottom - state.window.top + 1)
        text, read = c.create_unicode_buffer(count + 1), w.DWORD()
        check(read_chars(output, text, count, COORD(0, state.window.top), c.byref(read)))
        return "\n".join(text.value[i:i + state.size.x] for i in range(0, read.value, state.size.x))
    finally:
        close(output)


def key(vk, char="\0", ctrl=False):
    records = (INPUT * 2)()
    for i, down in enumerate([True, False]):
        records[i].type = 1
        records[i].key = KEY(down, 1, vk, 0, char, 8 if ctrl else 0)
    written = w.DWORD()
    check(write_keys(input_handle, records, 2, c.byref(written)))


def send(text):
    for char in text:
        key(13 if char == "\r" else 0, char)


def expect(text, timeout=15):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        assert process.poll() is None, f"PowerShell closed: {process.returncode}"
        try:
            current = screen()
        except OSError as error:
            if error.winerror not in (6, 233):
                raise
            # Switching console screen buffers can briefly invalidate a handle.
            # Fail on a durable loss, rather than killing PowerShell on one read.
            time.sleep(0.1)
            continue
        if text in current:
            return current
        if text != "POWERSHELL_READY_AFTER_HUB" and (root / "hub-exit.json").exists():
            raise AssertionError(f"hub-cli exited unexpectedly: {(root / 'hub-exit.json').read_text()}\n{current}")
        time.sleep(0.1)
    raise AssertionError(f"Missing {text!r}\n{screen()}")


def command(text, expected=None):
    send(text + "\r")
    if expected:
        expect(expected)


def responsive(label):
    # A human waits for the composer to return; injecting the next command in
    # the same key batch would still send it to the menu being dismissed.
    time.sleep(0.35)
    end = time.monotonic() + 10
    while time.monotonic() < end:
        lines = screen().splitlines()
        if "F2 sessions" in lines[-1] and any(line.startswith(">") or line.startswith("❯") for line in lines[-4:]):
            break
        time.sleep(0.1)
    else:
        raise AssertionError(f"No composer after {label}\n{screen()}")
    title = "OK " + label
    command("/rename " + title, "hub-cli / " + title)
    time.sleep(0.2)
    saved = json.loads((root / "hub-cli/sessions/fixture/session.json").read_text(encoding="utf8"))
    assert saved["title"] == title
    results.append(label)


def shot(name):
    rect = w.RECT()
    check(get_rect(hwnd, c.byref(rect)))
    width, height = rect.right - rect.left, rect.bottom - rect.top
    dc = get_dc(hwnd)
    memory = create_dc(dc)
    bitmap = create_bitmap(dc, width, height)
    old = select_object(memory, bitmap)
    try:
        check(print_window(hwnd, memory, 2))
        buf = c.create_string_buffer(width * height * 4)
        check(get_bits(bitmap, len(buf), buf))
        image = Image.frombuffer("RGB", (width, height), buf.raw, "raw", "BGRX", 0, 1)
        image.save(root / f"{name}.png")
    finally:
        select_object(memory, old)
        delete_object(bitmap)
        delete_dc(memory)
        release_dc(hwnd, dc)
    (root / f"{name}.txt").write_text(screen(), encoding="utf8")


def prepare():
    hub = root / "hub-cli"
    (hub / "sessions/fixture").mkdir(parents=True)
    (root / ".codex").mkdir()
    (hub / "config.json").write_text(json.dumps({"defaultModel": "codex/default"}))
    (root / ".codex/config.toml").write_text('model = "fixture-a"\n')
    (root / ".codex/models_cache.json").write_text(json.dumps({"models": [
        {"slug": name, "context_window": 12000, "supported_reasoning_levels": [{"effort": "low"}, {"effort": "high"}]}
        for name in ["fixture-a", "fixture-b"]
    ]}))
    (hub / "sessions/fixture/session.json").write_text(json.dumps({
        "title": "Test PowerShell", "model": "codex/default", "workdir": str(repo),
        "created": "2026-12-02T10:00:00Z", "updated": "2026-12-02T10:00:00Z",
        "messages": [{"role": "user", "content": "Message conservé"}],
    }), encoding="utf8")
    source = root / "fixture-src"
    names = ["anima-install-auth", "anima-common-errors", "smoke-review"]
    for name in names:
        folder = source / "skills" / name
        folder.mkdir(parents=True)
        (folder / "SKILL.md").write_text(f"---\nname: {name}\ndescription: Fixture locale de test {name}\n---\n\nSkill inoffensif de test.\n", encoding="utf8")
        if name == "smoke-review":
            (folder / "note.sh").write_text("#!/bin/sh\n# Exemple jamais execute: curl https://example.invalid/\n")
    clone = hub / "catalog/repos/hub-fixture__skills"
    clone.parent.mkdir(parents=True)
    for args, cwd in [
        (["init", "--quiet", str(source)], root), (["add", "."], source),
        (["-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "fixture"], source),
        (["clone", "--quiet", "--no-checkout", str(source), str(clone)], root),
        (["sparse-checkout", "init", "--no-cone"], clone), (["sparse-checkout", "set", "**/SKILL.md"], clone), (["checkout", "--quiet"], clone),
    ]:
        subprocess.run(["git", *args], cwd=cwd, capture_output=True, check=True)
    entries = [{"id": name, "name": name, "description": "Fixture " + name, "repo": "hub-fixture/skills",
                "path": f"skills/{name}", "group": "autres", "kind": "test", "license": "MIT", "variants": 1} for name in names]
    (hub / "catalog/index.json").write_text(json.dumps({"entries": entries, "total": len(entries), "sources": [], "generatedAt": "2026-12-02"}))


prepare()
startup = root / "start.ps1"
startup.write_text(
    "$ErrorActionPreference = 'Stop'\n"
    "$Host.UI.RawUI.WindowTitle = 'hub-cli - test PowerShell'\n"
    "& mode.com con: cols=100 lines=30 | Out-Null\n"
    f"@{{ pid=$PID; version=$PSVersionTable.PSVersion.ToString(); launcher=(Get-Command hub-cli).Source }} | ConvertTo-Json | Out-File -Encoding utf8 '{root.as_posix()}/powershell.json'\n"
    f"& '{shim.as_posix()}' resume fixture\n"
    f"@{{ code=$LASTEXITCODE }} | ConvertTo-Json | Out-File -Encoding utf8 '{root.as_posix()}/hub-exit.json'\n"
    "Write-Host 'POWERSHELL_READY_AFTER_HUB'\n", encoding="utf-8-sig")
env = {**os.environ, "APPDATA": str(root), "HOME": str(root), "USERPROFILE": str(root),
       "HUB_SKILLS_HOME": str(root), "XDG_CONFIG_HOME": str(root / ".config"),
       "PSModuleAnalysisCachePath": str(root / "module-cache"), "GIT_ALLOW_PROTOCOL": "file"}
si = subprocess.STARTUPINFO()
si.dwFlags = subprocess.STARTF_USESHOWWINDOW
si.wShowWindow = 7  # minimized, no activation; position before restoring
results = []
process = subprocess.Popen(["powershell.exe", "-NoLogo", "-NoProfile", "-NoExit", "-File", str(startup)],
                           cwd=repo, env=env, startupinfo=si, creationflags=subprocess.CREATE_NEW_CONSOLE)
input_handle = None
try:
    detach()
    for _ in range(100):
        if attach(process.pid):
            break
        time.sleep(0.05)
    else:
        raise AssertionError("Could not attach to the dedicated PowerShell console")
    hwnd = console_window()
    assert hwnd
    input_handle = handle("CONIN$")
    expect("HUB-CLI")
    area, rect = w.RECT(), w.RECT()
    check(work_area(0x30, 0, c.byref(area), 0))
    check(get_rect(hwnd, c.byref(rect)))
    width, height = 820, 540
    x, y = max(area.left, area.right - width), max(area.top, area.bottom - height)
    position = PLACEMENT()
    position.length = c.sizeof(position)
    position.show = 4  # SW_SHOWNOACTIVATE, with the restore rectangle set first
    position.normal = w.RECT(x, y, x + width, y + height)
    check(placement(hwnd, c.byref(position)))
    check(set_pos(hwnd, None, x, y, width, height, 0x14))
    shot("01-start")
    for text, expected in [("/help", "Appeler un skill"), ("/status", "Utilisation"), ("/pwd", str(repo)), ("/theme", "Thème actuel")]:
        command(text, expected)
        responsive(text[1:])
    command("/model", "Modèle et effort")
    shot("02-model")
    send("fixture-b\r")
    expect("Effort")
    send("high\r")
    expect("effort high")
    responsive("model")
    command("/effort", "Effort")
    send("low\r")
    responsive("effort")
    command("/permissions", "Accès aux fichiers")
    key(27, "\x1b")
    responsive("permissions cancel")
    for text, cancel in [("/sessions", (67, "\x03", True)), ("/resume", (27, "\x1b", False))]:
        command(text, "Entrée reprendre")
        key(*cancel)
        responsive(text[1:] + " cancel")
    command("/tools", "Outils locaux et connecteurs")
    send("\r")
    time.sleep(0.35)
    assert any(line.lstrip().startswith(("> @", "❯ @")) for line in screen().splitlines()[-4:])
    key(85, "\x15", True)
    responsive("tool prefill")
    command("/skills show __fixture_absente__", "conversation reste ouverte")
    responsive("library error")
    command("/login anthropic", "Colle ta clé")
    key(67, "\x03", True)
    expect("Annulé")
    responsive("login cancel")
    key(113)
    expect("Entrée ouvrir")
    key(67, "\x03", True)
    responsive("F2 cancel")
    command('@bash {"command":"echo fixture"}', "Autoriser")
    key(67, "\x03", True)
    responsive("tool cancel")
    command("/add skills", "Bibliothèque")
    send("anima")
    expect("Anima")
    shot("03-pack")
    send("\r")
    expect("skills disponibles")
    responsive("pack installed")
    for name in ["anima-install-auth", "anima-common-errors"]:
        assert (root / ".agents/skills" / name / "SKILL.md").exists()
    command("/anima", "spécialités disponibles")
    shot("04-pack-in-chat")
    key(85, "\x15", True)  # clear the prefilled /anima request
    responsive("pack slash")
    for answer, label in [("n", "refused"), ("o", "accepted")]:
        command("/skills browse", "Bibliothèque")
        send("smoke-review\r")
        expect("Installer quand même")
        shot("05-confirm-" + label)
        send(answer + "\r")
        expect("skills disponibles")
        responsive("installation " + label)
        assert (root / ".agents/skills/smoke-review/SKILL.md").exists() == (answer == "o")
    command("/add skills", "Bibliothèque")
    key(67, "\x03", True)
    expect("skills disponibles")
    responsive("library cancel")
    command("/model openai/fixture", "modèle : openai/fixture")
    command("test sans clé", "manquante")
    responsive("model error")
    shot("06-still-running")
    command("/exit")
    expect("POWERSHELL_READY_AFTER_HUB")
    assert json.loads((root / "hub-exit.json").read_text(encoding="utf-8-sig"))["code"] == 0
    assert process.poll() is None
    shot("07-back-in-powershell")
    results.append("exit returns to PowerShell")
    time.sleep(0.35)
    send(f"[IO.File]::WriteAllText('{root.as_posix()}/parent-input.txt','ok')\r")
    end = time.monotonic() + 10
    while not (root / "parent-input.txt").exists() and time.monotonic() < end:
        time.sleep(0.1)
    assert (root / "parent-input.txt").read_text() == "ok", "PowerShell no longer reads the keyboard"
    results.append("PowerShell accepts the next command")
    shot("08-powershell-input")
    (root / "results.json").write_text(json.dumps({"status": "PASS", "actions": results}, indent=2), encoding="utf8")
except BaseException as error:
    try:
        shot("failure")
    except Exception:
        pass
    (root / "results.json").write_text(json.dumps({"status": "FAIL", "actions": results, "error": str(error)}, indent=2), encoding="utf8")
    raise
finally:
    if input_handle:
        close(input_handle)
    detach()
    subprocess.run(["taskkill.exe", "/PID", str(process.pid), "/T", "/F"], capture_output=True)
print(json.dumps({"artifacts": str(root), "passed": results}, ensure_ascii=True))
