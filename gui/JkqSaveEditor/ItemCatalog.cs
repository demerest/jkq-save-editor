using System.Text;

namespace JkqSaveEditor;

public sealed class ItemInfo
{
    public string Id = "";
    public int? Owned;
    public string Name = "";
    public string Description = "";
}

/// <summary>Item id -> display name/description, baked in from data/item_names.txt.</summary>
public static class ItemCatalog
{
    static List<ItemInfo>? _all;
    static Dictionary<string, ItemInfo>? _byId;

    public static List<ItemInfo> All => _all ??= Load();

    public static ItemInfo? Find(string id) => (_byId ??= All.ToDictionary(x => x.Id, StringComparer.Ordinal))
        .TryGetValue(id, out var hit) ? hit : null;

    public static string DisplayName(string id)
    {
        var info = Find(id);
        return info != null && info.Name.Length > 0 ? info.Name : Humanize(id);
    }

    /// <summary>`item_stoneperfectt1` -> "Stoneperfectt1" for ids the table does not cover.</summary>
    public static string Humanize(string id)
    {
        string s = id.StartsWith("item_", StringComparison.Ordinal) ? id[5..] : id;
        var sb = new StringBuilder(s.Length);
        bool up = true;
        foreach (char c in s)
        {
            if (c == '_') { sb.Append(' '); up = true; continue; }
            sb.Append(up ? char.ToUpperInvariant(c) : c);
            up = false;
        }
        return sb.ToString();
    }

    static List<ItemInfo> Load()
    {
        var list = new List<ItemInfo>();
        using var stream = typeof(ItemCatalog).Assembly.GetManifestResourceStream("item_names.txt");
        if (stream == null) return list;
        using var reader = new StreamReader(stream, Encoding.UTF8);
        string? line;
        while ((line = reader.ReadLine()) != null)
        {
            if (line.Length == 0 || line[0] == '#') continue;
            var f = line.Split('\t');
            if (f.Length < 4) continue;
            list.Add(new ItemInfo
            {
                Id = f[0],
                Owned = f[1] == "-" || f[1].Length == 0 ? null : int.TryParse(f[1], out int n) ? n : null,
                Name = f[2],
                Description = f[3],
            });
        }
        return list;
    }
}