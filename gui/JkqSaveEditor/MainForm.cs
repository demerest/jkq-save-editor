using System.Diagnostics;

namespace JkqSaveEditor;

public sealed class MainForm : Form
{
    readonly DataGridView _grid = new();
    readonly TextBox _filter = new();
    readonly Label _fileLabel = new();
    readonly Label _warnLabel = new();
    readonly ToolStripStatusLabel _statusLabel = new();
    readonly System.Windows.Forms.Timer _gameTimer = new();

    Button _saveButton = new();
    Button _addButton = new();
    Button _reloadButton = new();
    Button _restoreButton = new();

    JkqSave? _save;
    bool _dirty;

    /// <summary>Rows currently displayed - used by the headless UI smoke test.</summary>
    public int VisibleRowCount => _grid.Rows.Count;

    public MainForm(string? initialFile)
    {
        Text = "JKQ Save Editor";
        ClientSize = new Size(1020, 640);
        MinimumSize = new Size(780, 440);
        StartPosition = FormStartPosition.CenterScreen;
        Font = new Font("Segoe UI", 9f);
        KeyPreview = true;

        BuildUi();

        string? path = initialFile ?? JkqSave.DefaultSavePath();
        if (path != null) TryOpen(path);
        else UpdateStatus();

        _gameTimer.Interval = 2000;
        _gameTimer.Tick += (_, _) => UpdateGameWarning();
        _gameTimer.Start();
        UpdateGameWarning();

        KeyDown += (_, e) =>
        {
            if (e.Control && e.KeyCode == Keys.S) { SaveNow(); e.Handled = true; }
            if (e.Control && e.KeyCode == Keys.F) { _filter.Focus(); e.Handled = true; }
        };
    }

    void BuildUi()
    {
        var header = new Panel { Dock = DockStyle.Top, Height = 88, Padding = new Padding(10, 8, 10, 2) };

        _fileLabel.Dock = DockStyle.Top;
        _fileLabel.Height = 18;
        _fileLabel.AutoEllipsis = true;
        _fileLabel.Text = "(no save loaded)";

        _warnLabel.Dock = DockStyle.Top;
        _warnLabel.Height = 18;
        _warnLabel.ForeColor = Color.Firebrick;

        var bar = new FlowLayoutPanel
        {
            Dock = DockStyle.Top,
            Height = 40,
            WrapContents = false,
            Padding = new Padding(0, 6, 0, 0),
        };
        bar.Controls.Add(new Label { Text = "Filter:", AutoSize = true, Margin = new Padding(0, 9, 6, 0) });
        _filter.Width = 250;
        _filter.Margin = new Padding(0, 5, 12, 0);
        _filter.PlaceholderText = "name or id";
        _filter.TextChanged += (_, _) => RefreshRows();

        Button Make(string text, EventHandler onClick, int width)
        {
            var b = new Button { Text = text, Width = width, Height = 28, Margin = new Padding(0, 4, 6, 0) };
            b.Click += onClick;
            return b;
        }

        var open = Make("Open...", (_, _) => OpenDialog(), 84);
        _reloadButton = Make("Reload", (_, _) => Reload(), 84);
        _saveButton = Make("Save", (_, _) => SaveNow(), 84);
        _saveButton.Font = new Font(Font, FontStyle.Bold);
        _addButton = Make("Add item...", (_, _) => AddItem(), 104);
        _restoreButton = Make("Restore .bak", (_, _) => RestoreBackup(), 104);

        bar.Controls.Add(open);
        bar.Controls.Add(_reloadButton);
        bar.Controls.Add(_saveButton);
        bar.Controls.Add(_addButton);
        bar.Controls.Add(_restoreButton);

        header.Controls.Add(bar);
        header.Controls.Add(_warnLabel);
        header.Controls.Add(_fileLabel);

        _grid.Dock = DockStyle.Fill;
        _grid.AllowUserToAddRows = false;
        _grid.AllowUserToDeleteRows = false;
        _grid.AllowUserToResizeRows = false;
        _grid.RowHeadersVisible = false;
        _grid.SelectionMode = DataGridViewSelectionMode.FullRowSelect;
        _grid.MultiSelect = false;
        _grid.BackgroundColor = SystemColors.Window;
        _grid.BorderStyle = BorderStyle.None;
        _grid.EditMode = DataGridViewEditMode.EditOnKeystrokeOrF2;

        _grid.Columns.Add(new DataGridViewTextBoxColumn
        {
            Name = "name",
            HeaderText = "Item",
            AutoSizeMode = DataGridViewAutoSizeColumnMode.Fill,
            ReadOnly = true,
        });
        var amount = new DataGridViewTextBoxColumn { Name = "amount", HeaderText = "Amount", Width = 78 };
        amount.DefaultCellStyle = new DataGridViewCellStyle
        {
            Alignment = DataGridViewContentAlignment.MiddleRight,
            BackColor = Color.FromArgb(255, 252, 235),
        };
        _grid.Columns.Add(amount);
        _grid.Columns.Add(new DataGridViewTextBoxColumn { Name = "type", HeaderText = "", Width = 68, ReadOnly = true });
        _grid.Columns.Add(new DataGridViewTextBoxColumn
        {
            Name = "id",
            HeaderText = "id",
            Width = 330,
            ReadOnly = true,
            DefaultCellStyle = new DataGridViewCellStyle { Font = new Font("Consolas", 8.5f) },
        });

        _grid.CellEndEdit += Grid_CellEndEdit;
        _grid.DataError += (_, e) => e.ThrowException = false;

        var status = new StatusStrip();
        _statusLabel.Spring = true;
        _statusLabel.TextAlign = ContentAlignment.MiddleLeft;
        status.Items.Add(_statusLabel);

        Controls.Add(_grid);
        Controls.Add(header);
        Controls.Add(status);
    }

    static bool GameRunning()
    {
        try { return Process.GetProcessesByName("JKQ").Length > 0; }
        catch { return false; }
    }

    void UpdateGameWarning()
    {
        bool running = GameRunning();
        _warnLabel.Text = running
            ? "JKQ.exe is running - it rewrites the save on exit, so edits made now are lost. Close the game first."
            : "";
    }

    void OpenDialog()
    {
        if (_dirty && !ConfirmDiscard()) return;
        using var dlg = new OpenFileDialog
        {
            Title = "Open a Jump King Quest save",
            Filter = "JKQ save (*.dat)|*.dat|All files (*.*)|*.*",
            InitialDirectory = Path.GetDirectoryName(_save?.Path ?? "") ?? "",
        };
        string? guess = JkqSave.DefaultSavePath();
        if (guess != null) dlg.FileName = Path.GetFileName(guess);
        if (dlg.ShowDialog(this) == DialogResult.OK) TryOpen(dlg.FileName);
    }

    bool ConfirmDiscard() =>
        MessageBox.Show(this, "Discard unsaved changes?", "JKQ Save Editor",
            MessageBoxButtons.YesNo, MessageBoxIcon.Question) == DialogResult.Yes;

    void TryOpen(string path)
    {
        try
        {
            _save = JkqSave.Load(path);
            _dirty = false;
            _filter.Text = "";
            RefreshRows();
        }
        catch (Exception ex)
        {
            MessageBox.Show(this, ex.Message, "Cannot open save", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }

    void Reload()
    {
        if (_save == null) return;
        if (_dirty && !ConfirmDiscard()) return;
        TryOpen(_save.Path);
    }

    void RefreshRows()
    {
        _grid.Rows.Clear();
        if (_save == null)
        {
            UpdateStatus();
            return;
        }

        string q = _filter.Text.Trim();
        foreach (var rec in _save.Items)
        {
            string name = ItemCatalog.DisplayName(rec.Id);
            if (q.Length > 0
                && !name.Contains(q, StringComparison.OrdinalIgnoreCase)
                && !rec.Id.Contains(q, StringComparison.OrdinalIgnoreCase))
                continue;

            int i = _grid.Rows.Add(name, rec.Amount, rec.IsWeapon ? "weapon" : "", rec.Id);
            _grid.Rows[i].Tag = rec;
        }
        UpdateStatus();
    }

    void Grid_CellEndEdit(object? sender, DataGridViewCellEventArgs e)
    {
        if (_save == null || e.ColumnIndex != 1 || e.RowIndex < 0) return;
        var row = _grid.Rows[e.RowIndex];
        if (row.Tag is not ItemRecord rec) return;

        string text = row.Cells[1].Value?.ToString()?.Trim() ?? "";
        if (!int.TryParse(text, out int value) || value < 0 || value > 255)
        {
            row.Cells[1].Value = rec.Amount;
            return;
        }
        if (value == rec.Amount) return;

        _save.SetAmount(rec, value);
        row.Cells[1].Value = rec.Amount;
        MarkDirty();
    }

    void AddItem()
    {
        if (_save == null)
        {
            MessageBox.Show(this, "Open a save first.", "JKQ Save Editor", MessageBoxButtons.OK, MessageBoxIcon.Information);
            return;
        }
        if (GameRunning() && MessageBox.Show(this,
                "JKQ.exe is running. The game will not see a new item until it restarts, and it may overwrite the file on exit.\r\n\r\nContinue?",
                "Game is running", MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2)
            != DialogResult.Yes)
            return;

        using var dlg = new AddItemForm(_save.Items.Select(x => x.Id));
        if (dlg.ShowDialog(this) != DialogResult.OK || dlg.SelectedId == null) return;

        try
        {
            _save.AddItem(dlg.SelectedId, 1);
            MarkDirty();
            RefreshRows();
            _filter.Text = ItemCatalog.DisplayName(dlg.SelectedId);
        }
        catch (Exception ex)
        {
            MessageBox.Show(this, ex.Message, "Cannot add item", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }

    void RestoreBackup()
    {
        if (_save == null) return;
        string bak = _save.Path + ".bak";
        if (!File.Exists(bak))
        {
            MessageBox.Show(this, "No .bak next to this save.", "JKQ Save Editor", MessageBoxButtons.OK, MessageBoxIcon.Information);
            return;
        }
        if (MessageBox.Show(this,
                $"Replace\r\n{_save.Path}\r\n\r\nwith\r\n{bak}?\r\n\r\nThe current file is copied to {_save.Path}.before-restore first.",
                "Restore backup", MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2)
            != DialogResult.Yes)
            return;

        try
        {
            File.Copy(_save.Path, _save.Path + ".before-restore", true);
            File.Copy(bak, _save.Path, true);
            TryOpen(_save.Path);
        }
        catch (Exception ex)
        {
            MessageBox.Show(this, ex.Message, "Restore failed", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }

    void SaveNow()
    {
        if (_save == null) return;

        if (GameRunning())
        {
            var answer = MessageBox.Show(this,
                "JKQ.exe is running.\r\n\r\nThe game holds its own copy in memory and rewrites the file on exit, so this edit would be lost or overwritten.\r\n\r\nClose the game first. Save anyway?",
                "Game is running", MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2);
            if (answer != DialogResult.Yes) return;
        }

        try
        {
            _save.Save();
            _dirty = false;
            RefreshRows();
            MessageBox.Show(this,
                $"Saved and re-read {_save.Items.Count} items.\r\n\r\nBackup: {_save.Path}.bak",
                "Saved", MessageBoxButtons.OK, MessageBoxIcon.Information);
        }
        catch (Exception ex)
        {
            MessageBox.Show(this, ex.Message, "Save failed", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }

    void MarkDirty()
    {
        _dirty = true;
        UpdateStatus();
    }

    void UpdateStatus()
    {
        if (_save == null)
        {
            Text = "JKQ Save Editor";
            _fileLabel.Text = "(no save loaded)";
            _statusLabel.Text = "Open a save with Open...";
            return;
        }

        Text = $"JKQ Save Editor - {Path.GetFileName(_save.Path)}{(_dirty ? " *" : "")}";
        _fileLabel.Text = _save.Path;
        _statusLabel.Text =
            $"{_grid.Rows.Count} shown / {_save.Items.Count} items   |   md5 {(_save.Md5Ok ? "ok" : "MISMATCH")}{(_dirty ? "   |   unsaved changes" : "")}";
        _saveButton.Enabled = true;
    }
}