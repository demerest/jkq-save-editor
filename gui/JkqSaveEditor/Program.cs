using System.Runtime.InteropServices;

namespace JkqSaveEditor;

static class Program
{
    [DllImport("kernel32.dll")]
    static extern bool AttachConsole(int processId);

    const int AttachParentProcess = -1;

    [STAThread]
    static int Main(string[] args)
    {
        if (args.Length > 0 && (args[0] == "--selftest" || args[0] == "--set" || args[0] == "--add" || args[0] == "--uismoke"))
        {
            AttachConsole(AttachParentProcess);
            try
            {
                return CommandLine(args);
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine("ERROR " + ex.Message);
                return 2;
            }
        }

        ApplicationConfiguration.Initialize();
        Application.Run(new MainForm(args.Length > 0 ? args[0] : null));
        return 0;
    }

    /// <summary>
    /// Headless helpers so the app can be verified without clicking:
    ///   --selftest &lt;save&gt;                     load, re-encode, report round-trip equality
    ///   --set &lt;in&gt; &lt;out&gt; &lt;item_id&gt; &lt;amount&gt;   mirror of `jkq_edit.mjs set`
    ///   --add &lt;in&gt; &lt;out&gt; &lt;item_id&gt; &lt;amount&gt;   mirror of `jkq_edit.mjs add`
    /// </summary>
    static int CommandLine(string[] args)
    {
        if (args[0] == "--uismoke")
        {
            ApplicationConfiguration.Initialize();
            using var form = new MainForm(args.Length > 1 ? args[1] : null);
            form.CreateControl();
            Console.WriteLine($"uismoke_ok rows={form.VisibleRowCount} catalog={ItemCatalog.All.Count}");
            Console.WriteLine($"sample={ItemCatalog.DisplayName("item_coffeewithsugar")}");
            Console.Out.Flush();
            return form.VisibleRowCount > 0 ? 0 : 1;
        }
        if (args[0] == "--add")
        {
            var addTo = JkqSave.Load(args[1]);
            var added = addTo.AddItem(args[3], int.Parse(args[4]));
            File.WriteAllBytes(args[2], addTo.Encode());
            Console.WriteLine($"added {added.Id} at {added.Amount}, count={addTo.Count}");
            Console.Out.Flush();
            return 0;
        }
        if (args[0] == "--selftest")
        {
            var save = JkqSave.Load(args[1]);
            byte[] again = save.Encode();
            byte[] original = File.ReadAllBytes(args[1]);
            bool identical = again.AsSpan().SequenceEqual(original);

            Console.WriteLine($"md5_ok={save.Md5Ok} payload={save.Payload.Length} count={save.Count} parsed={save.Items.Count}");
            Console.WriteLine($"roundtrip_identical={identical}");
            Console.WriteLine($"first={save.Items[0].Id} last={save.Items[^1].Id}");
            Console.Out.Flush();
            return save.Md5Ok && identical && save.Items.Count == save.Count ? 0 : 1;
        }

        var src = JkqSave.Load(args[1]);
        var rec = src.Items.FirstOrDefault(x => x.Id == args[3])
                  ?? throw new InvalidOperationException(args[3] + ": NOT FOUND");
        src.SetAmount(rec, int.Parse(args[4]));
        File.WriteAllBytes(args[2], src.Encode());
        Console.WriteLine($"{args[3]}: -> {rec.Amount}");
        Console.Out.Flush();
        return 0;
    }
}