// a stand-in emulator with a finished picture in its memory, laid out like FBNeo's: every picture is one colour, so a half-drawn one shows
using System; using System.Diagnostics; using System.Drawing; using System.Runtime.InteropServices; using System.Threading; using System.Windows.Forms;
public class FcFakePic : Form {
    [DllImport("kernel32.dll")] static extern IntPtr VirtualAlloc(IntPtr a, IntPtr n, uint t, uint p);
    [DllImport("kernel32.dll")] static extern IntPtr CreateWaitableTimerExW(IntPtr a, IntPtr n, uint f, uint acc);
    [DllImport("kernel32.dll")] static extern bool SetWaitableTimer(IntPtr t, ref long due, int per, IntPtr c, IntPtr d, bool r);
    [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr t, uint ms);
    [DllImport("kernel32.dll")] static extern bool VirtualProtect(IntPtr a, IntPtr n, uint p, out uint was);
    [DllImport("user32.dll")] static extern int GetWindowRgnBox(IntPtr h, out Rectangle r);
    protected override bool ShowWithoutActivation { get { return !grab; } }
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h); [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out Rectangle r); [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowW(string c, string t); [DllImport("user32.dll")] static extern bool PostMessageW(IntPtr h, uint m, IntPtr w, IntPtr l);
    static long hMain, hBar;
    // seen from outside its own (sometimes busy) window thread. (Rectangle: Width and Height hold right and bottom here)
    static bool InSight(long h) { Rectangle r, g; return h != 0 && IsWindowVisible((IntPtr)h) && GetWindowRect((IntPtr)h, out r) && r.Width > GetSystemMetrics(76) && GetWindowRgnBox((IntPtr)h, out g) != 1; }
    static bool grab, start, says; static int seen, front; [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow(); [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
    const int W = 384, H = 224, P = 2048; static bool stop;
    static void Say(string s) { Console.Out.WriteLine(s); Console.Out.Flush(); }
    public FcFakePic(bool tall) {
        Text = "Fake emulator, the game"; StartPosition = FormStartPosition.Manual; Location = new Point(-6000, 300); Size = tall ? new Size(420, 640) : new Size(700, 560);
        if (start) {
            // like the real one: a window while it loads, then a new one for the game, both where it was last time (10 px of it on the screen)
            Text = "Fake emulator [no game loaded]"; Location = new Point(GetSystemMetrics(76) - 690, 300);
            var tm = new System.Windows.Forms.Timer(); tm.Interval = 1500; tm.Tick += delegate { tm.Stop(); Text = "Fake emulator, the game"; RecreateHandle(); Location = new Point(GetSystemMetrics(76) - 690, 300); Say("N " + Handle + " " + Left + " " + seen); }; tm.Start();
            // ...and then, already docked: a small window with a bar, the game's window in another size and place, gone and back, and a new one
            int X = GetSystemMetrics(76); Form bar = null; After(2600, delegate { bar = new Quiet(); bar.Text = "Loading"; bar.StartPosition = FormStartPosition.Manual; bar.Location = new Point(X, 700); bar.Size = new Size(315, 74); bar.Controls.Add(new ProgressBar()); bar.Show(); hBar = (long)bar.Handle; });
            After(2900, delegate { Location = new Point(X - 890, 300); Size = new Size(900, 560); Thread.Sleep(280); }); After(3300, delegate { hBar = 0; bar.Close(); Hide(); }); After(3600, delegate { Show(); Location = new Point(X - 890, 300); });
            After(4200, delegate { RecreateHandle(); Location = new Point(X - 690, 300); Size = new Size(700, 560); Say("N2 " + Handle + " " + Left + " " + seen); });
            HandleCreated += delegate { hMain = (long)Handle; };
            var eye = new Thread(delegate () { var sw = Stopwatch.StartNew(); double was = 0, from = 0, sum = 0, key = 0; bool vis = false; while (!stop) { Thread.Sleep(2); double t = sw.Elapsed.TotalMilliseconds; long m = Interlocked.Read(ref hMain), b = Interlocked.Read(ref hBar); bool v = InSight(m) || InSight(b);
                if (v || vis) sum += t - was; if (v && !vis) from = t; if (vis && !v) Say("V " + (int)from + " " + (int)(t - from)); vis = v; if ((long)GetForegroundWindow() == m) key += t - was; was = t; seen = (int)sum; front = (int)key; } }); eye.IsBackground = true; eye.Start();
            if (says) After(1000, delegate { After(2500, delegate { PostMessageW(FindWindowW("#32770", "Fake emulator says"), 0x0010, IntPtr.Zero, IntPtr.Zero); }); MessageBox.Show("Can't find \"sfiii3nr1\" \u00e9", "Fake emulator says"); Say("A"); });
            var o = new System.Windows.Forms.Timer(); o.Interval = 6500; o.Tick += delegate { o.Stop(); Say("S " + seen + " " + front); }; o.Start();
        }
        Shown += delegate { Say("F " + Handle + " " + Process.GetCurrentProcess().Id); };
        FormClosing += delegate { Rectangle r; Say("C " + Left + " " + Top + " " + Width + " " + Height + " " + GetWindowRgnBox(Handle, out r)); stop = true; };
    }
    class Quiet : Form { protected override bool ShowWithoutActivation { get { return true; } } }
    static void After(int ms, Action f) { var t = new System.Windows.Forms.Timer(); t.Interval = ms; t.Tick += delegate { t.Stop(); f(); }; t.Start(); }
    [STAThread] public static void Main() {
        var a = Environment.GetCommandLineArgs(); string last = a[a.Length - 1]; grab = last == "grab"; says = last == "says"; start = grab || says || last == "start";
        long m = (long)VirtualAlloc((IntPtr)0x20000000, (IntPtr)(P * H + 4096), 0x3000, 4), px = m + 4096;           // low, as a 32-bit program's memory
        int[] shape = { W, H, 255, P, W, 2, H }; for (int i = 0; i < 7; i++) Marshal.WriteInt32((IntPtr)(m + i * 4), shape[i]);
        if (last != "empty") Marshal.WriteInt32((IntPtr)(m + 64), (int)px);
        // its inputs, as FBNeo has them: a list (68 bytes each, with the place of the value), and a table with the names in the same order.
        // On the way there: a table of another game that shares the first few places
        long li = (long)VirtualAlloc((IntPtr)0x21000000, (IntPtr)65536, 0x3000, 4), tb = li + 16384, nm = li + 32768, va = li + 8192; int ni = 0;
        string[] real = { "Coin", "Start", "Up", "Down", "Left", "Right", "Weak Punch", "Medium Punch", "Strong Punch", "Weak Kick", "Medium Kick", "Strong Kick" };
        Action<long, int, string> put = delegate (long tab, int k, string text) { foreach (char c in text) Marshal.WriteByte((IntPtr)(nm + ni++), (byte)c); ni++; Marshal.WriteInt32((IntPtr)(tab + k * 16), (int)(nm + ni - text.Length - 1)); Marshal.WriteByte((IntPtr)(tab + k * 16 + 4), 1); Marshal.WriteInt32((IntPtr)(tab + k * 16 + 8), (int)(va + k)); };
        for (int k = 0; k < 9; k++) put(tb, k, "P1 Wrong " + k);
        for (int k = 0; k < 24; k++) { put(tb + 512, k, "P" + (k / 12 + 1) + " " + real[k % 12]); Marshal.WriteInt16((IntPtr)(li + 64 + k * 68), 0x0102); Marshal.WriteInt32((IntPtr)(li + 64 + k * 68 + 4), (int)(va + k)); }
        Marshal.WriteInt32((IntPtr)li, (int)(li + 64));
        Say("M " + (long)Process.GetCurrentProcess().MainModule.BaseAddress + " " + m + " " + (m + 64) + " " + li + " " + tb + " " + nm);
        var t = new Thread(delegate () {
            var tm = CreateWaitableTimerExW(IntPtr.Zero, IntPtr.Zero, 2, 0x1F0003); var row = new short[W]; var sw = Stopwatch.StartNew(); double next = 0; int n = 0;
            while (!stop) {
                next += 1000 / 59.6; long due = -(long)((next - sw.Elapsed.TotalMilliseconds) * 10000); if (due < 0) { SetWaitableTimer(tm, ref due, 0, IntPtr.Zero, IntPtr.Zero, false); WaitForSingleObject(tm, 50); }
                n++; short c = (short)(n * 40503); Marshal.WriteInt32((IntPtr)(m + 72), n);
                for (int k = 0; k < 20; k++) Marshal.WriteByte((IntPtr)(va + k / 10 * 12 + 2 + k % 10), (byte)((last == "calm" ? (n + k / 10 * 5) / 10 * 40503 & (n / 10 % 3 == 0 ? 0xFFFF : 0xF) : (ushort)c) >> (k % 16) & 1)); for (int i = 0; i < W; i++) row[i] = c;
                long go = Stopwatch.Frequency / 1000000 * 3;                                                      // about 0.7 ms for a picture
                for (int y = 0; y < H; y++) { Marshal.Copy(row, 0, (IntPtr)(px + y * P), W); long s = Stopwatch.GetTimestamp(); while (Stopwatch.GetTimestamp() - s < go) { } }
            }
        }); t.IsBackground = true; t.Priority = ThreadPriority.AboveNormal; if (last != "empty") t.Start();
        Application.Run(new FcFakePic(last == "tall"));
        // "slow": like the real one closing: its memory can't be read any more while Windows still calls it running
        if (last == "slow") { uint was; Thread.Sleep(60); VirtualProtect((IntPtr)m, (IntPtr)(P * H + 4096), 1, out was); Thread.Sleep(900); }
    }
}
