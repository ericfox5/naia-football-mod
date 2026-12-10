// The installer wizard's window: a small WPF program (.NET Framework 4, which every Windows 10 / 11 has) that only
// draws. It knows nothing about the mod: the installer (the Node program that starts it, installer/wizard/host.ts)
// tells it what to show and is told what the user did, one JSON object per line, over this program's standard input
// and output. It never touches the game or RPCS3, and it ends when the installer ends.
//
// Built by installer/wizard/build-shell.mjs with the C# compiler that ships with Windows (csc.exe, C# 5: no newer
// syntax here). The window itself is Shell.xaml, loaded at run time; the mod's logo and icon are resources.
//
// installer -> window                                    window -> installer
//   init   {title, steps[], pages[]}                       ready
//   show   {page, ...}   page = welcome|have|dest|install|finish  next   {values, choice}
//   update {...}         the same keys, no page change      back
//   log    {line}                                           cancel         (Cancel, the red button, Alt+F4, Esc)
//   ask    {id, text, detail, yes, no}                      change {id, values}
//   quit                                                    answer {id, yes}
// Keys of show/update: heading, body[], back, next, cancel (enabled), nextLabel, nextArrow, cancelLabel,
//   fields[{id,label,kind,value,browseTitle,filter,hint}], values{}, status{kind,text}, info[[key,value]], focus,
//   step, value (0..1), line, notes[], details (true: offer the log), showLog;
//   the "new or update" page (have): choices[{id,label,detail}], choice (the id that is picked), note.
// init's pages[] says which page is which step of the sidebar (four or five steps); without it: the four pages.
using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Imaging;
using System.Windows.Shapes;
using Path = System.Windows.Shapes.Path;
using System.Windows.Threading;

static class Program
{
    [STAThread]
    static int Main()
    {
        var app = new Application();
        app.ShutdownMode = ShutdownMode.OnMainWindowClose;
        var shell = new Shell();
        app.DispatcherUnhandledException += delegate(object s, DispatcherUnhandledExceptionEventArgs e)
        {
            shell.Send(Shell.Msg("t", "error", "message", e.Exception.Message));
            e.Handled = true;
        };
        // test runs next to another program that is being driven by keyboard: the window must not take the keyboard
        if (Environment.GetEnvironmentVariable("INSTALLER_WIZARD_NO_ACTIVATE") == "1") { shell.Window.ShowActivated = false; shell.quiet = true; }
        app.Run(shell.Window);
        return 0;
    }
}

sealed class Shell
{
    public readonly Window Window;
    readonly JavaScriptSerializer json = new JavaScriptSerializer();
    readonly StreamWriter output;
    readonly object outputLock = new object();
    bool allowClose;
    string page = "welcome";
    IList bodyParas;
    string askId;
    bool logShown;
    readonly StringBuilder log = new StringBuilder();
    readonly Dictionary<string, Control> inputs = new Dictionary<string, Control>();
    readonly DispatcherTimer changeTimer = new DispatcherTimer();
    string changedId;

    readonly TextBlock titleText, heading, statusText, stepText, lineText, nextText, cancelText, sheetText, sheetDetail, sheetYesText, sheetNoText;
    readonly StackPanel body, fields, info, notes, installPanel, choicePanel, choices;
    readonly ScrollViewer destPanel;
    readonly TextBlock choiceNote;
    readonly Dictionary<string, RadioButton> radios = new Dictionary<string, RadioButton>();
    readonly ScrollViewer finishPanel;
    readonly Ellipse statusDot;
    readonly ProgressBar progress;
    readonly Button back, next, cancel, detailsLink, sheetYes, sheetNo;
    readonly Path nextArrow;
    readonly TextBox logBox;
    readonly Grid sheet, panel;
    // the Welcome page's credit rows ("credits": [[before the name, the name, picture resource, "circle"|"plain"], ...]);
    // shown only there; a row whose picture is not in this program is left out
    readonly StackPanel credits;
    int creditRows;
    bool hasCredit { get { return creditRows > 0; } }
    string[] Pages = { "welcome", "dest", "install", "finish" };
    const int MaxSteps = 5;
    const string BuiltByUrl = "https://foxbros.xyz/";

    public Shell()
    {
        json.MaxJsonLength = 16 << 20;
        output = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false));
        output.AutoFlush = true;

        using (var s = Assembly.GetExecutingAssembly().GetManifestResourceStream("shell.xaml")) Window = (Window)XamlReader.Load(s);
        titleText = Get<TextBlock>("TitleText"); heading = Get<TextBlock>("Heading"); statusText = Get<TextBlock>("StatusText");
        stepText = Get<TextBlock>("StepText"); lineText = Get<TextBlock>("LineText"); nextText = Get<TextBlock>("NextText");
        cancelText = Get<TextBlock>("CancelText"); sheetText = Get<TextBlock>("SheetText"); sheetDetail = Get<TextBlock>("SheetDetail");
        sheetYesText = Get<TextBlock>("SheetYesText"); sheetNoText = Get<TextBlock>("SheetNoText");
        body = Get<StackPanel>("Body"); fields = Get<StackPanel>("Fields"); info = Get<StackPanel>("Info"); notes = Get<StackPanel>("Notes");
        choicePanel = Get<StackPanel>("ChoicePanel"); choices = Get<StackPanel>("Choices"); choiceNote = Get<TextBlock>("ChoiceNote");
        destPanel = Get<ScrollViewer>("DestPanel"); installPanel = Get<StackPanel>("InstallPanel"); finishPanel = Get<ScrollViewer>("FinishPanel");
        statusDot = Get<Ellipse>("StatusDot"); progress = Get<ProgressBar>("Progress");
        back = Get<Button>("BackButton"); next = Get<Button>("NextButton"); cancel = Get<Button>("CancelButton");
        detailsLink = Get<Button>("DetailsLink"); sheetYes = Get<Button>("SheetYes"); sheetNo = Get<Button>("SheetNo");
        nextArrow = Get<Path>("NextArrow"); logBox = Get<TextBox>("LogBox"); sheet = Get<Grid>("Sheet"); panel = Get<Grid>("Panel");
        credits = Get<StackPanel>("Credits");
        Window.Loaded += delegate { if (page == "welcome") FitBody(bodyParas, 0); };

        // the mod's logo (sidebar) and icon (title bar of the task switcher, taskbar)
        var logo = LoadImage("logo.png");
        if (logo != null) { Get<Image>("Logo").Source = logo; Get<Image>("LogoMirror").Source = logo; }
        try { using (var s = Assembly.GetExecutingAssembly().GetManifestResourceStream("app.ico")) if (s != null) Window.Icon = BitmapFrame.Create(s, BitmapCreateOptions.None, BitmapCacheOption.OnLoad); }
        catch (Exception) { /* the window works without an icon */ }
        // "Built by Fox Bros" in the bottom bar: a link to the site (the user's own browser). The glow flickers, unless
        // Windows' animations are switched off (Settings > Accessibility > Visual effects) or a test run is driving the window.
        var builtBy = Get<Button>("BuiltBy"); var builtByLogo = Get<Image>("BuiltByLogo"); var fox = LoadImage("foxbros.png");
        if (fox == null) builtBy.Visibility = Visibility.Collapsed;
        else
        {
            builtByLogo.Source = fox;
            builtBy.Click += delegate { try { System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(BuiltByUrl) { UseShellExecute = true }); } catch (Exception) { /* no browser: nothing happens */ } };
            if (SystemParameters.ClientAreaAnimation && Environment.GetEnvironmentVariable("INSTALLER_WIZARD_NO_ANIMATION") != "1")
                Window.Loaded += delegate { try { ((Storyboard)Window.FindResource("NeonFlicker")).Begin(Window, true); } catch (Exception) { /* a steady glow */ } };
        }

        panel.SizeChanged += delegate { panel.Clip = new RectangleGeometry(new Rect(0, 0, panel.ActualWidth, panel.ActualHeight), 11, 11); };
        Get<Border>("TitleBar").MouseLeftButtonDown += delegate(object s, MouseButtonEventArgs e) { if (e.ButtonState == MouseButtonState.Pressed) { try { Window.DragMove(); } catch (InvalidOperationException) { } } };
        Get<Button>("LightClose").Click += delegate { Send(Msg("t", "cancel")); };
        Get<Button>("LightMin").Click += delegate { Window.WindowState = WindowState.Minimized; };
        back.Click += delegate { Send(Msg("t", "back")); };
        next.Click += delegate { if (sheet.Visibility != Visibility.Visible) Send(Msg("t", "next", "values", Values(), "choice", Picked())); };
        cancel.Click += delegate { if (sheet.Visibility == Visibility.Visible) Answer(false); else Send(Msg("t", "cancel")); };
        sheetYes.Click += delegate { Answer(true); };
        sheetNo.Click += delegate { Answer(false); };
        detailsLink.Click += delegate { ShowLog(!logShown); };
        changeTimer.Interval = TimeSpan.FromMilliseconds(650);
        changeTimer.Tick += delegate { changeTimer.Stop(); if (changedId != null) { Send(Msg("t", "change", "id", changedId, "values", Values())); changedId = null; } };
        // closing the window any other way (Alt+F4, the taskbar) is a Cancel the installer decides about
        Window.Closing += delegate(object s, System.ComponentModel.CancelEventArgs e) { if (!allowClose) { e.Cancel = true; Send(Msg("t", "cancel")); } };
        Window.Loaded += delegate
        {
            var reader = new Thread(ReadLoop); reader.IsBackground = true; reader.Start();
            Send(Msg("t", "ready"));
        };
    }

    T Get<T>(string name) where T : class
    {
        var o = Window.FindName(name) as T;
        if (o == null) throw new InvalidOperationException("Shell.xaml has no " + typeof(T).Name + " named " + name);
        return o;
    }
    static ImageSource LoadImage(string resource)
    {
        try
        {
            using (var s = Assembly.GetExecutingAssembly().GetManifestResourceStream(resource))
            {
                if (s == null) return null;
                var b = new BitmapImage(); b.BeginInit(); b.CacheOption = BitmapCacheOption.OnLoad; b.StreamSource = s; b.EndInit(); b.Freeze();
                return b;
            }
        }
        catch (Exception) { return null; }
    }

    // ---- messages ---------------------------------------------------------------------------------------------------
    public static Dictionary<string, object> Msg(params object[] kv)
    {
        var d = new Dictionary<string, object>();
        for (int i = 0; i + 1 < kv.Length; i += 2) d[(string)kv[i]] = kv[i + 1];
        return d;
    }
    public void Send(Dictionary<string, object> m)
    {
        try { lock (outputLock) output.WriteLine(json.Serialize(m)); }
        catch (Exception) { /* the installer is gone: the read loop closes the window */ }
    }
    void ReadLoop()
    {
        try
        {
            using (var input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false)))
            {
                string line;
                while ((line = input.ReadLine()) != null)
                {
                    if (line.Length == 0) continue;
                    Dictionary<string, object> m;
                    try { m = json.Deserialize<Dictionary<string, object>>(line); } catch (Exception) { continue; }
                    if (m == null) continue;
                    Window.Dispatcher.BeginInvoke(new Action<Dictionary<string, object>>(Handle), m);
                }
            }
        }
        catch (Exception) { /* a broken pipe ends the window, like the end of the input */ }
        // the installer ended (or this program was started by hand): nothing left to show
        try { Window.Dispatcher.BeginInvoke(new Action(delegate { allowClose = true; Window.Close(); })); } catch (Exception) { }
    }

    static string Str(Dictionary<string, object> m, string k) { object v; return m.TryGetValue(k, out v) && v != null ? Convert.ToString(v, System.Globalization.CultureInfo.InvariantCulture) : null; }
    static bool? Bool(Dictionary<string, object> m, string k) { object v; if (m.TryGetValue(k, out v) && v is bool) return (bool)v; return null; }
    static IList List(Dictionary<string, object> m, string k) { object v; return m.TryGetValue(k, out v) ? v as IList : null; }
    static Dictionary<string, object> Dict(object o) { return o as Dictionary<string, object>; }

    internal bool quiet;
    void Handle(Dictionary<string, object> m)
    {
        switch (Str(m, "t"))
        {
            case "init":
                if (Str(m, "title") != null) { Window.Title = Str(m, "title"); titleText.Text = Str(m, "title"); }
                var steps = List(m, "steps");
                for (int i = 0; steps != null && i < steps.Count && i < MaxSteps; i++) Get<TextBlock>("Step" + i).Text = Convert.ToString(steps[i]);
                Get<Grid>("StepRow4").Visibility = steps != null && steps.Count >= MaxSteps ? Visibility.Visible : Visibility.Collapsed;
                var names = List(m, "pages");
                if (names != null && names.Count > 0 && names.Count <= MaxSteps) { Pages = new string[names.Count]; for (int i = 0; i < names.Count; i++) Pages[i] = Convert.ToString(names[i]); }
                SetPage("welcome");
                if (!quiet) Window.Activate();
                break;
            case "show":
                Answer(false); // a question that is still open belongs to the page that is leaving
                if (Str(m, "page") != null) SetPage(Str(m, "page"));
                Apply(m);
                break;
            case "update": Apply(m); break;
            case "log": AppendLog(Str(m, "line") ?? ""); break;
            case "ask":
                askId = Str(m, "id"); sheetText.Text = Str(m, "text") ?? ""; sheetDetail.Text = Str(m, "detail") ?? "";
                sheetDetail.Visibility = sheetDetail.Text.Length > 0 ? Visibility.Visible : Visibility.Collapsed;
                sheetYesText.Text = Str(m, "yes") ?? "OK"; sheetNoText.Text = Str(m, "no") ?? "Cancel";
                sheetNo.Visibility = Str(m, "no") == "" ? Visibility.Collapsed : Visibility.Visible;
                sheet.Visibility = Visibility.Visible; next.IsDefault = false; sheetYes.IsDefault = Bool(m, "defaultNo") != true; sheetNo.IsDefault = Bool(m, "defaultNo") == true;
                (Bool(m, "defaultNo") == true ? sheetNo : sheetYes).Focus();
                break;
            case "quit": allowClose = true; Window.Close(); break;
        }
    }
    void Answer(bool yes)
    {
        if (sheet.Visibility != Visibility.Visible) return;
        sheet.Visibility = Visibility.Collapsed; sheetYes.IsDefault = false; sheetNo.IsDefault = false; next.IsDefault = true;
        var id = askId; askId = null;
        Send(Msg("t", "answer", "id", id, "yes", yes));
    }

    // ---- pages ------------------------------------------------------------------------------------------------------
    void SetPage(string p)
    {
        int at = Array.IndexOf(Pages, p); if (at < 0) return;
        page = p;
        for (int i = 0; i < MaxSteps; i++)
        {
            Get<Ellipse>("Dot" + i).Fill = (Brush)Window.FindResource(i == at ? "BulletActive" : i < at ? "BulletDone" : "BulletIdle");
            var label = Get<TextBlock>("Step" + i);
            label.FontWeight = i == at ? FontWeights.SemiBold : FontWeights.Normal;
            label.Foreground = i == at ? Brushes.White : (Brush)Window.FindResource("SilverDim");
        }
        choicePanel.Visibility = p == "have" ? Visibility.Visible : Visibility.Collapsed;
        destPanel.Visibility = p == "dest" ? Visibility.Visible : Visibility.Collapsed;
        installPanel.Visibility = p == "install" ? Visibility.Visible : Visibility.Collapsed;
        finishPanel.Visibility = p == "finish" ? Visibility.Visible : Visibility.Collapsed;
        if (p == "welcome" || p == "have" || p == "dest") { detailsLink.Visibility = Visibility.Collapsed; ShowLog(false); }
        credits.Visibility = p == "welcome" && hasCredit ? Visibility.Visible : Visibility.Collapsed;
    }

    // one row = a list of items: "text", ["b", "bold text"] or ["pic", resource, "circle" | "plain"]; a row wraps when it is
    // wider than the page; a row with a picture that is not in this program is left out
    void SetCredits(IList rows)
    {
        credits.Children.Clear(); creditRows = 0;
        for (int i = 0; rows != null && i < rows.Count; i++)
        {
            var items = rows[i] as IList; if (items == null || items.Count == 0) continue;
            var row = new WrapPanel(); row.Orientation = Orientation.Horizontal; row.Margin = new Thickness(0, creditRows == 0 ? 0 : 8, 0, 0);
            bool ok = true;
            for (int k = 0; k < items.Count && ok; k++)
            {
                var it = items[k]; var l = it as IList;
                if (l != null && l.Count >= 2 && Convert.ToString(l[0]) == "pic")
                {
                    var pic = LoadImage(Convert.ToString(l[1])); if (pic == null) { ok = false; break; }
                    FrameworkElement avatar;
                    if (l.Count > 2 && Convert.ToString(l[2]) == "plain")
                    {   // a logo with its own shape (transparent corners), shown as it is
                        var im = new Image(); im.Source = pic; im.Stretch = Stretch.Uniform; RenderOptions.SetBitmapScalingMode(im, BitmapScalingMode.HighQuality); avatar = im;
                    }
                    else
                    {   // a picture in a circle with a faint rim
                        var e = new Ellipse(); var brush = new ImageBrush(pic); brush.Stretch = Stretch.UniformToFill; RenderOptions.SetBitmapScalingMode(brush, BitmapScalingMode.HighQuality);
                        e.Fill = brush; e.Stroke = new SolidColorBrush(Color.FromArgb(0x40, 0xFF, 0xFF, 0xFF)); e.StrokeThickness = 1; avatar = e;
                    }
                    avatar.Width = 26; avatar.Height = 26; avatar.Margin = new Thickness(k == 0 ? 0 : 7, 2, 1, 2); avatar.VerticalAlignment = VerticalAlignment.Center;
                    row.Children.Add(avatar);
                }
                else
                {
                    bool bold = l != null && l.Count >= 2 && Convert.ToString(l[0]) == "b";
                    var t = new TextBlock(); t.Text = bold ? Convert.ToString(l[1]) : Convert.ToString(it); t.FontSize = 13; t.VerticalAlignment = VerticalAlignment.Center;
                    t.FontWeight = bold ? FontWeights.SemiBold : FontWeights.Normal; t.Foreground = (Brush)Window.FindResource(bold ? "Silver" : "SilverBody");
                    t.Margin = new Thickness(k == 0 ? 0 : 5, 0, 0, 0);
                    row.Children.Add(t);
                }
            }
            if (!ok) continue;
            credits.Children.Add(row); creditRows++;
        }
        credits.Visibility = page == "welcome" && hasCredit ? Visibility.Visible : Visibility.Collapsed;
    }

    void Apply(Dictionary<string, object> m)
    {
        if (m.ContainsKey("heading")) heading.Text = Str(m, "heading") ?? "";
        if (m.ContainsKey("credits")) SetCredits(List(m, "credits"));
        if (m.ContainsKey("body")) { body.Children.Clear(); AddParagraphs(body, List(m, "body"), 14.5, "SilverBody", 9); body.Visibility = body.Children.Count > 0 ? Visibility.Visible : Visibility.Collapsed; bodyParas = List(m, "body"); if (page == "welcome") FitBody(bodyParas, 0); }
        if (Bool(m, "back") != null) back.IsEnabled = Bool(m, "back").Value;
        if (Bool(m, "next") != null) next.IsEnabled = Bool(m, "next").Value;
        if (Bool(m, "cancel") != null) cancel.IsEnabled = Bool(m, "cancel").Value;
        if (m.ContainsKey("nextLabel")) nextText.Text = Str(m, "nextLabel") ?? "Next";
        if (Bool(m, "nextArrow") != null) nextArrow.Visibility = Bool(m, "nextArrow").Value ? Visibility.Visible : Visibility.Collapsed;
        if (m.ContainsKey("cancelLabel")) cancelText.Text = Str(m, "cancelLabel") ?? "Cancel";

        // New or update
        if (m.ContainsKey("choices")) BuildChoices(List(m, "choices"));
        if (m.ContainsKey("choice")) { var want = Str(m, "choice") ?? ""; foreach (var kv in radios) kv.Value.IsChecked = kv.Key == want; }
        if (m.ContainsKey("note")) { choiceNote.Text = Str(m, "note") ?? ""; choiceNote.Visibility = choiceNote.Text.Length > 0 ? Visibility.Visible : Visibility.Collapsed; }

        // Destination
        if (m.ContainsKey("fields")) BuildFields(List(m, "fields"));
        object vals; if (m.TryGetValue("values", out vals) && Dict(vals) != null) foreach (var kv in Dict(vals)) SetValue(kv.Key, Convert.ToString(kv.Value));
        object st; if (m.TryGetValue("status", out st) && Dict(st) != null)
        {
            var kind = Str(Dict(st), "kind") ?? "busy";
            statusDot.Fill = (Brush)Window.FindResource(kind == "ok" ? "DotOk" : kind == "warn" ? "DotWarn" : kind == "error" ? "DotError" : "DotBusy");
            statusText.Text = Str(Dict(st), "text") ?? "";
            statusDot.Visibility = statusText.Text.Length > 0 ? Visibility.Visible : Visibility.Hidden;
        }
        if (m.ContainsKey("info"))
        {
            info.Children.Clear();
            var rows = List(m, "info");
            for (int i = 0; rows != null && i < rows.Count; i++)
            {
                var row = rows[i] as IList; if (row == null || row.Count < 2) continue;
                var t = new TextBlock(); t.FontSize = 12.5; t.TextTrimming = TextTrimming.CharacterEllipsis; t.Margin = new Thickness(0, 3, 0, 0);
                t.ToolTip = Convert.ToString(row[0]) + ": " + Convert.ToString(row[1]);
                t.Foreground = (Brush)Window.FindResource("SilverDim");
                var key = new System.Windows.Documents.Run(Convert.ToString(row[0]) + "  "); key.Foreground = (Brush)Window.FindResource("SilverBody");
                t.Inlines.Add(key); t.Inlines.Add(new System.Windows.Documents.Run(Convert.ToString(row[1])));
                info.Children.Add(t);
            }
        }
        if (Str(m, "focus") != null && inputs.ContainsKey(Str(m, "focus"))) inputs[Str(m, "focus")].Focus();

        // Install
        if (m.ContainsKey("step")) stepText.Text = Str(m, "step") ?? "";
        if (m.ContainsKey("line")) lineText.Text = Str(m, "line") ?? "";
        object pv; if (m.TryGetValue("value", out pv) && pv != null) { double d = Convert.ToDouble(pv, System.Globalization.CultureInfo.InvariantCulture); progress.Value = Math.Max(0, Math.Min(1, d)); }

        // Finish
        if (m.ContainsKey("notes"))
        {
            notes.Children.Clear();
            var list = List(m, "notes");
            for (int i = 0; list != null && i < list.Count; i++)
            {
                var g = new Grid(); g.Margin = new Thickness(0, i == 0 ? 0 : 6, 0, 0);
                var dot = new Ellipse(); dot.Width = 5; dot.Height = 5; dot.Fill = (Brush)Window.FindResource("SilverDim");
                dot.HorizontalAlignment = HorizontalAlignment.Left; dot.VerticalAlignment = VerticalAlignment.Top; dot.Margin = new Thickness(2, 7, 0, 0);
                var t = new TextBlock(); t.Text = Convert.ToString(list[i]); t.FontSize = 13; t.TextWrapping = TextWrapping.Wrap; t.Margin = new Thickness(16, 0, 0, 0);
                t.Foreground = (Brush)Window.FindResource("SilverBody");
                g.Children.Add(dot); g.Children.Add(t); notes.Children.Add(g);
            }
            finishPanel.Visibility = page == "finish" && notes.Children.Count > 0 ? Visibility.Visible : Visibility.Collapsed;
        }
        if (Bool(m, "details") != null) detailsLink.Visibility = Bool(m, "details").Value ? Visibility.Visible : Visibility.Collapsed;
        // Finish: the text leaves the notes room for three lines (where the downloaded files are, and that they may go)
        if (page == "finish" && (m.ContainsKey("body") || m.ContainsKey("notes")) && notes.Children.Count > 0) FitBody(bodyParas, 110);
        if (page == "finish") Window.Dispatcher.BeginInvoke(new Action(FitNotes), DispatcherPriority.Loaded);
        if (Bool(m, "showLog") != null) ShowLog(Bool(m, "showLog").Value);
    }

    // the notes get the room the heading and the text leave (they scroll when there are more)
    void FitNotes()
    {
        double used = 26 + 18 + heading.ActualHeight + (body.Visibility == Visibility.Visible ? body.ActualHeight + 14 : 0) + 14 + 34;
        finishPanel.MaxHeight = Math.Max(48, panel.ActualHeight - used);
    }

    // Welcome is text only: a text that is longer than the panel (a mod with many credits) is set a little smaller
    // until it fits, so that no line is cut off. reserve: room to leave under it (Finish: its notes).
    void FitBody(IList paras, double reserve)
    {
        if (paras == null || !Window.IsLoaded) return;
        for (double size = 14.5; ; )
        {
            Window.UpdateLayout();
            double room = panel.ActualHeight - 26 - 18 - heading.ActualHeight - 14 - reserve - (credits.Visibility == Visibility.Visible ? credits.ActualHeight + 12 : 0);
            if (room <= 0 || body.ActualHeight <= room || size <= 11.5) return;
            size -= 0.5; body.Children.Clear(); AddParagraphs(body, paras, size, "SilverBody", Math.Max(6, 9 - (14.5 - size) * 1.5));
        }
    }

    void AddParagraphs(Panel to, IList paras, double size, string brush, double gap)
    {
        for (int i = 0; paras != null && i < paras.Count; i++)
        {
            var t = new TextBlock(); t.Text = Convert.ToString(paras[i]); t.FontSize = size; t.TextWrapping = TextWrapping.Wrap; t.LineHeight = size * 1.42;
            t.Foreground = (Brush)Window.FindResource(brush); t.Margin = new Thickness(0, i == 0 ? 0 : gap, 0, 0);
            to.Children.Add(t);
        }
    }

    // ---- New or update: the answers ------------------------------------------------------------------------------
    void BuildChoices(IList list)
    {
        choices.Children.Clear(); radios.Clear();
        for (int i = 0; list != null && i < list.Count; i++)
        {
            var c = Dict(list[i]); if (c == null || Str(c, "id") == null) continue;
            var text = new StackPanel();
            var label = new TextBlock(); label.Text = Str(c, "label") ?? ""; label.FontSize = 15; label.TextWrapping = TextWrapping.Wrap; label.Foreground = (Brush)Window.FindResource("Silver");
            text.Children.Add(label);
            if (!string.IsNullOrEmpty(Str(c, "detail")))
            {
                var detail = new TextBlock(); detail.Text = Str(c, "detail"); detail.FontSize = 12.5; detail.TextWrapping = TextWrapping.Wrap; detail.LineHeight = 17.5; detail.Margin = new Thickness(0, 4, 0, 0);
                detail.Foreground = (Brush)Window.FindResource("SilverDim");
                text.Children.Add(detail);
            }
            var r = new RadioButton(); r.Style = (Style)Window.FindResource("Choice"); r.GroupName = "choice"; r.Content = text; r.Margin = new Thickness(0, radios.Count == 0 ? 0 : 10, 0, 0);
            System.Windows.Automation.AutomationProperties.SetAutomationId(r, "choice-" + Str(c, "id"));
            System.Windows.Automation.AutomationProperties.SetName(r, label.Text);
            choices.Children.Add(r); radios[Str(c, "id")] = r;
        }
    }
    string Picked()
    {
        foreach (var kv in radios) if (kv.Value.IsChecked == true) return kv.Key;
        return "";
    }

    // ---- Destination: the fields ---------------------------------------------------------------------------------
    void BuildFields(IList list)
    {
        fields.Children.Clear(); inputs.Clear();
        for (int i = 0; list != null && i < list.Count; i++)
        {
            var f = Dict(list[i]); if (f == null) continue;
            string id = Str(f, "id"), kind = Str(f, "kind") ?? "text", value = Str(f, "value") ?? "";
            var label = new TextBlock(); label.Text = Str(f, "label") ?? ""; label.FontSize = 12.5; label.Foreground = (Brush)Window.FindResource("SilverDim");
            // "inline": the label stands in front of the box instead of over it (a field few people change)
            bool inline = f.ContainsKey("inline") && Convert.ToString(f["inline"]) == "True";
            var row = new Grid();
            if (inline) { label.Margin = new Thickness(1, 0, 10, 0); label.VerticalAlignment = VerticalAlignment.Center; row.Margin = new Thickness(0, i == 0 ? 0 : 9, 0, 0); row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto }); row.Children.Add(label); }
            else { label.Margin = new Thickness(1, i == 0 ? 0 : 9, 0, 4); fields.Children.Add(label); }
            int col = inline ? 1 : 0;
            row.ColumnDefinitions.Add(new ColumnDefinition()); row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            Control input;
            if (kind == "secret")
            {
                var p = new PasswordBox(); p.Style = (Style)Window.FindResource("Secret"); p.Password = value; p.MaxLength = 4096;
                p.PasswordChanged += delegate { Changed(id, true); };
                input = p;
            }
            else
            {
                var t = new TextBox(); t.Style = (Style)Window.FindResource("Field"); t.Text = value; t.MaxLength = 1024;
                t.TextChanged += delegate { Changed(id, true); };
                t.LostFocus += delegate { if (changedId == id) Changed(id, false); };
                input = t;
            }
            if (Str(f, "hint") != null) input.ToolTip = Str(f, "hint");
            System.Windows.Automation.AutomationProperties.SetAutomationId(input, "field-" + id);
            Grid.SetColumn(input, col); row.Children.Add(input); inputs[id] = input;
            if (kind == "folder" || kind == "file")
            {
                var b = new Button(); b.Style = (Style)Window.FindResource("Pill"); b.Width = 88; b.Height = 25; b.FontSize = 12.5; b.Margin = new Thickness(11, 0, 1, 0);
                b.Content = "Browse…"; b.IsTabStop = true;
                string title = Str(f, "browseTitle") ?? "", filter = Str(f, "filter");
                b.Click += delegate
                {
                    string start = ((TextBox)input).Text, picked = kind == "folder" ? Pick.Folder(Window, title, start) : Pick.File(Window, title, filter, start);
                    if (!string.IsNullOrEmpty(picked)) { ((TextBox)input).Text = picked; Changed(id, false); }
                };
                Grid.SetColumn(b, col + 1); row.Children.Add(b);
            }
            fields.Children.Add(row);
        }
    }
    void Changed(string id, bool later)
    {
        if (suppress) return;
        changedId = id; changeTimer.Stop();
        if (later) changeTimer.Start(); else { Send(Msg("t", "change", "id", id, "values", Values())); changedId = null; }
    }
    bool suppress;
    void SetValue(string id, string value)
    {
        Control c; if (!inputs.TryGetValue(id, out c)) return;
        suppress = true;
        try { var t = c as TextBox; if (t != null) { if (t.Text != value) t.Text = value; } else { var p = (PasswordBox)c; if (p.Password != value) p.Password = value; } }
        finally { suppress = false; }
    }
    Dictionary<string, object> Values()
    {
        var d = new Dictionary<string, object>();
        foreach (var kv in inputs) { var t = kv.Value as TextBox; d[kv.Key] = t != null ? t.Text.Trim() : ((PasswordBox)kv.Value).Password.Trim(); }
        return d;
    }

    // ---- the log ----------------------------------------------------------------------------------------------------
    void AppendLog(string line)
    {
        if (log.Length > 600000) log.Remove(0, 200000);
        log.Append(line).Append("\r\n");
        if (logShown) { logBox.AppendText(line + "\r\n"); logBox.ScrollToEnd(); }
    }
    void ShowLog(bool show)
    {
        logShown = show;
        detailsLink.Content = show ? "Hide details" : "Show details";
        logBox.Visibility = show ? Visibility.Visible : Visibility.Collapsed;
        // on the last page the log takes the notes' place while it is open
        if (page == "finish") finishPanel.Visibility = !show && notes.Children.Count > 0 ? Visibility.Visible : Visibility.Collapsed;
        if (show) { logBox.Text = log.ToString(); Window.Dispatcher.BeginInvoke(new Action(logBox.ScrollToEnd), DispatcherPriority.Loaded); }
    }
}

// ---- Windows' own pickers -----------------------------------------------------------------------------------------
static class Pick
{
    public static string File(Window owner, string title, string filter, string start)
    {
        var d = new Microsoft.Win32.OpenFileDialog();
        if (!string.IsNullOrEmpty(title)) d.Title = title;
        if (!string.IsNullOrEmpty(filter)) d.Filter = filter;
        try { if (!string.IsNullOrEmpty(start)) { var dir = System.IO.File.Exists(start) ? System.IO.Path.GetDirectoryName(start) : start; if (Directory.Exists(dir)) d.InitialDirectory = dir; } } catch (Exception) { }
        return d.ShowDialog(owner) == true ? d.FileName : null;
    }

    /// The Explorer-style folder picker (IFileOpenDialog with "pick folders"); the old tree dialog if that fails.
    public static string Folder(Window owner, string title, string start)
    {
        var hwnd = new WindowInteropHelper(owner).Handle;
        try
        {
            var dialog = (IFileOpenDialog)new FileOpenDialogClass();
            try
            {
                uint options; dialog.GetOptions(out options);
                dialog.SetOptions(options | 0x20 /* pick folders */ | 0x40 /* file system only */ | 0x800 /* path must exist */);
                if (!string.IsNullOrEmpty(title)) dialog.SetTitle(title);
                if (!string.IsNullOrEmpty(start) && Directory.Exists(start))
                {
                    IShellItem item; var iid = new Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE");
                    if (SHCreateItemFromParsingName(System.IO.Path.GetFullPath(start), IntPtr.Zero, ref iid, out item) == 0 && item != null) dialog.SetFolder(item);
                }
                if (dialog.Show(hwnd) != 0) return null; // cancelled
                IShellItem result; dialog.GetResult(out result);
                string path; result.GetDisplayName(0x80058000 /* file system path */, out path);
                return path;
            }
            finally { Marshal.ReleaseComObject(dialog); }
        }
        catch (Exception)
        {
            using (var d = new System.Windows.Forms.FolderBrowserDialog())
            {
                d.Description = title ?? ""; d.ShowNewFolderButton = true;
                if (!string.IsNullOrEmpty(start) && Directory.Exists(start)) d.SelectedPath = start;
                return d.ShowDialog() == System.Windows.Forms.DialogResult.OK ? d.SelectedPath : null;
            }
        }
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = true)]
    static extern int SHCreateItemFromParsingName([MarshalAs(UnmanagedType.LPWStr)] string path, IntPtr bindContext, ref Guid iid, [MarshalAs(UnmanagedType.Interface)] out IShellItem item);

    [ComImport, Guid("DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7")]
    class FileOpenDialogClass { }

    [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IShellItem
    {
        void BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ppv);
        void GetParent(out IShellItem ppsi);
        void GetDisplayName(uint sigdnName, [MarshalAs(UnmanagedType.LPWStr)] out string ppszName);
        void GetAttributes(uint sfgaoMask, out uint psfgaoAttribs);
        void Compare(IShellItem psi, uint hint, out int piOrder);
    }

    // IFileOpenDialog's methods up to GetResult, in vtable order (IModalWindow, IFileDialog)
    [ComImport, Guid("D57C7288-D4AD-4768-BE02-9D969532D960"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IFileOpenDialog
    {
        [PreserveSig] int Show(IntPtr parent);
        void SetFileTypes(uint cFileTypes, IntPtr rgFilterSpec);
        void SetFileTypeIndex(uint iFileType);
        void GetFileTypeIndex(out uint piFileType);
        void Advise(IntPtr pfde, out uint pdwCookie);
        void Unadvise(uint dwCookie);
        void SetOptions(uint fos);
        void GetOptions(out uint pfos);
        void SetDefaultFolder(IShellItem psi);
        void SetFolder(IShellItem psi);
        void GetFolder(out IShellItem ppsi);
        void GetCurrentSelection(out IShellItem ppsi);
        void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string pszName);
        void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string pszName);
        void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string pszTitle);
        void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string pszText);
        void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string pszLabel);
        void GetResult(out IShellItem ppsi);
    }
}
