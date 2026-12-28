/**
 * Fightcord: the last half minute of a match you watch, as a video (4.6)
 *
 * Two pieces of C#, both started from here or from emu-dock.js, nothing to install:
 *   RING_CS   sits in emu-dock.js's helper. It already reads the game's finished pictures; this keeps the last 30 seconds of
 *             them in memory (packed: only what changed), with the emulator's own sound and no other program's.
 *             Nothing is written until you press Clip.
 *   MAKE_CS   a program of its own for one job: such a half minute -> an MP4 (H.264 + AAC), with the encoder Windows has.
 *
 *   make({ from: file, to: file, start, end }) -> Promise of { ms, w, h, sound }     (start, end: ms, left out = all of it)
 *
 * The file in between (.fcclip) lies in the temp folder for as long as the clip is open in Fightcord:
 *   "FCL1" w h frames | per picture: time (us) key words, packed | sound: time (us) bytes, 48 kHz stereo 16 bits
 */
'use strict';

const fs = require('fs');
const path = require('path');

const RING_CS = String.raw`using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

// a picture against the one before it. What's in there already (at the same spot, scrolled, or a row up) is only pointed at.
// A piece: count of new dots, the dots, length of what's copied, where from (two halves). Places count through both pictures.
public class FcPack {
    readonly int n; ushort[] prev, cur, o; readonly int[] tab = new int[65536]; int shift;
    public FcPack(int dots) { n = dots; prev = new ushort[n]; cur = new ushort[n]; o = new ushort[n * 2 + 64]; Reset(); }
    public void Reset() { for (int i = 0; i < tab.Length; i++) tab[i] = -1; shift = 0; have = false; }
    bool have;
    // src: the dots as bytes, from at on
    public ushort[] Pack(byte[] src, int at, bool key) {
        var t = prev; prev = cur; cur = t; Buffer.BlockCopy(src, at, cur, 0, n * 2);
        if (key || !have) { Reset(); have = true; } else { shift += n; if (shift > 1000000000) { for (int i = 0; i < tab.Length; i++) tab[i] = -1; shift = n; } }
        // positions in tab are counted from the first picture; the one before starts at low
        int low = shift - n, i0 = 0, p = 0, q = 0, off = n; bool pr = !(key || low < 0);
        while (p < n) {
            int len = 0, from = 0;
            // the same place as last time, or as far away as the last thing found
            for (int k = 0; k < 2 && len < 4; k++) {
                int d = k == 0 ? off : n; if (k == 1 && off == n) break;
                int s = p + n - d; if (s < (pr ? 0 : n)) continue;
                int m = Same(s, p); if (m > len) { len = m; from = s; }
            }
            if (len < 4 && p + 4 <= n) {
                uint hsh = ((uint)(cur[p] | cur[p + 1] << 16) * 2654435761u ^ (uint)(cur[p + 2] | cur[p + 3] << 16) * 2246822519u) >> 16;
                int c = tab[hsh]; tab[hsh] = shift + p;
                if (c >= 0) { int s = c - low; if (s >= (pr ? 0 : n) && s < p + n) { int m = Same(s, p); if (m > len) { len = m; from = s; } } }
            }
            if (len < 4) { p++; if (p - i0 == 65535) q = Put(q, ref i0, p, 0, 0); continue; }
            off = p + n - from;
            q = Put(q, ref i0, p, len, from); p += len; i0 = p;
        }
        if (i0 < n) q = Put(q, ref i0, n, 0, 0);
        var r = new ushort[q]; Buffer.BlockCopy(o, 0, r, 0, q * 2); return r;
    }
    int Same(int s, int p) {
        int m = 0, most = Math.Min(65535, n - p);
        if (s < n) { int a = Math.Min(most, n - s); while (m < a && prev[s + m] == cur[p + m]) m++; if (m < a) return m; }
        int b = s - n; while (m < most && cur[b + m] == cur[p + m]) m++;
        return m;
    }
    int Put(int q, ref int i0, int p, int len, int from) {
        int l = p - i0; if (q + l + 8 > o.Length) Array.Resize(ref o, o.Length * 2);
        o[q++] = (ushort)l; Buffer.BlockCopy(cur, i0 * 2, o, q * 2, l * 2); q += l;
        o[q++] = (ushort)len; o[q++] = (ushort)from; o[q++] = (ushort)(from >> 16); i0 = p; return q;
    }
    public static void Unpack(ushort[] d, ushort[] was, ushort[] to) {
        int n = to.Length, p = 0, q = 0;
        while (p < n) {
            int l = d[q++]; if (l > n - p) throw new InvalidDataException(); Array.Copy(d, q, to, p, l); q += l; p += l;
            int m = d[q++], s = d[q] | d[q + 1] << 16; q += 2; if (m > n - p || s + m > n + p && s >= n + p) throw new InvalidDataException();
            for (int i = 0; i < m; i++, s++) to[p++] = s < n ? was[s] : to[s - n];
        }
    }
}

public static class FcRing {
    class Pic { public long at; public bool key; public ushort[] d; public int w, h; }
    class Snd { public long at; public byte[] d; }
    const long KEEP = 30500000; const long MOST = 220000000;               // us, bytes
    static readonly object gate = new object(); static readonly List<Pic> pics = new List<Pic>(); static readonly LinkedList<Snd> snds = new LinkedList<Snd>();
    static FcPack pack; static int w, h, since; static long size; static volatile bool on; static volatile int job;
    public static long Now() { return (long)(Stopwatch.GetTimestamp() * 1000000.0 / Stopwatch.Frequency); }
    public static string Why = "";

    public static void Start(int pid) { lock (gate) { Clear(); on = true; } int me = ++job; var t = new Thread(delegate () { try { Sound(me, pid); } catch (Exception e) { Why = e.GetType().Name + " " + Marshal.GetHRForException(e).ToString("x"); } }); t.IsBackground = true; t.SetApartmentState(ApartmentState.MTA); t.Start(); }
    public static void Stop() { job++; lock (gate) { on = false; Clear(); } }
    static void Clear() { pics.Clear(); snds.Clear(); pack = null; size = 0; }

    public static void Add(byte[] src, int at, int nw, int nh) {
        if (!on) return;
        long t = Now();
        // a gap longer than what's kept (Fightcade was minimized): what came before it is too old, and would make a clip of minutes
        lock (gate) if (pics.Count > 0 && t - pics[pics.Count - 1].at > KEEP) { pics.Clear(); size = 0; since = 0; }
        if (pack == null || nw != w || nh != h) { w = nw; h = nh; pack = new FcPack(w * h); since = 0; lock (gate) { pics.Clear(); size = 0; } }
        var p = new Pic(); p.at = t; p.w = w; p.h = h; p.key = since == 0; p.d = pack.Pack(src, at, p.key); if (++since == 60) since = 0;
        lock (gate) {
            pics.Add(p); size += p.d.Length * 2;
            // whole seconds go at once: a picture needs the ones before it, back to a whole one
            while (true) { int k = 1; while (k < pics.Count && !pics[k].key) k++; if (k >= pics.Count || (pics[k].at > t - KEEP && size < MOST)) break; for (int i = 0; i < k; i++) size -= pics[i].d.Length * 2; pics.RemoveRange(0, k); }
        }
    }
    static void Heard(long t, byte[] d) {
        if (!on) return;
        lock (gate) { snds.AddLast(new Snd { at = t, d = d }); long from = pics.Count > 0 && pics[0].at > t - 6 * KEEP ? Math.Min(pics[0].at, t - KEEP) : t - KEEP; while (snds.First != null && snds.First.Value.at < from - 1500000) snds.RemoveFirst(); }   // (a game that stands still keeps its sound: up to 3 minutes)
    }
    // the emulator closed: what's kept stays as it is
    public static bool Hold() { job++; lock (gate) { on = false; return pics.Count >= 60; } }
    public static string Stats() { lock (gate) return "\"n\":" + pics.Count + ",\"kb\":" + size / 1024 + ",\"snd\":" + snds.Count; }

    // -> how many ms there are, 0 = nothing yet
    public static long Save(string file) {
        List<Pic> p; List<Snd> s; lock (gate) { p = new List<Pic>(pics); s = new List<Snd>(snds); }
        if (p.Count < 30) return 0;
        long end = p[p.Count - 1].at + 100000; s.RemoveAll(delegate (Snd q) { return q.at > end; });      // (a replay that is over stands still, and its sound goes on)
        using (var o = new BinaryWriter(new BufferedStream(new FileStream(file, FileMode.CreateNew), 1 << 20))) {
            o.Write(0x314C4346); o.Write(p[0].w); o.Write(p[0].h); o.Write(p.Count); byte[] b = new byte[0];
            foreach (var x in p) { o.Write(x.at); o.Write(x.key ? 1 : 0); o.Write(x.d.Length); if (b.Length < x.d.Length * 2) b = new byte[x.d.Length * 2]; Buffer.BlockCopy(x.d, 0, b, 0, x.d.Length * 2); o.Write(b, 0, x.d.Length * 2); }
            foreach (var x in s) { o.Write(x.at); o.Write(x.d.Length); o.Write(x.d); }
        }
        return (p[p.Count - 1].at - p[0].at) / 1000;
    }

    // ---- the emulator's sound, and no other program's (Windows 10 2004 and later)
    [StructLayout(LayoutKind.Sequential, Pack = 2)] struct WAVE { public short tag, ch; public int rate, bps; public short align, bits, more; }
    [ComImport, Guid("41D949AB-9862-444A-80F6-C261334DA5EB"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] public interface IDone { void ActivateCompleted(IOp op); }
    [ComImport, Guid("72A22D78-CDE4-431D-B8CC-843A71199B6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] public interface IOp { void GetActivateResult(out int hr, [MarshalAs(UnmanagedType.IUnknown)] out object o); }
    [ComImport, Guid("94EA2B94-E9CC-49E0-C0FF-EE64CA8F5B90"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] public interface IAgile { }
    [ComImport, Guid("1CB9AD4C-DBFA-4C32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IClient {
        void Initialize(int share, uint flags, long buf, long per, ref WAVE f, IntPtr s); void GetBufferSize(out int n); void GetStreamLatency(out long n); void GetCurrentPadding(out int n);
        void IsFormatSupported(int s, IntPtr f, IntPtr c); void GetMixFormat(out IntPtr f); void GetDevicePeriod(out long a, out long b); void Start(); void Stop(); void Reset(); void SetEventHandle(IntPtr h);
        void GetService(ref Guid g, [MarshalAs(UnmanagedType.IUnknown)] out object o); }
    [ComImport, Guid("C8ADBD64-E71E-48A0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface ICapture {
        [PreserveSig] int GetBuffer(out IntPtr d, out int n, out int flags, out long pos, out long qpc); [PreserveSig] int ReleaseBuffer(int n); [PreserveSig] int GetNextPacketSize(out int n); }
    [DllImport("mmdevapi.dll", CharSet = CharSet.Unicode, PreserveSig = false)] static extern void ActivateAudioInterfaceAsync(string dev, ref Guid iid, IntPtr prm, IDone done, out IOp op);
    public class Done : IDone, IAgile { public readonly ManualResetEvent ok = new ManualResetEvent(false); public void ActivateCompleted(IOp op) { ok.Set(); } }

    static void Sound(int me, int pid) {
        IntPtr prm = Marshal.AllocHGlobal(12), v = Marshal.AllocHGlobal(32);
        for (int i = 0; i < 32; i++) Marshal.WriteByte(v, i, 0);
        Marshal.WriteInt32(prm, 0, 1); Marshal.WriteInt32(prm, 4, pid); Marshal.WriteInt32(prm, 8, 0);          // this program and what it starts
        Marshal.WriteInt16(v, 0, 65); Marshal.WriteInt32(v, 8, 12); Marshal.WriteIntPtr(v, 8 + IntPtr.Size, prm);
        var iid = new Guid("1CB9AD4C-DBFA-4C32-B178-C2F568A703B2"); var done = new Done(); IOp op;
        ActivateAudioInterfaceAsync("VAD\\Process_Loopback", ref iid, v, done, out op);
        if (!done.ok.WaitOne(5000)) { Why = "activate"; return; }
        int hr; object ob; op.GetActivateResult(out hr, out ob); if (hr != 0) { Why = "activate " + hr.ToString("x"); return; }
        var c = (IClient)ob; var f = new WAVE { tag = 1, ch = 2, rate = 48000, bps = 192000, align = 4, bits = 16, more = 0 };
        c.Initialize(0, 0x20000 | 0x40000 | 0x80000000 | 0x08000000, 2000000, 0, ref f, IntPtr.Zero);
        using (var ev = new AutoResetEvent(false)) {
            c.SetEventHandle(ev.SafeWaitHandle.DangerousGetHandle());
            var g = new Guid("C8ADBD64-E71E-48A0-A4DE-185C395CD317"); object so; c.GetService(ref g, out so); var cap = (ICapture)so;
            c.Start(); Why = "on";
            while (me == job) {
                ev.WaitOne(200); int n, fl; IntPtr d; long pos, qpc;
                while (me == job && cap.GetNextPacketSize(out n) == 0 && n > 0) {
                    if (cap.GetBuffer(out d, out n, out fl, out pos, out qpc) != 0) break;
                    var b = new byte[n * 4]; if ((fl & 2) == 0) Marshal.Copy(d, b, 0, b.Length);
                    cap.ReleaseBuffer(n);
                    long at = Now() - n * 1000000L / 48000; if (qpc > 0 && Math.Abs(qpc / 10 - at) < 1000000) at = qpc / 10;     // (when it was heard, when Windows says)
                    Heard(at, b);
                }
            }
            c.Stop();
        }
    }
}
`;

const MAKE_CS = String.raw`using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;

// one kept half minute -> an MP4, with Media Foundation (part of Windows). Interfaces are called by their place in the table.
public static class FcClipMake {
    [DllImport("mfplat.dll", PreserveSig = false)] static extern void MFStartup(int v, int f);
    [DllImport("mfplat.dll")] static extern int MFShutdown();
    [DllImport("mfplat.dll", PreserveSig = false)] static extern void MFCreateMediaType(out IntPtr t);
    [DllImport("mfplat.dll", PreserveSig = false)] static extern void MFCreateAttributes(out IntPtr t, int n);
    [DllImport("mfplat.dll", PreserveSig = false)] static extern void MFCreateSample(out IntPtr t);
    [DllImport("mfplat.dll", PreserveSig = false)] static extern void MFCreateMemoryBuffer(int n, out IntPtr b);
    [DllImport("mfreadwrite.dll", CharSet = CharSet.Unicode, PreserveSig = false)] static extern void MFCreateSinkWriterFromURL(string url, IntPtr stream, IntPtr attrs, out IntPtr w);

    delegate int D0(IntPtr me); delegate int DI(IntPtr me, int a); delegate int DL(IntPtr me, long a); delegate int DP(IntPtr me, IntPtr a);
    delegate int DGI(IntPtr me, ref Guid k, int v); delegate int DGL(IntPtr me, ref Guid k, long v); delegate int DGG(IntPtr me, ref Guid k, ref Guid v);
    delegate int DPO(IntPtr me, IntPtr a, out int i); delegate int DIPP(IntPtr me, int i, IntPtr a, IntPtr b); delegate int DIP(IntPtr me, int i, IntPtr a); delegate int DLock(IntPtr me, out IntPtr p, out int most, out int len);
    static readonly Dictionary<IntPtr, Delegate> seen = new Dictionary<IntPtr, Delegate>();
    static T F<T>(IntPtr me, int slot) where T : class {
        IntPtr f = Marshal.ReadIntPtr(Marshal.ReadIntPtr(me), slot * IntPtr.Size); Delegate d;
        if (!seen.TryGetValue(f, out d) || !(d is T)) seen[f] = d = Marshal.GetDelegateForFunctionPointer(f, typeof(T));
        return (T)(object)d;
    }
    static void Ok(int hr) { if (hr < 0) Marshal.ThrowExceptionForHR(hr, (IntPtr)(-1)); }
    static Guid G(string s) { return new Guid(s); }
    static Guid Kind(int fourcc) { return new Guid(fourcc, 0, 0x10, 0x80, 0, 0, 0xAA, 0, 0x38, 0x9B, 0x71); }
    static void Set(IntPtr t, string k, int v) { var g = G(k); Ok(F<DGI>(t, 21)(t, ref g, v)); }
    static void Set(IntPtr t, string k, long v) { var g = G(k); Ok(F<DGL>(t, 22)(t, ref g, v)); }
    static void Set(IntPtr t, string k, Guid v) { var g = G(k); Ok(F<DGG>(t, 24)(t, ref g, ref v)); }
    const string MAJOR = "48eba18e-f8c9-4687-bf11-0a74c9f96a8f", SUB = "f7e34c9a-42e8-4714-b74b-cb29d72c35e5", RATE = "20332624-fb0d-4d9e-bd0d-cbf6786c102e", LACE = "e2724bb8-e676-4806-b4b2-a8d6efb44ccd",
        SIZE = "1652c33d-d6b2-4012-b834-72030849a37d", FPS = "c459a2e8-3d2c-4e44-b132-fee5156c7bb0", PAR = "c6376a1e-8d0a-4027-be45-6d9a0ad39bb6", PROFILE = "ad76a80b-2d5c-4e0b-b375-64e520137036",
        MATRIX = "3e23d450-2c75-4d25-a00e-b91670d12327", RANGE = "c21b8ee5-b956-4071-8daf-325edf5cab11", PRIM = "dbfbe4d7-0740-4ee0-8192-850ab0e21935", CURVE = "5fb0fce9-be5c-4935-a811-ec838f8eed93", STRIDE = "644b4e48-1e02-4516-b0eb-c01ca9d49ac6",
        CH = "37e48bf5-645e-4c5b-89de-ada9e29b696a", HZ = "5faeeae7-0290-4c31-9e8a-c534f68d9dba", BYTES = "1aab75c8-cfef-451c-ab95-ac034b8e1731", ALIGN = "322de230-9eeb-43bd-ab7a-ff412251541d", BITS = "f2deb57f-40fa-4764-aa33-ed4f2d1ff669";
    static IntPtr Video(int sub, int w, int h) {
        IntPtr t; MFCreateMediaType(out t); Set(t, MAJOR, Kind(0x73646976)); Set(t, SUB, Kind(sub)); Set(t, SIZE, (long)w << 32 | (uint)h); Set(t, FPS, 60L << 32 | 1); Set(t, PAR, 1L << 32 | 1); Set(t, LACE, 2); Set(t, MATRIX, 2); Set(t, RANGE, 2); Set(t, PRIM, 2); Set(t, CURVE, 5); return t;
    }
    static IntPtr Audio(int sub, int bytes) {
        IntPtr t; MFCreateMediaType(out t); Set(t, MAJOR, Kind(0x73647561)); Set(t, SUB, Kind(sub)); Set(t, CH, 2); Set(t, HZ, 48000); Set(t, BITS, 16); Set(t, BYTES, bytes); if (sub == 1) Set(t, ALIGN, 4); return t;
    }
    static void Write(IntPtr wr, int stream, byte[] d, int at, int n, long time, long len) {
        IntPtr b, s, p; int most, had; MFCreateMemoryBuffer(n, out b); Ok(F<DLock>(b, 3)(b, out p, out most, out had)); Marshal.Copy(d, at, p, n); Ok(F<D0>(b, 4)(b)); Ok(F<DI>(b, 6)(b, n));
        MFCreateSample(out s); Ok(F<DP>(s, 42)(s, b)); Ok(F<DL>(s, 36)(s, time)); Ok(F<DL>(s, 38)(s, len));
        Ok(F<DIP>(wr, 6)(wr, stream, s)); Marshal.Release(b); Marshal.Release(s);
    }

    // the game's dots, sharp: every dot 2 to 4 rows high, across to 4:3 with a mix only where two dots meet
    static byte[] Y = new byte[65536], Cb = new byte[65536], Cr = new byte[65536];
    static void Table() {
        for (int c = 0; c < 65536; c++) {
            double r = (c >> 11) * 255 / 31.0, g = (c >> 5 & 63) * 255 / 63.0, b = (c & 31) * 255 / 31.0;
            Y[c] = (byte)Math.Round(16 + .256788 * r + .504129 * g + .097906 * b); Cb[c] = (byte)Math.Round(128 - .148223 * r - .290993 * g + .439216 * b); Cr[c] = (byte)Math.Round(128 + .439216 * r - .367788 * g - .071427 * b);
        }
    }
    static int[] ca, cb, cw;
    static void Columns(int w, int W) {
        ca = new int[W]; cb = new int[W]; cw = new int[W];
        for (int x = 0; x < W; x++) { double l = (double)x * w / W, r = (double)(x + 1) * w / W; int a = (int)l, b = Math.Min(w - 1, (int)Math.Ceiling(r) - 1); ca[x] = a; cb[x] = b; cw[x] = b > a ? (int)Math.Round(256 * (r - b) / (r - l)) : 0; }
    }
    static void Draw(ushort[] p, int w, int h, int k, int W, int H, byte[] o) {
        for (int y = 0; y < h; y++) {
            int at = y * k * W, s = y * w;
            for (int x = 0; x < W; x++) { int a = Y[p[s + ca[x]]], f = cw[x]; o[at + x] = (byte)(f == 0 ? a : a + ((Y[p[s + cb[x]]] - a) * f >> 8)); }
            for (int i = 1; i < k; i++) Buffer.BlockCopy(o, at, o, at + i * W, W);
        }
        int uv = W * H;
        for (int y = 0; y < H / 2; y++) {
            int at = uv + y * W, s = y * 2 / k * w, s2 = (y * 2 + 1) / k * w;
            if (y > 0 && s == s2 && (y * 2 - 2) / k * w == s && (y * 2 - 1) / k * w == s) { Buffer.BlockCopy(o, at - W, o, at, W); continue; }
            for (int x = 0; x < W; x += 2) { int a = ca[x], b = cb[x + 1]; ushort c0 = p[s + a], c1 = p[s + b], c2 = p[s2 + a], c3 = p[s2 + b]; o[at + x] = (byte)(Cb[c0] + Cb[c1] + Cb[c2] + Cb[c3] + 2 >> 2); o[at + x + 1] = (byte)(Cr[c0] + Cr[c1] + Cr[c2] + Cr[c3] + 2 >> 2); }
        }
    }

    // from, to: ms from the first picture; to 0 = the end
    public static void Run(string file, string to, long from, long until) {
        try { Go(file, to, from, until); } catch (Exception e) { Console.Out.WriteLine("{\"err\":\"" + e.GetType().Name + " " + Marshal.GetHRForException(e).ToString("x") + "\"}"); try { File.Delete(to); } catch (Exception) { } }
    }
    static void Go(string file, string to, long from, long until) {
        using (var i = new BinaryReader(new BufferedStream(new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.Read), 1 << 20))) {
            if (i.ReadInt32() != 0x314C4346) throw new InvalidDataException();
            int w = i.ReadInt32(), h = i.ReadInt32(), n = i.ReadInt32(); if (w < 64 || w > 1024 || h < 64 || h > 1024 || n < 1 || n > 20000) throw new InvalidDataException();
            var at = new long[n]; var key = new bool[n]; var d = new ushort[n][];
            for (int f = 0; f < n; f++) { at[f] = i.ReadInt64(); key[f] = i.ReadInt32() != 0; int m = i.ReadInt32(); if (m < 1 || m > w * h * 4) throw new InvalidDataException(); var b = i.ReadBytes(m * 2); d[f] = new ushort[m]; Buffer.BlockCopy(b, 0, d[f], 0, m * 2); }
            var st = new List<long>(); var sd = new List<byte[]>(); long all = i.BaseStream.Length;
            while (i.BaseStream.Position + 12 <= all) { st.Add(i.ReadInt64()); sd.Add(i.ReadBytes(i.ReadInt32())); }

            long t0 = at[0] + Math.Max(0, from) * 1000, t1 = until > 0 ? Math.Min(at[0] + until * 1000, at[n - 1] + 16667) : at[n - 1] + 16667; if (t1 - t0 < 200000) throw new InvalidDataException();
            int peak = 0; foreach (var b in sd) for (int x = 0; x + 1 < b.Length; x += 2) peak = Math.Max(peak, Math.Abs((int)BitConverter.ToInt16(b, x)));
            bool loud = peak > 3;                                                   // (silence comes with +-1 of noise)
            // what we get is as loud as the emulator stands in Windows' volume mixer: a clip is as loud as the game, up to 16 times more
            double gain = loud ? Math.Min(16, 23000.0 / peak) : 1; if (gain > 1.05) foreach (var b in sd) for (int x = 0; x + 1 < b.Length; x += 2) { int v = (int)Math.Round(BitConverter.ToInt16(b, x) * gain); b[x] = (byte)v; b[x + 1] = (byte)(v >> 8); }
            int k = Math.Max(1, 720 / h); while (h * k % 2 != 0) k++; int H = h * k, W = (int)Math.Round(H * 4 / 3.0 / 2) * 2; Table(); Columns(w, W);
            MFStartup(0x20070, 0);
            IntPtr wr = IntPtr.Zero, attr; MFCreateAttributes(out attr, 2); Set(attr, "a634a91c-822b-41b9-a494-4de4643612b0", 1); Set(attr, "08b845d8-2b74-4afe-9d53-be16d2d5ae4f", 1);
            MFCreateSinkWriterFromURL(to, IntPtr.Zero, attr, out wr);
            int vs, au = -1; var o = Video(0x34363248, W, H); Set(o, RATE, 6000000); Set(o, PROFILE, 100); Ok(F<DPO>(wr, 3)(wr, o, out vs));
            var inp = Video(0x3231564E, W, H); Set(inp, STRIDE, W); Ok(F<DIPP>(wr, 4)(wr, vs, inp, IntPtr.Zero));
            if (loud) { Ok(F<DPO>(wr, 3)(wr, Audio(0x1610, 20000), out au)); Ok(F<DIPP>(wr, 4)(wr, au, Audio(1, 192000), IntPtr.Zero)); }
            Ok(F<D0>(wr, 5)(wr));

            ushort[] was = new ushort[w * h], now = new ushort[w * h]; var pic = new byte[W * H * 3 / 2]; int si = 0; long sound = 0; var quiet = new byte[192000];
            Func<long, long> Bytes = delegate (long us) { return us * 48000 / 1000000 * 4; };
            int first = 0; for (int f = 0; f < n; f++) if (key[f] && at[f] <= t0) first = f; int start = first; while (start + 1 < n && at[start + 1] <= t0) start++;
            for (int f = first; f < n && at[f] < t1; f++) {
                var sw = was; was = now; now = sw; FcPack.Unpack(d[f], was, now); if (f < start) continue;
                long a = Math.Max(0, at[f] - t0), z = (f + 1 < n ? Math.Min(at[f + 1], t1) : t1) - t0; if (z <= a) continue;
                Draw(now, w, h, k, W, H, pic); Write(wr, vs, pic, 0, pic.Length, a * 10, (z - a) * 10);
                if (!loud) continue;
                // the sound up to here, each piece where it belongs: a gap (or a start that came later) is silence
                long upto = Bytes(z);
                while (sound < upto) {
                    while (si < st.Count && Bytes(st[si] - t0) + sd[si].Length <= sound) si++;
                    long left = upto - sound; if (si >= st.Count) { left = Math.Min(left, quiet.Length); Write(wr, au, quiet, 0, (int)left, sound * 625 / 12, left * 625 / 12); sound += left; continue; }
                    long b = Bytes(st[si] - t0);
                    if (b > sound + 1920) { left = Math.Min(Math.Min(left, b - sound), quiet.Length); Write(wr, au, quiet, 0, (int)left, sound * 625 / 12, left * 625 / 12); sound += left; continue; }
                    int skip = (int)Math.Max(0, sound - b); if (skip < 1920) skip = 0;                  // (a few ms off is only how it was timed: no holes)
                    if (skip >= sd[si].Length) { si++; continue; }
                    int len = sd[si].Length - skip; Write(wr, au, sd[si], skip, len, sound * 625 / 12, len * 625L / 12); sound += len; si++;
                }
            }
            Ok(F<D0>(wr, 11)(wr)); Marshal.Release(wr); MFShutdown();
            Console.Out.WriteLine("{\"ms\":" + (t1 - t0) / 1000 + ",\"w\":" + W + ",\"h\":" + H + ",\"sound\":" + (loud ? 1 : 0) + "}");
        }
    }
}
`;

/* --------------------------------------------------------------- the page's side */

// the C# as a file next to this one, for Windows to compile
function csFile(name, text) {
    const f = path.join(__dirname, name);
    let have = null;
    try { have = fs.readFileSync(f, 'utf8'); } catch (e) { /* not written yet */ }
    if (have !== text) fs.writeFileSync(f, text, 'utf8');
    return f;
}
const ringFile = () => csFile('emu-ring.cs', RING_CS);
const q = (s) => "'" + String(s).replace(/['\u2018-\u201b]/g, (c) => c + c) + "'";      // (PowerShell takes ’ for a quote too)

function make(o) {
    return new Promise((ok, no) => {
        let c, out = '', err = '';
        try {
            const cmd = 'Add-Type -Path ' + q(ringFile()) + ',' + q(csFile('emu-clip.cs', MAKE_CS)) + '; [FcClipMake]::Run(' + [q(o.from), q(o.to), Math.max(0, Math.round(o.start || 0)), Math.max(0, Math.round(o.end || 0))].join(', ') + ')';
            c = require('child_process').spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
        } catch (e) { no(e); return; }
        const t = setTimeout(() => { try { c.kill(); } catch (e) { /* gone */ } }, 90000);
        c.stdout.on('data', (d) => { out += d; });
        c.stderr.on('data', (d) => { err = (err + d).slice(-400); });
        c.on('error', (e) => { clearTimeout(t); no(e); });
        c.on('close', () => {
            clearTimeout(t);
            const line = out.split('\n').map(s => s.trim()).filter(s => s[0] === '{').pop();
            let m = null;
            try { m = JSON.parse(line); } catch (e) { /* nothing came */ }
            if (m && m.ms > 0) ok(m); else no(new Error((m && m.err) || err.trim() || 'no video'));
        });
    });
}

module.exports = { id: 'emu-clip', name: 'Clips', start: () => ({}), make, ringFile, RING_CS, MAKE_CS };
