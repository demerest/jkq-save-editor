using System.Text;

namespace JkqSaveEditor;

public sealed class AddItemForm : Form
{
    readonly ListBox _list = new();
    readonly TextBox _filter = new();
    readonly Button _ok = new();
    readonly List<ItemInfo> _items;

    public string? SelectedId { get; private set; }

    public AddItemForm(IEnumerable<string> existingIds)
    {
        Text = "Add item";
        ClientSize = new Size(640, 470);
        MinimumSize = new Size(480, 320);
        StartPosition = FormStartPosition.CenterParent;
        MinimizeBox = false;
        MaximizeBox = false;
        ShowInTaskbar = false;
        Font = new Font("Segoe UI", 9f);

        var have = new HashSet<string>(existingIds, StringComparer.Ordinal);
        _items = ItemCatalog.All.Where(i => !have.Contains(i.Id)).ToList();

        var top = new TableLayoutPanel
        {
            Dock = DockStyle.Top,
            Height = 36,
            ColumnCount = 2,
            Padding = new Padding(10, 8, 10, 0),
        };
        top.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 46));
        top.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        top.Controls.Add(new Label { Text = "Filter:", Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleLeft }, 0, 0);
        _filter.Dock = DockStyle.Fill;
        _filter.TextChanged += (_, _) => RefreshList();
        top.Controls.Add(_filter, 1, 0);

        _list.Dock = DockStyle.Fill;
        _list.IntegralHeight = false;
        _list.Font = new Font("Segoe UI", 9f);
        _list.DoubleClick += (_, _) => Accept();

        var bottom = new FlowLayoutPanel
        {
            Dock = DockStyle.Bottom,
            Height = 46,
            FlowDirection = FlowDirection.RightToLeft,
            Padding = new Padding(10, 8, 10, 8),
        };
        _ok.Text = "Add";
        _ok.Width = 90;
        _ok.Height = 28;
        _ok.Click += (_, _) => Accept();
        var cancel = new Button { Text = "Cancel", Width = 90, Height = 28, DialogResult = DialogResult.Cancel };
        bottom.Controls.Add(_ok);
        bottom.Controls.Add(cancel);

        Controls.Add(_list);
        Controls.Add(bottom);
        Controls.Add(top);

        AcceptButton = _ok;
        CancelButton = cancel;
        RefreshList();
    }

    sealed class Entry
    {
        public required ItemInfo Info;
        public override string ToString() =>
            Info.Name.Length > 0 ? $"{Info.Name}   [{Info.Id}]" : Info.Id;
    }

    void RefreshList()
    {
        string q = _filter.Text.Trim();
        _list.BeginUpdate();
        _list.Items.Clear();
        foreach (var info in _items)
        {
            if (q.Length > 0
                && !info.Name.Contains(q, StringComparison.OrdinalIgnoreCase)
                && !info.Id.Contains(q, StringComparison.OrdinalIgnoreCase)
                && !info.Description.Contains(q, StringComparison.OrdinalIgnoreCase))
                continue;
            _list.Items.Add(new Entry { Info = info });
        }
        _list.EndUpdate();
        _ok.Enabled = _list.Items.Count > 0;
    }

    void Accept()
    {
        if (_list.SelectedItem is not Entry e) return;
        SelectedId = e.Info.Id;
        DialogResult = DialogResult.OK;
        Close();
    }
}