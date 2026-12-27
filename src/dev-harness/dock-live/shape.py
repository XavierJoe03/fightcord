# Finds blocks shaped like the finished picture (rows of <pitch> bytes, the first <w*bpp> used, the rest untouched). Read-only.
import ctypes, ctypes.wintypes as W, sys, json, time
import numpy as np
k = ctypes.windll.kernel32; k.OpenProcess.restype = W.HANDLE
class MBI(ctypes.Structure): _fields_ = [('Base', ctypes.c_uint64), ('AB', ctypes.c_uint64), ('AP', W.DWORD), ('_', W.DWORD), ('Size', ctypes.c_uint64), ('State', W.DWORD), ('Prot', W.DWORD), ('Type', W.DWORD), ('__', W.DWORD)]
pid = int(sys.argv[1]); out = sys.argv[2]; w, hh, pitch, bpp = (int(x) for x in (sys.argv[3:7] or (384, 224, 2048, 2)))
h = k.OpenProcess(0x410 | 0x1000, False, pid)
def rd(a, n):
    b = ctypes.create_string_buffer(n); r = ctypes.c_size_t()
    return np.frombuffer(b.raw, np.uint8) if k.ReadProcessMemory(W.HANDLE(h), ctypes.c_void_p(a), b, ctypes.c_size_t(n), ctypes.byref(r)) and r.value == n else None
a = 0x10000; m = MBI(); hits = []
while a < 0xFFFF0000 and k.VirtualQueryEx(W.HANDLE(h), ctypes.c_void_p(a), ctypes.byref(m), ctypes.sizeof(m)):
    if m.State == 0x1000 and m.Prot in (4, 0x40, 0x404) and m.Size >= pitch * hh:
        b = rd(m.Base, m.Size)
        if b is not None:
            q = b[:len(b) // 16 * 16].reshape(-1, 16); nz = (q != 0).any(1).astype(np.int32)   # 16-byte cells that hold something
            cp, cw = pitch // 16, w * bpp // 16; rows = len(nz) // cp
            for ph in range(cp):
                z = nz[ph:ph + (len(nz) - ph) // cp * cp].reshape(-1, cp); used = z[:, :cw].sum(1); rest = z[:, cw:].sum(1)
                good = ((used > cw * .6) & (rest == 0)).astype(np.int32)
                if len(good) < hh: continue
                c = np.concatenate([[0], np.cumsum(good)]); s = c[hh:] - c[:-hh]; i = int(s.argmax())
                if s[i] > hh * .7: hits.append((int(s[i]), m.Base + (ph + i * cp) * 16, m.Base, m.Size))
    a = m.Base + m.Size
hits.sort(reverse=True); seen = []
for s, at, b, z in hits:
    if any(abs(at - o) < pitch * 40 for o in seen): continue
    seen.append(at); print(s, 'rows at', hex(at), 'in block', hex(b), 'size', hex(z), 'offset', hex(at - b))
    if len(seen) > 5: break
from PIL import Image
for n, at in enumerate(seen[:4]):
    p = rd(at, pitch * hh).reshape(hh, pitch)[:, :w * bpp].copy().view(np.uint16)
    Image.fromarray(np.dstack([(p >> 11 & 31) << 3, (p >> 5 & 63) << 2, (p & 31) << 3]).astype(np.uint8)).save(f'{out}/shape{n}.png')
