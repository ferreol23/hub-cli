"""Windows ConPTY end-to-end check. No packages, accounts or model requests.

Run: python test/terminal-smoke.py
Artifacts are written to the approved OpenCode temporary directory.
"""
import ctypes as c
from ctypes import wintypes as w
import base64
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import threading
import time

if os.name != "nt":
    raise SystemExit("This check requires Windows ConPTY.")

k = c.WinDLL("kernel32", use_last_error=True)


class COORD(c.Structure):
    _fields_ = [("X", c.c_short), ("Y", c.c_short)]


class STARTUPINFO(c.Structure):
    _fields_ = [
        ("cb", w.DWORD), ("reserved", w.LPWSTR), ("desktop", w.LPWSTR),
        ("title", w.LPWSTR), ("x", w.DWORD), ("y", w.DWORD),
        ("cx", w.DWORD), ("cy", w.DWORD), ("charsX", w.DWORD),
        ("charsY", w.DWORD), ("fill", w.DWORD), ("flags", w.DWORD),
        ("show", w.WORD), ("reservedSize", w.WORD), ("reserved2", c.c_void_p),
        ("stdin", w.HANDLE), ("stdout", w.HANDLE), ("stderr", w.HANDLE),
    ]


class STARTUPINFOEX(c.Structure):
    _fields_ = [("info", STARTUPINFO), ("attrs", c.c_void_p)]


class PROCESS(c.Structure):
    _fields_ = [("process", w.HANDLE), ("thread", w.HANDLE), ("pid", w.DWORD), ("tid", w.DWORD)]


def api(name, args, result=w.BOOL):
    fn = getattr(k, name)
    fn.argtypes, fn.restype = args, result
    return fn


pipe = api("CreatePipe", [c.POINTER(w.HANDLE), c.POINTER(w.HANDLE), c.c_void_p, w.DWORD])
create = api("CreatePseudoConsole", [COORD, w.HANDLE, w.HANDLE, w.DWORD, c.POINTER(w.HANDLE)], c.c_long)
resize = api("ResizePseudoConsole", [w.HANDLE, COORD], c.c_long)
init = api("InitializeProcThreadAttributeList", [c.c_void_p, w.DWORD, w.DWORD, c.POINTER(c.c_size_t)])
update = api("UpdateProcThreadAttribute", [c.c_void_p, w.DWORD, c.c_size_t, c.c_void_p, c.c_size_t, c.c_void_p, c.c_void_p])
spawn = api("CreateProcessW", [w.LPCWSTR, w.LPWSTR, c.c_void_p, c.c_void_p, w.BOOL, w.DWORD, c.c_void_p, w.LPCWSTR, c.c_void_p, c.POINTER(PROCESS)])
read = api("ReadFile", [w.HANDLE, c.c_void_p, w.DWORD, c.POINTER(w.DWORD), c.c_void_p])
write = api("WriteFile", [w.HANDLE, c.c_void_p, w.DWORD, c.POINTER(w.DWORD), c.c_void_p])
close = api("CloseHandle", [w.HANDLE])
wait = api("WaitForSingleObject", [w.HANDLE, w.DWORD], w.DWORD)
terminate = api("TerminateProcess", [w.HANDLE, w.UINT])
close_console = api("ClosePseudoConsole", [w.HANDLE], None)
delete_attrs = api("DeleteProcThreadAttributeList", [c.c_void_p], None)


def check(ok):
    if not ok:
        raise c.WinError(c.get_last_error())


artifacts = Path(os.environ["LOCALAPPDATA"]) / "Temp/opencode"
artifacts.mkdir(parents=True, exist_ok=True)
root = Path(tempfile.mkdtemp(prefix="hub-tty-", dir=artifacts))
repo = Path(__file__).resolve().parent.parent
fixture = root / "hub-cli/sessions/fixture"
fixture.mkdir(parents=True)
(root / "hub-cli/config.json").write_text(json.dumps({"defaultModel": "codex/default"}))
(fixture / "session.json").write_text(json.dumps({
    "title": "Conversation conservée", "model": "codex/default", "workdir": str(repo),
    "created": "2026-12-01T10:00:00Z", "updated": "2026-12-01T10:00:00Z",
    "messages": [{"role": "user", "content": "Mon ancien message"}],
}), encoding="utf8")

def make_skill_library():
    """Offline skills catalog: a local git repo cloned the way hub-cli clones GitHub sources, plus its index."""
    source = root / "fixture-src"
    note = {"scripts/note.sh": "#!/bin/sh\n# exemple jamais execute : curl https://example.invalid/\n"}
    skills = {
        "smoke-via-browse": ("Skill de test inoffensif, ne fait rien.", {}),
        "smoke-via-add": ("Skill de test inoffensif, ne fait rien.", {}),
        "smoke-refuse": ("Skill de test avec un script a relire avant installation.", note),
        "smoke-accept": ("Skill de test avec un script a relire avant installation.", note),
    }
    for name, (description, extra) in skills.items():
        folder = source / "skills" / name
        folder.mkdir(parents=True)
        (folder / "SKILL.md").write_text(f"---\nname: {name}\ndescription: {description}\n---\n\n# {name}\n\nNe fait rien.\n", encoding="utf8")
        for rel, text in extra.items():
            (folder / rel).parent.mkdir(parents=True, exist_ok=True)
            (folder / rel).write_text(text, encoding="utf8")
    identity = ["-c", "user.name=smoke", "-c", "user.email=smoke@example.invalid", "-c", "commit.gpgsign=false"]
    clone = root / "hub-cli/catalog/repos/hub-fixture__skills"
    clone.parent.mkdir(parents=True)
    for args, cwd in [(["init", "--quiet", str(source)], root), (["add", "."], source), (identity + ["commit", "--quiet", "-m", "fixture"], source),
                      (["clone", "--quiet", "--no-checkout", str(source), str(clone)], root), (["sparse-checkout", "init", "--no-cone"], clone),
                      (["sparse-checkout", "set", "**/SKILL.md"], clone), (["checkout", "--quiet"], clone)]:
        subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True, env={**os.environ, "HOME": str(root), "USERPROFILE": str(root)})
    entries = [{"id": name, "name": name, "description": description, "repo": "hub-fixture/skills", "path": f"skills/{name}",
                "license": "MIT", "kind": "test", "variants": 1, "group": "autres"} for name, (description, _) in sorted(skills.items())]
    (root / "hub-cli/catalog/index.json").write_text(json.dumps({"generatedAt": "2026-12-01T10:00:00Z", "total": len(entries), "rawTotal": len(entries),
                                                                "sources": [], "entries": entries}), encoding="utf8")
    return list(skills)


skill_names = make_skill_library()
real_home = Path(previous_home) if (previous_home := os.environ.get("USERPROFILE")) else None


def real_skill_dirs():
    """Names present in the real user's skill folders: the check must leave them as they were."""
    if not real_home:
        return {}
    return {str(d): sorted(p.name for p in d.iterdir()) if d.exists() else None
            for d in (real_home / ".agents/skills", real_home / ".claude/skills", real_home / ".codex/skills", real_home / ".cursor/skills")}


real_before = real_skill_dirs()
real_appdata = os.environ.get("APPDATA", "")

(root / ".codex").mkdir()
(root / ".codex/config.toml").write_text('model = "fixture-a"\n')
(root / ".codex/models_cache.json").write_text(json.dumps({"models": [
    {"slug": name, "context_window": 12000, "supported_reasoning_levels": [{"effort": "low"}, {"effort": "high"}]}
    for name in ["fixture-a", "fixture-b"]
]}))
stderr_log = root / "cli-stderr.log"
POWERSHELL = bool(os.environ.get("HUB_SMOKE_POWERSHELL"))
POWERSHELL_SHIM = Path(real_appdata) / "npm/hub-cli.ps1"
if POWERSHELL:
    assert POWERSHELL_SHIM.exists(), f"npm shim not found: {POWERSHELL_SHIM}"
    assert (POWERSHELL_SHIM.parent / "node_modules/hub-cli").resolve() == repo.resolve(), "the npm shim does not resolve to this repository"
    print(f"PowerShell mode: {POWERSHELL_SHIM} -> {repo}")
fake_env = {"APPDATA": str(root), "USERPROFILE": str(root), "HOME": str(root), "HUB_SKILLS_HOME": str(root),
            "XDG_CONFIG_HOME": str(root / ".config"), "GIT_ALLOW_PROTOCOL": "file",
            "PSModuleAnalysisCachePath": str(root / "powershell-module-cache")}
chunks = bytearray()
marks = []
trace = []
condition = threading.Condition()
ir = iw = or_ = ow = console = attrs = process = None


def capture(handle, sink, log):
    buffer = c.create_string_buffer(16384)
    count = w.DWORD()
    while read(handle, buffer, len(buffer), c.byref(count), None) and count.value:
        with condition:
            log.append((time.monotonic(), len(sink), buffer.raw[:count.value]))
            sink.extend(buffer.raw[:count.value])
            condition.notify_all()


def start_cli(width=100, height=30):
    """Starts a fresh hub-cli in its own pseudo console, with the fake HOME and APPDATA."""
    global ir, iw, or_, ow, console, attrs, process, chunks, marks, trace
    chunks, marks, trace = bytearray(), [], []
    ir, iw, or_, ow, console = [w.HANDLE() for _ in range(5)]
    check(pipe(c.byref(ir), c.byref(iw), None, 0))
    check(pipe(c.byref(or_), c.byref(ow), None, 0))
    assert create(COORD(width, height), ir, ow, 0, c.byref(console)) == 0
    size = c.c_size_t()
    init(None, 1, 0, c.byref(size))
    attrs = c.create_string_buffer(size.value)
    check(init(attrs, 1, 0, c.byref(size)))
    check(update(attrs, 0, 0x00020016, console, c.sizeof(w.HANDLE), None, None))
    si = STARTUPINFOEX()
    si.info.cb = c.sizeof(si)
    si.info.flags = 0x00000100
    si.attrs = c.cast(attrs, c.c_void_p)
    process = PROCESS()
    redirect = f' 2>"{stderr_log}"' if os.environ.get("HUB_SMOKE_STDERR") else ""
    command = c.create_unicode_buffer(f'cmd.exe /d /c ""{shutil.which("node")}" "{repo / "bin/hub-cli.js"}"{redirect}"')
    if POWERSHELL:
        command = c.create_unicode_buffer(f"powershell.exe -NoLogo -NoProfile -Command \"& '{POWERSHELL_SHIM.as_posix()}'\"")
    saved_env = {key: os.environ.get(key) for key in fake_env}
    os.environ.update(fake_env)
    try:
        check(spawn(None, command, None, None, False, 0x00080000, None, str(repo), c.byref(si), c.byref(process)))
    finally:
        for key, value in saved_env.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value
    close(ir)
    close(ow)
    threading.Thread(target=capture, args=(or_, chunks, marks), daemon=True).start()


def stop_cli(name):
    if wait(process.process, 0) != 0:
        terminate(process.process, 1)
    close_console(console)
    delete_attrs(attrs)
    for handle in [iw, or_, process.thread, process.process]:
        close(handle)
    (artifacts / f"hub-terminal-{name}.ansi").write_bytes(chunks)
    print(f"Capture: {artifacts / f'hub-terminal-{name}.ansi'}")


start_cli()
results = []


def show_failure():
    t0 = marks[0][0] if marks else time.monotonic()
    if stderr_log.exists():
        print("CLI stderr:", stderr_log.read_text(encoding="utf8", errors="replace")[-1500:])
    print(f"Last steps (seconds, output size when sent or awaited), failed at {time.monotonic() - t0:.2f}s:")
    recent = trace[-14:]
    for size, kind, text, at in recent:
        print(f"  {at - t0:8.2f} {size:>7} {kind} {text!r}")
    first = recent[0][0] if recent else 0
    print("Terminal events since then (seconds, offset, event):")
    for at, size, data in marks:
        if size < first:
            continue
        for token in (b"\x1b[?1049h", b"\x1b[?1049l", "Bibliothèque".encode(), "Rien installé".encode(), "skills disponibles".encode(), b"Colle ta cl"):
            if token in data:
                print(f"  {at - t0:8.2f} {size:>7} {token.decode('utf8', 'replace')!r}")




def send(text):
    trace.append((len(chunks), "send", text, time.monotonic()))
    data = text.encode("utf8")
    count = w.DWORD()
    check(write(iw, data, len(data), c.byref(count), None))


def alive():
    return wait(process.process, 0) == 258


def status():
    if alive():
        return "running"
    code = w.DWORD()
    k.GetExitCodeProcess(process.process, c.byref(code))
    return f"EXITED with code {code.value:#x}"


def expect(text, start=0):
    trace.append((len(chunks), "expect", text, time.monotonic()))
    needle = text.encode("utf8")
    with condition:
        assert condition.wait_for(lambda: needle in chunks[start:], timeout=12), f"Missing terminal output: {text} (CLI {status()})"


def saved_title():
    return json.loads((fixture / "session.json").read_text(encoding="utf8"))["title"]


def wait_title(title):
    for _ in range(60):
        if saved_title() == title:
            return
        time.sleep(0.2)
    raise AssertionError(f"Session title is {saved_title()!r}, expected {title!r}")


def powershell(command, **extra):
    return subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", command],
                          capture_output=True, timeout=15, check=True, **extra)


def read_clipboard():
    """The user's clipboard text ('' when empty), or None when it holds something that is not text."""
    text = powershell('[Console]::Out.Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes("$(Get-Clipboard -Format Text -Raw)")))').stdout
    text = base64.b64decode(text).decode("utf8")
    if not text and powershell("if (Get-Clipboard) { 'full' }").stdout.strip():
        return None
    return text


def write_clipboard(text):
    powershell("Set-Clipboard -Value $env:HUB_CLIP" if text else "Set-Clipboard -Value $null", env={**os.environ, "HUB_CLIP": text})


def library_busy():
    """True while a `hub-cli skills …` child process of the CLI is running (the stream cannot say: ConPTY repaints old lines)."""
    query = (f"$c = @(Get-CimInstance Win32_Process -Filter 'ParentProcessId={process.pid}' | Where-Object Name -eq 'node.exe').ProcessId;"
             "$n = 0; foreach ($p in $c) { $n += @(Get-CimInstance Win32_Process -Filter \"ParentProcessId=$p\" | "
             "Where-Object { $_.Name -eq 'node.exe' -and $_.CommandLine -match ' skills' }).Count }; $n")
    return int(powershell(query).stdout.strip() or 0) > 0

def wait_library(busy):
    for _ in range(40):
        if library_busy() == busy:
            return
    raise AssertionError(f"The library process {'did not start' if busy else 'is still running'} (CLI {status()})")

def plain(start):
    return re.sub(r"\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07", "", bytes(chunks[start:]).decode("utf8", "replace"))

def expect_plain(text, start):
    with condition:
        assert condition.wait_for(lambda: text in plain(start), timeout=20), f"Missing terminal text: {text} (CLI {status()})"

def open_library(command):
    mark = len(chunks)
    send(command + "\r")
    wait_library(True)
    time.sleep(1.2)
    return mark


def pick(query):
    send(query)
    time.sleep(0.8)
    send("\r")


try:
    expect("HUB-CLI")
    mark = len(chunks)
    send("/login anthropic\r")
    expect("Colle ta clé", mark)
    send("secret-fictif-de-test\x03")
    expect("Annulé", mark)
    assert b"secret-fictif-de-test" not in chunks
    mark = len(chunks)
    send("/login anthropic\r")
    expect("Colle ta clé", mark)
    send("\x1b[200~secret-colle\r\nde-test\x1b[201~\x03")
    expect("Annulé", mark)
    assert b"secret-colle" not in chunks and b"de-test" not in chunks
    mark = len(chunks)
    send("/rename Session de test\r")
    expect("Session de test", mark)
    mark = len(chunks)
    send("/model\r")
    expect("Modèle et effort", mark)
    send("fixture-b\r")
    expect("Effort · codex/fixture-b", mark)
    send("high\r")
    expect("effort high", mark)
    mark = len(chunks)
    send("/")
    expect("Choisir le fournisseur", mark)
    send("\x1b[B")
    send("\t")
    send(f'"{repo / "test"}"\r')
    expect("Dossier :", mark)
    mark = len(chunks)
    send("/cd ..\r")
    expect("Dossier :", mark)
    mark = len(chunks)
    expect("Conversation conservée")
    send("\x1bOQ")
    expect("Entrée ouvrir", mark)
    send("\x1b[B")
    send("\r")
    expect("hub-cli / Conversation conservée", mark)
    mark = len(chunks)
    send("/rename Reprise validée\r")
    expect("Reprise validée", mark)
    assert b"\x1b[?2004h" in chunks
    mark = len(chunks)
    send("\x1b[200~/rename Collé A\r\n/rename Collé B\r\n\x1b[201~")
    expect("[2 lignes]", mark)
    time.sleep(0.5)
    assert saved_title() == "Reprise validée", "a bracketed paste must not submit anything"
    send("\r")
    wait_title("Collé A /rename Collé B")
    mark = len(chunks)
    clipboard = read_clipboard()
    if clipboard is None:
        print("Clipboard holds something other than text: Ctrl+V check skipped")
    else:
        try:
            write_clipboard("/rename Collé C\r\n/rename Collé D")
            send("\x16")
            expect("[2 lignes]", mark)
            send("\x15")
        finally:
            write_clipboard(clipboard)
    mark = len(chunks)
    send("/rename Reprise validée\r")
    wait_title("Reprise validée")

    agents = root / ".agents/skills"
    claude_links = root / ".claude/skills"

    def back_in_chat(label):
        wait_library(False)
        assert alive(), f"{label}: the console closed instead of returning to the chat"
        time.sleep(0.5)
        title = f"Retour {label}"
        send(f"/rename {title}\r")
        wait_title(title)

    for command in ("/skills browse", "/add skills"):
        open_library(command)
        send("\x1b")
        back_in_chat(f"annulation {command}")
        assert not agents.exists() or not list(agents.iterdir()), "cancelling must install nothing"

    for command, name in (("/skills browse", "smoke-via-browse"), ("/add skills", "smoke-via-add")):
        installed = agents / name
        mark = open_library(command)
        pick(name.replace("smoke-", ""))
        expect_plain(f"{name} installé", mark)
        back_in_chat(f"installation {command}")
        assert (installed / "SKILL.md").exists() and (installed / ".hub-skill.json").exists(), "the skill was not installed in the fake HOME"
        assert "disable-model-invocation: true" in (installed / "SKILL.md").read_text(encoding="utf8")
        assert (claude_links / name / "SKILL.md").exists(), "the Claude link is missing"
        mark = len(chunks)
        send(f"/skills {name}\r")
        expect_plain(f"/{name}", mark)

    mark = open_library("/skills browse")
    pick("via-browse")
    expect_plain("est déjà installé", mark)
    for _ in range(3):
        send("\x1b")
        time.sleep(0.8)
    back_in_chat("déjà installé")

    mark = open_library("/skills browse")
    pick("refuse")
    expect_plain("Sécurité de smoke-refuse", mark)
    time.sleep(1.0)
    send("n\r")
    expect_plain("smoke-refuse : risque moyen non validé", mark)
    back_in_chat("confirmation refusée")
    assert not (agents / "smoke-refuse").exists(), "a refused confirmation must install nothing"

    mark = open_library("/add skills")
    pick("accept")
    expect_plain("Sécurité de smoke-accept", mark)
    time.sleep(1.0)
    send("o\r")
    expect_plain("smoke-accept installé", mark)
    back_in_chat("confirmation acceptée")
    assert (agents / "smoke-accept/scripts/note.sh").exists() and (claude_links / "smoke-accept/SKILL.md").exists()
    assert real_skill_dirs() == real_before, "a real skill folder was modified"
    print("PASS: library via /skills browse and /add skills: cancel, install, already installed, confirmation refused and accepted")

    assert resize(console, COORD(60, 18)) == 0
    mark = len(chunks)
    send("/status\r")
    expect("Utilisation", mark)
    mark = len(chunks)
    send("/fork Piste bis\r")
    expect("hub-cli / Piste bis", mark)
    mark = len(chunks)
    send("/find ancien\r")
    expect("1. Mon ancien message", mark)
    mark = len(chunks)
    send("/new Conversation suivante\r")
    expect("hub-cli / Conversation suivante", mark)
    send("/exit\r")
    assert wait(process.process, 10000) == 0, "CLI did not exit"
    saved = json.loads((fixture / "session.json").read_text(encoding="utf8"))
    assert saved["title"] == "Retour confirmation acceptée"
    assert saved["messages"][0]["content"] == "Mon ancien message"
    for file in (root / "hub-cli").rglob("*"):
        if file.is_file():
            assert b"secret-fictif-de-test" not in file.read_bytes()
    print("PASS: composer, model and effort selection, session resume, rename, resize, new and exit")
    results.append(("main flow", "PASS"))
except BaseException as error:
    results.append(("main flow", f"FAIL: {error!r}"))
    show_failure()
finally:
    stop_cli("smoke")


# ---------- one fresh CLI per action: each must leave the chat open and answering ----------

def session_files():
    return sorted((root / "hub-cli/sessions").glob("*/session.json"), key=lambda file: file.stat().st_mtime)


def titles():
    found = []
    for file in session_files():
        try:
            found.append(json.loads(file.read_text(encoding="utf8"))["title"])
        except (OSError, ValueError, KeyError):
            pass
    return found


def current_meta():
    """The session this CLI is writing: the most recently saved one (read with retries: Windows refuses a rename over an open file)."""
    for _ in range(20):
        try:
            return json.loads(session_files()[-1].read_text(encoding="utf8"))
        except (OSError, ValueError):
            time.sleep(0.2)
    raise AssertionError("the current session cannot be read")


def responsive(label):
    """The chat is still running and reads the keyboard: a rename typed now must show in its status line.

    The terminal output is the proof: polling session.json here would make the CLI's own atomic rename fail with EPERM."""
    time.sleep(0.8)
    assert alive(), f"{label}: the CLI closed ({status()})"
    title = f"Vivant {label}"
    mark = len(chunks)
    send(f"/rename {title}\r")
    try:
        expect_plain(f"hub-cli / {title}", mark)
    except AssertionError:
        raise AssertionError(f"{label}: the chat no longer answers ({status()})") from None

def type_command(text):
    mark = len(chunks)
    send(text + "\r")
    return mark


def scenario_login_ctrl_c():
    mark = type_command("/login anthropic")
    expect("Colle ta clé", mark)
    send("\x03")
    expect("Annulé", mark)
    responsive("login")


def scenario_help():
    mark = type_command("/help")
    expect("Appeler un skill", mark)
    responsive("help")


def scenario_pwd():
    mark = type_command("/pwd")
    expect_plain(str(repo), mark)
    responsive("pwd")


def scenario_status():
    mark = type_command("/status")
    expect("Utilisation", mark)
    responsive("status")


def scenario_skills_search_and_show():
    mark = type_command("/skills smoke-local")
    expect_plain("/smoke-local", mark)
    responsive("skills search")
    mark = type_command("/skills show smoke-local")
    expect_plain("Corps du skill de test", mark)
    wait_library(False)
    responsive("skills show")


def scenario_model_cancel():
    mark = type_command("/model")
    expect("Modèle et effort", mark)
    send("\x1b")
    responsive("model cancel")


def scenario_model_confirm_then_effort():
    mark = type_command("/model")
    expect("Modèle et effort", mark)
    send("fixture-b\r")
    expect("Effort · codex/fixture-b", mark)
    send("high\r")
    expect("effort high", mark)
    responsive("model confirm")
    assert current_meta()["model"] == "codex/fixture-b", "the chosen model was not saved"
    assert current_meta().get("effort") == "high", "the chosen effort was not saved"
    mark = type_command("/effort")
    expect("Effort · appliqué", mark)
    send("\x1b")
    responsive("effort cancel")
    mark = type_command("/effort")
    expect("Effort · appliqué", mark)
    send("low\r")
    responsive("effort confirm")
    assert current_meta().get("effort") == "low", "the chosen effort was not saved"


def scenario_permissions():
    mark = type_command("/permissions")
    expect("Accès aux fichiers", mark)
    send("\x1b")
    responsive("permissions cancel")
    mark = type_command("/permissions")
    expect("Accès aux fichiers", mark)
    send("Lecture\r")
    responsive("permissions confirm")
    assert current_meta().get("mode") == "plan", "the chosen access mode was not saved"


def scenario_theme():
    mark = type_command("/theme")
    expect("Thème actuel", mark)
    responsive("theme list")
    mark = type_command("/theme ocean")
    expect_plain("thème « ocean »", mark)
    responsive("theme set")
    assert json.loads((root / "hub-cli/config.json").read_text(encoding="utf8")).get("theme") == "ocean", "the theme was not saved in the fake APPDATA"


def scenario_sessions_cancel():
    for key, label in (("\x1b", "escape"), ("\x03", "ctrl-c")):
        mark = type_command("/sessions")
        expect("Entrée reprendre", mark)
        send(key)
        responsive(f"sessions {label}")


def scenario_f2_ctrl_c():
    for key, label in (("\x03", "ctrl-c"), ("\x1b", "escape"), ("\x1bOQ", "f2 again")):
        mark = len(chunks)
        send("\x1bOQ")
        expect("Entrée ouvrir", mark)
        send(key)
        responsive(f"f2 {label}")


def scenario_tool_confirmation(answer, label):
    def run():
        marker = root / f"ran-{label}.txt"
        command = f"Set-Content -Path '{marker.as_posix()}' -Value x"
        mark = type_command("@bash " + json.dumps({"command": command}))
        expect("Autoriser", mark)
        send(answer)
        responsive(f"tool {label}")
        assert not marker.exists(), "the command ran although the confirmation was cancelled or refused"
    return run


def scenario_message_without_key():
    mark = type_command("/model openai/fixture")
    expect_plain("modèle : openai/fixture", mark)
    mark = type_command("test sans clé")
    expect_plain("manquante", mark)
    responsive("message without key")
    assert not (root / "hub-cli/secrets.json").exists(), "no key must have been stored"
    mark = type_command("/model codex/fixture-b")
    expect_plain("modèle : codex/fixture-b", mark)
    responsive("model restored")
    assert current_meta()["model"] == "codex/fixture-b"


def scenario_library_ctrl_c():
    for command in ("/skills browse", "/add skills"):
        open_library(command)
        send("\x03")
        wait_library(False)
        responsive(f"library ctrl-c {command[1:3]}")


(root / ".agents/skills/smoke-local").mkdir(parents=True)
(root / ".agents/skills/smoke-local/SKILL.md").write_text("---\nname: smoke-local\ndescription: Skill local de test\n---\n\nCorps du skill de test.\n", encoding="utf8")
(root / ".agents/skills/smoke-local/.hub-skill.json").write_text(json.dumps({"id": "smoke-local", "source": "test", "mode": "slash", "risk": "none"}), encoding="utf8")

SCENARIOS = [
    ("/login annulé par Ctrl+C", scenario_login_ctrl_c),
    ("/help", scenario_help),
    ("/pwd", scenario_pwd),
    ("/status", scenario_status),
    ("/skills recherche et show", scenario_skills_search_and_show),
    ("/model annuler", scenario_model_cancel),
    ("/model confirmer puis /effort", scenario_model_confirm_then_effort),
    ("/permissions", scenario_permissions),
    ("/theme", scenario_theme),
    ("/sessions annuler", scenario_sessions_cancel),
    ("F2 puis Ctrl+C / Échap", scenario_f2_ctrl_c),
    ("@bash confirmation annulée (Ctrl+C)", scenario_tool_confirmation("\x03", "ctrl-c")),
    ("@bash confirmation annulée (Échap)", scenario_tool_confirmation("\x1b", "escape")),
    ("@bash confirmation refusée (n)", scenario_tool_confirmation("n\r", "refused")),
    ("message sans clé (openai/fixture) puis retour codex/fixture-b", scenario_message_without_key),
    ("bibliothèque annulée par Ctrl+C", scenario_library_ctrl_c),
]
for name, scenario in SCENARIOS:
    start_cli()
    try:
        expect("HUB-CLI")
        time.sleep(0.5)
        scenario()
        results.append((name, "PASS"))
    except BaseException as error:
        results.append((name, f"FAIL: {error!r}"))
        show_failure()
    finally:
        stop_cli(re.sub(r"\W+", "-", name).strip("-"))


def writable(function, path, _):
    os.chmod(path, 0o700)
    function(path)


assert real_skill_dirs() == real_before, "a real skill folder was modified"
shutil.rmtree(root, onexc=writable)
print("\nSummary")
for name, outcome in results:
    print(f"  {'PASS' if outcome == 'PASS' else 'FAIL'}  {name}" + ("" if outcome == "PASS" else f"  {outcome[6:]}"))
raise SystemExit(0 if all(outcome == "PASS" for _, outcome in results) else 1)
