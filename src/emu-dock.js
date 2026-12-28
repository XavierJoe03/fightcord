/**
 * Fightcord: the emulator's window inside a Fightcord page (4.5)
 *
 * watch-room.js leaves a gap in its page; this lays the emulator's own window exactly over that gap, without
 * its border, keeps it there while Fightcord moves, and puts it back afterwards.
 *
 *   const s = dock.open({ quark, mode: 'watch' | 'play', onState })
 *   s.hole({ x, y, w, h })   the gap, in the page's CSS pixels (null = keep the last one)
 *   s.show(true | false)     over the page, or behind it (loading, or a pop-up is open)
 *   s.focus()                give the game the keyboard
 *   s.release()              put the window back where it was and let go
 *   s.close()                the same, then close it (only ever a match you were watching)
 *   s.draw(emu-picture's receiver | null)   only when watching: the page draws the game itself, and the window goes out of
 *                            sight, off the screen. null = the window comes back over the gap
 *   s.see(true | false)      whether anyone can see the page: no pictures while it's minimized
 *   s.clip(true | false)     keep the last 30 seconds in memory (4.6, emu-clip.js; only while the page draws the game)
 *   s.save(file)             those seconds into a file -> Promise of how many ms it is. Also for 2 minutes after 'gone'
 *
 *   s.shut()                 watching: closes the emulator; 'gone' follows, and a clip can still be made
 * onState({ st }): 'docked' | 'away' (minimized or fullscreen, { why }) | 'gone' (the emulator closed) | 'failed'.
 * onState({ past: 0 }): the emulator closed a while ago, and what was kept for a clip is gone too.
 * onState({ pics: 1 }): the first picture was sent. { pics: 0, why }: the picture can't be read.
 * onState({ frame }): how many frames the game has run, about once a second (4.7: how far each member of a watch party is).
 * onState({ port }): draw({ pipe: 'ws-' + word }) waits there for the drawing thread (4.6.2, emu-picture.js listen()).
 * onState({ pad: [[names], [names]] }): the pictures' tags say what both players press, and these are their buttons.
 *
 * What it does to the emulator: moves, resizes and un-borders its window through Windows, and when you watch it reads
 * the finished picture out of its memory (read only, as fight-stats.js does). It never changes the game, its memory or
 * its files (except for one thing: the emulator saves its window's place when it closes, so if that happens in here,
 * the place it had before is written back).
 *
 * The two windows are never joined (no SetParent, no owner): Windows would tie their input together, and then a
 * hiccup in Fightcade could freeze the game. Instead the helper keeps them together: while it's in here the emulator
 * has no taskbar icon and no Alt+Tab entry, it never comes to the front without Fightcord, and it's out of sight
 * when Fightcord is. If Fightcade closes or crashes, the helper's input ends: it closes a match you were watching,
 * and gives your own match its window back.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { receiver, painter, padLabel, atlas } = require('./emu-picture.js');
const { RING_CS } = require('./emu-clip.js');

let fc = null;
const SUPPORTED = typeof process !== 'undefined' && process.platform === 'win32';

/* --------------------------------------------------------------- the helper */

const DOCK_CS = String.raw`using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.IO.Pipes;
using System.Management;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;

// Fightcord: keeps the emulator's window over a gap in Fightcord's page. Only moves the window (user32)
// and, for a match you watch, reads its finished picture (PROCESS_VM_READ only).
public static class FcEmuDock {
    [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }
    [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] struct PLACE { public int len, flags, show; public POINT min, max; public RECT normal; }
    [StructLayout(LayoutKind.Sequential)] struct MON { public int len; public RECT all, work; public int flags; }
    delegate bool EnumCb(IntPtr h, IntPtr l);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr p, EnumCb cb, IntPtr l);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumCb cb, IntPtr l);
    [DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr h, out int pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowExW(IntPtr p, IntPtr after, string cls, string name);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] static extern int GetWindowLongW(IntPtr h, int i);
    [DllImport("user32.dll")] static extern int SetWindowLongW(IntPtr h, int i, int v);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int hh, uint f);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr h, ref POINT p);
    [DllImport("user32.dll")] static extern bool GetWindowPlacement(IntPtr h, ref PLACE p);
    [DllImport("user32.dll")] static extern bool SetWindowPlacement(IntPtr h, ref PLACE p);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint c);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageTimeoutW(IntPtr h, uint m, IntPtr w, StringBuilder l, uint f, uint ms, out IntPtr r);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int c);
    [DllImport("user32.dll")] static extern bool PostMessageW(IntPtr h, uint m, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] static extern int SetWindowRgn(IntPtr h, IntPtr r, bool redraw);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr h, uint f);
    [DllImport("user32.dll")] static extern bool GetMonitorInfoW(IntPtr m, ref MON i);
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
    [DllImport("gdi32.dll")] static extern IntPtr CreateRectRgn(int a, int b, int c, int d);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int n);
    [ComImport, Guid("56FDF342-FD6D-11d0-958A-006097C9A090"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ITaskbarList { void HrInit(); void AddTab(IntPtr h); void DeleteTab(IntPtr h); void ActivateTab(IntPtr h); void SetActiveAlt(IntPtr h); }
    [ComImport, Guid("56FDF344-FD6D-11d0-958A-006097C9A090")] class TaskbarList { }

    [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
    [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint a, bool i, int pid);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
    [DllImport("kernel32.dll")] static extern bool ReadProcessMemory(IntPtr h, IntPtr at, byte[] b, IntPtr n, out IntPtr r);
    [DllImport("kernel32.dll")] static extern IntPtr CreateWaitableTimerExW(IntPtr a, IntPtr n, uint f, uint acc);
    [DllImport("kernel32.dll")] static extern bool SetWaitableTimer(IntPtr t, ref long due, int per, IntPtr c, IntPtr d, bool r);
    [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr t, uint ms);
    [DllImport("msvcrt.dll", CallingConvention = CallingConvention.Cdecl)] static extern int memcmp(byte[] a, byte[] b, IntPtr n);

    const int STYLE = -16, EX = -20, BORDER = 0x00CF0000, CAPTION = 0x00C00000, TOPMOST = 8, TOOL = 0x80;
    const uint NOSIZE = 1, NOMOVE = 2, NOZ = 4, NOACT = 0x10, FRAME = 0x20, ASYNC = 0x4000;
    const int BELOW = 0, ABOVE = 1, TOP = 2;

    static IntPtr host, page, emu; static Process proc; static bool watch; static string quark = "";
    static DateTime opened = DateTime.Now;
    static readonly object gate = new object();
    static double[] hole; static bool show, wantFocus; static string bye = "";     // what Fightcord asked for
    static bool docked, saved; static int style0, ex0, crop; static PLACE place0; static RECT rect0; static int layer = -1;
    static DateTime dockedAt; static bool broughtBack, desk;

    static void Say(string s) { try { Console.Out.WriteLine("{" + s + "}"); Console.Out.Flush(); } catch (Exception) { } }
    static string pic = "";
    static void Sayb(bool on) { string b = on ? "1" : "0"; if (b != pic) { pic = b; Say("\"busy\":" + b); } }
    static bool Same(RECT a, RECT b) { return a.L == b.L && a.T == b.T && a.R == b.R && a.B == b.B; }

    // ---- one icon: Fightcord's. In here the emulator has no taskbar button and no Alt+Tab entry of its own
    static ITaskbarList bar; static IntPtr noIcon;
    static void Icon(bool on) {
        if (!IsWindow(emu)) return;
        int ex = GetWindowLongW(emu, EX);
        if (on ? noIcon != emu && (ex & TOOL) == 0 : noIcon == emu && (ex & TOOL) != 0) return;
        SetWindowLongW(emu, EX, on ? ex & ~TOOL : ex | TOOL); noIcon = on ? IntPtr.Zero : emu;
        try {
            if (bar == null) { bar = (ITaskbarList)new TaskbarList(); bar.HrInit(); }
            if (on) bar.AddTab(emu); else bar.DeleteTab(emu);
        } catch (Exception) { bar = null; }                                 // (Explorer is restarting: Alt+Tab is right at least)
    }
    static bool Cloaked(IntPtr h) { int v; return DwmGetWindowAttribute(h, 14, out v, 4) == 0 && v != 0; }

    // ---- the picture, for a page that draws it itself
    static volatile bool wantShut;                                          // a replay that is over: the emulator can close
    static bool clip; static int ringPid;                                  // the last half minute, for a clip (emu-clip.js)
    static string[] ask = null; static volatile int job; static int started; static volatile bool see = true, tall;
    static bool Drawn { get { return ask != null; } }
    // a real pause: Windows 11 stretches Sleep(1) to ~15 ms in a program without a window, but not this timer (Windows 10 1803+)
    [ThreadStatic] static IntPtr timer; static bool noTimer;
    static void Nap(double ms) {
        if (timer == IntPtr.Zero && !noTimer) { timer = CreateWaitableTimerExW(IntPtr.Zero, IntPtr.Zero, 2, 0x1F0003); noTimer = timer == IntPtr.Zero; }
        long due = -(long)(ms * 10000);
        if (noTimer || !SetWaitableTimer(timer, ref due, 0, IntPtr.Zero, IntPtr.Zero, false)) Thread.Sleep(1); else WaitForSingleObject(timer, 100);
    }
    static bool Rd(IntPtr p, long at, byte[] b) { IntPtr n; return ReadProcessMemory(p, (IntPtr)at, b, (IntPtr)b.Length, out n) && (long)n == b.Length; }
    static uint U(byte[] b, int i) { return BitConverter.ToUInt32(b, i); }
    static void No(int me, string why) { if (me == job) Say("\"pics\":0,\"why\":\"" + why + "\""); }
    // Straight to the page's drawing thread (4.6.2): it asks for the pictures at 127.0.0.1, with the word only it knows, and gets
    // them as WebSocket messages. (Through the page itself they wait whenever the page is busy)
    class Direct : Stream {
        readonly TcpClient c; readonly NetworkStream s; readonly byte[] head = new byte[10];
        public Direct(TcpClient t) { c = t; s = t.GetStream(); }
        public override void Write(byte[] b, int at, int n) {
            head[0] = 0x82; int h = 2;
            if (n < 126) head[1] = (byte)n; else if (n < 65536) { head[1] = 126; head[2] = (byte)(n >> 8); head[3] = (byte)n; h = 4; }
            else { head[1] = 127; for (int i = 0; i < 8; i++) head[2 + i] = i < 4 ? (byte)0 : (byte)(n >> (56 - 8 * i)); h = 10; }
            s.Write(head, 0, h); s.Write(b, at, n);
        }
        protected override void Dispose(bool d) { if (d) c.Close(); base.Dispose(d); }
        public override bool CanRead { get { return false; } } public override bool CanSeek { get { return false; } } public override bool CanWrite { get { return true; } }
        public override long Length { get { throw new NotSupportedException(); } } public override long Position { get { return 0; } set { } }
        public override void Flush() { } public override int Read(byte[] b, int o, int n) { return 0; } public override long Seek(long o, SeekOrigin w) { return 0; } public override void SetLength(long v) { }
    }
    static Stream Wait(string word, int me) {
        var l = new TcpListener(IPAddress.Loopback, 0); l.Start(2);
        try {
            Say("\"port\":" + ((IPEndPoint)l.LocalEndpoint).Port);
            var t = Stopwatch.StartNew();
            while (me == job && t.ElapsedMilliseconds < 5000) {
                if (!l.Pending()) { Thread.Sleep(5); continue; }
                var c = l.AcceptTcpClient(); bool ok = false;
                try {
                    c.NoDelay = true; c.ReceiveTimeout = 2000; c.SendBufferSize = 1 << 19; var s = c.GetStream(); var q = new StringBuilder(); int b;
                    while (q.Length < 8192 && (b = s.ReadByte()) >= 0) { q.Append((char)b); if (b == 10 && q.Length > 3 && q[q.Length - 3] == '\n') break; }
                    string a = q.ToString(), key = "";
                    foreach (string line in a.Split('\n')) if (line.StartsWith("Sec-WebSocket-Key:", StringComparison.OrdinalIgnoreCase)) key = line.Substring(18).Trim();
                    if (key == "" || !a.StartsWith("GET /" + word + " ", StringComparison.Ordinal)) continue;
                    byte[] h; using (var sha = SHA1.Create()) h = sha.ComputeHash(Encoding.ASCII.GetBytes(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"));
                    var r = Encoding.ASCII.GetBytes("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + Convert.ToBase64String(h) + "\r\n\r\n");
                    s.Write(r, 0, r.Length); ok = true; return new Direct(c);
                } catch (IOException) { } finally { if (!ok) c.Close(); }
            }
            return null;
        } finally { l.Stop(); }
    }

    // ---- what both players press (4.6.2): FBNeo keeps a list of the game's inputs, each with the place of its value. Which is
    // which stands in the exe's own table for that game: the one with the same places in the same order. Only read, like the rest
    static volatile long[] keys;                                            // 28 places: up, down, left, right and up to 10 buttons, twice
    static void Keys(int me, int pid, long mb, long list, long from, long to) {
        var p = OpenProcess(0x1010, false, pid); if (p == IntPtr.Zero) return;
        try {
            // (the list is made when the game starts: a moment after the first picture at the latest)
            for (int go = 0; go < 20 && me == job; go++, Thread.Sleep(500)) {
                var four = new byte[4]; if (!Rd(p, mb + list, four)) return; long at = U(four, 0); if (at == 0) continue;
                var vals = new List<uint>(); var kind = new List<int>(); var e = new byte[8];
                while (vals.Count < 96 && Rd(p, at + vals.Count * 68, e) && U(e, 4) > 0xFFFF) { vals.Add(U(e, 4)); kind.Add(e[1]); }
                if (vals.Count < 6) continue;
                var img = new byte[to - from]; if (!Rd(p, mb + from, img)) return;
                var names = new string[vals.Count];
                for (int j = 0; j < vals.Count;) {
                    int best = 0, where = 0; uint v = vals[j];
                    for (int i = 0; i + 16 <= img.Length; i += 4) {
                        if (U(img, i + 8) != v) continue; int n = 1;
                        while (j + n < vals.Count && i + n * 16 + 16 <= img.Length && U(img, i + n * 16 + 8) == vals[j + n]) n++;
                        if (n > best) { best = n; where = i; }
                    }
                    for (int k = 0; k < best; k++) { var t = new byte[40]; if (Rd(p, U(img, where + k * 16), t)) { int z = Array.IndexOf(t, (byte)0); if (z > 0) names[j + k] = Encoding.ASCII.GetString(t, 0, z); } }
                    j += Math.Max(1, best);
                }
                var a = new long[28]; var told = new StringBuilder[] { new StringBuilder(), new StringBuilder() }; var used = new int[2]; int dirs = 0;
                for (int j = 0; j < vals.Count; j++) {
                    string n = names[j]; if (n == null || n.Length < 5 || kind[j] != 1 || (n[0] != 'P' && n[0] != 'p') || (n[1] != '1' && n[1] != '2') || n[2] != ' ') continue;
                    int w = n[1] - '1'; string b = n.Substring(3), low = b.ToLowerInvariant(); if (low == "coin" || low == "start" || low == "select" || low.StartsWith("right stick")) continue;
                    int d = Array.IndexOf(new[] { "up", "down", "left", "right" }, low.StartsWith("left stick ") ? low.Substring(11) : low);
                    if (d >= 0) { if (a[w * 14 + d] == 0) { a[w * 14 + d] = vals[j]; dirs++; } continue; }
                    if (used[w] == 10) continue;
                    a[w * 14 + 4 + used[w]++] = vals[j]; told[w].Append(told[w].Length > 0 ? "," : "").Append("\"" + Json(b) + "\"");
                }
                if (dirs < 2 || me != job) return;
                keys = a; Say("\"pad\":[[" + told[0] + "],[" + told[1] + "]]"); return;
            }
        } catch (Exception) { } finally { CloseHandle(p); }
    }
    static uint Held(IntPtr p, long[] a, byte[] one) {
        uint v = 0; long lo = long.MaxValue, hi = 0; foreach (long x in a) if (x != 0) { lo = Math.Min(lo, x); hi = Math.Max(hi, x); }
        if (hi - lo < one.Length) { IntPtr n; if (!ReadProcessMemory(p, (IntPtr)lo, one, (IntPtr)(hi - lo + 1), out n)) return 0; for (int i = 0; i < 28; i++) if (a[i] != 0 && one[a[i] - lo] != 0) v |= 1u << i; return v; }
        var b = new byte[1]; for (int i = 0; i < 28; i++) if (a[i] != 0 && Rd(p, a[i], b) && b[0] != 0) v |= 1u << i; return v;
    }
    // a: the way to the page (a pipe, or ws- and the word), then what the exe must look like (its stamp and size) and where it keeps the picture's address and shape
    static void Pictures(int me, int pid, string[] a) {
        var p = IntPtr.Zero;
        try {
            uint stamp = uint.Parse(a[2]), image = uint.Parse(a[3]); long pic = long.Parse(a[4]), shape = long.Parse(a[5]);
            p = OpenProcess(0x1010, false, pid); if (p == IntPtr.Zero) { No(me, "open"); return; }
            long mb; using (var q = Process.GetProcessById(pid)) mb = (long)q.MainModule.BaseAddress;
            var four = new byte[4]; var head = new byte[96];
            if (!Rd(p, mb + 0x3C, four) || !Rd(p, mb + U(four, 0), head) || U(head, 8) != stamp || U(head, 80) != image) { No(me, "exe"); return; }
            keys = null; if (a.Length > 8) { long li = long.Parse(a[6]), fr = long.Parse(a[7]), to = long.Parse(a[8]); var kt = new Thread(delegate () { Keys(me, pid, mb, li, fr, to); }); kt.IsBackground = true; kt.Start(); }
            Stream way; if (a[1].StartsWith("ws-")) { way = Wait(a[1].Substring(3), me); if (way == null) { No(me, "ws"); return; } } else { var np = new NamedPipeClientStream(".", a[1], PipeDirection.Out); np.Connect(3000); way = np; }
            uint held = 0; var some = new byte[512]; var beat = Stopwatch.StartNew(); double shown = 0; long count = a.Length > 9 ? long.Parse(a[9]) : 0; double toldAt = -1000;
            using (var o = way) {
                // a page that's busy holds up only the sending: that takes the newest one when it can, and the clip still gets them all
                var gate = new object(); byte[] wait = null, spare = null; bool cut = false; var go = new AutoResetEvent(false);
                var send = new Thread(delegate () {
                    try { while (me == job) { go.WaitOne(200); byte[] b; lock (gate) { b = wait; wait = null; } if (b == null) continue; o.Write(b, 0, b.Length); lock (gate) spare = b; } } catch (Exception) { cut = true; }
                }); send.IsBackground = true; send.Start();
                byte[] x = null, y = null, last = null, pk = null; var sh = new byte[24]; int w = 0, h = 0, pitch = 0; bool pend = false, told = false; int blind = 0;
                while (me == job) {
                    if (cut) { No(me, "pipe"); return; }
                    if (count != 0 && beat.Elapsed.TotalMilliseconds - toldAt >= 1000) { toldAt = beat.Elapsed.TotalMilliseconds; if (Rd(p, mb + count, four)) Say("\"frame\":" + U(four, 0)); }
                    if (!see) { Thread.Sleep(40); continue; }
                    if (tall) { No(me, "tall"); return; }                   // (a game made for a standing screen: its picture lies on its side in here)
                    // an emulator that closes can't be read any more a moment before Windows calls it closed: no reason to give up
                    if (!Rd(p, mb + shape, sh) || !Rd(p, mb + pic, four)) { if (++blind > 60) { No(me, "read"); return; } Thread.Sleep(50); continue; }
                    blind = 0;
                    int nw = (int)U(sh, 0), nh = (int)U(sh, 4), np = (int)U(sh, 12); long at = U(four, 0);
                    // no game yet, or a way of drawing we don't know: wait, Fightcord gives up after a while
                    if (at == 0 || nw < 64 || nw > 1024 || nh < 64 || nh > 1024 || U(sh, 20) != 2 || np < nw * 2 || np > 8192) { Nap(20); continue; }
                    if (nw != w || nh != h || np != pitch) {
                        w = nw; h = nh; pitch = np; x = new byte[pitch * h]; y = new byte[pitch * h]; last = new byte[pitch * h]; pend = false;
                        pk = new byte[16 + w * 2 * h]; BitConverter.GetBytes(0x31504346).CopyTo(pk, 0); BitConverter.GetBytes(w).CopyTo(pk, 4); BitConverter.GetBytes(h).CopyTo(pk, 8);
                    }
                    if (!Rd(p, at, x)) { Nap(5); continue; }
                    var n = (IntPtr)x.Length;
                    if (!pend && memcmp(x, last, n) == 0) { Nap(1); continue; }
                    // new. It counts once two looks in a row are the same: a half-drawn one is never sent
                    bool whole = pend && memcmp(x, y, n) == 0;
                    var s = y; y = x; x = s; pend = !whole;
                    if (!whole) { Nap(1); continue; }
                    s = last; last = y; y = s;
                    for (int i = 0; i < h; i++) Buffer.BlockCopy(last, i * pitch, pk, 16 + i * w * 2, w * 2);
                    // its tag: what the players hold (looked at twice: the emulator puts its own keyboard in there for an instant), and for how long
                    uint tag = 0; var ka = keys;
                    if (ka != null) { uint v = Held(p, ka, some); if (v != held) { uint v2 = Held(p, ka, some); held = v2; } double nowMs = beat.Elapsed.TotalMilliseconds; int gone = Math.Max(1, Math.Min(7, (int)Math.Round((nowMs - shown) * .0596))); shown = nowMs; tag = 0x80000000u | (uint)gone << 28 | held; }
                    BitConverter.GetBytes(tag).CopyTo(pk, 12);
                    if (ringPid != 0) try { FcRing.Add(pk, 16, w, h); } catch (Exception) { }
                    int size = pk.Length; lock (gate) { var had = wait; wait = pk; pk = had ?? spare; if (had == null) spare = null; } go.Set();
                    if (pk == null || pk.Length != size) pk = new byte[size]; Buffer.BlockCopy(BitConverter.GetBytes(0x31504346), 0, pk, 0, 4); BitConverter.GetBytes(w).CopyTo(pk, 4); BitConverter.GetBytes(h).CopyTo(pk, 8);
                    if (!told) { told = true; Say("\"pics\":1"); }
                    Nap(10);                                                // the next one is at least 16 ms away
                }
            }
        } catch (Exception e) { No(me, e.GetType().Name); }
        finally { if (p != IntPtr.Zero) CloseHandle(p); }
    }
    // out of sight: left of every screen, where nobody can see it and the game still draws
    static bool aside;
    static void Aside() {
        RECT r; GetWindowRect(emu, out r); int x = GetSystemMetrics(76) - (r.R - r.L) - 64;
        if (r.L != x) SetWindowPos(emu, IntPtr.Zero, x, r.T, 0, 0, NOSIZE | NOZ | NOACT | ASYNC); aside = true;
    }

    // ---- which emulator is it?
    [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr h, int what, IntPtr b, int n, out int got);
    // how a program was started. (Asking Windows directly takes no time; the usual way, below, took a fifth of a second)
    static string Args(int pid) {
        var p = OpenProcess(0x1000, false, pid); var b = Marshal.AllocHGlobal(70000);
        try {
            int n; if (p != IntPtr.Zero && NtQueryInformationProcess(p, 60, b, 70000, out n) == 0) return Marshal.PtrToStringUni(Marshal.ReadIntPtr(b, IntPtr.Size), (ushort)Marshal.ReadInt16(b) / 2);
        } catch (Exception) { } finally { Marshal.FreeHGlobal(b); if (p != IntPtr.Zero) CloseHandle(p); }
        try {
            using (var q = new ManagementObjectSearcher("SELECT CommandLine FROM Win32_Process WHERE ProcessId=" + pid))
                foreach (ManagementObject o in q.Get()) return Convert.ToString(o["CommandLine"]);
        } catch (Exception) { }
        return "";
    }
    static bool Ours(Process p) {
        string a = Args(p.Id).ToLowerInvariant();
        if (watch) return a.Contains("quark:stream") && quark != "" && a.Contains(quark);
        // your own match: just started. The last set's emulator can still be open, and that isn't it
        if (a != "" && !a.Contains("quark:direct") && !a.Contains("quark:served")) return false;
        try { return p.StartTime > opened.AddSeconds(-30); } catch (Exception) { return false; }
    }
    static readonly System.Collections.Generic.HashSet<int> notOurs = new System.Collections.Generic.HashSet<int>();
    static void Find() {
        foreach (var p in Process.GetProcessesByName("fcadefbneo")) {
            if (notOurs.Contains(p.Id) || p.MainWindowHandle == IntPtr.Zero || !IsWindowVisible(p.MainWindowHandle) || Dialog(p.MainWindowHandle)) continue;
            if (!Ours(p)) { notOurs.Add(p.Id); continue; }
            proc = p; emu = p.MainWindowHandle; return;
        }
    }

    // ---- where it goes
    // the page itself inside Fightcade's window (a menu bar or a frame would shift it)
    static void FindPage() {
        page = host; long best = 0;
        EnumChildWindows(host, delegate(IntPtr h, IntPtr l) {
            var s = new StringBuilder(80); GetClassNameW(h, s, 80); RECT r;
            if (s.ToString() == "Chrome_RenderWidgetHostHWND" && IsWindowVisible(h) && GetClientRect(h, out r) && (long)r.R * r.B > best) { best = (long)r.R * r.B; page = h; }
            return true;
        }, IntPtr.Zero);
    }
    static RECT Want(double[] q) {
        var o = new POINT(); ClientToScreen(page, ref o); var r = new RECT();
        r.L = o.X + (int)Math.Round(q[0]); r.T = o.Y + (int)Math.Round(q[1]) - crop;
        r.R = r.L + (int)Math.Round(q[2]); r.B = r.T + (int)Math.Round(q[3]) + crop; return r;
    }
    // the menu bar on top of the picture: a real one (above the client area) or a tool bar inside it
    static int MenuHeight() {
        RECT w, c; GetWindowRect(emu, out w); GetClientRect(emu, out c); var o = new POINT(); ClientToScreen(emu, ref o);
        int m = Math.Max(0, o.Y - w.T), bar = 0;
        EnumChildWindows(emu, delegate(IntPtr h, IntPtr l) {
            RECT r; if (IsWindowVisible(h) && GetWindowRect(h, out r) && Math.Abs(r.T - o.Y) <= 2 && r.B - r.T >= 10 && r.B - r.T <= 60 && r.R - r.L > c.R / 2) bar = Math.Max(bar, r.B - o.Y);
            return true;
        }, IntPtr.Zero);
        m += bar; return m > 80 ? 0 : m;
    }
    // (a game the page draws: none of it, wherever the emulator puts its window itself)
    static void Veil(IntPtr h) { SetWindowRgn(h, CreateRectRgn(0, 0, 0, 0), true); }
    static void Cut(bool on) {
        if (on && Drawn) { Veil(emu); return; }
        RECT r; GetWindowRect(emu, out r);
        SetWindowRgn(emu, on && crop > 0 ? CreateRectRgn(0, crop, r.R - r.L, r.B - r.T) : IntPtr.Zero, true);
    }
    // FBNeo only redraws for a new size when a resize ends (as when you let go of the window's edge), and compares
    // with the size it had when the resize began: Grab, change the size, Refit
    static void Grab() { PostMessageW(emu, 0x0231, IntPtr.Zero, IntPtr.Zero); Thread.Sleep(80); }
    static void Refit() { Thread.Sleep(200); PostMessageW(emu, 0x0232, IntPtr.Zero, IntPtr.Zero); Thread.Sleep(120); }
    static void Fit(double[] q) {
        var w = Want(q); if (Drawn) { int n = w.R - w.L; w.L = GetSystemMetrics(76) - n - 64; w.R = w.L + n; aside = true; }    // (the page draws it: straight out of sight)
        Grab(); SetWindowPos(emu, IntPtr.Zero, w.L, w.T, w.R - w.L, w.B - w.T, NOZ | NOACT | FRAME); Cut(true); Refit();
    }
    static bool Fullscreen(IntPtr h) {
        RECT r; if (!GetWindowRect(h, out r) || (GetWindowLongW(h, STYLE) & CAPTION) == CAPTION) return false;
        var m = new MON(); m.len = Marshal.SizeOf(typeof(MON)); if (!GetMonitorInfoW(MonitorFromWindow(h, 2), ref m)) return false;
        return r.L <= m.all.L && r.T <= m.all.T && r.R >= m.all.R && r.B >= m.all.B;
    }
    // a window that was just made gets its real size a moment later: that's the one to put back
    static void Settle() {
        RECT a, b; GetWindowRect(emu, out a); var t0 = DateTime.UtcNow; var same = t0;
        while ((DateTime.UtcNow - t0).TotalMilliseconds < 1500 && ((DateTime.UtcNow - same).TotalMilliseconds < 250 || a.R - a.L < 300 || a.B - a.T < 200)) {
            Thread.Sleep(20); if (!IsWindow(emu)) return; GetWindowRect(emu, out b); if (!Same(a, b)) { a = b; same = DateTime.UtcNow; }
            if (!show && IsAbove()) SetWindowPos(emu, host, 0, 0, 0, 0, NOMOVE | NOSIZE | NOACT);
        }
    }
    static void Dock(double[] q) {
        if (IsIconic(emu)) { ShowWindow(emu, 4); Thread.Sleep(400); }
        if (!saved || early) Settle();
        style0 = GetWindowLongW(emu, STYLE); ex0 = GetWindowLongW(emu, EX);
        if (!saved || early) {                                              // (back from fullscreen: keep the first place)
            GetWindowRect(emu, out rect0); place0 = new PLACE(); place0.len = Marshal.SizeOf(typeof(PLACE)); GetWindowPlacement(emu, ref place0); saved = true;
            POINT was;                                                      // (Early moved it out of sight: its own place is where it opened)
            lock (away) if (home.TryGetValue(emu, out was) && MonitorFromWindow(emu, 0) == IntPtr.Zero) { rect0.R += was.X - rect0.L; rect0.B += was.Y - rect0.T; rect0.L = was.X; rect0.T = was.Y; }
            RECT c; tall = GetClientRect(emu, out c) && c.B > c.R * 1.05;
            // an earlier helper that was stopped by force left it off the screen, without its border: give it a place in the middle
            if ((style0 & CAPTION) == 0 && MonitorFromWindow(emu, 0) == IntPtr.Zero) {
                RECT f; GetWindowRect(host, out f); int w = rect0.R - rect0.L, h = rect0.B - rect0.T;
                rect0.L = (f.L + f.R - w) / 2; rect0.T = (f.T + f.B - h) / 2; rect0.R = rect0.L + w; rect0.B = rect0.T + h;
                style0 |= BORDER; place0.show = 1; noIcon = emu;
            }
        }
        early = Starting();                                                 // its real window, in its own size, is still to come
        SetWindowLongW(emu, STYLE, style0 & ~BORDER);
        SetWindowPos(emu, IntPtr.Zero, 0, 0, 0, 0, NOMOVE | NOSIZE | NOZ | NOACT | FRAME);
        crop = MenuHeight(); docked = true; layer = -1; dockedAt = DateTime.UtcNow; Fit(q);
    }
    static void Undock() {
        if (!docked) return; docked = false; layer = -1; aside = false;
        if (!IsWindow(emu)) return;
        Icon(true);
        SetWindowRgn(emu, IntPtr.Zero, true); Grab();
        SetWindowLongW(emu, STYLE, style0);
        if ((ex0 & TOPMOST) == 0) SetWindowPos(emu, (IntPtr)(-2), 0, 0, 0, 0, NOMOVE | NOSIZE | NOACT);
        SetWindowPos(emu, IntPtr.Zero, rect0.L, rect0.T, rect0.R - rect0.L, rect0.B - rect0.T, NOZ | NOACT | FRAME);
        if (place0.show == 3) SetWindowPlacement(emu, ref place0);
        Refit();
    }

    // about to be closed: back to its own place, which it saves, but without showing itself there for a moment
    static void Unseen() {
        if (!docked) return; docked = false;
        if (!IsWindow(emu)) return;
        SetWindowRgn(emu, CreateRectRgn(0, 0, 0, 0), true); SetWindowLongW(emu, STYLE, style0);
        SetWindowPos(emu, IntPtr.Zero, rect0.L, rect0.T, rect0.R - rect0.L, rect0.B - rect0.T, NOZ | NOACT | FRAME);
    }

    // Still starting: no game in it yet (its title says so), the small window with the progress bar is up, or its window
    // changed a moment ago. FBNeo makes a new window, in its own size and place, once the game is read.
    static DateTime calm = DateTime.UtcNow; static bool early;
    // 4.5: a match Fightcord draws itself never shows its window, also not while the emulator starts (it opens in front of
    // everything, a few times: the loading window, a small one with a bar, then the game's, which also moves and hides itself).
    // While that goes on this looks 200 times a second, later 10 times; it puts whatever came up beside the screens and gives
    // the keyboard back to the program that had it.
    static readonly object away = new object(); static readonly Dictionary<IntPtr, POINT> home = new Dictionary<IntPtr, POINT>(); static readonly HashSet<IntPtr> veiled = new HashSet<IntPtr>(); static bool letGo;
    // (a message of the emulator's own, like a missing file, stays where you can read it)
    static bool Dialog(IntPtr h) { var s = new StringBuilder(40); GetClassNameW(h, s, 40); return s.ToString() == "#32770"; }
    static bool Message(IntPtr h) { return Dialog(h) && FindWindowExW(h, IntPtr.Zero, "msctls_progress32", null) == IntPtr.Zero; }
    // ...and Fightcord hears what it says: it can open behind Fightcord, and the emulator waits for an answer
    static IntPtr noted; static DateTime notedAt;
    static string Words(IntPtr h) { var s = new StringBuilder(400); IntPtr r; return SendMessageTimeoutW(h, 13, (IntPtr)400, s, 2, 150, out r) == IntPtr.Zero ? "" : s.ToString().Trim(); }
    static string Json(string s) { var b = new StringBuilder(); foreach (char c in s) { if (c == '"' || c == '\\' || c < ' ' || c > '~') b.Append("\\u" + ((int)c).ToString("x4")); else b.Append(c); } return b.ToString(); }
    static void Note(int pid) {
        if ((DateTime.UtcNow - notedAt).TotalMilliseconds < 200) return; notedAt = DateTime.UtcNow; IntPtr now = IntPtr.Zero;
        EnumWindows(delegate(IntPtr h, IntPtr l) { int of; GetWindowThreadProcessId(h, out of); if (Drawn && of == pid && IsWindowVisible(h) && Message(h)) { now = h; return false; } return true; }, IntPtr.Zero);
        if (now == noted) return; string t = "";
        if (now != IntPtr.Zero) {
            EnumChildWindows(now, delegate(IntPtr c, IntPtr l) { var s = new StringBuilder(40); GetClassNameW(c, s, 40); if (s.ToString() == "Static" && IsWindowVisible(c)) { string w = Words(c); if (w != "") t += (t == "" ? "" : "\n") + w; } return true; }, IntPtr.Zero);
            if (t == "") t = Words(now); if (t == "") t = "?";
        }
        noted = now; Say("\"note\":\"" + Json(t) + "\"");
    }
    // let go before it was docked: back to where it opened
    static void Home() {
        lock (away) foreach (var h in veiled) if (IsWindow(h)) SetWindowRgn(h, IntPtr.Zero, true);
        lock (away) foreach (var k in home) if (IsWindow(k.Key) && MonitorFromWindow(k.Key, 0) == IntPtr.Zero) SetWindowPos(k.Key, IntPtr.Zero, k.Value.X, k.Value.Y, 0, 0, NOSIZE | NOZ | NOACT);
    }
    static void Early() {
        var no = new HashSet<int>(); int pid = 0; var looked = DateTime.MinValue; var since = DateTime.UtcNow; var before = GetForegroundWindow();
        while (true) {
            if (!Drawn) Thread.Sleep(60); else if (docked && (DateTime.UtcNow - calm).TotalSeconds > 20) Thread.Sleep(100); else if (pid == 0) Thread.Sleep(15); else Nap(5);
            lock (away) {
                if (letGo) return;
                if (pid != 0 && (Drawn || noted != IntPtr.Zero)) Note(pid);
                if (!Drawn) continue;
                if (pid == 0) {
                    if ((DateTime.UtcNow - looked).TotalMilliseconds < ((DateTime.UtcNow - since).TotalSeconds < 30 ? 30 : 250)) continue; looked = DateTime.UtcNow;
                    foreach (var p in Process.GetProcessesByName("fcadefbneo")) {
                        if (pid != 0 || no.Contains(p.Id)) continue;
                        string a = Args(p.Id).ToLowerInvariant();
                        if (a.Contains("quark:stream") && quark != "" && a.Contains(quark)) pid = p.Id; else if (a != "") no.Add(p.Id);
                    }
                    if (pid == 0) { before = GetForegroundWindow(); continue; }
                }
                int left = GetSystemMetrics(76);
                EnumWindows(delegate(IntPtr h, IntPtr l) {
                    int of; GetWindowThreadProcessId(h, out of); RECT r;
                    if (of != pid || Message(h) || !IsWindowVisible(h) || IsIconic(h) || Fullscreen(h) || !GetWindowRect(h, out r) || r.R <= left || r.R - r.L < 2) return true;
                    if (!(docked && h == emu)) { var at = new POINT(); at.X = r.L; at.Y = r.T; home[h] = at; }      // (docked: Dock knows its place)
                    SetWindowPos(h, IntPtr.Zero, left - (r.R - r.L) - 64, r.T, 0, 0, NOSIZE | NOZ | NOACT | ASYNC);
                    if (veiled.Add(h)) Veil(h);                             // (it can be too busy to be moved: then it isn't seen either)
                    return true;
                }, IntPtr.Zero);
                var fg = GetForegroundWindow(); int who; GetWindowThreadProcessId(fg, out who);
                if (who != pid) { if (fg != IntPtr.Zero) before = fg; }
                else if (!Fullscreen(fg) && !Message(fg)) SetForegroundWindow(IsWindow(before) ? before : host);
            }
        }
    }
    static bool Starting() {
        var s = new StringBuilder(200); GetWindowTextW(emu, s, 200); string t = s.ToString();
        return t.IndexOf("[no game loaded]") >= 0 || t.StartsWith("Loading ");
    }
    static bool Busy() {
        int me = proc.Id; bool on = Starting();
        if (!on) EnumWindows(delegate(IntPtr h, IntPtr l) {
            int pid; GetWindowThreadProcessId(h, out pid);
            if (pid == me && IsWindowVisible(h) && FindWindowExW(h, IntPtr.Zero, "msctls_progress32", null) != IntPtr.Zero) on = true;
            return !on;
        }, IntPtr.Zero);
        if (on) calm = DateTime.UtcNow;
        return (DateTime.UtcNow - calm).TotalMilliseconds < 700;
    }

    // ---- in front, or behind the page
    static bool IsAbove() { int n = 0; for (var h = GetWindow(host, 3); h != IntPtr.Zero && n < 400; h = GetWindow(h, 3), n++) if (h == emu) return true; return false; }
    // another program's window lies over Fightcord (one that stays on top of everything, like the taskbar, doesn't count)
    static bool Real(IntPtr h) {
        if (h == emu || !IsWindowVisible(h) || IsIconic(h) || (GetWindowLongW(h, EX) & TOPMOST) != 0) return false;
        RECT r; int pid, mine; GetWindowThreadProcessId(h, out pid); GetWindowThreadProcessId(host, out mine);
        return pid != mine && pid != proc.Id && GetWindowRect(h, out r) && r.R - r.L > 1 && r.B - r.T > 1 && !Cloaked(h);
    }
    static bool Covered() { int n = 0; for (var h = GetWindow(host, 3); h != IntPtr.Zero && n < 400; h = GetWindow(h, 3), n++) if (Real(h)) return true; return false; }
    // over Fightcord, with no other program between them
    static bool Joined() { int n = 0; for (var h = GetWindow(host, 3); h != IntPtr.Zero && n < 400; h = GetWindow(h, 3), n++) { if (h == emu) return true; if (Real(h)) return false; } return false; }
    static void Layer(int want) {
        const uint F = NOMOVE | NOSIZE | NOACT;
        bool top = (GetWindowLongW(emu, EX) & TOPMOST) != 0;
        if (want == TOP) { if (layer != TOP || !top) SetWindowPos(emu, (IntPtr)(-1), 0, 0, 0, 0, F); }
        else if (want == BELOW) {
            if (top) SetWindowPos(emu, (IntPtr)(-2), 0, 0, 0, 0, F);
            if (IsAbove()) SetWindowPos(emu, host, 0, 0, 0, 0, F);
        }
        // another program is in front: the game stays just above Fightcord, under that program
        else if (top || !Joined()) {
            var over = GetWindow(host, 3); if (over == emu) over = GetWindow(emu, 3);
            if (over != IntPtr.Zero) SetWindowPos(emu, over, 0, 0, 0, 0, F);
            if ((GetWindowLongW(emu, EX) & TOPMOST) != 0) {                 // (there was nothing but always-on-top windows above it)
                SetWindowPos(emu, (IntPtr)(-2), 0, 0, 0, 0, F);
                if (!Joined()) { over = GetWindow(host, 3); if (over != emu && over != IntPtr.Zero) SetWindowPos(emu, over, 0, 0, 0, 0, F); }
            }
        }
        layer = want;
    }
    // the game was picked while Fightcord is behind another program: Fightcord comes up with it
    static void Together() {
        if (!Covered()) return;
        const uint F = NOMOVE | NOSIZE | NOACT;
        SetWindowPos(host, (IntPtr)(-1), 0, 0, 0, 0, F); SetWindowPos(host, (IntPtr)(-2), 0, 0, 0, 0, F);
        SetWindowPos(emu, (IntPtr)(-1), 0, 0, 0, 0, F);
    }

    // the match you were watching. It can still be on its way: wait for it a moment, or it opens with nobody there
    static void Shut() {
        for (int i = 0; i < 20 && proc == null; i++) { Find(); if (proc == null) Thread.Sleep(200); }
        try { if (proc != null) { proc.Refresh(); if (proc.MainWindowHandle != IntPtr.Zero) emu = proc.MainWindowHandle; } } catch (Exception) { }
        if (emu != IntPtr.Zero && IsWindow(emu)) PostMessageW(emu, 0x0010, IntPtr.Zero, IntPtr.Zero);
    }
    // the emulator closed, often right after the best part: two more minutes to make a clip of it
    static void Linger() { for (int i = 0; i < 2400; i++) { lock (gate) if (bye != "") return; Thread.Sleep(50); } }
    static void Loop() {
        try { SetThreadDpiAwarenessContext((IntPtr)(-4)); } catch (Exception) { }
        string told = "", front = ""; var shutAt = DateTime.MinValue; var picked = DateTime.MinValue; var slow = DateTime.MinValue; var fitted = DateTime.MinValue; double[] had = null;
        while (true) {
            double[] q; bool sh, foc, dr; string end; string[] want0;
            lock (gate) { q = hole; sh = show; foc = wantFocus; wantFocus = false; end = bye; dr = Drawn; want0 = ask; }
            if (end == "" && !IsWindow(host)) end = "close";
            if (end != "") {
                job++;
                lock (away) letGo = true;
                if (end == "close" && watch) { Unseen(); Shut(); }
                else {
                    Undock(); Home(); Icon(true);
                    // Pop out: you asked for that window, so it comes in front (over and back from always-on-top: Windows can refuse the keyboard, not that)
                    if (end == "popout" && IsWindow(emu)) {
                        const uint F = NOMOVE | NOSIZE | NOACT; SetWindowPos(emu, (IntPtr)(-1), 0, 0, 0, 0, F); if ((ex0 & TOPMOST) == 0) SetWindowPos(emu, (IntPtr)(-2), 0, 0, 0, 0, F);
                        SetForegroundWindow(emu);
                    }
                }
                Environment.Exit(0);
            }
            if (proc == null) { Find(); if (proc == null) { Thread.Sleep(250); continue; } Say("\"st\":\"found\""); }
            if (wantShut) { wantShut = false; lock (away) letGo = true; Unseen(); Shut(); shutAt = DateTime.UtcNow; }
            if (clip && dr) { if (ringPid != proc.Id) { ringPid = proc.Id; FcRing.Start(ringPid); } } else if (ringPid != 0) { ringPid = 0; FcRing.Stop(); }
            bool lost = !IsWindow(emu) || !IsWindowVisible(emu);               // its window is being made again: catch the new one at once
            if (lost) calm = DateTime.UtcNow;
            bool tick = lost || (DateTime.UtcNow - slow).TotalMilliseconds > 200;
            if (tick) {
                slow = DateTime.UtcNow; proc.Refresh();
                if (proc.HasExited) { job++; lock (away) letGo = true; Say("\"st\":\"gone\",\"docked\":" + (docked || told == "docked" ? "true" : "false") + (ringPid != 0 && FcRing.Hold() ? ",\"past\":1" : "")); if (ringPid != 0 && FcRing.Hold()) Linger(); Environment.Exit(0); }
                var m = proc.MainWindowHandle;                              // a new window: it went into or out of fullscreen
                if (m != IntPtr.Zero && m != emu && IsWindowVisible(m) && !Dialog(m)) { if (docked && IsWindow(emu)) { if (dr) Unseen(); else Undock(); } docked = false; emu = m; calm = DateTime.UtcNow; }
            }
            // it's closing, from its own place, which it saves: leave it there. (Ten seconds later it's still there: out of sight again)
            if ((DateTime.UtcNow - shutAt).TotalSeconds < 10) { Thread.Sleep(30); continue; }
            if (!IsWindow(emu) || !IsWindowVisible(emu) || q == null) { if (lost) Sayb(true); Thread.Sleep(15); continue; }
            string why = "";
            if ((!docked || tick) && Fullscreen(emu)) why = "full";
            else if (!IsWindowVisible(host)) why = "min";
            else if (tick ? (desk = Cloaked(host)) : desk) why = "desk";    // on another desktop: tool windows show on all of them
            else if (IsIconic(host)) {
                // Fightcade tucks itself away when a game starts: once, bring it back; after that it's your own doing
                if (!broughtBack && (!docked || (DateTime.UtcNow - dockedAt).TotalSeconds < 20)) { broughtBack = true; bool mine = GetForegroundWindow() == emu; ShowWindow(host, 9); if (mine || !watch) SetForegroundWindow(emu); Thread.Sleep(150); continue; }
                why = "min";
            }
            if (why != "") {
                if (docked) { if (why == "full") { docked = false; Icon(true); } else if (!watch && why == "min") Undock(); else if (told != why && !aside) SetWindowRgn(emu, CreateRectRgn(0, 0, 0, 0), true); }
                if (told != why) { told = why; if (why == "full") SetWindowRgn(emu, IntPtr.Zero, true); if (why != "desk") Say("\"st\":\"away\",\"why\":\"" + why + "\""); }
                Thread.Sleep(100); continue;
            }
            broughtBack = broughtBack || docked && (DateTime.UtcNow - dockedAt).TotalSeconds > 20;
            Icon(false);
            if (!docked) { if (!sh && !Fullscreen(emu)) Layer(BELOW); FindPage(); Dock(q); had = q; fitted = DateTime.UtcNow; }
            else if (dr) {
                if (told == "min" || told == "desk") Cut(true);
                if (started != job) { started = job; int me = job, pid = proc.Id; var rd = new Thread(delegate () { Pictures(me, pid, want0); }); rd.IsBackground = true; rd.Start(); }
                if (tick) { if (IsIconic(emu)) ShowWindow(emu, 4); Aside(); }
            }
            else {
                if (told == "min" || told == "desk") { Cut(true); layer = -1; }
                if (aside) { aside = false; layer = -1; Fit(q); had = q; fitted = DateTime.UtcNow; }
                if (tick) { if (!IsWindow(page)) FindPage(); if (IsIconic(emu)) ShowWindow(emu, 4); }
                RECT now; GetWindowRect(emu, out now); var w = Want(q);
                bool size = now.R - now.L != w.R - w.L || now.B - now.T != w.B - w.T;
                if (size) { if (q != had || (DateTime.UtcNow - fitted).TotalMilliseconds > 700) { if (q == had) { calm = DateTime.UtcNow; if ((GetWindowLongW(emu, STYLE) & BORDER) != 0) SetWindowLongW(emu, STYLE, GetWindowLongW(emu, STYLE) & ~BORDER); } had = q; crop = MenuHeight(); Fit(q); fitted = DateTime.UtcNow; } }
                else if (!Same(now, w)) SetWindowPos(emu, IntPtr.Zero, w.L, w.T, 0, 0, NOSIZE | NOZ | NOACT | ASYNC);
            }
            var fg = GetForegroundWindow();
            if (dr && tick && fg == emu && !Covered()) SetForegroundWindow(host);         // it took the keyboard when it opened: nothing to type into there
            int want = !sh || dr ? BELOW : fg == emu || fg == host ? TOP : ABOVE;
            if (want == TOP && fg == emu && (front != "emu" || (DateTime.UtcNow - picked).TotalMilliseconds < 600)) { if (front != "emu") picked = DateTime.UtcNow; Together(); }
            if (want != layer || tick) Layer(want);
            if (foc) SetForegroundWindow(emu);
            if (told != "docked") { told = "docked"; Say("\"st\":\"docked\",\"crop\":" + crop); }
            if (tick) Sayb(Busy());
            string f = fg == emu ? "emu" : fg == host ? "host" : "other";
            if (f != front) { front = f; Say("\"front\":\"" + f + "\""); }
            Thread.Sleep(8);
        }
    }

    public static void Run(long hostWin, string mode, string key) {
        host = (IntPtr)hostWin; page = host; watch = mode == "watch"; quark = key.ToLowerInvariant();
        var t = new Thread(delegate () { while (true) try { Loop(); } catch (Exception e) { Say("\"err\":\"" + e.GetType().Name + "\""); Thread.Sleep(500); } }); t.IsBackground = true; t.SetApartmentState(ApartmentState.STA); t.Start();
        if (watch) { Args(Process.GetCurrentProcess().Id); var y = new Thread(delegate () { while (!letGo) try { Early(); } catch (Exception e) { Say("\"err\":\"early " + e.GetType().Name + "\""); Thread.Sleep(500); } }); y.IsBackground = true; y.Start(); }
        Say("\"st\":\"on\"");
        string line;
        try {
            while ((line = Console.In.ReadLine()) != null) {
                var a = line.Trim().Split(' ');
                lock (gate) {
                    if (a[0] == "hole" && a.Length == 5) { var n = new double[4]; for (int i = 0; i < 4; i++) n[i] = double.Parse(a[i + 1], CultureInfo.InvariantCulture); hole = n; }
                    else if (a[0] == "quark" && a.Length == 2) { quark = a[1].ToLowerInvariant(); notOurs.Clear(); }
                    else if (a[0] == "show") show = a[1] == "1";
                    else if (a[0] == "focus") wantFocus = true;
                    else if (a[0] == "note" && IsWindow(noted)) { const uint F = NOMOVE | NOSIZE; SetWindowPos(noted, (IntPtr)(-1), 0, 0, 0, 0, F); SetWindowPos(noted, (IntPtr)(-2), 0, 0, 0, 0, F); SetForegroundWindow(noted); }
                    else if (a[0] == "draw" && a.Length >= 6 && watch) { ask = a; job++; }
                    else if (a[0] == "nodraw") { ask = null; job++; }
                    else if (a[0] == "shut") wantShut = watch;
                    else if (a[0] == "see") see = a[1] == "1";
                    else if (a[0] == "clip") clip = a[1] == "1" && watch;
                    else if (a[0] == "save" && a.Length == 2) { string f = Encoding.UTF8.GetString(Convert.FromBase64String(a[1])); var sv = new Thread(delegate () { long ms = 0; try { ms = FcRing.Save(f); } catch (Exception e) { Say("\"err\":\"clip " + e.GetType().Name + "\""); } Say("\"clip\":" + ms); }); sv.IsBackground = true; sv.Start(); }
                    else if (a[0] == "release" || a[0] == "popout" || a[0] == "close") bye = a[0];
                }
            }
        } catch (Exception) { }
        lock (gate) { if (bye == "") bye = "close"; }                       // Fightcord is gone (a crash too): your own match gets its window back
        Thread.Sleep(9000);
    }
}
` + RING_CS.replace(/^using [\w.]+;\r?\n/gm, '');

/* -------------------------------------------------------------------- pure */

// a match's number, as it stands in the emulator's start-up arguments
const quarkArg = (q) => { const m = /^\d{6,}-\d{1,8}/.exec(String(q || '')); return m ? m[0] : ''; };

// the page's CSS pixels -> the pixels Windows counts in
function holePx(r, ratio) {
    if (!r || !(r.w > 40) || !(r.h > 40)) return null;
    const f = +ratio > 0 ? +ratio : 1;
    const x = Math.round(r.x * f), y = Math.round(r.y * f);
    return [x, y, Math.round((r.x + r.w) * f) - x, Math.round((r.y + r.h) * f) - y];
}

// the biggest box of a shape inside another, centred
function fitBox(box, aspect) {
    const a = +aspect > 0 ? +aspect : 4 / 3;
    if (!box || !(box.w > 0) || !(box.h > 0)) return null;
    let w = box.w, h = w / a;
    if (h > box.h) { h = box.h; w = h * a; }
    w = Math.floor(w); h = Math.floor(h);
    return { x: Math.round(box.x + (box.w - w) / 2), y: Math.round(box.y + (box.h - h) / 2), w, h };
}

// the emulator's ini: its window's place and size -> { key: value }, and putting them back
const PLACE_KEYS = ['nWindowSize', 'nWindowPosX', 'nWindowPosY'];
function iniPlace(text) {
    const o = {};
    PLACE_KEYS.forEach(k => { const m = new RegExp('^[ \\t]*' + k + '[ \\t]+(-?\\d+)[ \\t\\r]*$', 'm').exec(String(text || '')); if (m) o[k] = m[1]; });
    return Object.keys(o).length ? o : null;
}
function iniWithPlace(text, place) {
    let t = String(text || '');
    const was = t;
    PLACE_KEYS.forEach(k => { if (place && place[k] != null) t = t.replace(new RegExp('^([ \\t]*' + k + '[ \\t]+)-?\\d+([ \\t\\r]*)$', 'm'), (m, a, b) => a + place[k] + b); });
    return t === was ? null : t;
}

// Where the emulator keeps its finished picture: Fightcade's FBNeo v0.2.97.44-55, the exe with this stamp and size. at = the
// address of the picture, shape = width, height, _, bytes per row, _, bytes per dot. With any other exe the window goes over
// the gap instead. (dev-harness/dock-live/shape.py finds them in a new one)
// frames = how many frames the game has run (what its own Lua framecount() reads)
// list = the address of its list of inputs, from / to = the part of the exe with every game's names for them
const PICTURE = { stamp: 0x668ba427, image: 0x714b000, at: 0x2D94014, shape: 0xE034E4, list: 0x1C55214, from: 0xB29000, to: 0x1C34400, frames: 0x2D21B2C };

/* ------------------------------------------------------------------ module */

let cur = null;                        // the session in use

function csFile() {
    const f = path.join(__dirname, 'emu-dock.cs');
    let have = null;
    try { have = fs.readFileSync(f, 'utf8'); } catch (e) { /* not written yet */ }
    if (have !== DOCK_CS) fs.writeFileSync(f, DOCK_CS, 'utf8');
    return f;
}
const iniFile = () => path.resolve(__dirname, '..', '..', '..', '..', '..', 'emulator', 'fbneo', 'config', 'fcadefbneo.ini');

function hostHandle() {
    try {
        const w = require('electron').remote.getCurrentWindow();
        const b = w.getNativeWindowHandle();
        return b && b.length >= 4 ? b.readUInt32LE(0) : 0;                   // window handles fit in 32 bits, on 64-bit too
    } catch (e) { return 0; }
}

function open(o) {
    if (!SUPPORTED || !fc) return null;
    if (cur) cur.release();
    const host = hostHandle();
    if (!host) return null;
    let cp, cs;
    try { cp = require('child_process'); cs = csFile(); } catch (e) { fc.log('could not write the dock helper', e && e.message); return null; }
    const mode = o.mode === 'watch' ? 'watch' : 'play';
    const cmd = "Add-Type -Path '" + cs.replace(/['\u2018-\u201b]/g, (c) => c + c) + "' -ReferencedAssemblies System,System.Core,System.Management; [FcEmuDock]::Run(" + host + ", '" + mode + "', '" + quarkArg(o.quark) + "')";
    let c;
    try { c = cp.spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }); } catch (e) { return null; }
    let buf = '', err = '', over = false, gone = false, place = null, last = '';
    // (the last one's place isn't written back yet: that's the real one, the file still has where it was in here)
    if (owed && Date.now() - owed.at < 60000) place = owed.place; else fs.readFile(iniFile(), 'latin1', (e, text) => { if (!e) place = iniPlace(text); });
    const say = (s) => { if (!over) try { o.onState(s); } catch (e) { fc.log.warn('dock', e && e.message); } };
    const send = (line) => { try { c.stdin.write(line + '\n'); } catch (e) { /* gone */ } };
    let saving = null;
    const saved = (ms) => { const f = saving; saving = null; if (f) { clearTimeout(f.t); f.ok(ms || 0); } };
    let up, left = false;                                                    // (left: the match you watched is closed with the room)
    const s = {
        mode,
        ready: new Promise(ok => { up = ok; }),                              // the helper runs: it can catch the emulator's window from the start
        quark(q) { if (quarkArg(q)) send('quark ' + quarkArg(q)); },
        hole(r) {
            const p = holePx(r, typeof window !== 'undefined' ? window.devicePixelRatio : 1);
            if (!p || p.join(' ') === last) return;
            last = p.join(' ');
            send('hole ' + last);
        },
        show(on) { if (s._show !== !!on) { s._show = !!on; send('show ' + (on ? 1 : 0)); } },
        focus() { send('focus'); },
        note() { send('note'); },                                            // the emulator's own message to the front
        draw(rx) {
            if (s._rx && s._rx !== rx) s._rx.close();
            s._rx = rx || null;
            if (rx) send('draw ' + [rx.pipe, PICTURE.stamp, PICTURE.image, PICTURE.at, PICTURE.shape, PICTURE.list, PICTURE.from, PICTURE.to, PICTURE.frames].join(' ')); else send('nodraw');
        },
        see(on) { if (s._see !== !!on) { s._see = !!on; send('see ' + (on ? 1 : 0)); } },
        clip(on) { send('clip ' + (on ? 1 : 0)); },
        shut() { if (mode === 'watch') send('shut'); },                      // close the emulator, and tell about it as always ('gone')
        save(file) {
            if (over || saving || c.exitCode != null) return Promise.resolve(0);
            return new Promise(ok => { saving = { ok, t: setTimeout(() => saved(0), 15000) }; send('save ' + Buffer.from(String(file), 'utf8').toString('base64')); });
        },
        release(front) { end(front ? 'popout' : 'release'); },
        close() { end(mode === 'watch' ? 'close' : 'release'); }
    };
    function end(how) {
        if (over) return;
        over = true; left = how === 'close';
        if (cur === s) cur = null;
        if (s._rx) { s._rx.close(); s._rx = null; }
        send(how);
        setTimeout(() => { try { c.stdin.end(); } catch (e) { /* gone */ } }, 200);
        setTimeout(() => { try { if (c.exitCode == null) c.kill(); } catch (e) { /* gone */ } }, 10000);
    }
    c.stdout.on('data', (d) => {
        buf += d;
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
            if (line[0] !== '{') continue;
            let m;
            try { m = JSON.parse(line); } catch (e) { continue; }
            if (m.err) { fc.log('dock helper:', m.err); continue; }
            if (m.st === 'on') { up(); continue; }
            if (m.clip != null) { saved(m.clip); continue; }
            if (m.st === 'gone') { gone = true; if (m.docked) putBack(place); }
            say(m);
        }
    });
    c.stderr.on('data', (d) => { err = (err + d).slice(-400); });
    c.on('error', () => { up(); say({ st: 'failed' }); });
    c.on('exit', (code) => { up(); saved(0); if (gone) say({ past: 0 }); if (left) putBack(place, 12); if (!over && !gone) { fc.log('dock helper exited', code, err.trim()); say({ st: 'failed' }); } if (s._rx) { s._rx.close(); s._rx = null; } if (cur === s) cur = null; });
    cur = s;
    return s;
}

// it closed while it was in here, and saved this place as its own: write the old one back (never while one is open)
let owed = null;
function putBack(place, tries) {
    if (!place) return;
    owed = { place, at: Date.now() };
    setTimeout(() => {
        fc.emu.running(true).then((busy) => {
            if (busy !== false) { if (tries > 1) putBack(place, tries - 1); return; }      // (it's still closing)
            const f = iniFile();
            fs.readFile(f, 'latin1', (e, text) => {
                owed = null;
                const next = e ? null : iniWithPlace(text, place);
                if (next != null) fs.writeFile(f, next, 'latin1', () => { /* it opens where it was in here, then */ });
            });
        });
    }, 1500);
}

function start(f) {
    fc = f;
    fc.own(() => { if (cur) cur.close(); });                         // (your own match only gets its window back)
    return api;
}

const api = {
    supported: SUPPORTED,
    open: (o) => open(o),
    active: () => !!cur,
    receiver: (onPicture, onEnd, take) => (SUPPORTED ? receiver(onPicture, onEnd, take) : null),
    painter, padLabel, atlas,
    fitBox,
    _cs: () => DOCK_CS
};

module.exports = { id: 'emu-dock', name: 'Emulator in a page', start, quarkArg, holePx, fitBox, iniPlace, iniWithPlace, PICTURE, _cs: () => DOCK_CS, _putBack: putBack };
