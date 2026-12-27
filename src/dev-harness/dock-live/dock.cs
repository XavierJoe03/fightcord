using System; using System.Collections.Generic; using System.Diagnostics; using System.Runtime.InteropServices; using System.Text; using System.Threading;
// Test helper for the watch rooms: takes the emulator window's border off, keeps it over a gap in another window
// and puts it back. It only moves the window (user32) and reads the game's frame counter (VM_READ).
public static class FcDockTest {
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
    [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] public struct PLACE { public int len, flags, show; public POINT min, max; public RECT normal; }
    delegate bool EnumCb(IntPtr h, IntPtr l);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr p, EnumCb cb, IntPtr l);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll", SetLastError = true)] static extern int GetWindowLongW(IntPtr h, int i);
    [DllImport("user32.dll", SetLastError = true)] static extern int SetWindowLongW(IntPtr h, int i, int v);
    [DllImport("user32.dll", SetLastError = true)] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int hh, uint f);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr h, ref POINT p);
    [DllImport("user32.dll")] static extern bool GetWindowPlacement(IntPtr h, ref PLACE p);
    [DllImport("user32.dll")] static extern bool SetWindowPlacement(IntPtr h, ref PLACE p);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
    [DllImport("user32.dll", SetLastError = true)] static extern int SetWindowRgn(IntPtr h, IntPtr r, bool redraw);
    [DllImport("user32.dll")] static extern bool PostMessageW(IntPtr h, uint m, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int c);
    [DllImport("gdi32.dll")] static extern IntPtr CreateRectRgn(int a, int b, int c, int d);
    [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint a, bool i, int pid);
    [DllImport("kernel32.dll")] static extern bool ReadProcessMemory(IntPtr h, IntPtr at, byte[] b, IntPtr n, out IntPtr read);
    const int STYLE = -16, EX = -20, BORDER = 0x00CF0000;              // caption, sysmenu, thick frame, min/max boxes
    const uint NOSIZE = 1, NOMOVE = 2, NOZ = 4, NOACT = 0x10, FRAME = 0x20, ASYNC = 0x4000;

    static IntPtr emu, host; static int emuPid; static double[] hole = { 0, 0, 100, 100 }; static bool topmost;
    static int style0, ex0; static PLACE place0; static RECT rect0; static volatile bool docked;
    static readonly object gate = new object();
    static long worst; static Stopwatch off = new Stopwatch();
    static void Say(string s) { lock (gate) { Console.Out.WriteLine(s); Console.Out.Flush(); } }
    static string J(RECT r) { return "[" + r.L + "," + r.T + "," + (r.R - r.L) + "," + (r.B - r.T) + "]"; }
    static string Bo(bool b) { return b ? "true" : "false"; }

    static RECT Want() {
        var o = new POINT(); ClientToScreen(host, ref o);
        var r = new RECT(); r.L = o.X + (int)Math.Round(hole[0]); r.T = o.Y + (int)Math.Round(hole[1]);
        r.R = r.L + (int)Math.Round(hole[2]); r.B = r.T + (int)Math.Round(hole[3]); return r;
    }
    static bool Same(RECT a, RECT b) { return a.L == b.L && a.T == b.T && a.R == b.R && a.B == b.B; }
    static void Follow() {
        SetThreadDpiAwarenessContext((IntPtr)(-4)); bool top = false;
        while (true) {
            Thread.Sleep(8);
            if (!docked) { top = false; continue; }
            RECT now; GetWindowRect(emu, out now); var w = Want();
            if (!Same(now, w)) { if (!off.IsRunning) off.Restart(); SetWindowPos(emu, IntPtr.Zero, w.L, w.T, w.R - w.L, w.B - w.T, NOZ | NOACT | ASYNC); }
            else if (off.IsRunning) { off.Stop(); worst = Math.Max(worst, off.ElapsedMilliseconds); }
            if (!topmost) continue;
            var fg = GetForegroundWindow(); bool want = fg == emu || fg == host;
            if (want != top) { top = want; SetWindowPos(emu, (IntPtr)(want ? -1 : -2), 0, 0, 0, 0, NOMOVE | NOSIZE | NOACT | ASYNC); }
        }
    }
    // FBNeo only redoes its picture for a new size when a resize ends (as when you let go of the window's edge),
    // and it compares with the size it had when the resize began: Grab, change the size, Refit (see refit.cs)
    static void Grab() { PostMessageW(emu, 0x0231, IntPtr.Zero, IntPtr.Zero); Thread.Sleep(80); }
    static void Refit() { Thread.Sleep(200); PostMessageW(emu, 0x0232, IntPtr.Zero, IntPtr.Zero); Thread.Sleep(700); }
    // a picture of the test window's own spot on the screen, nothing around it
    static string Shot(string file, bool own) {
        RECT r; GetWindowRect(own ? emu : host, out r);
        using (var b = new System.Drawing.Bitmap(r.R - r.L, r.B - r.T)) { using (var g = System.Drawing.Graphics.FromImage(b)) g.CopyFromScreen(r.L, r.T, 0, 0, b.Size); b.Save(file, System.Drawing.Imaging.ImageFormat.Png); }
        return "\"ok\":true";
    }
    static string Info() {
        RECT w, c; GetWindowRect(emu, out w); GetClientRect(emu, out c); var kids = new List<string>();
        EnumChildWindows(emu, delegate(IntPtr h, IntPtr l) { var s = new StringBuilder(99); GetClassNameW(h, s, 99); RECT r; GetWindowRect(h, out r); kids.Add("\"" + s + " " + J(r) + " " + (IsWindowVisible(h) ? "shown" : "hidden") + "\""); return true; }, IntPtr.Zero);
        var fg = GetForegroundWindow(); var t = new StringBuilder(200); GetWindowTextW(emu, t, 200);
        return "\"win\":" + J(w) + ",\"client\":[" + c.R + "," + c.B + "],\"style\":\"" + GetWindowLongW(emu, STYLE).ToString("x") + "\",\"ex\":\"" + GetWindowLongW(emu, EX).ToString("x") + "\",\"front\":\"" + (fg == emu ? "emu" : fg == host ? "host" : "other") + "\",\"title\":\"" + System.Text.RegularExpressions.Regex.Replace(t.ToString(), "[^ -!#-\\[\\]-~]", "?") + "\",\"kids\":[" + string.Join(",", kids) + "]";
    }
    static string Dock() {
        if (IsIconic(emu)) { ShowWindow(emu, 9); Thread.Sleep(500); }
        style0 = GetWindowLongW(emu, STYLE); ex0 = GetWindowLongW(emu, EX); GetWindowRect(emu, out rect0);
        place0 = new PLACE(); place0.len = Marshal.SizeOf(typeof(PLACE)); GetWindowPlacement(emu, ref place0);
        var fg = GetForegroundWindow(); Grab();
        int err = SetWindowLongW(emu, STYLE, style0 & ~BORDER) == 0 ? Marshal.GetLastWin32Error() : 0;
        var w = Want(); bool ok = SetWindowPos(emu, IntPtr.Zero, w.L, w.T, w.R - w.L, w.B - w.T, NOZ | NOACT | FRAME);
        docked = true; Refit(); RECT n; GetWindowRect(emu, out n);
        return "\"ok\":" + Bo(ok) + ",\"err\":" + err + ",\"want\":" + J(w) + ",\"got\":" + J(n) + ",\"exact\":" + Bo(Same(w, n)) + ",\"focusKept\":" + Bo(fg == GetForegroundWindow());
    }
    static string Undock() {
        if (!docked) return "\"docked\":false";
        docked = false; Thread.Sleep(60); Grab(); var fg = GetForegroundWindow();
        SetWindowLongW(emu, STYLE, style0);
        if ((ex0 & 8) == 0) SetWindowPos(emu, (IntPtr)(-2), 0, 0, 0, 0, NOMOVE | NOSIZE | NOACT);
        SetWindowPos(emu, IntPtr.Zero, rect0.L, rect0.T, rect0.R - rect0.L, rect0.B - rect0.T, NOZ | NOACT | FRAME);
        if (place0.show == 3) SetWindowPlacement(emu, ref place0);
        Refit(); RECT n; GetWindowRect(emu, out n);
        return "\"rectBack\":" + Bo(Same(n, rect0)) + ",\"styleBack\":" + Bo(GetWindowLongW(emu, STYLE) == style0) + ",\"exBack\":" + Bo(GetWindowLongW(emu, EX) == ex0) + ",\"focusKept\":" + Bo(fg == GetForegroundWindow());
    }
    static IntPtr ph; static long frameAt;
    static uint U(long at, out bool ok) { var b = new byte[4]; IntPtr r; ok = ReadProcessMemory(ph, (IntPtr)at, b, (IntPtr)4, out r) && (long)r == 4; return BitConverter.ToUInt32(b, 0); }
    // 3rd Strike's own frame counter: how fast the game runs, not how many frames reach the screen
    static string Fps(double secs, long hint) {
        bool ok; var p = Process.GetProcessById(emuPid);
        if (ph == IntPtr.Zero) ph = OpenProcess(0x1010, false, emuPid);
        if (frameAt == 0) { uint ram = U((long)p.MainModule.BaseAddress + hint, out ok); if (!ok || ram == 0) return "\"fps\":null"; frameAt = ram + 0x7F00; }
        uint a = U(frameAt, out ok), last = a; if (!ok) return "\"fps\":null"; long gap = 0, at = 0; var sw = Stopwatch.StartNew(); var cpu = p.TotalProcessorTime;
        while (sw.Elapsed.TotalSeconds < secs) { Thread.Sleep(1); uint n = U(frameAt, out ok); if (n != last) { gap = Math.Max(gap, sw.ElapsedMilliseconds - at); at = sw.ElapsedMilliseconds; last = n; } }
        gap = Math.Max(gap, sw.ElapsedMilliseconds - at); p.Refresh(); double s = sw.Elapsed.TotalSeconds;
        return "\"fps\":" + ((last - a) / s).ToString("0.0", System.Globalization.CultureInfo.InvariantCulture) + ",\"longestGapMs\":" + gap + ",\"cpu\":" + (100 * (p.TotalProcessorTime - cpu).TotalSeconds / s).ToString("0", System.Globalization.CultureInfo.InvariantCulture);
    }
    static string Move(int dx, int dy, int ms) {
        RECT r; GetWindowRect(host, out r); worst = 0; int n = Math.Max(1, ms / 16);
        for (int i = 1; i <= n; i++) { SetWindowPos(host, IntPtr.Zero, r.L + dx * i / n, r.T + dy * i / n, 0, 0, NOSIZE | NOZ | NOACT); Thread.Sleep(16); }
        Thread.Sleep(250); RECT e; GetWindowRect(emu, out e); return "\"settled\":" + Bo(Same(e, Want())) + ",\"longestOffMs\":" + worst;
    }
    public static void Run(int pid, long emuWin, long hostWin, bool top) {
        SetThreadDpiAwarenessContext((IntPtr)(-4)); emuPid = pid; emu = (IntPtr)emuWin; host = (IntPtr)hostWin; topmost = top;
        var t = new Thread(Follow); t.IsBackground = true; t.Start(); Say("{\"ready\":true}"); string line;
        while ((line = Console.In.ReadLine()) != null) {
            var a = line.Trim().Split(' '); string o;
            try {
                if (!IsWindow(emu)) o = "\"error\":\"emulator window gone\"";
                else if (a[0] == "hole") { if (docked) Grab(); for (int i = 0; i < 4; i++) hole[i] = double.Parse(a[i + 1], System.Globalization.CultureInfo.InvariantCulture); if (docked) Refit(); o = "\"ok\":true"; }
                else if (a[0] == "info") o = Info(); else if (a[0] == "dock") o = Dock(); else if (a[0] == "undock") o = Undock(); else if (a[0] == "shot") o = Shot(line.Trim().Substring(9), a[1] == "own");
                else if (a[0] == "fps") o = Fps(double.Parse(a[1], System.Globalization.CultureInfo.InvariantCulture), long.Parse(a[2]));
                else if (a[0] == "move") o = Move(int.Parse(a[1]), int.Parse(a[2]), int.Parse(a[3]));
                else if (a[0] == "front") { bool k = SetForegroundWindow(a[1] == "emu" ? emu : host); Thread.Sleep(300); o = "\"asked\":" + Bo(k) + ",\"front\":\"" + (GetForegroundWindow() == emu ? "emu" : GetForegroundWindow() == host ? "host" : "other") + "\""; }
                else if (a[0] == "crop") {                       // hide the menu bar: sit that much higher, and cut it off
                    int m = int.Parse(a[1]); Grab(); hole[1] -= m; hole[3] += m; Refit(); var w = Want();
                    int k = SetWindowRgn(emu, m > 0 ? CreateRectRgn(0, m, w.R - w.L, w.B - w.T) : IntPtr.Zero, true); o = "\"ok\":" + Bo(k != 0) + ",\"err\":" + (k == 0 ? Marshal.GetLastWin32Error() : 0); }
                else if (a[0] == "uncrop") { int m = int.Parse(a[1]); hole[1] += m; hole[3] -= m; o = "\"ok\":" + Bo(SetWindowRgn(emu, IntPtr.Zero, true) != 0); }
                else if (a[0] == "behind") { SetWindowPos(emu, (IntPtr)(-2), 0, 0, 0, 0, NOMOVE | NOSIZE | NOACT); SetWindowPos(emu, host, 0, 0, 0, 0, NOMOVE | NOSIZE | NOACT); o = "\"ok\":true"; }
                else o = "\"error\":\"?\"";
            } catch (Exception e) { o = "\"error\":\"" + e.GetType().Name + "\""; }
            Say("{\"cmd\":\"" + a[0] + "\"," + o + "}");
        }
        if (IsWindow(emu)) Undock();                                   // our input closed (a crash too): put the window back
    }
}
