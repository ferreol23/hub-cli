"""Windows ConPTY end-to-end check. No packages, accounts or model requests.

Run: python test/terminal-smoke.py
Artifacts are written to the approved OpenCode temporary directory.
"""
import ctypes as c
from ctypes import wintypes as w
import json
import os
from pathlib import Path
import shutil
import tempfile
import threading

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

ir, iw, or_, ow, console = [w.HANDLE() for _ in range(5)]
check(pipe(c.byref(ir), c.byref(iw), None, 0))
check(pipe(c.byref(or_), c.byref(ow), None, 0))
assert create(COORD(100, 30), ir, ow, 0, c.byref(console)) == 0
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
command = c.create_unicode_buffer(f'cmd.exe /d /c ""{shutil.which("node")}" "{repo / "bin/hub-cli.js"}""')
previous = os.environ.get("APPDATA")
previous_profile = os.environ.get("USERPROFILE")
os.environ["APPDATA"] = str(root)
os.environ["USERPROFILE"] = str(root)
(root / ".codex").mkdir()
(root / ".codex/config.toml").write_text('model = "fixture-a"\n')
(root / ".codex/models_cache.json").write_text(json.dumps({"models": [
    {"slug": name, "context_window": 12000, "supported_reasoning_levels": [{"effort": "low"}, {"effort": "high"}]}
    for name in ["fixture-a", "fixture-b"]
]}))
try:
    check(spawn(None, command, None, None, False, 0x00080000, None, str(repo), c.byref(si), c.byref(process)))
finally:
    if previous is None:
        del os.environ["APPDATA"]
    else:
        os.environ["APPDATA"] = previous
    if previous_profile is None:
        del os.environ["USERPROFILE"]
    else:
        os.environ["USERPROFILE"] = previous_profile
close(ir)
close(ow)
chunks = bytearray()
condition = threading.Condition()


def capture():
    buffer = c.create_string_buffer(16384)
    count = w.DWORD()
    while read(or_, buffer, len(buffer), c.byref(count), None) and count.value:
        with condition:
            chunks.extend(buffer.raw[:count.value])
            condition.notify_all()


threading.Thread(target=capture, daemon=True).start()


def send(text):
    data = text.encode("utf8")
    count = w.DWORD()
    check(write(iw, data, len(data), c.byref(count), None))


def expect(text, start=0):
    needle = text.encode("utf8")
    with condition:
        assert condition.wait_for(lambda: needle in chunks[start:], timeout=12), f"Missing terminal output: {text}"


try:
    expect("HUB-CLI")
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
    send("/sessions\r")
    expect("nouvelle", mark)
    send("\r")
    expect("hub-cli / Conversation conservée", mark)
    mark = len(chunks)
    send("/rename Reprise validée\r")
    expect("Reprise validée", mark)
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
    assert saved["title"] == "Reprise validée"
    assert saved["messages"][0]["content"] == "Mon ancien message"
    print("PASS: composer, model and effort selection, session resume, rename, resize, new and exit")
finally:
    if wait(process.process, 0) != 0:
        terminate(process.process, 1)
    close_console(console)
    delete_attrs(attrs)
    for handle in [iw, or_, process.thread, process.process]:
        close(handle)
    (artifacts / "hub-terminal-smoke.ansi").write_bytes(chunks)
    print(f"Capture: {artifacts / 'hub-terminal-smoke.ansi'}")
    shutil.rmtree(root)
