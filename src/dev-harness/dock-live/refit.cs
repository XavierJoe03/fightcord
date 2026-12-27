// (2026-12-26: only "start, resize, end" works; WM_DISPLAYCHANGE rebuilds it at its old size)
// Which message makes FBNeo rebuild its picture after a resize? Resizes the open emulator, looks how much of it is filled, puts it back.
using System; using System.Drawing; using System.Runtime.InteropServices; using System.Threading;
public static class FcRefit {
    [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; } [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r); [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr h, ref POINT p); [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int w, int hh, uint f); [DllImport("user32.dll")] static extern bool PostMessageW(IntPtr h, uint m, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h); [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int c); [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
    // share of the picture's last column and last row strips that isn't black
    static string Fill(IntPtr h, string file) {
        RECT c; GetClientRect(h, out c); var o = new POINT(); ClientToScreen(h, ref o); int n = 0, lit = 0;
        using (var b = new Bitmap(c.R, c.B)) { using (var g = Graphics.FromImage(b)) g.CopyFromScreen(o.X, o.Y, 0, 0, b.Size); if (file != null) b.Save(file, System.Drawing.Imaging.ImageFormat.Png);
            for (int y = c.B / 4; y < c.B * 3 / 4; y += 5) for (int x = c.R * 3 / 4; x < c.R - 4; x += 5) { n++; var p = b.GetPixel(x, y); if (p.R + p.G + p.B > 24) lit++; } }
        return (100 * lit / n) + "% of the right side filled at " + c.R + "x" + c.B;
    }
    static void Msg(IntPtr h, uint m) { PostMessageW(h, m, IntPtr.Zero, IntPtr.Zero); Thread.Sleep(80); }
    public static void Run(long win, string dir) {
        SetThreadDpiAwarenessContext((IntPtr)(-4)); var h = (IntPtr)win; if (IsIconic(h)) ShowWindow(h, 9); SetForegroundWindow(h); Thread.Sleep(600);
        RECT r; GetWindowRect(h, out r); Console.WriteLine("start: " + Fill(h, null));
        string[] how = { "only resized", "start+end after", "start, resize, end" };
        for (int i = 0; i < how.Length; i++) {
            int w = 816 + i * 20, t = 659 + i * 15;
            if (i == 2) Msg(h, 0x0231);
            SetWindowPos(h, IntPtr.Zero, r.L, r.T, w, t, 0x14); Thread.Sleep(200);
            if (i == 1) { Msg(h, 0x0231); Msg(h, 0x0232); } if (i == 2) Msg(h, 0x0232);
            Thread.Sleep(900); Console.WriteLine(how[i] + ": " + Fill(h, System.IO.Path.Combine(dir, i + ".png")));
        }
        Msg(h, 0x0231); SetWindowPos(h, IntPtr.Zero, r.L, r.T, r.R - r.L, r.B - r.T, 0x14); Thread.Sleep(200); Msg(h, 0x0232); Thread.Sleep(900); Console.WriteLine("put back: " + Fill(h, null));
    }
}
