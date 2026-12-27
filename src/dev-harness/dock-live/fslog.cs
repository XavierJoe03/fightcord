// Logs what the emulator's window, the front window and Fightcord's overlay do, whenever something changes. FcFsLog.Run(file, seconds)
using System; using System.Collections.Generic; using System.Diagnostics; using System.Globalization; using System.Runtime.InteropServices; using System.Threading;
public static class FcFsLog {
    [StructLayout(LayoutKind.Sequential)] struct R { public int L, T, Ri, B; }
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out R r); [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h); [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint p); [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowW(string c, string t);
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
    public static void Run(string file, double secs) {
        SetThreadDpiAwarenessContext((IntPtr)(-4)); var log = new List<string>(); string last = ""; var t = Stopwatch.StartNew(); Process p = null;
        while (t.Elapsed.TotalSeconds < secs) {
            string s;
            try {
                if (p == null || p.HasExited) { p = null; foreach (var q in Process.GetProcessesByName("fcadefbneo")) if (q.MainWindowHandle != IntPtr.Zero) p = q; }
                if (p == null) s = "no emulator";
                else { p.Refresh(); var h = p.MainWindowHandle; R r; GetWindowRect(h, out r); uint fg; GetWindowThreadProcessId(GetForegroundWindow(), out fg); string who = "emulator";
                    if (fg != p.Id) try { who = Process.GetProcessById((int)fg).ProcessName; } catch (Exception) { who = "nobody"; }
                    var o = FindWindowW(null, "Fightcord names"); R v; GetWindowRect(o, out v); bool vis = o != IntPtr.Zero && IsWindowVisible(o);
                    s = "emulator " + r.L + "," + r.T + " " + (r.Ri - r.L) + "x" + (r.B - r.T) + (IsIconic(h) ? " minimized" : "") + ", front " + who + ", overlay " + (vis ? v.L + "," + v.T + " " + (v.Ri - v.L) + "x" + (v.B - v.T) : "hidden"); }
            } catch (Exception e) { s = e.GetType().Name; p = null; }
            if (s != last) { last = s; log.Add(t.Elapsed.TotalSeconds.ToString("00.00 ", CultureInfo.InvariantCulture) + s); }
            Thread.Sleep(30);
        }
        System.IO.File.WriteAllLines(file, log.ToArray());
    }
}
