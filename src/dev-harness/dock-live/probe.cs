using System; using System.Collections.Generic; using System.Diagnostics; using System.Runtime.InteropServices; using System.Text;
// Looks (read-only) for the emulator's finished picture: pointers inside the exe to memory that holds a changing image.
public static class FcProbe {
    [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint a, bool i, int pid);
    [DllImport("kernel32.dll")] static extern bool ReadProcessMemory(IntPtr h, IntPtr at, byte[] b, IntPtr n, out IntPtr r);
    [DllImport("kernel32.dll")] static extern IntPtr VirtualQueryEx(IntPtr h, IntPtr at, out MBI m, IntPtr len);
    [StructLayout(LayoutKind.Sequential)] struct MBI { public IntPtr Base, AllocBase; public uint AllocProt; public IntPtr Size; public uint State, Prot, Type; }
    static IntPtr h; static byte[] R(long at, int n) { var b = new byte[n]; IntPtr r; return ReadProcessMemory(h, (IntPtr)at, b, (IntPtr)n, out r) && (long)r == n ? b : null; }
    public static string Dump(int pid, long off, int n) {
        var p = Process.GetProcessById(pid); h = OpenProcess(0x1010 | 0x400, false, pid); long mb = (long)p.MainModule.BaseAddress; var b = R(mb + off, n * 4); var s = new StringBuilder("base " + mb.ToString("x") + "\n");
        for (int i = 0; i < n; i++) { uint v = BitConverter.ToUInt32(b, i * 4); if (v == 0) continue; s.Append((off + i * 4).ToString("x") + " = " + v.ToString("x") + " (" + (int)v + ")\n"); } return s.ToString();
    }
    // every pointer in the exe's data to a readable block of at least `need` bytes that changes from one moment to the next
    public static string Find(int pid, int need) {
        var p = Process.GetProcessById(pid); h = OpenProcess(0x1010 | 0x400, false, pid); long mb = (long)p.MainModule.BaseAddress; int ms = p.MainModule.ModuleMemorySize;
        var reg = new List<long[]>(); long at = 0; MBI m;
        while (VirtualQueryEx(h, (IntPtr)at, out m, (IntPtr)Marshal.SizeOf(typeof(MBI))) != IntPtr.Zero) { long b = (long)m.Base, s = (long)m.Size; if (m.State == 0x1000 && (m.Prot == 4 || m.Prot == 0x40) && s >= need && !(b >= mb && b < mb + ms)) reg.Add(new[] { b, b + s }); if (s <= 0) break; at = b + s; if (at >= 0xFFFFFFFFL) break; }
        var cand = new SortedDictionary<long, List<long>>();
        for (long a = mb + 0xE03000; a < mb + 0x6E12000; a += 0x10000) { var blk = R(a, (int)Math.Min(0x10000, mb + 0x6E12000 - a)); if (blk == null) continue;
            for (int o = 0; o + 4 <= blk.Length; o += 4) { long v = BitConverter.ToUInt32(blk, o); if (v < 0x10000) continue; foreach (var r in reg) if (v >= r[0] && v + need <= r[1]) { List<long> l; if (!cand.TryGetValue(v, out l)) cand[v] = l = new List<long>(); if (l.Count < 6) l.Add(a + o - mb); break; } } }
        var one = new Dictionary<long, byte[]>(); foreach (var c in cand.Keys) one[c] = R(c, need); System.Threading.Thread.Sleep(400);
        var sb = new StringBuilder("regions " + reg.Count + " pointers " + cand.Count + "\n");
        foreach (var c in cand) { var a = one[c.Key]; var b = R(c.Key, need); if (a == null || b == null) continue; int diff = 0, zero = 0; var cols = new HashSet<int>(); for (int i = 0; i + 4 <= need; i += 4) { int x = BitConverter.ToInt32(a, i), y = BitConverter.ToInt32(b, i); if (x != y) diff++; if (x == 0) zero++; if (cols.Count < 5000) cols.Add(x); }
            if (diff < need / 4 / 50) continue; sb.Append(c.Key.ToString("x") + " changed " + (400 * diff / need) + "% zero " + (400 * zero / need) + "% kinds " + cols.Count + " at " + string.Join(",", c.Value.ConvertAll(z => z.ToString("x"))) + "\n"); }
        return sb.ToString();
    }
    public static bool Save(int pid, long at, int n, string file) { h = OpenProcess(0x1010 | 0x400, false, pid); var b = R(at, n); if (b == null) return false; System.IO.File.WriteAllBytes(file, b); return true; }
}
