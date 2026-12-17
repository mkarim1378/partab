using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("Partab")]
[assembly: AssemblyDescription("نصب‌کننده ابزار انتقال فایل شبکه داخلی Partab")]
[assembly: AssemblyProduct("Partab")]
[assembly: AssemblyVersion("0.1.0.0")]

namespace PartabInstaller
{
    internal static class FontVault
    {
        private static PrivateFontCollection _collection;
        private static readonly List<IntPtr> _pinnedBuffers = new List<IntPtr>();
        private static FontFamily _family;

        public static void Init()
        {
            if (_collection != null) return;
            _collection = new PrivateFontCollection();
            Assembly asm = Assembly.GetExecutingAssembly();
            LoadFontResource(asm, "Vazirmatn-Regular.ttf");
            LoadFontResource(asm, "Vazirmatn-Bold.ttf");
            if (_collection.Families.Length > 0)
            {
                _family = _collection.Families[0];
            }
        }

        private static void LoadFontResource(Assembly asm, string name)
        {
            using (Stream s = asm.GetManifestResourceStream(name))
            {
                if (s == null) return;
                byte[] data = new byte[s.Length];
                int read = 0;
                while (read < data.Length)
                {
                    int n = s.Read(data, read, data.Length - read);
                    if (n <= 0) break;
                    read += n;
                }
                IntPtr ptr = Marshal.AllocCoTaskMem(data.Length);
                Marshal.Copy(data, 0, ptr, data.Length);
                _collection.AddMemoryFont(ptr, data.Length);
                _pinnedBuffers.Add(ptr);
            }
        }

        public static Font Get(float sizePt, FontStyle style)
        {
            if (_family != null)
            {
                try
                {
                    if (_family.IsStyleAvailable(style)) return new Font(_family, sizePt, style);
                    return new Font(_family, sizePt, FontStyle.Regular);
                }
                catch { }
            }
            return new Font("Segoe UI", sizePt, style);
        }
    }

    [ComImport]
    [Guid("00021401-0000-0000-C000-000000000046")]
    internal class ShellLink
    {
    }

    [ComImport]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    [Guid("000214F9-0000-0000-C000-000000000046")]
    internal interface IShellLinkW
    {
        void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] System.Text.StringBuilder pszFile, int cchMaxPath, IntPtr pfd, int fFlags);
        void GetIDList(out IntPtr ppidl);
        void SetIDList(IntPtr pidl);
        void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] System.Text.StringBuilder pszName, int cchMaxName);
        void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string pszName);
        void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] System.Text.StringBuilder pszDir, int cchMaxPath);
        void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string pszDir);
        void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] System.Text.StringBuilder pszArgs, int cchMaxPath);
        void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string pszArgs);
        void GetHotkey(out short pwHotkey);
        void SetHotkey(short wHotkey);
        void GetShowCmd(out int piShowCmd);
        void SetShowCmd(int iShowCmd);
        void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] System.Text.StringBuilder pszIconPath, int cchIconPath, out int piIcon);
        void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string pszIconPath, int iIcon);
        void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string pszPathRel, int dwReserved);
        void Resolve(IntPtr hwnd, int fFlags);
        void SetPath([MarshalAs(UnmanagedType.LPWStr)] string pszFile);
    }

    [ComImport]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    [Guid("0000010b-0000-0000-C000-000000000046")]
    internal interface IPersistFile
    {
        void GetClassID(out Guid pClassID);
        [PreserveSig]
        int IsDirty();
        void Load([MarshalAs(UnmanagedType.LPWStr)] string pszFileName, int dwMode);
        void Save([MarshalAs(UnmanagedType.LPWStr)] string pszFileName, [MarshalAs(UnmanagedType.Bool)] bool fRemember);
        void SaveCompleted([MarshalAs(UnmanagedType.LPWStr)] string pszFileName);
        void GetCurFile([MarshalAs(UnmanagedType.LPWStr)] out string ppszFileName);
    }

    internal static class ShortcutHelper
    {
        public static void Create(string lnkPath, string targetPath, string workingDir, string iconPath, string description)
        {
            string dir = Path.GetDirectoryName(lnkPath);
            if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);

            IShellLinkW link = (IShellLinkW)new ShellLink();
            link.SetPath(targetPath);
            link.SetWorkingDirectory(workingDir);
            link.SetIconLocation(iconPath, 0);
            link.SetDescription(description);
            IPersistFile file = (IPersistFile)link;
            file.Save(lnkPath, false);
        }
    }

    internal static class InstallEngine
    {
        public static string DefaultInstallDir()
        {
            string localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            return Path.Combine(localAppData, "Programs", "Partab");
        }

        public static void StopRunningPartab(string installDir)
        {
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:41235/api/shutdown");
                req.Method = "POST";
                req.Timeout = 1500;
                req.ContentLength = 0;
                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse()) { }
                Thread.Sleep(700);
            }
            catch { }

            Process[] uiProcs = Process.GetProcessesByName("partab-ui");
            for (int i = 0; i < uiProcs.Length; i++)
            {
                Process p = uiProcs[i];
                try { p.Kill(); p.WaitForExit(2000); }
                catch { }
                finally { p.Dispose(); }
            }

            Process[] procs = Process.GetProcessesByName("partab");
            for (int i = 0; i < procs.Length; i++)
            {
                Process p = procs[i];
                try
                {
                    string procPath = "";
                    try { procPath = p.MainModule != null ? p.MainModule.FileName : ""; } catch { }
                    if (string.IsNullOrEmpty(procPath) ||
                        procPath.StartsWith(installDir, StringComparison.OrdinalIgnoreCase))
                    {
                        p.Kill();
                        p.WaitForExit(3000);
                    }
                }
                catch { }
                finally
                {
                    p.Dispose();
                }
            }
        }

        private static void CopyResourceToFile(Assembly asm, string resourceName, string destPath, bool gzip, ref bool cancelFlag)
        {
            using (Stream src = asm.GetManifestResourceStream(resourceName))
            {
                if (src == null) throw new InvalidOperationException("منبع داخلی یافت نشد: " + resourceName);
                string tempPath = destPath + ".tmp";
                byte[] buffer = new byte[128 * 1024];
                using (FileStream dst = new FileStream(tempPath, FileMode.Create, FileAccess.Write, FileShare.None))
                {
                    Stream reader = gzip ? (Stream)new GZipStream(src, CompressionMode.Decompress) : src;
                    try
                    {
                        int n;
                        while ((n = reader.Read(buffer, 0, buffer.Length)) > 0)
                        {
                            if (cancelFlag) throw new OperationCanceledException("نصب توسط کاربر لغو شد.");
                            dst.Write(buffer, 0, n);
                        }
                    }
                    finally
                    {
                        if (gzip) reader.Dispose();
                    }
                }
                if (File.Exists(destPath)) File.Delete(destPath);
                File.Move(tempPath, destPath);
            }
        }

        public static string RunInstall(
            string installDir,
            bool createDesktopShortcut,
            bool createStartMenuShortcut,
            Action<int, int, string> onProgress,
            Func<bool> isCanceled)
        {
            bool canceled = false;
            Assembly asm = Assembly.GetExecutingAssembly();

            onProgress(10, 0, "بررسی و بستن نسخه در حال اجرا...");
            StopRunningPartab(installDir);
            if (isCanceled()) throw new OperationCanceledException("نصب توسط کاربر لغو شد.");

            Directory.CreateDirectory(installDir);
            string exePath = Path.Combine(installDir, "partab.exe");
            string uiExePath = Path.Combine(installDir, "partab-ui.exe");
            string iconPath = Path.Combine(installDir, "partab.ico");
            string uninstallPath = Path.Combine(installDir, "uninstall.exe");

            onProgress(24, 1, "در حال استخراج فایل‌های برنامه...");
            CopyResourceToFile(asm, "partab.ico", iconPath, false, ref canceled);
            if (isCanceled()) throw new OperationCanceledException("نصب توسط کاربر لغو شد.");

            onProgress(36, 1, "در حال نصب رابط پنجره دسکتاپ...");
            CopyResourceToFile(asm, "partab-ui.exe", uiExePath, false, ref canceled);
            if (isCanceled()) throw new OperationCanceledException("نصب توسط کاربر لغو شد.");

            onProgress(48, 1, "در حال نصب ابزار حذف و بازیابی...");
            CopyResourceToFile(asm, "uninstall.exe", uninstallPath, false, ref canceled);
            if (isCanceled()) throw new OperationCanceledException("نصب توسط کاربر لغو شد.");

            onProgress(68, 1, "در حال استخراج هسته Partab...");
            CopyResourceToFile(asm, "partab.exe.gz", exePath, true, ref canceled);
            if (isCanceled()) throw new OperationCanceledException("نصب توسط کاربر لغو شد.");

            onProgress(82, 2, "در حال ساخت میانبرهای دسکتاپ و منوی استارت...");
            string desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
            try { File.Delete(Path.Combine(desktop, "پرتاب (Partab).lnk")); } catch { }
            try { File.Delete(Path.Combine(desktop, "پرتاب.lnk")); } catch { }
            if (createDesktopShortcut)
            {
                ShortcutHelper.Create(
                    Path.Combine(desktop, "Partab.lnk"),
                    exePath,
                    installDir,
                    iconPath,
                    "Partab — انتقال فایل شبکه داخلی");
            }

            string programsMenu = Environment.GetFolderPath(Environment.SpecialFolder.Programs);
            try
            {
                string legacyMenuFolder = Path.Combine(programsMenu, "پرتاب");
                if (Directory.Exists(legacyMenuFolder)) Directory.Delete(legacyMenuFolder, true);
            }
            catch { }
            if (createStartMenuShortcut)
            {
                string menuFolder = Path.Combine(programsMenu, "Partab");
                ShortcutHelper.Create(
                    Path.Combine(menuFolder, "Partab.lnk"),
                    exePath,
                    installDir,
                    iconPath,
                    "Partab — انتقال فایل شبکه داخلی");
                ShortcutHelper.Create(
                    Path.Combine(menuFolder, "حذف Partab.lnk"),
                    uninstallPath,
                    installDir,
                    iconPath,
                    "حذف برنامه Partab");
            }

            onProgress(92, 2, "در حال ثبت در برنامه‌های نصب‌شده و اجرای خودکار ویندوز...");
            try
            {
                using (RegistryKey runKey = Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run"))
                {
                    runKey.SetValue("Partab", "\"" + exePath + "\"", RegistryValueKind.String);
                }
            }
            catch { }

            long sizeKb = new FileInfo(exePath).Length / 1024;
            using (RegistryKey key = Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\Partab"))
            {
                key.SetValue("DisplayName", "Partab");
                key.SetValue("DisplayVersion", "0.1.0");
                key.SetValue("Publisher", "Partab");
                key.SetValue("InstallLocation", installDir);
                key.SetValue("DisplayIcon", iconPath);
                key.SetValue("UninstallString", "\"" + uninstallPath + "\"");
                key.SetValue("QuietUninstallString", "\"" + uninstallPath + "\" /S");
                key.SetValue("NoModify", 1, RegistryValueKind.DWord);
                key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
                key.SetValue("EstimatedSize", (int)sizeKb, RegistryValueKind.DWord);
            }

            onProgress(100, 3, "نصب با موفقیت انجام شد!");
            return exePath;
        }
    }

    internal static class DrawUtils
    {
        public static GraphicsPath RoundedRect(RectangleF bounds, float radius)
        {
            float d = radius * 2f;
            GraphicsPath path = new GraphicsPath();
            if (d <= 0.5f)
            {
                path.AddRectangle(bounds);
                return path;
            }
            path.AddArc(bounds.X, bounds.Y, d, d, 180, 90);
            path.AddArc(bounds.Right - d, bounds.Y, d, d, 270, 90);
            path.AddArc(bounds.Right - d, bounds.Bottom - d, d, d, 0, 90);
            path.AddArc(bounds.X, bounds.Bottom - d, d, d, 90, 90);
            path.CloseFigure();
            return path;
        }
    }

    internal sealed class RtlCheckbox : Control
    {
        private bool _checked = true;
        private float _hoverAnim;
        private float _checkAnim = 1f;
        private bool _hovered;

        public event EventHandler CheckedChanged;

        public bool Checked
        {
            get { return _checked; }
            set
            {
                if (_checked == value) return;
                _checked = value;
                Invalidate();
                if (CheckedChanged != null) CheckedChanged(this, EventArgs.Empty);
            }
        }

        public RtlCheckbox()
        {
            SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.SupportsTransparentBackColor, true);
            BackColor = Color.Transparent;
            Cursor = Cursors.Hand;
            Size = new Size(428, 30);
        }

        public void TickAnimation()
        {
            float targetH = _hovered && Enabled ? 1f : 0f;
            float targetC = _checked ? 1f : 0f;
            bool dirty = false;
            if (Math.Abs(_hoverAnim - targetH) > 0.01f) { _hoverAnim += (targetH - _hoverAnim) * 0.25f; dirty = true; }
            if (Math.Abs(_checkAnim - targetC) > 0.01f) { _checkAnim += (targetC - _checkAnim) * 0.28f; dirty = true; }
            if (dirty) Invalidate();
        }

        protected override void OnMouseEnter(EventArgs e) { _hovered = true; base.OnMouseEnter(e); }
        protected override void OnMouseLeave(EventArgs e) { _hovered = false; base.OnMouseLeave(e); }
        protected override void OnClick(EventArgs e)
        {
            if (Enabled) Checked = !Checked;
            base.OnClick(e);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            Graphics g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.TextRenderingHint = TextRenderingHint.ClearTypeGridFit;

            int boxSize = 18;
            int boxX = Width - boxSize - 2;
            int boxY = (Height - boxSize) / 2;
            RectangleF boxRect = new RectangleF(boxX, boxY, boxSize, boxSize);

            if (_hoverAnim > 0.02f)
            {
                using (GraphicsPath rowPath = DrawUtils.RoundedRect(new RectangleF(0, 1, Width - 1, Height - 2), 8))
                using (SolidBrush hb = new SolidBrush(Color.FromArgb((int)(18 * _hoverAnim), 213, 184, 235)))
                {
                    g.FillPath(hb, rowPath);
                }
            }

            using (GraphicsPath bp = DrawUtils.RoundedRect(boxRect, 5))
            {
                using (SolidBrush bg = new SolidBrush(Color.FromArgb(14, 18, 34)))
                    g.FillPath(bg, bp);

                if (_checkAnim > 0.02f)
                {
                    using (LinearGradientBrush gb = new LinearGradientBrush(
                        boxRect,
                        Color.FromArgb((int)(255 * _checkAnim), 213, 184, 235),
                        Color.FromArgb((int)(255 * _checkAnim), 143, 106, 232),
                        45f))
                    {
                        g.FillPath(gb, bp);
                    }
                }

                Color borderColor = _checked
                    ? Color.FromArgb(190, 165, 240)
                    : Color.FromArgb(Enabled ? 110 : 50, 148, 163, 184);
                using (Pen pen = new Pen(borderColor, 1.3f))
                    g.DrawPath(pen, bp);
            }

            if (_checkAnim > 0.15f)
            {
                using (Pen ckPen = new Pen(Color.FromArgb((int)(255 * _checkAnim), 24, 12, 44), 2.1f))
                {
                    ckPen.StartCap = LineCap.Round;
                    ckPen.EndCap = LineCap.Round;
                    ckPen.LineJoin = LineJoin.Round;
                    PointF p1 = new PointF(boxX + 4.5f, boxY + 9.5f);
                    PointF p2 = new PointF(boxX + 8.0f, boxY + 13.0f);
                    PointF p3 = new PointF(boxX + 13.8f, boxY + 5.5f);
                    g.DrawLines(ckPen, new PointF[] { p1, p2, p3 });
                }
            }

            Color txtColor = Enabled ? Color.FromArgb(241, 245, 249) : Color.FromArgb(130, 148, 163, 184);
            using (StringFormat sf = new StringFormat(StringFormatFlags.DirectionRightToLeft))
            using (SolidBrush tb = new SolidBrush(txtColor))
            {
                sf.Alignment = StringAlignment.Near;
                sf.LineAlignment = StringAlignment.Center;
                RectangleF textRect = new RectangleF(4, 0, boxX - 12, Height);
                g.DrawString(Text, Font, tb, textRect, sf);
            }
        }
    }

    internal sealed class GradientButton : Control
    {
        private bool _hovered;
        private bool _pressed;
        private float _hoverAnim;
        public bool Primary { get; set; }

        public GradientButton()
        {
            SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.SupportsTransparentBackColor, true);
            BackColor = Color.Transparent;
            Cursor = Cursors.Hand;
        }

        public void TickAnimation()
        {
            float target = _hovered && Enabled ? 1f : 0f;
            if (Math.Abs(_hoverAnim - target) > 0.01f)
            {
                _hoverAnim += (target - _hoverAnim) * 0.25f;
                Invalidate();
            }
        }

        protected override void OnMouseEnter(EventArgs e) { _hovered = true; base.OnMouseEnter(e); }
        protected override void OnMouseLeave(EventArgs e) { _hovered = false; _pressed = false; base.OnMouseLeave(e); }
        protected override void OnMouseDown(MouseEventArgs e) { _pressed = true; Invalidate(); base.OnMouseDown(e); }
        protected override void OnMouseUp(MouseEventArgs e) { _pressed = false; Invalidate(); base.OnMouseUp(e); }

        protected override void OnPaint(PaintEventArgs e)
        {
            Graphics g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.TextRenderingHint = TextRenderingHint.ClearTypeGridFit;

            float pad = _pressed && Enabled ? 1.5f : 0f;
            RectangleF rect = new RectangleF(pad, pad, Width - 1 - pad * 2, Height - 1 - pad * 2);

            using (GraphicsPath path = DrawUtils.RoundedRect(rect, 11))
            {
                if (Primary)
                {
                    if (!Enabled)
                    {
                        using (SolidBrush db = new SolidBrush(Color.FromArgb(65, 143, 106, 232)))
                            g.FillPath(db, path);
                    }
                    else
                    {
                        if (_hoverAnim > 0.02f)
                        {
                            using (GraphicsPath glowPath = DrawUtils.RoundedRect(new RectangleF(0, 0, Width - 1, Height - 1), 11))
                            using (Pen gp = new Pen(Color.FromArgb((int)(95 * _hoverAnim), 225, 200, 248), 2.2f))
                                g.DrawPath(gp, glowPath);
                        }
                        Color c1 = Color.FromArgb(
                            Math.Min(255, 213 + (int)(18 * _hoverAnim)),
                            Math.Min(255, 184 + (int)(18 * _hoverAnim)),
                            Math.Min(255, 235 + (int)(12 * _hoverAnim)));
                        Color c2 = Color.FromArgb(
                            Math.Min(255, 143 + (int)(22 * _hoverAnim)),
                            Math.Min(255, 106 + (int)(20 * _hoverAnim)),
                            Math.Min(255, 232 + (int)(15 * _hoverAnim)));
                        using (LinearGradientBrush gb = new LinearGradientBrush(rect, c1, c2, 20f))
                            g.FillPath(gb, path);
                    }
                }
                else
                {
                    int alpha = Enabled ? (185 + (int)(55 * _hoverAnim)) : 90;
                    using (SolidBrush sb = new SolidBrush(Color.FromArgb(alpha, 30, 41, 59)))
                        g.FillPath(sb, path);
                    using (Pen bp = new Pen(Color.FromArgb(Enabled ? (80 + (int)(90 * _hoverAnim)) : 40, 165, 138, 230), 1f))
                        g.DrawPath(bp, path);
                }
            }

            Color textColor = Primary
                ? (Enabled ? Color.FromArgb(24, 12, 46) : Color.FromArgb(160, 220, 210, 240))
                : (Enabled ? Color.FromArgb(241, 245, 249) : Color.FromArgb(120, 148, 163, 184));
            using (StringFormat sf = new StringFormat(StringFormatFlags.DirectionRightToLeft))
            using (SolidBrush tb = new SolidBrush(textColor))
            {
                sf.Alignment = StringAlignment.Center;
                sf.LineAlignment = StringAlignment.Center;
                g.DrawString(Text, Font, tb, rect, sf);
            }
        }
    }

    internal sealed class SetupForm : Form
    {
        private readonly TextBox _dirBox;
        private readonly GradientButton _browseBtn;
        private readonly RtlCheckbox _desktopChk;
        private readonly RtlCheckbox _startMenuChk;
        private readonly RtlCheckbox _launchChk;
        private readonly GradientButton _installBtn;
        private readonly GradientButton _cancelBtn;

        private readonly Bitmap _iconBmp;
        private readonly System.Windows.Forms.Timer _animTimer;

        private bool _installing;
        private bool _completed;
        private bool _cancelRequested;
        private string _installedExePath;
        private string _errorMessage;

        private float _targetProgress;
        private float _displayProgress;
        private int _currentStep = -1;
        private string _statusText = "آماده نصب پرتاب روی سیستم شما";
        private float _phase;
        private float _shimmerOffset = -0.35f;
        private float _enterAnim;
        private float _completeAnim;

        private struct Particle
        {
            public float X;
            public float Y;
            public float Radius;
            public float Speed;
            public float SwayPhase;
            public int Alpha;
        }
        private readonly Particle[] _particles;

        private Point _dragStart;
        private bool _dragging;

        public SetupForm()
        {
            Text = "Partab";
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(500, 498);
            BackColor = Color.FromArgb(11, 15, 28);
            ForeColor = Color.FromArgb(241, 245, 249);
            RightToLeft = RightToLeft.No;
            RightToLeftLayout = false;
            Opacity = 0.0;

            SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer, true);

            FontVault.Init();
            Font = FontVault.Get(9.5f, FontStyle.Regular);

            Random rng = new Random(42);
            _particles = new Particle[14];
            for (int i = 0; i < _particles.Length; i++)
            {
                _particles[i] = new Particle
                {
                    X = (float)(rng.NextDouble() * 500.0),
                    Y = (float)(rng.NextDouble() * 500.0),
                    Radius = 2.0f + (float)(rng.NextDouble() * 4.0),
                    Speed = 0.25f + (float)(rng.NextDouble() * 0.45),
                    SwayPhase = (float)(rng.NextDouble() * Math.PI * 2.0),
                    Alpha = 18 + rng.Next(36),
                };
            }

            try
            {
                using (Stream ico = Assembly.GetExecutingAssembly().GetManifestResourceStream("partab.ico"))
                {
                    if (ico != null) Icon = new Icon(ico);
                }
                using (Stream png = Assembly.GetExecutingAssembly().GetManifestResourceStream("icon-512.png"))
                {
                    if (png != null)
                    {
                        using (Bitmap raw = new Bitmap(png))
                        {
                            _iconBmp = new Bitmap(raw);
                        }
                    }
                    else if (Icon != null)
                    {
                        _iconBmp = Icon.ToBitmap();
                    }
                }
            }
            catch { }

            // Path input (LTR inside dark rounded box painted on background)
            _dirBox = new TextBox();
            _dirBox.Text = InstallEngine.DefaultInstallDir();
            _dirBox.Font = FontVault.Get(9f, FontStyle.Regular);
            _dirBox.BorderStyle = BorderStyle.None;
            _dirBox.BackColor = Color.FromArgb(16, 21, 38);
            _dirBox.ForeColor = Color.FromArgb(226, 232, 240);
            _dirBox.Location = new Point(126, 193);
            _dirBox.Size = new Size(328, 20);
            Controls.Add(_dirBox);

            _browseBtn = new GradientButton();
            _browseBtn.Text = "تغییر مسیر";
            _browseBtn.Font = FontVault.Get(8.8f, FontStyle.Bold);
            _browseBtn.Location = new Point(32, 187);
            _browseBtn.Size = new Size(84, 30);
            _browseBtn.Click += OnBrowseClick;
            Controls.Add(_browseBtn);

            _desktopChk = new RtlCheckbox();
            _desktopChk.Text = "ایجاد میانبر روی دسکتاپ (Desktop)";
            _desktopChk.Font = FontVault.Get(9.4f, FontStyle.Regular);
            _desktopChk.Location = new Point(36, 232);
            _desktopChk.Size = new Size(428, 30);
            Controls.Add(_desktopChk);

            _startMenuChk = new RtlCheckbox();
            _startMenuChk.Text = "افزودن به منوی استارت (Start Menu)";
            _startMenuChk.Font = FontVault.Get(9.4f, FontStyle.Regular);
            _startMenuChk.Location = new Point(36, 264);
            _startMenuChk.Size = new Size(428, 30);
            Controls.Add(_startMenuChk);

            _launchChk = new RtlCheckbox();
            _launchChk.Text = "اجرای پرتاب بلافاصله پس از پایان نصب";
            _launchChk.Font = FontVault.Get(9.4f, FontStyle.Regular);
            _launchChk.Location = new Point(36, 296);
            _launchChk.Size = new Size(428, 30);
            Controls.Add(_launchChk);

            // RTL primary button on the right, cancel button on the left
            _installBtn = new GradientButton();
            _installBtn.Primary = true;
            _installBtn.Text = "نصب پرتاب";
            _installBtn.Font = FontVault.Get(10f, FontStyle.Bold);
            _installBtn.Location = new Point(296, 440);
            _installBtn.Size = new Size(172, 40);
            _installBtn.Click += OnInstallClick;
            Controls.Add(_installBtn);

            _cancelBtn = new GradientButton();
            _cancelBtn.Primary = false;
            _cancelBtn.Text = "انصراف";
            _cancelBtn.Font = FontVault.Get(9.5f, FontStyle.Regular);
            _cancelBtn.Location = new Point(32, 440);
            _cancelBtn.Size = new Size(106, 40);
            _cancelBtn.Click += OnCancelOrCloseClick;
            Controls.Add(_cancelBtn);

            _animTimer = new System.Windows.Forms.Timer();
            _animTimer.Interval = 16;
            _animTimer.Tick += OnAnimationTick;
            _animTimer.Start();
        }

        private Rectangle CloseBtnRect { get { return new Rectangle(Width - 42, 11, 28, 28); } }
        private Rectangle MinBtnRect { get { return new Rectangle(Width - 74, 11, 28, 28); } }

        private void OnAnimationTick(object sender, EventArgs e)
        {
            if (Opacity < 1.0)
            {
                Opacity = Math.Min(1.0, Opacity + 0.085);
            }
            if (_enterAnim < 1.0f)
            {
                _enterAnim = Math.Min(1.0f, _enterAnim + 0.045f);
            }
            if (_completed && _completeAnim < 1.0f)
            {
                _completeAnim = Math.Min(1.0f, _completeAnim + 0.04f);
            }

            _phase += 0.055f;
            for (int i = 0; i < _particles.Length; i++)
            {
                _particles[i].Y -= _particles[i].Speed;
                _particles[i].SwayPhase += 0.03f;
                if (_particles[i].Y < -12f)
                {
                    _particles[i].Y = ClientSize.Height + 12f;
                }
            }

            if (Math.Abs(_displayProgress - _targetProgress) > 0.1f)
            {
                _displayProgress += (_targetProgress - _displayProgress) * 0.16f;
            }
            else
            {
                _displayProgress = _targetProgress;
            }

            if (_installing)
            {
                _shimmerOffset += 0.028f;
                if (_shimmerOffset > 1.35f) _shimmerOffset = -0.35f;
            }

            _browseBtn.TickAnimation();
            _desktopChk.TickAnimation();
            _startMenuChk.TickAnimation();
            _launchChk.TickAnimation();
            _installBtn.TickAnimation();
            _cancelBtn.TickAnimation();

            Invalidate();
        }

        protected override void OnMouseDown(MouseEventArgs e)
        {
            if (e.Button == MouseButtons.Left)
            {
                if (CloseBtnRect.Contains(e.Location))
                {
                    OnCancelOrCloseClick(this, EventArgs.Empty);
                    return;
                }
                if (MinBtnRect.Contains(e.Location))
                {
                    WindowState = FormWindowState.Minimized;
                    return;
                }
                if (e.Y < 56)
                {
                    _dragging = true;
                    _dragStart = e.Location;
                }
            }
            base.OnMouseDown(e);
        }

        protected override void OnMouseMove(MouseEventArgs e)
        {
            if (_dragging)
            {
                Location = new Point(Location.X + (e.X - _dragStart.X), Location.Y + (e.Y - _dragStart.Y));
            }
            else
            {
                bool onCtrl = CloseBtnRect.Contains(e.Location) || MinBtnRect.Contains(e.Location);
                Cursor = onCtrl ? Cursors.Hand : Cursors.Default;
            }
            base.OnMouseMove(e);
        }

        protected override void OnMouseUp(MouseEventArgs e)
        {
            _dragging = false;
            base.OnMouseUp(e);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            Graphics g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            g.TextRenderingHint = TextRenderingHint.ClearTypeGridFit;

            // Background with subtle animated lavender/violet ambient glow
            using (LinearGradientBrush bg = new LinearGradientBrush(
                ClientRectangle,
                Color.FromArgb(11, 15, 28),
                Color.FromArgb(18, 16, 36),
                125f))
            {
                g.FillRectangle(bg, ClientRectangle);
            }

            float pulse = (float)(0.5 + 0.5 * Math.Sin(_phase));
            float easeEnter = 1f - (float)Math.Pow(1f - _enterAnim, 3);
            float heroSlideY = (1f - easeEnter) * 14f;

            // Ambient drifting orbs & floating bokeh particles
            using (GraphicsPath orbPath = new GraphicsPath())
            {
                int ox = -20 + (int)(Math.Sin(_phase * 0.6f) * 12);
                int oy = 30 + (int)(Math.Cos(_phase * 0.5f) * 8);
                orbPath.AddEllipse(ox, oy, 200, 200);
                using (PathGradientBrush pgb = new PathGradientBrush(orbPath))
                {
                    pgb.CenterColor = Color.FromArgb(38 + (int)(18 * pulse), 167, 126, 232);
                    pgb.SurroundColors = new Color[] { Color.Transparent };
                    g.FillPath(pgb, orbPath);
                }
            }
            for (int i = 0; i < _particles.Length; i++)
            {
                float px = _particles[i].X + (float)Math.Sin(_particles[i].SwayPhase) * 6f;
                float py = _particles[i].Y;
                float r = _particles[i].Radius;
                using (SolidBrush pb = new SolidBrush(Color.FromArgb(_particles[i].Alpha, 213, 184, 235)))
                {
                    g.FillEllipse(pb, px - r, py - r, r * 2f, r * 2f);
                }
            }

            // Outer border
            using (Pen border = new Pen(Color.FromArgb(55, 180, 155, 240), 1f))
            {
                g.DrawRectangle(border, 0, 0, Width - 1, Height - 1);
            }

            // Top window bar: Title "پرتاب" on the LEFT, Close (×) & Minimize (—) on the RIGHT
            using (Pen divPen = new Pen(Color.FromArgb(24, 148, 163, 184), 1f))
            {
                g.DrawLine(divPen, 16, 48, Width - 16, 48);
            }
            DrawWindowButton(g, CloseBtnRect, true);
            DrawWindowButton(g, MinBtnRect, false);

            using (Font topFont = FontVault.Get(10.5f, FontStyle.Bold))
            using (StringFormat sfLeftRtl = new StringFormat(StringFormatFlags.DirectionRightToLeft))
            using (SolidBrush tb = new SolidBrush(Color.FromArgb(241, 245, 249)))
            {
                sfLeftRtl.Alignment = StringAlignment.Far;
                sfLeftRtl.LineAlignment = StringAlignment.Center;
                g.DrawString("Partab", topFont, tb, new RectangleF(24, 8, Width - 116, 34), sfLeftRtl);
            }

            // Hero section: High-res floating icon on the LEFT, title & subtitle on the RIGHT (RTL)
            float iconFloatY = (float)Math.Sin(_phase) * 3.5f;
            float iconX = 32f;
            float iconY = 66f + iconFloatY + heroSlideY;

            // Animated dual halo rings around icon
            using (GraphicsPath glowPath = new GraphicsPath())
            {
                glowPath.AddEllipse(iconX - 14, iconY - 14, 96, 96);
                using (PathGradientBrush gb = new PathGradientBrush(glowPath))
                {
                    gb.CenterColor = Color.FromArgb(_installing ? 105 : (50 + (int)(28 * pulse)), 167, 126, 232);
                    gb.SurroundColors = new Color[] { Color.Transparent };
                    g.FillPath(gb, glowPath);
                }
            }
            if (_installing || _completed)
            {
                float ringExpand = (_phase * 10f) % 18f;
                int ringAlpha = Math.Max(0, (int)(95 * (1f - ringExpand / 18f)));
                using (Pen ringPen = new Pen(Color.FromArgb(ringAlpha, 213, 184, 235), 1.4f))
                {
                    g.DrawEllipse(ringPen, iconX - ringExpand * 0.5f, iconY - ringExpand * 0.5f, 68 + ringExpand, 68 + ringExpand);
                }
            }
            if (_iconBmp != null)
            {
                g.DrawImage(_iconBmp, new RectangleF(iconX, iconY, 68, 68));
            }

            using (Font heroFont = FontVault.Get(15f, FontStyle.Bold))
            using (Font subFont = FontVault.Get(9.2f, FontStyle.Regular))
            using (StringFormat sfRtl = new StringFormat(StringFormatFlags.DirectionRightToLeft))
            {
                sfRtl.Alignment = StringAlignment.Near;
                using (SolidBrush bTitle = new SolidBrush(Color.FromArgb(248, 250, 252)))
                    g.DrawString("نصب پرتاب", heroFont, bTitle, new RectangleF(112, 70 + heroSlideY, Width - 144, 32), sfRtl);
                using (SolidBrush bSub = new SolidBrush(Color.FromArgb(168, 178, 200)))
                    g.DrawString("انتقال مستقیم فایل و پوشه در شبکه داخلی، بدون مصرف اینترنت", subFont, bSub, new RectangleF(112, 106 + heroSlideY, Width - 144, 24), sfRtl);
            }

            // Path section label & dark rounded input container
            using (Font lblFont = FontVault.Get(8.8f, FontStyle.Bold))
            using (StringFormat sfRtl = new StringFormat(StringFormatFlags.DirectionRightToLeft))
            using (SolidBrush lblBrush = new SolidBrush(Color.FromArgb(186, 196, 216)))
            {
                sfRtl.Alignment = StringAlignment.Near;
                g.DrawString("مسیر نصب:", lblFont, lblBrush, new RectangleF(32, 162, Width - 64, 22), sfRtl);
            }

            RectangleF inputBoxRect = new RectangleF(122, 187, 344, 30);
            using (GraphicsPath ip = DrawUtils.RoundedRect(inputBoxRect, 8))
            using (SolidBrush ib = new SolidBrush(Color.FromArgb(16, 21, 38)))
            using (Pen ipen = new Pen(Color.FromArgb(75, 165, 138, 230), 1f))
            {
                g.FillPath(ib, ip);
                g.DrawPath(ipen, ip);
            }

            // Animated 3-step pills (RTL: right -> center -> left)
            string[] stepLabels = new string[] { "۱. آماده‌سازی", "۲. نصب فایل‌ها", "۳. میانبرها" };
            int pillW = 136;
            int pillGap = 14;
            int pillStartRight = Width - 32;
            using (Font stepFont = FontVault.Get(8.2f, FontStyle.Bold))
            using (StringFormat sfCenter = new StringFormat(StringFormatFlags.DirectionRightToLeft))
            {
                sfCenter.Alignment = StringAlignment.Center;
                sfCenter.LineAlignment = StringAlignment.Center;
                for (int i = 0; i < stepLabels.Length; i++)
                {
                    int px = pillStartRight - ((i + 1) * pillW) - (i * pillGap);
                    RectangleF pr = new RectangleF(px, 334, pillW, 24);
                    bool done = _currentStep > i || _completed;
                    bool active = _installing && _currentStep == i;
                    using (GraphicsPath pp = DrawUtils.RoundedRect(pr, 12))
                    {
                        Color bgCol = done
                            ? Color.FromArgb(70, 143, 106, 232)
                            : (active ? Color.FromArgb(45 + (int)(25 * pulse), 213, 184, 235) : Color.FromArgb(140, 21, 27, 46));
                        Color bdCol = done
                            ? Color.FromArgb(170, 180, 155, 240)
                            : (active ? Color.FromArgb(180, 213, 184, 235) : Color.FromArgb(36, 148, 163, 184));
                        Color fgCol = done || active
                            ? Color.FromArgb(245, 240, 255)
                            : Color.FromArgb(135, 148, 163, 184);
                        using (SolidBrush pbg = new SolidBrush(bgCol)) g.FillPath(pbg, pp);
                        using (Pen pbd = new Pen(bdCol, 1f)) g.DrawPath(pbd, pp);
                        using (SolidBrush pfg = new SolidBrush(fgCol))
                        {
                            string lbl = done ? (stepLabels[i] + " ✓") : stepLabels[i];
                            g.DrawString(lbl, stepFont, pfg, pr, sfCenter);
                        }
                    }
                }
            }

            // Progress / Error card area
            RectangleF cardRect = new RectangleF(32, 368, Width - 64, 58);
            using (GraphicsPath cp = DrawUtils.RoundedRect(cardRect, 11))
            using (SolidBrush cb = new SolidBrush(Color.FromArgb(170, 21, 27, 46)))
            using (Pen cpen = new Pen(!string.IsNullOrEmpty(_errorMessage)
                ? Color.FromArgb(140, 248, 113, 113)
                : Color.FromArgb(45, 180, 155, 240), 1f))
            {
                g.FillPath(cb, cp);
                g.DrawPath(cpen, cp);
            }

            if (_completed && _completeAnim > 0.01f && _completeAnim < 0.99f)
            {
                float expand = _completeAnim * 14f;
                int ca = (int)(110 * (1f - _completeAnim));
                RectangleF pulseRect = new RectangleF(cardRect.X - expand * 0.5f, cardRect.Y - expand * 0.5f, cardRect.Width + expand, cardRect.Height + expand);
                using (GraphicsPath pp = DrawUtils.RoundedRect(pulseRect, 13))
                using (Pen cpulse = new Pen(Color.FromArgb(ca, 213, 184, 235), 1.8f))
                    g.DrawPath(cpulse, pp);
            }

            // Status text (right-aligned)
            using (Font stFont = FontVault.Get(8.7f, FontStyle.Regular))
            using (StringFormat sfRtl = new StringFormat(StringFormatFlags.DirectionRightToLeft))
            {
                sfRtl.Alignment = StringAlignment.Near;
                sfRtl.Trimming = StringTrimming.EllipsisCharacter;
                Color stCol = !string.IsNullOrEmpty(_errorMessage)
                    ? Color.FromArgb(252, 165, 165)
                    : (_completed ? Color.FromArgb(213, 184, 235) : Color.FromArgb(203, 213, 225));
                using (SolidBrush sb = new SolidBrush(stCol))
                {
                    string displayMsg = !string.IsNullOrEmpty(_errorMessage) ? _errorMessage : _statusText;
                    g.DrawString(displayMsg, stFont, sb, new RectangleF(92, 376, Width - 134, 22), sfRtl);
                }
            }

            // Percentage text on the left
            using (Font pctFont = FontVault.Get(8.5f, FontStyle.Bold))
            using (SolidBrush pb = new SolidBrush(Color.FromArgb(213, 184, 235)))
            {
                string pctStr = ((int)Math.Round(_displayProgress)) + "%";
                g.DrawString(pctStr, pctFont, pb, new RectangleF(42, 376, 48, 22));
            }

            // Custom icon-themed gradient progress bar filling LEFT -> RIGHT
            RectangleF trackRect = new RectangleF(44, 404, Width - 88, 10);
            using (GraphicsPath tp = DrawUtils.RoundedRect(trackRect, 5))
            using (SolidBrush tb = new SolidBrush(Color.FromArgb(12, 15, 28)))
            {
                g.FillPath(tb, tp);
            }

            float fillWidth = (trackRect.Width * Math.Max(0f, Math.Min(100f, _displayProgress))) / 100f;
            if (fillWidth >= 4f)
            {
                RectangleF fillRect = new RectangleF(trackRect.X, trackRect.Y, fillWidth, trackRect.Height);
                using (GraphicsPath fp = DrawUtils.RoundedRect(fillRect, 5))
                using (LinearGradientBrush fg = new LinearGradientBrush(
                    trackRect,
                    Color.FromArgb(143, 106, 232),
                    Color.FromArgb(213, 184, 235),
                    0f))
                {
                    g.FillPath(fg, fp);

                    if (_installing)
                    {
                        g.SetClip(fp);
                        float sx = fillRect.X + fillRect.Width * _shimmerOffset;
                        RectangleF shimRect = new RectangleF(sx - 35, fillRect.Y, 70, fillRect.Height);
                        using (LinearGradientBrush sb = new LinearGradientBrush(
                            shimRect,
                            Color.FromArgb(0, 255, 255, 255),
                            Color.FromArgb(115, 255, 255, 255),
                            0f))
                        {
                            ColorBlend blend = new ColorBlend(3);
                            blend.Colors = new Color[]
                            {
                                Color.FromArgb(0, 255, 255, 255),
                                Color.FromArgb(120, 255, 255, 255),
                                Color.FromArgb(0, 255, 255, 255),
                            };
                            blend.Positions = new float[] { 0f, 0.5f, 1f };
                            sb.InterpolationColors = blend;
                            g.FillRectangle(sb, shimRect);
                        }
                        g.ResetClip();

                        // Leading-edge glowing tip
                        float tipX = fillRect.Right;
                        using (GraphicsPath tipPath = new GraphicsPath())
                        {
                            tipPath.AddEllipse(tipX - 8, fillRect.Y - 3, 16, fillRect.Height + 6);
                            using (PathGradientBrush tgb = new PathGradientBrush(tipPath))
                            {
                                tgb.CenterColor = Color.FromArgb(140, 235, 215, 255);
                                tgb.SurroundColors = new Color[] { Color.Transparent };
                                g.FillPath(tgb, tipPath);
                            }
                        }
                    }
                }
            }
        }

        private void DrawWindowButton(Graphics g, Rectangle rect, bool isClose)
        {
            Point mouse = PointToClient(Cursor.Position);
            bool hover = rect.Contains(mouse);
            if (hover)
            {
                using (GraphicsPath bp = DrawUtils.RoundedRect(rect, 7))
                using (SolidBrush hb = new SolidBrush(isClose ? Color.FromArgb(165, 239, 68, 68) : Color.FromArgb(55, 148, 163, 184)))
                    g.FillPath(hb, bp);
            }
            Color fg = hover && isClose ? Color.White : Color.FromArgb(180, 195, 215);
            using (Pen p = new Pen(fg, 1.5f))
            {
                p.StartCap = LineCap.Round;
                p.EndCap = LineCap.Round;
                if (isClose)
                {
                    g.DrawLine(p, rect.X + 9, rect.Y + 9, rect.Right - 9, rect.Bottom - 9);
                    g.DrawLine(p, rect.Right - 9, rect.Y + 9, rect.X + 9, rect.Bottom - 9);
                }
                else
                {
                    int cy = rect.Y + rect.Height / 2 + 2;
                    g.DrawLine(p, rect.X + 9, cy, rect.Right - 9, cy);
                }
            }
        }

        private void OnBrowseClick(object sender, EventArgs e)
        {
            if (_installing) return;
            using (FolderBrowserDialog dlg = new FolderBrowserDialog())
            {
                dlg.Description = "انتخاب مسیر نصب پرتاب";
                dlg.SelectedPath = _dirBox.Text;
                if (dlg.ShowDialog(this) == DialogResult.OK)
                {
                    string selected = dlg.SelectedPath;
                    if (!selected.EndsWith("Partab", StringComparison.OrdinalIgnoreCase))
                    {
                        selected = Path.Combine(selected, "Partab");
                    }
                    _dirBox.Text = selected;
                }
            }
        }

        private void OnCancelOrCloseClick(object sender, EventArgs e)
        {
            if (_installing)
            {
                _cancelRequested = true;
                _cancelBtn.Enabled = false;
                _statusText = "در حال لغو نصب...";
                return;
            }
            Close();
        }

        private void SetControlsEditable(bool editable)
        {
            _browseBtn.Enabled = editable;
            _dirBox.Enabled = editable;
            _desktopChk.Enabled = editable;
            _startMenuChk.Enabled = editable;
            _launchChk.Enabled = editable;
        }

        private void OnInstallClick(object sender, EventArgs e)
        {
            if (_completed)
            {
                if (!string.IsNullOrEmpty(_installedExePath) && File.Exists(_installedExePath))
                {
                    ProcessStartInfo psi = new ProcessStartInfo(_installedExePath);
                    psi.WorkingDirectory = Path.GetDirectoryName(_installedExePath);
                    psi.UseShellExecute = true;
                    Process.Start(psi);
                }
                Close();
                return;
            }

            if (_installing) return;
            string targetDir = (_dirBox.Text ?? "").Trim();
            if (string.IsNullOrEmpty(targetDir))
            {
                _errorMessage = "لطفاً مسیر نصب را وارد کنید.";
                return;
            }

            _errorMessage = null;
            _cancelRequested = false;
            _installing = true;
            _targetProgress = 5f;
            _statusText = "در حال آماده‌سازی نصب...";
            _installBtn.Enabled = false;
            _cancelBtn.Text = "لغو نصب";
            _cancelBtn.Enabled = true;
            SetControlsEditable(false);

            bool mkDesktop = _desktopChk.Checked;
            bool mkStart = _startMenuChk.Checked;
            bool launchAfter = _launchChk.Checked;

            Thread worker = new Thread(delegate()
            {
                try
                {
                    string exePath = InstallEngine.RunInstall(
                        targetDir,
                        mkDesktop,
                        mkStart,
                        delegate(int pct, int step, string msg)
                        {
                            if (!IsDisposed)
                            {
                                BeginInvoke((MethodInvoker)delegate()
                                {
                                    _targetProgress = pct;
                                    _currentStep = step;
                                    _statusText = msg;
                                });
                            }
                        },
                        delegate() { return _cancelRequested; });

                    if (!IsDisposed)
                    {
                        BeginInvoke((MethodInvoker)delegate()
                        {
                            _installing = false;
                            _completed = true;
                            _installedExePath = exePath;
                            _targetProgress = 100f;
                            _statusText = "نصب پرتاب با موفقیت تکمیل شد ✓";

                            if (launchAfter)
                            {
                                System.Windows.Forms.Timer launchDelay = new System.Windows.Forms.Timer();
                                launchDelay.Interval = 650;
                                launchDelay.Tick += delegate
                                {
                                    launchDelay.Stop();
                                    launchDelay.Dispose();
                                    try
                                    {
                                        ProcessStartInfo psi = new ProcessStartInfo(exePath);
                                        psi.WorkingDirectory = targetDir;
                                        psi.UseShellExecute = true;
                                        Process.Start(psi);
                                    }
                                    catch { }
                                    Close();
                                };
                                launchDelay.Start();
                            }
                            else
                            {
                                _installBtn.Text = "اجرای پرتاب";
                                _installBtn.Enabled = true;
                                _cancelBtn.Text = "بستن";
                                _cancelBtn.Enabled = true;
                            }
                        });
                    }
                }
                catch (OperationCanceledException)
                {
                    if (!IsDisposed)
                    {
                        BeginInvoke((MethodInvoker)delegate()
                        {
                            _installing = false;
                            _targetProgress = 0f;
                            _statusText = "نصب لغو شد.";
                            _installBtn.Text = "نصب پرتاب";
                            _installBtn.Enabled = true;
                            _cancelBtn.Text = "بستن";
                            _cancelBtn.Enabled = true;
                            SetControlsEditable(true);
                        });
                    }
                }
                catch (Exception ex)
                {
                    if (!IsDisposed)
                    {
                        BeginInvoke((MethodInvoker)delegate()
                        {
                            _installing = false;
                            _errorMessage = "خطا در نصب: " + ex.Message;
                            _statusText = _errorMessage;
                            _installBtn.Text = "تلاش مجدد";
                            _installBtn.Enabled = true;
                            _cancelBtn.Text = "بستن";
                            _cancelBtn.Enabled = true;
                            SetControlsEditable(true);
                        });
                    }
                }
            });
            // STA apartment state is required for WScript.Shell COM shortcut creation.
            worker.SetApartmentState(ApartmentState.STA);
            worker.IsBackground = true;
            worker.Start();
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            if (_installing)
            {
                _cancelRequested = true;
            }
            if (_animTimer != null)
            {
                _animTimer.Stop();
                _animTimer.Dispose();
            }
            base.OnFormClosing(e);
        }
    }

    internal static class SetupProgram
    {
        [STAThread]
        private static int Main(string[] args)
        {
            bool silent = false;
            bool launch = false;
            for (int i = 0; i < args.Length; i++)
            {
                if (string.Equals(args[i], "/S", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(args[i], "--silent", StringComparison.OrdinalIgnoreCase))
                {
                    silent = true;
                }
                else if (string.Equals(args[i], "--launch", StringComparison.OrdinalIgnoreCase))
                {
                    launch = true;
                }
            }

            if (silent)
            {
                string exePath = InstallEngine.RunInstall(
                    InstallEngine.DefaultInstallDir(),
                    true,
                    true,
                    delegate { },
                    delegate { return false; });
                if (launch)
                {
                    ProcessStartInfo psi = new ProcessStartInfo(exePath);
                    psi.WorkingDirectory = Path.GetDirectoryName(exePath);
                    psi.UseShellExecute = true;
                    Process.Start(psi);
                }
                return 0;
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new SetupForm());
            return 0;
        }
    }
}
