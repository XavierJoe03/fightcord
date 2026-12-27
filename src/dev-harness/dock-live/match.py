# Opens a live match from Fightcade's own feed in a separate emulator for the picture test, muted, and tidies up after.
#   python match.py <folder for its files> [minutes] [game]   (a game: that one offline instead of a live match)
#        stops early when <folder>/stop exists
# Only ever closes the emulator it started. The emulator's settings file is put back byte for byte.
import ctypes, ctypes.wintypes as W, json, os, shutil, subprocess, sys, time
FC = os.environ.get('FIGHTCADE') or sys.exit('set FIGHTCADE to your Fightcade folder first'); EMU = os.path.join(FC, 'emulator', 'fbneo'); INI = os.path.join(EMU, 'config', 'fcadefbneo.ini')
out = sys.argv[1]; mins = float(sys.argv[2]) if len(sys.argv) > 2 else 8; os.makedirs(out, exist_ok=True)
u = ctypes.windll.user32
def say(*a): print(time.strftime('%H:%M:%S'), *a, flush=True)
if 'fcadefbneo.exe' in subprocess.run(['tasklist'], capture_output=True, text=True, errors='replace').stdout: sys.exit('an emulator is already open, leaving it alone')
def windows(pid):
    r = []
    def cb(h, l):
        p = W.DWORD(); u.GetWindowThreadProcessId(h, ctypes.byref(p))
        if p.value == pid and u.IsWindowVisible(h): r.append(h)
        return True
    u.EnumWindows(ctypes.WINFUNCTYPE(W.BOOL, W.HWND, W.LPARAM)(cb), 0); return r
MUTE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'mute.cs')
def mute(pid, on):
    r = subprocess.run(['powershell', '-NoProfile', '-NonInteractive', '-Command', "Add-Type -Path '%s'; [FcMute]::Set(%d,$%s)" % (MUTE, pid, 'true' if on else 'false')], capture_output=True, text=True)
    return (r.stdout + r.stderr[-300:]).strip()
bak = os.path.join(out, 'fcadefbneo.ini.bak'); shutil.copy2(INI, bak)
CFG = os.path.join(EMU, 'config', 'games'); before = {f: open(os.path.join(CFG, f), 'rb').read() for f in os.listdir(CFG) if os.path.isfile(os.path.join(CFG, f))}
game = sys.argv[3] if len(sys.argv) > 3 else None
feed = json.load(open(os.path.join(FC, r'fc2-electron\resources\app\inject\fightcord\feed-history.json'), encoding='utf8'))['items']
rom = game or 'sfiii3nr1'; live = [] if game else [x for x in feed if x.get('kind') == 'match' and '/fbneo/' + rom + '/' in x.get('watch', '')]
if not game: x = live[-1]; q = x['watch'].rsplit('/', 1)[1]; say('match started', round(time.time() - x['at'] / 1000), 's ago')
p = subprocess.Popen([os.path.join(EMU, 'fcadefbneo.exe'), game or 'quark:stream,%s,%s' % (rom, q)], cwd=EMU)
json.dump({'pid': p.pid}, open(os.path.join(out, 'emu.json'), 'w')); say('emulator', p.pid)
muted = False; end = time.time() + mins * 60
try:
    while time.time() < end and p.poll() is None and not os.path.exists(os.path.join(out, 'stop')):
        if not muted:
            r = mute(p.pid, True); muted = r.startswith('ok'); 
            if muted: say('muted', r)
        time.sleep(1)
    say('closing', 'it ended by itself' if p.poll() is not None else '')
    if p.poll() is None:
        say('sound back', mute(p.pid, False))
        for h in windows(p.pid): u.PostMessageW(h, 0x0010, 0, 0)
        try: p.wait(10)
        except subprocess.TimeoutExpired: say('did not close, ending it'); p.kill(); p.wait(5)
finally:
    time.sleep(1); shutil.copy2(bak, INI); say('settings file same as before', open(bak, 'rb').read() == open(INI, 'rb').read())
    for f in os.listdir(CFG):
        q = os.path.join(CFG, f)
        if os.path.isfile(q) and before.get(f) != open(q, 'rb').read():
            if f in before: open(q, 'wb').write(before[f]); say('put back', f)
            else: say('new file from the emulator', f)
