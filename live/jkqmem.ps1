param(
  [Parameter(Mandatory=$true)][string]$Action,
  [int]$ProcId = 0,
  [string]$Addr = '0',
  [int]$Len = 64,
  [string]$Text = '',
  [string]$Value = '0',
  [int]$Limit = 40,
  [string]$Start = '0',
  [string]$End = '0',
  [switch]$AllRegions,
  [switch]$WritableOnly
)

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

public static class Mem {
    const uint PROCESS_QUERY_INFORMATION = 0x0400;
    const uint PROCESS_VM_READ = 0x0010;
    const uint PROCESS_VM_WRITE = 0x0020;
    const uint PROCESS_VM_OPERATION = 0x0008;

    [DllImport("kernel32.dll", SetLastError=true)]
    static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool ReadProcessMemory(IntPtr h, IntPtr addr, byte[] buf, IntPtr size, out IntPtr read);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern int VirtualQueryEx(IntPtr h, IntPtr addr, out MBI mbi, IntPtr len);

    [StructLayout(LayoutKind.Sequential)]
    public struct MBI {
        public IntPtr BaseAddress;
        public IntPtr AllocationBase;
        public uint AllocationProtect;
        public uint Alignment1;
        public IntPtr RegionSize;
        public uint State;
        public uint Protect;
        public uint Type;
        public uint Alignment2;
    }

    static IntPtr h;

    public static string Open(int pid) {
        h = OpenProcess(PROCESS_QUERY_INFORMATION | PROCESS_VM_READ | PROCESS_VM_WRITE | PROCESS_VM_OPERATION, false, pid);
        if (h == IntPtr.Zero) return "OPEN_FAILED err=" + Marshal.GetLastWin32Error();
        return "OPEN_OK";
    }

    public class Region { public long Base; public long Size; public uint Protect; public uint Type; }

    public static List<Region> Regions() {
        var list = new List<Region>();
        long addr = 0;
        long max = 0x7FFFFFFF0000L;
        MBI m;
        while (addr < max) {
            long qa = VirtualQueryEx(h, (IntPtr)addr, out m, (IntPtr)Marshal.SizeOf(typeof(MBI)));
            if (qa == 0) break;
            long baseAddr = m.BaseAddress.ToInt64();
            long size = m.RegionSize.ToInt64();
            if (size <= 0) break;
            if (m.State == 0x1000) { // MEM_COMMIT
                var r = new Region();
                r.Base = baseAddr; r.Size = size; r.Protect = m.Protect; r.Type = m.Type;
                list.Add(r);
            }
            long next = baseAddr + size;
            if (next <= addr) break;
            addr = next;
        }
        return list;
    }

    public static byte[] Read(long addr, int len) {
        byte[] buf = new byte[len];
        IntPtr got;
        if (!ReadProcessMemory(h, (IntPtr)addr, buf, (IntPtr)len, out got)) {
            int n = (int)got.ToInt64();
            if (n <= 0) return null;
            if (n > buf.Length) n = buf.Length;
            byte[] part = new byte[n];
            Array.Copy(buf, part, n);
            return part;
        }
        return buf;
    }

    // scan for byte pattern with mask (1 = must match)
    public static List<long> ScanBytes(byte[] pat, byte[] mask, long start, long end, int limit, bool allRegions) {
        var hits = new List<long>();
        var regions = Regions();
        const int CHUNK = 8 * 1024 * 1024;
        foreach (var r in regions) {
            long rs = r.Base, re = r.Base + r.Size;
            if (re <= start || rs >= end) continue;
            if (!allRegions) {
                uint p = r.Protect;
                bool rw = (p == 4 || p == 8 || p == 0x40 || p == 0x80);
                bool img = (r.Type == 0x1000000);
                if (!rw && !img) continue;
            }
            if (rs < start) rs = start;
            if (re > end) re = end;
            byte[] buf = new byte[CHUNK + pat.Length];
            for (long off = rs; off < re; off += CHUNK) {
                int want = (int)Math.Min(CHUNK + pat.Length, re - off);
                if (want < pat.Length) break;
                IntPtr got;
                if (!ReadProcessMemory(h, (IntPtr)off, buf, (IntPtr)want, out got)) {
                    int n = (int)got.ToInt64();
                    if (n < pat.Length) continue;
                    want = n;
                }
                int lim = want - pat.Length;
                for (int i = 0; i <= lim; i++) {
                    bool ok = true;
                    for (int j = 0; j < pat.Length; j++) {
                        if (mask != null && mask[j] == 0) continue;
                        if (buf[i + j] != pat[j]) { ok = false; break; }
                    }
                    if (ok) {
                        hits.Add(off + i);
                        if (hits.Count >= limit) return hits;
                    }
                }
            }
        }
        return hits;
    }

    // single pass: report every 8-byte-aligned qword whose value is in the target set
    public static List<string> ScanPtrs(long[] targets, long start, long end, int limit) {
        var set = new System.Collections.Generic.HashSet<long>(targets);
        var hits = new List<string>();
        var regions = Regions();
        foreach (var r in regions) {
            long rs = r.Base, re = r.Base + r.Size;
            if (re <= start || rs >= end) continue;
            uint p = r.Protect;
            bool rw = (p == 4 || p == 8 || p == 0x40 || p == 0x80);
            bool img = (r.Type == 0x1000000);
            if (!rw && !img) continue;
            if (rs < start) rs = start;
            if (re > end) re = end;
            int want = (int)Math.Min(re - rs, 64L * 1024 * 1024);
            byte[] buf = new byte[want];
            IntPtr got;
            long o = rs;
            while (o < re) {
                int len = (int)Math.Min((long)want, re - o);
                if (!ReadProcessMemory(h, (IntPtr)o, buf, (IntPtr)len, out got)) {
                    len = (int)got.ToInt64();
                    if (len <= 0) { o += 0x1000; continue; }
                }
                for (int i = 0; i + 8 <= len; i += 8) {
                    long v = BitConverter.ToInt64(buf, i);
                    if (set.Contains(v)) {
                        hits.Add(((o + i).ToString("x12") + " -> " + v.ToString("x12")));
                        if (hits.Count >= limit) return hits;
                    }
                }
                o += len;
            }
        }
        return hits;
    }

    public static string TryMonoString(long s, int minLen, int maxLen) {
        byte[] b = Read(s, 16 + 4 + maxLen * 2 + 2);
        if (b == null || b.Length < 24) return null;
        int len = BitConverter.ToInt32(b, 16);
        if (len < minLen || len > maxLen) return null;
        var sb = new StringBuilder();
        for (int i = 0; i < len; i++) {
            char c = (char)BitConverter.ToUInt16(b, 20 + i * 2);
            bool ok = (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_' || c == '-' || c == '.';
            if (!ok) return null;
            sb.Append(c);
        }
        return sb.ToString();
    }

    // read a MonoString verbatim - any characters, not just [a-z0-9_.-] like TryMonoString
    public static string ReadStr(long s, int maxLen) {
        byte[] b = Read(s, 16 + 4 + maxLen * 2);
        if (b == null || b.Length < 24) return null;
        int len = BitConverter.ToInt32(b, 16);
        if (len < 0 || len > maxLen) return null;
        if (b.Length < 20 + len * 2) return null;
        return Encoding.Unicode.GetString(b, 20, len * 2);
    }

    static bool LooksLikePtr(long v) { return v >= 0x10000 && v < 0x7fffffffffffL; }

    // scan heap for ItemToken-shaped objects:
    //   +0 klass ptr, +16 ushort Id, +18 bool IsWeapon, +24 string ItemId, +60 int Amount
    public static List<string> FindTokens(int limit, int amountOffset) {
        var res = new List<string>();
        foreach (var r in Regions()) {
            if (r.Size <= 0) continue;
            uint p = r.Protect;
            bool rw = (p == 4 || p == 8 || p == 0x40 || p == 0x80);
            if (!rw) continue;
            long o = r.Base, end = r.Base + r.Size;
            while (o < end) {
                int len = (int)Math.Min(8L * 1024 * 1024, end - o);
                byte[] buf = Read(o, len);
                if (buf == null) { o += 0x10000; continue; }
                int max = buf.Length - (amountOffset + 4);
                for (int i = 0; i + 0x20 < buf.Length && i <= max; i += 8) {
                    int id = BitConverter.ToUInt16(buf, i + 16);
                    if (id == 0 || id > 4095) continue;
                    if (buf[i + 18] > 1) continue;
                    long s = BitConverter.ToInt64(buf, i + 24);
                    if (!LooksLikePtr(s)) continue;
                    long k = BitConverter.ToInt64(buf, i);
                    if (!LooksLikePtr(k)) continue;
                    string txt = TryMonoString(s, 3, 40);
                    if (txt == null) continue;
                    // ItemToken carries a 16-byte Guid between ItemId and Acquisition;
                    // reject shapes whose +32/+40 slots are pointers (other classes).
                    if (LooksLikePtr(BitConverter.ToInt64(buf, i + 32))) continue;
                    if (LooksLikePtr(BitConverter.ToInt64(buf, i + 40))) continue;
                    int amount = BitConverter.ToInt32(buf, i + amountOffset);
                    if (amount < -1 || amount > 100000000) continue;
                    res.Add(string.Format("{0:x12} klass={1:x12} id={2} amt={3} item={4} str={5:x12}",
                        o + i, k, id, amount, txt, s));
                    if (res.Count >= limit) return res;
                }
                o += buf.Length;
            }
        }
        return res;
    }

    // enumerate objects (aligned qwords == klass) and their first fields
    public static List<string> ObjectsOfKlass(long klass, int limit) {
        var res = new List<string>();
        foreach (var r in Regions()) {
            uint p = r.Protect;
            if (!(p == 4 || p == 8 || p == 0x40 || p == 0x80)) continue;
            long o = r.Base, end = r.Base + r.Size;
            while (o < end) {
                int len = (int)Math.Min(8L * 1024 * 1024, end - o);
                byte[] buf = Read(o, len);
                if (buf == null) { o += 0x10000; continue; }
                for (int i = 0; i + 8 <= buf.Length; i += 8) {
                    if (BitConverter.ToInt64(buf, i) == klass) {
                        res.Add((o + i).ToString("x12"));
                        if (res.Count >= limit) return res;
                    }
                }
                o += buf.Length;
            }
        }
        return res;
    }

    static string TryMonoStringExact(long s, int minLen, int maxLen, string prefix) {
        string t = TryMonoString(s, minLen, maxLen);
        if (t == null) return null;
        if (prefix != null && !t.StartsWith(prefix)) return null;
        return t;
    }

    // find int32 == value, and for each hit look +-radius for a pointer to an
    // "item_*"/prefix MonoString; report the hit and where that pointer sits.
    public static List<string> AnchorAmount(int value, string prefix, int radius, int limit) {
        var res = new List<string>();
        byte[] pat = BitConverter.GetBytes(value);
        foreach (var r in Regions()) {
            uint p = r.Protect;
            if (!(p == 4 || p == 8 || p == 0x40 || p == 0x80)) continue;
            long o = r.Base, end = r.Base + r.Size;
            while (o < end) {
                int len = (int)Math.Min(8L * 1024 * 1024, end - o);
                byte[] buf = Read(o, len);
                if (buf == null) { o += 0x10000; continue; }
                for (int i = 0; i + 4 <= buf.Length; i++) {
                    if (buf[i] != pat[0] || buf[i+1] != pat[1] || buf[i+2] != pat[2] || buf[i+3] != pat[3]) continue;
                    long hit = o + i;
                    int lo = Math.Max(0, (i - radius) & ~7);
                    int hi = Math.Min(buf.Length - 8, (i + radius));
                    for (int q = lo; q <= hi; q += 8) {
                        long v = BitConverter.ToInt64(buf, q);
                        if (!LooksLikePtr(v)) continue;
                        string txt = TryMonoStringExact(v, 3, 48, prefix);
                        if (txt == null) continue;
                        res.Add(string.Format("hit={0:x12} value={1} field={2:x12} delta={3} item={4}",
                            hit, value, o + q, (o + q) - hit, txt));
                        if (res.Count >= limit) return res;
                        break;
                    }
                }
                o += buf.Length;
            }
        }
        return res;
    }

    // scan ASCII "item_*" records and report which ones carry `value` as an int32
    // within the first 0x60 bytes after the id string.
    public static List<string> ItemAmounts(int value, int limit) {
        var res = new List<string>();
        byte[] pat = System.Text.Encoding.ASCII.GetBytes("item_");
        foreach (var r in Regions()) {
            uint p = r.Protect;
            if (!(p == 4 || p == 8 || p == 0x40 || p == 0x80)) continue;
            long o = r.Base, end = r.Base + r.Size;
            while (o < end) {
                int len = (int)Math.Min(8L * 1024 * 1024, end - o);
                byte[] buf = Read(o, len);
                if (buf == null) { o += 0x10000; continue; }
                for (int i = 1; i + 8 < buf.Length; i++) {
                    if (buf[i] != 'i' || buf[i+1] != 't' || buf[i+2] != 'e' || buf[i+3] != 'm' || buf[i+4] != '_') continue;
                    int slen = buf[i-1];
                    if (slen < 5 || slen > 60 || i + slen + 8 >= buf.Length) continue;
                    bool ok = true;
                    for (int j = 0; j < slen; j++) {
                        byte c = buf[i + j];
                        if (!((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_')) { ok = false; break; }
                    }
                    if (!ok) continue;
                    string id = System.Text.Encoding.ASCII.GetString(buf, i, slen);
                    for (int d = 0; d + 4 <= 0x60 && i + slen + d + 4 <= buf.Length; d += 4) {
                        int v = BitConverter.ToInt32(buf, i + slen + d);
                        if (v != value) continue;
                        res.Add(string.Format("id={0} idaddr={1:x12} amount_at={2:x12} off=+{3}", id, o + i - 1, o + i + slen + d, slen + d));
                        if (res.Count >= limit) return res;
                    }
                }
                o += buf.Length;
            }
        }
        return res;
    }

    // For an object base, report each pointer field that looks like List<T>:
    //   p -> {klass, sync, T[] _items, int _size, int _version}
    public static List<string> ListFields(long baseAddr) {
        var res = new List<string>();
        byte[] obj = Read(baseAddr, 0x400);
        if (obj == null) return res;
        for (int off = 0x10; off + 8 <= obj.Length; off += 8) {
            long p = BitConverter.ToInt64(obj, off);
            if (!LooksLikePtr(p)) continue;
            byte[] hdr = Read(p, 0x20);
            if (hdr == null || hdr.Length < 0x20) continue;
            long items = BitConverter.ToInt64(hdr, 0x10);
            int size = BitConverter.ToInt32(hdr, 0x18);
            if (size < 0 || size > 300) continue;
            if (!LooksLikePtr(items)) continue;
            byte[] arr = Read(items, 0x28);
            if (arr == null || arr.Length < 0x28) continue;
            int maxLen = BitConverter.ToInt32(arr, 0x18);
            if (maxLen < size || maxLen > 3000) continue;
            long elem0 = BitConverter.ToInt64(arr, 0x20);
            string elem = "-";
            if (LooksLikePtr(elem0)) {
                byte[] e = Read(elem0, 0x80);
                if (e != null && e.Length >= 0x80) {
                    long klass = BitConverter.ToInt64(e, 0);
                    elem = string.Format("elem0={0:x12} klass={1:x12}", elem0, klass);
                }
            }
            res.Add(string.Format("field+{0:x3} list={1:x12} items={2:x12} size={3} max={4} {5}",
                off, p, items, size, maxLen, elem));
        }
        return res;
    }

    // enumerate ItemToken objects: klass at +0, ItemId string at +0x10,
    // then report candidate integer fields
    public static List<string> TokenList(long klass, int limit) {
        var res = new List<string>();
        foreach (var r in Regions()) {
            uint p = r.Protect;
            if (!(p == 4 || p == 8 || p == 0x40 || p == 0x80)) continue;
            long o = r.Base, end = r.Base + r.Size;
            while (o < end) {
                int len = (int)Math.Min(8L * 1024 * 1024, end - o);
                byte[] buf = Read(o, len);
                if (buf == null) { o += 0x10000; continue; }
                for (int i = 0; i + 0x80 <= buf.Length; i += 8) {
                    if (BitConverter.ToInt64(buf, i) != klass) continue;
                    long sp = BitConverter.ToInt64(buf, i + 0x10);
                    string id = LooksLikePtr(sp) ? TryMonoString(sp, 3, 60) : null;
                    if (id == null) continue;
                    res.Add(string.Format("{0:x12} id={1} f30={2} f34={3} f38={4} f3c={5} f40={6} f44={7} f48={8} f4c={9} f50={10} f54={11}",
                        o + i, id,
                        BitConverter.ToInt32(buf, i + 0x30), BitConverter.ToInt32(buf, i + 0x34),
                        BitConverter.ToInt32(buf, i + 0x38), BitConverter.ToInt32(buf, i + 0x3c),
                        BitConverter.ToInt32(buf, i + 0x40), BitConverter.ToInt32(buf, i + 0x44),
                        BitConverter.ToInt32(buf, i + 0x48), BitConverter.ToInt32(buf, i + 0x4c),
                        BitConverter.ToInt32(buf, i + 0x50), BitConverter.ToInt32(buf, i + 0x54)));
                    if (res.Count >= limit) return res;
                }
                o += buf.Length;
            }
        }
        return res;
    }

    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool WriteProcessMemory(IntPtr h, IntPtr addr, byte[] buf, IntPtr size, out IntPtr written);

    public static string WriteInt(long addr, int value) {
        byte[] b = BitConverter.GetBytes(value);
        IntPtr written;
        bool ok = WriteProcessMemory(h, (IntPtr)addr, b, (IntPtr)4, out written);
        return ok ? "OK" : ("FAIL err=" + Marshal.GetLastWin32Error());
    }

    // write int32 at base+offset for every object whose first qword == klass
    public static List<string> WriteFieldOfKlass(long klass, int offset, int value, int limit) {
        var res = new List<string>();
        foreach (var r in Regions()) {
            uint p = r.Protect;
            if (!(p == 4 || p == 8 || p == 0x40 || p == 0x80)) continue;
            long o = r.Base, end = r.Base + r.Size;
            while (o < end) {
                int len = (int)Math.Min(8L * 1024 * 1024, end - o);
                byte[] buf = Read(o, len);
                if (buf == null) { o += 0x10000; continue; }
                for (int i = 0; i + 8 <= buf.Length; i += 8) {
                    if (BitConverter.ToInt64(buf, i) != klass) continue;
                    long fieldAddr = o + i + offset;
                    res.Add(fieldAddr.ToString("x12") + " " + WriteInt(fieldAddr, value));
                    if (res.Count >= limit) return res;
                }
                o += buf.Length;
            }
        }
        return res;
    }

    // write int32 at +0x40 of every ItemToken of `klass` whose ItemId == id
    public static List<string> SetTokenAmount(long klass, string id, int value, int limit) {
        var res = new List<string>();
        foreach (var r in Regions()) {
            uint p = r.Protect;
            if (!(p == 4 || p == 8 || p == 0x40 || p == 0x80)) continue;
            long o = r.Base, end = r.Base + r.Size;
            while (o < end) {
                int len = (int)Math.Min(8L * 1024 * 1024, end - o);
                byte[] buf = Read(o, len);
                if (buf == null) { o += 0x10000; continue; }
                for (int i = 0; i + 0x80 <= buf.Length; i += 8) {
                    if (BitConverter.ToInt64(buf, i) != klass) continue;
                    long sp = BitConverter.ToInt64(buf, i + 0x10);
                    if (!LooksLikePtr(sp)) continue;
                    string sid = TryMonoString(sp, 3, 60);
                    if (sid != id) continue;
                    long a = o + i + 0x40;
                    res.Add(a.ToString("x12") + " " + WriteInt(a, value));
                    if (res.Count >= limit) return res;
                }
                o += buf.Length;
            }
        }
        return res;
    }

    // tag every ItemToken copy of `id` with value = base + index, to identify the live copy
    public static List<string> TagTokenCopies(long klass, string id, int baseValue, int limit) {
        var res = new List<string>();
        int idx = 0;
        foreach (var r in Regions()) {
            uint p = r.Protect;
            if (!(p == 4 || p == 8 || p == 0x40 || p == 0x80)) continue;
            long o = r.Base, end = r.Base + r.Size;
            while (o < end) {
                int len = (int)Math.Min(8L * 1024 * 1024, end - o);
                byte[] buf = Read(o, len);
                if (buf == null) { o += 0x10000; continue; }
                for (int i = 0; i + 0x80 <= buf.Length; i += 8) {
                    if (BitConverter.ToInt64(buf, i) != klass) continue;
                    long sp = BitConverter.ToInt64(buf, i + 0x10);
                    if (!LooksLikePtr(sp)) continue;
                    string sid = TryMonoString(sp, 3, 60);
                    if (sid != id) continue;
                    long a = o + i + 0x40;
                    int v = baseValue + idx;
                    WriteInt(a, v);
                    res.Add(string.Format("idx={0} addr={1:x12} wrote={2}", idx, a, v));
                    idx++;
                    if (idx >= limit) return res;
                }
                o += buf.Length;
            }
        }
        return res;
    }

    // sample each instance twice and report which ones mutate (the live one ticks)
    public static List<string> LiveDetect(long klass, int waitMs, int size) {
        var addrs = ObjectsOfKlass(klass, 200);
        var first = new List<byte[]>();
        foreach (var a in addrs) first.Add(Read(Convert.ToInt64(a, 16), size));
        System.Threading.Thread.Sleep(waitMs);
        var res = new List<string>();
        for (int i = 0; i < addrs.Count; i++) {
            long a = Convert.ToInt64(addrs[i], 16);
            byte[] b = Read(a, size);
            byte[] f = first[i];
            if (b == null || f == null) continue;
            int changed = 0;
            for (int j = 0; j < Math.Min(b.Length, f.Length); j++) if (b[j] != f[j]) changed++;
            if (changed > 0) res.Add(string.Format("{0} changed_bytes={1}", addrs[i], changed));
        }
        return res;
    }

    // walk SaveFile+0x10 (List<ItemToken>) and print each token's id and amount
    public static List<string> SaveItems(long saveFile, int limit) {
        var res = new List<string>();
        byte[] obj = Read(saveFile, 0x20);
        if (obj == null || obj.Length < 0x20) return res;
        long list = BitConverter.ToInt64(obj, 0x10);
        if (!LooksLikePtr(list)) return res;
        byte[] lh = Read(list, 0x20);
        if (lh == null) return res;
        long items = BitConverter.ToInt64(lh, 0x10);
        int size = BitConverter.ToInt32(lh, 0x18);
        if (!LooksLikePtr(items) || size < 0 || size > 5000) return res;
        byte[] arr = Read(items, 0x20 + size * 8);
        if (arr == null) return res;
        for (int i = 0; i < size; i++) {
            long tok = BitConverter.ToInt64(arr, 0x20 + i * 8);
            if (!LooksLikePtr(tok)) continue;
            byte[] t = Read(tok, 0x48);
            if (t == null || t.Length < 0x48) continue;
            long sp = BitConverter.ToInt64(t, 0x10);
            string id = LooksLikePtr(sp) ? TryMonoString(sp, 3, 60) : null;
            if (id == null) continue;
            int amount = BitConverter.ToInt32(t, 0x40);
            res.Add(string.Format("{0:x12} idx={1} id={2} amount={3}", tok, i, id, amount));
            if (res.Count >= limit) return res;
        }
        return res;
    }

    public static string HexDump(long addr, int len) {
        byte[] b = Read(addr, len);
        if (b == null) return "UNREADABLE";
        var sb = new StringBuilder();
        for (int i = 0; i < b.Length; i += 16) {
            sb.Append((addr + i).ToString("x12")).Append("  ");
            for (int j = 0; j < 16; j++) {
                if (i + j < b.Length) sb.Append(b[i + j].ToString("x2")).Append(' ');
                else sb.Append("   ");
            }
            sb.Append(' ');
            for (int j = 0; j < 16 && i + j < b.Length; j++) {
                byte c = b[i + j];
                sb.Append(c >= 32 && c < 127 ? (char)c : '.');
            }
            sb.Append('\n');
        }
        return sb.ToString();
    }
}
'@

if ($ProcId -eq 0) {
  $ProcId = (Get-Process JKQ -ErrorAction SilentlyContinue).Id
  if (-not $ProcId) { Write-Output 'NO_PROCESS'; exit 1 }
}

$r = [Mem]::Open($ProcId)
Write-Output "$r pid=$ProcId"

function ToLong([string]$s) {
  if ($s -like '0x*') { return [Convert]::ToInt64($s, 16) }
  return [Convert]::ToInt64($s)
}

switch ($Action) {
  'modules' {
    $p = Get-Process -Id $ProcId
    foreach ($m in $p.Modules) {
      Write-Output ("{0:x12} {1,10} {2}" -f $m.BaseAddress.ToInt64(), $m.ModuleMemorySize, $m.ModuleName)
    }
  }
  'regions' {
    foreach ($r in [Mem]::Regions()) {
      $total += $r.Size
      Write-Output ("{0:x12} {1,12} prot={2:x} type={3:x}" -f $r.Base, $r.Size, $r.Protect, $r.Type)
    }
    Write-Output ("TOTAL {0:n0} bytes in {1} regions" -f $total, ([Mem]::Regions().Count))
  }
  'ctx' {
    foreach ($a in ($Text -split ',')) {
      $t = $a.Trim()
      if (-not $t) { continue }
      $x = if ($t -like '0x*') { ToLong $t } else { ToLong ('0x' + $t) }
      Write-Output ("--- {0:x12}" -f $x)
      Write-Output ([Mem]::HexDump($x - 24, 72))
    }
  }
  'setsave' {
    $k = if ($Addr -like '0x*') { ToLong $Addr } else { ToLong ('0x' + $Addr) }
    $off = [Convert]::ToInt32($Text, 16)
    $hits = [Mem]::WriteFieldOfKlass($k, $off, $Len, 60)
    foreach ($h in $hits) { Write-Output $h }
    Write-Output ("HITS {0}" -f $hits.Count)
  }
  'saveitems' {
    $b = if ($Addr -like '0x*') { ToLong $Addr } else { ToLong ('0x' + $Addr) }
    $hits = [Mem]::SaveItems($b, 600)
    foreach ($h in $hits) { Write-Output $h }
    Write-Output ("HITS {0}" -f $hits.Count)
  }
  'livedetect' {
    $k = if ($Addr -like '0x*') { ToLong $Addr } else { ToLong ('0x' + $Addr) }
    $hits = [Mem]::LiveDetect($k, 2500, 0x400)
    foreach ($h in $hits) { Write-Output $h }
    Write-Output ("HITS {0}" -f $hits.Count)
  }
  'seltest' {
    $k = if ($Value) { ToLong $Value } else { ToLong '0x1dfc1d924d0' }
    $hits = [Mem]::TagTokenCopies($k, $Text, $Len, 60)
    foreach ($h in $hits) { Write-Output $h }
    Write-Output ("HITS {0}" -f $hits.Count)
  }
  'setamt' {
    $k = if ($Value) { ToLong $Value } else { ToLong '0x1dfc1d924d0' }
    $hits = [Mem]::SetTokenAmount($k, $Text, $Len, 60)
    foreach ($h in $hits) { Write-Output $h }
    Write-Output ("HITS {0}" -f $hits.Count)
  }
  'toklist' {
    $k = if ($Text) { ToLong $Text } else { ToLong '0x1dfc1d924d0' }
    $hits = [Mem]::TokenList($k, $Limit)
    foreach ($h in $hits) { Write-Output $h }
    Write-Output ("HITS {0}" -f $hits.Count)
  }
  'lists' {
    $b = if ($Addr -like '0x*') { ToLong $Addr } else { ToLong ('0x' + $Addr) }
    $hits = [Mem]::ListFields($b)
    foreach ($h in $hits) { Write-Output $h }
    Write-Output ("HITS {0}" -f $hits.Count)
  }
  'arrayfind' {
    # arrayfind : locate runs of consecutive pointers to item_* strings (the id table)
    $bytes = [Text.Encoding]::Unicode.GetBytes('item_')
    $strHits = [Mem]::ScanBytes($bytes, $null, 0, [long]::MaxValue, 20000, $false)
    Write-Output ("stritems={0}" -f $strHits.Count)
    $seen = @{}
    foreach ($h in $strHits) { $seen[($h - 20)] = 1 }
    $objs = [long[]](@($seen.Keys))
    Write-Output ("string_objects={0}" -f $objs.Length)
    $ptrs = [Mem]::ScanPtrs($objs, 0, [long]::MaxValue, 40000)
    Write-Output ("refs={0}" -f $ptrs.Count)
    $slots = @()
    foreach ($p in $ptrs) { $slots += [Convert]::ToInt64(($p -split ' -> ')[0], 16) }
    $slots = $slots | Sort-Object
    $runStart = -1; $prev = -9; $n = 0
    foreach ($slot in $slots) {
      if ($slot -eq $prev + 8) { $n++ }
      else { if ($n -ge 8) { Write-Output ("run start={0:x12} count={1} end={2:x12}" -f $runStart, $n, $prev) }; $runStart = $slot; $n = 1 }
      $prev = $slot
    }
    if ($n -ge 8) { Write-Output ("run start={0:x12} count={1} end={2:x12}" -f $runStart, $n, $prev) }
  }
  'finditem' {
    # finditem -Text <item_id> : locate ItemToken objects for that id and print amount
    $bytes = [Text.Encoding]::Unicode.GetBytes($Text)
    $strHits = [Mem]::ScanBytes($bytes, $null, 0, [long]::MaxValue, 40, $false)
    if ($strHits.Count -eq 0) { Write-Output 'NO_STRING'; exit 0 }
    $objs = @()
    foreach ($h in $strHits) { $objs += ($h - 20) }
    $ptrs = [Mem]::ScanPtrs([long[]]$objs, 0, [long]::MaxValue, 400)
    Write-Output ("string_copies={0} refs={1}" -f $strHits.Count, $ptrs.Count)
    $n = 0
    foreach ($p in $ptrs) {
      $parts = $p -split ' -> '
      $slot = [Convert]::ToInt64($parts[0], 16)
      $base = $slot - 0x10
      $b = [Mem]::Read($base, 0x60)
      if ($null -eq $b -or $b.Length -lt 0x60) { continue }
      $klass = [BitConverter]::ToInt64($b, 0)
      if ($klass -lt 0x10000) { continue }
      $amt = [BitConverter]::ToInt32($b, 0x40)
      if ($amt -lt -1 -or $amt -gt 100000) { continue }
      $lvl = [BitConverter]::ToInt32($b, 0x3c)
      Write-Output ("token={0:x12} klass={1:x12} amount={2} level={3}" -f $base, $klass, $amt, $lvl)
      $n++
    }
    Write-Output ("TOKENS {0}" -f $n)
  }
  'amts' {
    $hits = [Mem]::ItemAmounts($Len, $Limit)
    foreach ($h in $hits) { Write-Output $h }
    Write-Output ("HITS {0}" -f $hits.Count)
  }
  'findadump' {
    $bytes = [Text.Encoding]::ASCII.GetBytes($Text)
    $s = ToLong $Start; $e = ToLong $End
    if ($e -eq 0) { $e = [long]::MaxValue }
    $hits = [Mem]::ScanBytes($bytes, $null, $s, $e, $Limit, $AllRegions.IsPresent)
    Write-Output ("HITS {0}" -f $hits.Count)
    foreach ($h in $hits) {
      Write-Output ("--- {0:x12}  (pad {1:x})" -f $h, $Len)
      Write-Output ([Mem]::HexDump($h - $Len, ($Len + 0x90 + $bytes.Length)))
    }
  }
  'liststr16' {
    $bytes = [Text.Encoding]::Unicode.GetBytes($Text)
    $s = ToLong $Start; $e = ToLong $End
    if ($e -eq 0) { $e = [long]::MaxValue }
    $hits = [Mem]::ScanBytes($bytes, $null, $s, $e, 3000, $AllRegions.IsPresent)
    $seen = @{}
    foreach ($h in $hits) {
      $obj = $h - 20
      $b = [Mem]::Read($obj + 16, 4)
      if ($null -eq $b -or $b.Length -lt 4) { continue }
      $len = [BitConverter]::ToInt32($b, 0)
      if ($len -lt 1 -or $len -gt 120) { continue }
      $txt = [Mem]::TryMonoString($obj, 1, 120)
      if ($null -eq $txt) { continue }
      if ($seen.ContainsKey($txt)) { continue }
      $seen[$txt] = 1
      Write-Output ("{0:x12} {1}" -f $obj, $txt)
    }
    Write-Output ("STRS {0} of {1} hits" -f $seen.Count, $hits.Count)
  }
  'anchor' {
    $prefix = if ($Text) { $Text } else { 'item_' }
    $hits = [Mem]::AnchorAmount($Len, $prefix, 0x100, $Limit)
    foreach ($h in $hits) { Write-Output $h }
    Write-Output ("HITS {0}" -f $hits.Count)
  }
  'read' {
    Write-Output ([Mem]::HexDump((ToLong $Addr), $Len))
  }
  'scantext' {
    $bytes = [Text.Encoding]::ASCII.GetBytes($Text)
    $s = ToLong $Start; $e = ToLong $End
    if ($e -eq 0) { $e = [long]::MaxValue }
    $hits = [Mem]::ScanBytes($bytes, $null, $s, $e, $Limit, $AllRegions.IsPresent)
    foreach ($h in $hits) { Write-Output ("{0:x12}" -f $h) }
    Write-Output ("HITS {0}" -f $hits.Count)
  }
  'scanu16' {
    $bytes = [Text.Encoding]::Unicode.GetBytes($Text)
    $s = ToLong $Start; $e = ToLong $End
    if ($e -eq 0) { $e = [long]::MaxValue }
    $hits = [Mem]::ScanBytes($bytes, $null, $s, $e, $Limit, $AllRegions.IsPresent)
    foreach ($h in $hits) { Write-Output ("{0:x12}" -f $h) }
    Write-Output ("HITS {0}" -f $hits.Count)
  }
  'scanint' {
    $iv = [int]$Len
    $bytes = [BitConverter]::GetBytes($iv)
    $s = ToLong $Start; $e = ToLong $End
    if ($e -eq 0) { $e = [long]::MaxValue }
    $hits = [Mem]::ScanBytes($bytes, $null, $s, $e, $Limit, $AllRegions.IsPresent)
    foreach ($h in $hits) { Write-Output ("{0:x12}" -f $h) }
    Write-Output ("HITS {0}" -f $hits.Count)
  }
  'findstr16' {
    $bytes = [Text.Encoding]::Unicode.GetBytes($Text)
    $s = ToLong $Start; $e = ToLong $End
    if ($e -eq 0) { $e = [long]::MaxValue }
    $strHits = [Mem]::ScanBytes($bytes, $null, $s, $e, 1500, $AllRegions.IsPresent)
    $objs = @()
    foreach ($h in $strHits) { $objs += ($h - 20) }
    Write-Output ("STRHITS {0}" -f $strHits.Count)
    if ($objs.Count -gt 0) {
      $ptrs = [Mem]::ScanPtrs([long[]]$objs, $s, [long]::MaxValue, 400)
      foreach ($p in $ptrs) { Write-Output $p }
      Write-Output ("PTRHITS {0}" -f $ptrs.Count)
    }
  }
  'findname' {
    $bytes = [Text.Encoding]::ASCII.GetBytes($Text)
    $s = ToLong $Start; $e = ToLong $End
    if ($e -eq 0) { $e = [long]::MaxValue }
    $strHits = [Mem]::ScanBytes($bytes, $null, $s, $e, 400, $AllRegions.IsPresent)
    Write-Output ("STRHITS {0}" -f $strHits.Count)
    if ($strHits.Count -gt 0) {
      $ptrs = [Mem]::ScanPtrs([long[]]$strHits, $s, [long]::MaxValue, 200)
      foreach ($p in $ptrs) { Write-Output $p }
      Write-Output ("PTRHITS {0}" -f $ptrs.Count)
    }
  }
  'locdump' {
    # locdump [-Text <key prefix>] : harvest localization key -> value pairs from live memory.
    # table record layout (measured 2026-12-08): [key ptr][value ptr][i32 hash][i32 -1], stride 24.
    $prefix = if ($Text) { $Text } else { 'item_' }
    $bytes = [Text.Encoding]::Unicode.GetBytes($prefix)
    $strHits = [Mem]::ScanBytes($bytes, $null, 0, [long]::MaxValue, 20000, $false)
    $seen = @{}
    foreach ($h in $strHits) { $seen[($h - 20)] = 1 }
    $objs = [long[]](@($seen.Keys))
    Write-Output ("# strhits={0} objects={1}" -f $strHits.Count, $objs.Length)
    if ($objs.Length -eq 0) { return }
    $ptrs = [Mem]::ScanPtrs($objs, 0, [long]::MaxValue, 80000)
    Write-Output ("# refs={0}" -f $ptrs.Count)
    $out = @{}
    foreach ($p in $ptrs) {
      $parts = $p -split ' -> '
      $slot = [Convert]::ToInt64($parts[0], 16)
      $key = [Mem]::ReadStr([Convert]::ToInt64($parts[1], 16), 120)
      if ($null -eq $key) { continue }
      if (-not ($key.EndsWith('_name') -or $key.EndsWith('_description'))) { continue }
      if ($out.ContainsKey($key)) { continue }
      $vb = [Mem]::Read($slot + 8, 8)
      if ($null -eq $vb -or $vb.Length -lt 8) { continue }
      $valObj = [BitConverter]::ToInt64($vb, 0)
      if ($valObj -lt 0x10000) { continue }
      $val = [Mem]::ReadStr($valObj, 400)
      if ($null -eq $val) { continue }
      $val = ($val -replace "[`r`n]", ' ') -replace "`t", ' '
      $out[$key] = $val
      Write-Output ("{0}`t{1}" -f $key, $val)
    }
    Write-Output ("# pairs={0}" -f $out.Count)
  }
  'findtext' {
    # findtext -Text <substr> : resolve UTF-16 hits occurring ANYWHERE in a string
    # back to the containing MonoString (obj = chars - 0x14), then print the full text.
    $bytes = [Text.Encoding]::Unicode.GetBytes($Text)
    $s = ToLong $Start; $e = ToLong $End
    if ($e -eq 0) { $e = [long]::MaxValue }
    $hits = [Mem]::ScanBytes($bytes, $null, $s, $e, 2000, $false)
    Write-Output ("HITS {0}" -f $hits.Count)
    $seen = @{}
    foreach ($h in $hits) {
      for ($k = 0; $k -le 250; $k++) {
        $cand = $h - 0x14 - 2 * $k
        $b = [Mem]::Read($cand, 24)
        if ($null -eq $b -or $b.Length -lt 24) { continue }
        $len = [BitConverter]::ToInt32($b, 16)
        if ($len -lt 1 -or $len -gt 400) { continue }
        $charStart = $cand + 0x14
        if (($h - $charStart) % 2 -ne 0) { continue }
        if (($charStart + 2 * $len) -lt ($h + $bytes.Length)) { continue }
        $tb = [Mem]::Read($charStart, 2 * $len)
        if ($null -eq $tb -or $tb.Length -lt 2 * $len) { continue }
        $txt = [Text.Encoding]::Unicode.GetString($tb)
        if (-not $txt.Contains($Text)) { continue }
        if ($seen.ContainsKey($cand)) { break }
        $seen[$cand] = 1
        Write-Output ("{0:x12} len={1} {2}" -f $cand, $len, $txt)
        break
      }
    }
    Write-Output ("STRS {0} of {1} hits" -f $seen.Count, $hits.Count)
  }
  'str' {
    # str -Text <addr[,addr...]> : read MonoStrings and print them verbatim (any chars)
    foreach ($a in ($Text -split ',')) {
      $t = $a.Trim()
      if (-not $t) { continue }
      $x = if ($t -like '0x*') { ToLong $t } else { ToLong ('0x' + $t) }
      $b = [Mem]::Read($x, 24)
      if ($null -eq $b -or $b.Length -lt 24) { Write-Output ("{0:x12} UNREADABLE" -f $x); continue }
      $len = [BitConverter]::ToInt32($b, 16)
      if ($len -lt 0 -or $len -gt 400) {
        Write-Output ("{0:x12} NOT_A_STRING len={1}" -f $x, $len)
        continue
      }
      $tb = [Mem]::Read($x + 0x14, 2 * $len)
      $txt = if ($null -ne $tb) { [Text.Encoding]::Unicode.GetString($tb) } else { '<unreadable>' }
      Write-Output ("{0:x12} len={1} {2}" -f $x, $len, $txt)
    }
  }
  'findptr' {
    $v = ToLong $Value
    $bytes = [BitConverter]::GetBytes([long]$v)
    $s = ToLong $Start; $e = ToLong $End
    if ($e -eq 0) { $e = [long]::MaxValue }
    $hits = [Mem]::ScanBytes($bytes, $null, $s, $e, $Limit, $AllRegions.IsPresent)
    foreach ($h in $hits) { Write-Output ("{0:x12}" -f $h) }
    Write-Output ("HITS {0}" -f $hits.Count)
  }
  'tokens' {
    $hits = [Mem]::FindTokens($Limit, $Len)
    foreach ($h in $hits) {
      Write-Output $h
      $a = $h.Split(' ')[0]
      Write-Output ([Mem]::HexDump((ToLong ('0x' + $a)), 0x70))
    }
    Write-Output ("HITS {0}" -f $hits.Count)
  }
  'findtokens' {
    $hits = [Mem]::FindTokens($Limit, $Len)
    foreach ($h in $hits) { Write-Output $h }
    Write-Output ("HITS {0}" -f $hits.Count)
  }
  'objs' {
    $k = if ($Addr -like '0x*') { ToLong $Addr } else { ToLong ('0x' + $Addr) }
    $hits = [Mem]::ObjectsOfKlass($k, $Limit)
    foreach ($h in $hits) { Write-Output $h }
    Write-Output ("HITS {0}" -f $hits.Count)
  }
  'findctors' {
    $vals = @()
    foreach ($a in ($Text -split ',')) {
      $t = $a.Trim()
      if (-not $t) { continue }
      $vals += $(if ($t -like '0x*') { ToLong $t } else { ToLong ('0x' + $t) })
    }
    $s = ToLong $Start; $e = ToLong $End
    if ($e -eq 0) { $e = [long]::MaxValue }
    $hits = [Mem]::ScanPtrs([long[]]$vals, $s, $e, $Limit)
    foreach ($h in $hits) { Write-Output $h }
    Write-Output ("HITS {0}" -f $hits.Count)
  }
  default { Write-Output "unknown action $Action" }
}



