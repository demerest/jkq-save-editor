using System.Security.Cryptography;
using System.Text;

namespace JkqSaveEditor;

public sealed class ItemRecord
{
    public string Id = "";
    public int Amount;
    public int AmountOffset;
    public int Level;
    public bool IsWeapon;
    public int Start;
    public int End;
}

/// <summary>One Jump King Quest save: [u8 flag][u8 version][16-byte MD5(plaintext)][scrambled payload].</summary>
public sealed class JkqSave
{
    public const int HeaderSize = 18;

    public string Path { get; private set; } = "";
    public byte Flag { get; private set; }
    public byte Version { get; private set; }
    public byte[] Payload { get; private set; } = Array.Empty<byte>();
    public bool Md5Ok { get; private set; }
    public List<ItemRecord> Items { get; } = new();
    public int Count { get; private set; }
    public int CountOffset { get; private set; }
    public int ListStart { get; private set; }
    public int ListEnd { get; private set; }

    /// <summary>
    /// SaveHelper.Scramble / Unscramble: byte i is paired with byte len-1-i, offset by i, then the
    /// two are interleaved through 0xD4 / 0x2B masks. Only the payload is transformed.
    /// </summary>
    public static void Transform(byte[] d, bool forward)
    {
        int n = d.Length;
        for (int i = 0; i < (n >> 1); i++)
        {
            int j = n - 1 - i;
            int x = d[i], y = d[j];
            if (forward) { x = (x + i) & 0xff; y = (y - i) & 0xff; }
            int t0 = (x & 0xd4) | (y & 0x2b);
            int t1 = (x & 0x2b) | (y & 0xd4);
            x = t0 & 0xff; y = t1 & 0xff;
            if (!forward) { x = (x - i) & 0xff; y = (y + i) & 0xff; }
            d[i] = (byte)x;
            d[j] = (byte)y;
        }
    }

    public static JkqSave Load(string path)
    {
        byte[] buf = File.ReadAllBytes(path);
        if (buf.Length < HeaderSize) throw new InvalidDataException("file is too short to be a JKQ save");

        var payload = new byte[buf.Length - HeaderSize];
        Buffer.BlockCopy(buf, HeaderSize, payload, 0, payload.Length);
        Transform(payload, false);

        bool md5Ok = MD5.HashData(payload).AsSpan().SequenceEqual(buf.AsSpan(2, 16));

        var save = new JkqSave
        {
            Path = path,
            Flag = buf[0],
            Version = buf[1],
            Payload = payload,
            Md5Ok = md5Ok,
        };
        if (!save.FindList()) throw new InvalidDataException("item list not found - not a supported JKQ save");
        return save;
    }

    static bool Printable(byte c) => c >= 0x20 && c <= 0x7e;

    // record: [len][id][guid 16][b0][amount][level][isWeapon] + 9 or 16 bytes
    ItemRecord? ReadRecord(byte[] p, int o)
    {
        if (o < 1 || o >= p.Length) return null;
        int len = p[o];
        if (len < 5 || len > 60) return null;
        if (o + 1 + len + 20 > p.Length) return null;
        for (int i = 0; i < len; i++)
            if (!Printable(p[o + 1 + i])) return null;

        string id = Encoding.Latin1.GetString(p, o + 1, len);
        if (!id.StartsWith("item_", StringComparison.Ordinal)) return null;

        int q = o + 1 + len + 16;
        if (q + 4 > p.Length) return null;
        q++;                        // b0
        int amount = p[q++];
        int level = p[q++];
        int isWeapon = p[q++];
        int amountOffset = q - 3;   // idStart + len + 17

        q += isWeapon != 0 ? 2 + 4 + 1 + 4 + 4 + 1 : 4 + 4 + 1;
        if (q > p.Length) return null;

        return new ItemRecord
        {
            Id = id,
            Amount = amount,
            AmountOffset = amountOffset,
            Level = level,
            IsWeapon = isWeapon != 0,
            Start = o,
            End = q,
        };
    }

    bool FindList()
    {
        var p = Payload;
        for (int i = 1; i < p.Length - 8; i++)
        {
            if (ReadRecord(p, i) == null) continue;
            int count = BitConverter.ToUInt16(p, i - 2);
            if (count < 1 || count > 4000) continue;

            var recs = new List<ItemRecord>(count);
            int o = i;
            for (int k = 0; k < count; k++)
            {
                var rr = ReadRecord(p, o);
                if (rr == null) break;
                recs.Add(rr);
                o = rr.End;
            }
            if (recs.Count != count) continue;

            ListStart = i;
            ListEnd = o;
            Count = count;
            CountOffset = i - 2;
            Items.Clear();
            Items.AddRange(recs);
            return true;
        }
        return false;
    }

    public byte[] Encode()
    {
        byte[] hash = MD5.HashData(Payload);
        var body = (byte[])Payload.Clone();
        Transform(body, true);

        var outBuf = new byte[HeaderSize + body.Length];
        outBuf[0] = Flag;
        outBuf[1] = Version;
        Buffer.BlockCopy(hash, 0, outBuf, 2, 16);
        Buffer.BlockCopy(body, 0, outBuf, HeaderSize, body.Length);
        return outBuf;
    }

    public void SetAmount(ItemRecord rec, int value)
    {
        value = Math.Clamp(value, 0, 255);
        Payload[rec.AmountOffset] = (byte)value;
        rec.Amount = value;
    }

    /// <summary>
    /// Append a clone of a non-weapon record under a new id. The clone gets a fresh InstanceId:
    /// reusing the donor's guid makes the game hang on the loading screen with no error.
    /// </summary>
    public ItemRecord AddItem(string newId, int amount)
    {
        if (newId.Length < 5 || newId.Length > 60 || !newId.StartsWith("item_", StringComparison.Ordinal))
            throw new ArgumentException("item id must be 5..60 chars and start with 'item_'");
        foreach (char c in newId)
            if (c < 0x20 || c > 0x7e) throw new ArgumentException("item id must be printable ASCII");

        var donor = Items.FirstOrDefault(x => !x.IsWeapon)
                    ?? throw new InvalidOperationException("no non-weapon record available to clone");

        int blockLen = donor.End - donor.Start;
        var block = new byte[blockLen];
        Buffer.BlockCopy(Payload, donor.Start, block, 0, blockLen);

        int donorIdLen = block[0];
        int tailLen = blockLen - 1 - donorIdLen;
        var tail = new byte[tailLen];
        Buffer.BlockCopy(block, 1 + donorIdLen, tail, 0, tailLen);

        RandomNumberGenerator.Fill(tail.AsSpan(0, 16));         // fresh InstanceId
        tail[17] = (byte)Math.Clamp(amount, 0, 255);            // guid(16) + b0(1) -> amount

        var rec = new byte[1 + newId.Length + tailLen];
        rec[0] = (byte)newId.Length;
        Encoding.Latin1.GetBytes(newId, 0, newId.Length, rec, 1);
        Buffer.BlockCopy(tail, 0, rec, 1 + newId.Length, tailLen);

        var grown = new byte[Payload.Length + rec.Length];
        Buffer.BlockCopy(Payload, 0, grown, 0, ListEnd);
        Buffer.BlockCopy(rec, 0, grown, ListEnd, rec.Length);
        Buffer.BlockCopy(Payload, ListEnd, grown, ListEnd + rec.Length, Payload.Length - ListEnd);

        int count = Count + 1;
        grown[CountOffset] = (byte)(count & 0xff);
        grown[CountOffset + 1] = (byte)((count >> 8) & 0xff);

        Payload = grown;
        if (!FindList()) throw new InvalidOperationException("the appended record did not re-parse");
        return Items[^1];
    }

    /// <summary>Back up to &lt;path&gt;.bak, write, then re-read the file to prove it still parses.</summary>
    public void Save(string? path = null, bool backup = true)
    {
        path ??= Path;
        if (backup && File.Exists(path)) File.Copy(path, path + ".bak", true);
        File.WriteAllBytes(path, Encode());

        var check = Load(path);
        if (!check.Md5Ok) throw new InvalidOperationException("written file failed its own MD5 check");
        if (check.Count != Count) throw new InvalidOperationException($"written file holds {check.Count} items, expected {Count}");
        Path = path;
        Payload = check.Payload;
        Items.Clear();
        Items.AddRange(check.Items);
        ListStart = check.ListStart;
        ListEnd = check.ListEnd;
        CountOffset = check.CountOffset;
        Count = check.Count;
        Flag = check.Flag;
        Version = check.Version;
    }

    public static string? DefaultSavePath()
    {
        string localLow = System.IO.Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "AppData", "LocalLow");
        string root = System.IO.Path.Combine(localLow, "Nexile", "JKQ", "Saves");
        if (!Directory.Exists(root)) return null;

        FileInfo? best = null;
        foreach (var f in new DirectoryInfo(root).EnumerateFiles("*.dat", SearchOption.AllDirectories))
        {
            if (f.Name.StartsWith("progress", StringComparison.OrdinalIgnoreCase)) continue;
            if (best == null || f.LastWriteTimeUtc > best.LastWriteTimeUtc) best = f;
        }
        return best?.FullName;
    }
}