using System; using System.Runtime.InteropServices;
// Mutes (or unmutes) one program in the Windows sound mixer, by process id. For the tests at night.
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDE { }
[ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IEnumr { int n1(); [PreserveSig] int GetDefaultAudioEndpoint(int f, int r, out IDev d); }
[ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IDev { [PreserveSig] int Activate(ref Guid id, int ctx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o); }
[ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IMgr2 { int a(); int b(); [PreserveSig] int GetSessionEnumerator(out ISessE e); }
[ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface ISessE { [PreserveSig] int GetCount(out int n); [PreserveSig] int GetSession(int i, out ISess2 s); }
[ComImport, Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface ISess2 { int a(); int b(); int c(); int d(); int e(); int f(); int g(); int h(); int i(); int j(); int k(); [PreserveSig] int GetProcessId(out uint pid); }
[ComImport, Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IVol { [PreserveSig] int SetMasterVolume(float v, ref Guid c); [PreserveSig] int GetMasterVolume(out float v); [PreserveSig] int SetMute(bool m, ref Guid c); [PreserveSig] int GetMute(out bool m); }
[ComImport, Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IMeter { [PreserveSig] int GetPeakValue(out float p); }
public static class FcMute {
    static string Each(int pid, Func<ISess2, string> f) {
        var e = (IEnumr)new MMDE(); IDev d; e.GetDefaultAudioEndpoint(0, 1, out d); var g = typeof(IMgr2).GUID; object o; d.Activate(ref g, 23, IntPtr.Zero, out o);
        ISessE l; ((IMgr2)o).GetSessionEnumerator(out l); int n; l.GetCount(out n); string r = "none";
        for (int i = 0; i < n; i++) { ISess2 s; l.GetSession(i, out s); uint p; s.GetProcessId(out p); if (p == pid) r = f(s); } return r;
    }
    public static string Set(int pid, bool on) { return Each(pid, s => { var v = (IVol)s; var c = Guid.Empty; bool was, now; v.GetMute(out was); v.SetMute(on, ref c); v.GetMute(out now); return "ok was " + was + " now " + now; }); }
    // the loudest the program was over some seconds: is there sound at all?
    public static string Peak(int pid, int ms) { return Each(pid, s => { var m = (IMeter)s; float top = 0; int hits = 0, k = 0; for (int t = 0; t < ms; t += 20, k++) { float p; m.GetPeakValue(out p); if (p > 0.001) hits++; top = Math.Max(top, p); System.Threading.Thread.Sleep(20); } return "peak " + top.ToString("0.000") + " heard " + (100 * hits / k) + "%"; }); }
}
