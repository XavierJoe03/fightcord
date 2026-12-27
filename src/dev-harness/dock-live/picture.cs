using System; using System.Diagnostics; using System.IO; using System.Runtime.InteropServices; using System.Threading;
// TEST ONLY: reads the emulator's finished picture, read-only (PROCESS_VM_READ), and either measures it or passes it on.
// A picture counts once two reads in a row are the same, so a half-drawn one is never passed on.
public static class FcPicture {
    [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint a, bool i, int pid);
    [DllImport("kernel32.dll")] static extern bool ReadProcessMemory(IntPtr h, IntPtr at, byte[] b, IntPtr n, out IntPtr r);
    [DllImport("winmm.dll")] static extern uint timeBeginPeriod(uint ms);
    [DllImport("msvcrt.dll", CallingConvention = CallingConvention.Cdecl)] static extern int memcmp(byte[] a, byte[] b, IntPtr n);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int w, int hh, uint f);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int c);
    [DllImport("kernel32.dll")] static extern IntPtr CreateWaitableTimerExW(IntPtr a, IntPtr n, uint f, uint acc);
    [DllImport("kernel32.dll")] static extern bool SetWaitableTimer(IntPtr t, ref long due, int per, IntPtr c, IntPtr d, bool r);
    [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr t, uint ms);
    // a real pause of ms: Windows 11 stretches Sleep(1) to ~15 ms in a program without a window, this timer it leaves alone (Windows 10 1803+)
    static IntPtr timer; static void Nap(double ms) { if (timer == IntPtr.Zero) timer = CreateWaitableTimerExW(IntPtr.Zero, IntPtr.Zero, 2, 0x1F0003); long due = -(long)(ms * 10000); if (timer == IntPtr.Zero || !SetWaitableTimer(timer, ref due, 0, IntPtr.Zero, IntPtr.Zero, false)) Thread.Sleep(1); else WaitForSingleObject(timer, 100); }
    const long PIC = 0x2D94014, SIZE = 0xE034E4, RAM = 112691444;     // pointer to the picture; width, height, _, pitch, _, bytes per dot; 3rd Strike's memory
    static IntPtr h; static long mb;
    static bool Rd(long at, byte[] b) { IntPtr r; return ReadProcessMemory(h, (IntPtr)at, b, (IntPtr)b.Length, out r) && (long)r == b.Length; }
    static uint U(long at) { var b = new byte[4]; return Rd(at, b) ? BitConverter.ToUInt32(b, 0) : 0; }
    static int W, H, P, BPP;
    static Process Open(int pid) { var p = Process.GetProcessById(pid); h = OpenProcess(0x1010, false, pid); mb = (long)p.MainModule.BaseAddress; Size(); return p; }
    static void Size() { W = (int)U(mb + SIZE); H = (int)U(mb + SIZE + 4); P = (int)U(mb + SIZE + 12); BPP = (int)U(mb + SIZE + 20); }
    public static string About(int pid) { Open(pid); return W + "x" + H + " pitch " + P + " bytes " + BPP + " at " + U(mb + PIC).ToString("x"); }
    // out of sight without minimizing: far off the screen. back = where it was
    public static void Away(long win, int x, int y) { SetWindowPos((IntPtr)win, IntPtr.Zero, x, y, 0, 0, 1 | 4 | 0x10 | 0x4000); }
    public static string Measure(int pid, double secs) { return Measure(pid, secs, null); }
    // dir: keeps a picture of every second that had few new ones, to see what the game was showing
    public static string Measure(int pid, double secs, string dir) {
        var p = Open(pid); timeBeginPeriod(1); var a = new byte[P * H]; var b = new byte[P * H]; var last = new byte[P * H]; var n = (IntPtr)a.Length;
        int good = 0, partial = 0, late = 0, fail = 0; double lastAt = -1, worst = 0; var gaps = new int[8]; int over = 0; long f0 = 0; uint fr = U(mb + RAM); if (fr != 0) f0 = U(fr + 0x7F00);
        var me = Process.GetCurrentProcess(); var c0 = me.TotalProcessorTime; var e0 = p.TotalProcessorTime; var sw = Stopwatch.StartNew(); bool pend = false; double readMs = 0, lr = 0, wait = 0; int slow = 0; int reads = 0;
        int sec = 0, g0 = 0; var low = new System.Text.StringBuilder();
        while (sw.Elapsed.TotalSeconds < secs) {
            if ((int)sw.Elapsed.TotalSeconds != sec) { if (good - g0 < 50) { low.Append(sec + "s:" + (good - g0) + " "); if (dir != null) File.WriteAllBytes(Path.Combine(dir, "low" + sec + ".raw"), last); } g0 = good; sec = (int)sw.Elapsed.TotalSeconds; }
            Nap(1); double t0 = sw.Elapsed.TotalMilliseconds; if (!Rd(U(mb + PIC), a)) { fail++; continue; } double t = sw.Elapsed.TotalMilliseconds; readMs += t - t0; reads++; if (lr > 0) { wait = Math.Max(wait, t - lr); if (t - lr > 14) slow++; } lr = t;
            if (!pend) { if (memcmp(a, last, n) == 0) continue; var s = b; b = a; a = s; pend = true; continue; }
            if (memcmp(a, b, n) != 0) { partial++; var s = b; b = a; a = s; continue; }          // still being drawn: wait for it
            pend = false; if (lastAt >= 0) { double g = t - lastAt; if (g < 8) late++; if (g > 25) over++; gaps[Math.Min(7, (int)Math.Round(g / 16.7))]++; worst = Math.Max(worst, g); } lastAt = t; good++; Buffer.BlockCopy(b, 0, last, 0, b.Length);
        }
        double d = sw.Elapsed.TotalSeconds; me.Refresh(); p.Refresh(); long f1 = fr != 0 ? U(fr + 0x7F00) : 0;
        return string.Format(System.Globalization.CultureInfo.InvariantCulture, "pictures/s {0:0.0}  game/s {1:0.0}  caught half-drawn and waited {2}  changed again within 8 ms {3}  gaps over 25 ms {4}  longest gap {5:0} ms  failed reads {6}  one read {7:0.00} ms  reader cpu {8:0.0}%  emulator cpu {9:0}%  gaps in frames 0..7+ {10}  longest pause between reads {11:0.0} ms, over 14 ms {12}  seconds under 50: {13}",
            good / d, (f1 - f0) / d, partial, late, over, worst, fail, readMs / Math.Max(1, reads), 100 * (me.TotalProcessorTime - c0).TotalSeconds / d, 100 * (p.TotalProcessorTime - e0).TotalSeconds / d, string.Join(" ", gaps), wait, slow, low);
    }
    // whole pictures to our output: "FCP1", width, height, time (ms), then the dots (16 bit, rows packed). Ends with our input.
    public static void Stream(int pid) {
        Open(pid); timeBeginPeriod(1); var o = Console.OpenStandardOutput(); var t = new Thread(delegate() { Console.In.ReadToEnd(); Environment.Exit(0); }); t.IsBackground = true; t.Start();
        var a = new byte[P * H]; var b = new byte[P * H]; var last = new byte[P * H]; bool pend = false; int row = W * BPP; var pk = new byte[16 + row * H];
        BitConverter.GetBytes(0x31504346).CopyTo(pk, 0); BitConverter.GetBytes(W).CopyTo(pk, 4); BitConverter.GetBytes(H).CopyTo(pk, 8);
        while (true) {
            Nap(1); if (!Rd(U(mb + PIC), a)) return;
            if (!pend) { if (memcmp(a, last, (IntPtr)a.Length) == 0) continue; var s = b; b = a; a = s; pend = true; continue; }
            if (memcmp(a, b, (IntPtr)a.Length) != 0) { var s = b; b = a; a = s; continue; }
            pend = false; Buffer.BlockCopy(b, 0, last, 0, b.Length); for (int y = 0; y < H; y++) Buffer.BlockCopy(b, y * P, pk, 16 + y * row, row);
            BitConverter.GetBytes((int)((long)(DateTime.UtcNow - new DateTime(1970, 1, 1)).TotalMilliseconds % 1000000000)).CopyTo(pk, 12); o.Write(pk, 0, pk.Length); o.Flush();
        }
    }
}
