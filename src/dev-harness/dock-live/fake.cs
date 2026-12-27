// a stand-in emulator, off the screen: a bordered window that repaints 60 times a second
using System; using System.Drawing; using System.Windows.Forms;
public class FcFakeEmu : Form {
    int n;
    protected override bool ShowWithoutActivation { get { return true; } }
    public FcFakeEmu() {
        Text = "Fake emulator"; DoubleBuffered = true; StartPosition = FormStartPosition.Manual; Location = new Point(-6000, 300); Size = new Size(700, 560);
        var t = new Timer(); t.Interval = 16; t.Tick += delegate { n++; Invalidate(); }; t.Start();
        // "load" as the last start-up argument: 6 seconds of reading the game first, like the real one
        var arg = Environment.GetCommandLineArgs();
        if (arg[arg.Length - 1] == "load") {
            Text = "Fake emulator [no game loaded]";
            var done = new Timer(); done.Interval = 6000; done.Tick += delegate {
                done.Stop(); Text = "Fake emulator, the game"; FormBorderStyle = FormBorderStyle.None; FormBorderStyle = FormBorderStyle.Sizable;
                Size = new Size(180, 60); RecreateHandle(); Console.Out.WriteLine("N " + Handle); Console.Out.Flush();
                var big = new Timer(); big.Interval = 150; big.Tick += delegate { big.Stop(); Location = new Point(-5500, 350); Size = new Size(900, 700); }; big.Start();
            }; done.Start();
        }
        Shown += delegate { Console.Out.WriteLine("F " + Handle + " " + System.Diagnostics.Process.GetCurrentProcess().Id); Console.Out.Flush(); };
    }
    protected override void OnPaint(PaintEventArgs e) { e.Graphics.Clear(Color.FromArgb(90, n * 7 % 256, 160)); }
    [STAThread] public static void Main() { Go(); }
    public static void Go() { Application.Run(new FcFakeEmu()); }
}
