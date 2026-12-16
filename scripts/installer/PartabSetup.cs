using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Reflection;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("نصب پرتاب (Partab Setup)")]
[assembly: AssemblyDescription("نصب‌کننده ابزار انتقال فایل شبکه داخلی پرتاب")]
[assembly: AssemblyProduct("Partab")]
[assembly: AssemblyVersion("0.1.0.0")]

namespace PartabInstaller
{
    internal static class ShortcutHelper
    {
        public static void Create(string lnkPath, string targetPath, string workingDir, string iconPath, string description)
        {
            string dir = Path.GetDirectoryName(lnkPath);
            if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);

            Type shellType = Type.GetTypeFromProgID("WScript.Shell");
            object shell = Activator.CreateInstance(shellType);
            object shortcut = shellType.InvokeMember(
                "CreateShortcut",
                BindingFlags.InvokeMethod,
                null,
                shell,
                new object[] { lnkPath });

            Type scType = shortcut.GetType();
            scType.InvokeMember("TargetPath", BindingFlags.SetProperty, null, shortcut, new object[] { targetPath });
            scType.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, shortcut, new object[] { workingDir });
            scType.InvokeMember("IconLocation", BindingFlags.SetProperty, null, shortcut, new object[] { iconPath + ",0" });
            scType.InvokeMember("Description", BindingFlags.SetProperty, null, shortcut, new object[] { description });
            scType.InvokeMember("Save", BindingFlags.InvokeMethod, null, shortcut, null);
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
            catch
            {
                // Not running on default port.
            }

            Process[] procs = Process.GetProcessesByName("partab");
            for (int i = 0; i < procs.Length; i++)
            {
                Process p = procs[i];
                try
                {
                    string procPath = p.MainModule != null ? p.MainModule.FileName : "";
                    if (string.IsNullOrEmpty(installDir) ||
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

        private static void CopyResourceToFile(Assembly asm, string resourceName, string destPath, bool gzip)
        {
            using (Stream src = asm.GetManifestResourceStream(resourceName))
            {
                if (src == null) throw new InvalidOperationException("Missing embedded resource: " + resourceName);
                string tempPath = destPath + ".tmp";
                using (FileStream dst = new FileStream(tempPath, FileMode.Create, FileAccess.Write, FileShare.None))
                {
                    if (gzip)
                    {
                        using (GZipStream gz = new GZipStream(src, CompressionMode.Decompress))
                        {
                            gz.CopyTo(dst);
                        }
                    }
                    else
                    {
                        src.CopyTo(dst);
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
            Action<int, string> onProgress)
        {
            Assembly asm = Assembly.GetExecutingAssembly();
            onProgress(10, "بررسی نسخه‌های در حال اجرا...");
            StopRunningPartab(installDir);

            Directory.CreateDirectory(installDir);
            string exePath = Path.Combine(installDir, "partab.exe");
            string iconPath = Path.Combine(installDir, "partab.ico");
            string uninstallPath = Path.Combine(installDir, "uninstall.exe");

            onProgress(30, "در حال استخراج و نصب پرتاب...");
            CopyResourceToFile(asm, "partab.ico", iconPath, false);
            CopyResourceToFile(asm, "uninstall.exe", uninstallPath, false);
            CopyResourceToFile(asm, "partab.exe.gz", exePath, true);

            onProgress(75, "در حال ساخت میانبرها...");
            if (createDesktopShortcut)
            {
                string desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
                ShortcutHelper.Create(
                    Path.Combine(desktop, "پرتاب (Partab).lnk"),
                    exePath,
                    installDir,
                    iconPath,
                    "پرتاب — انتقال فایل شبکه داخلی");
            }

            if (createStartMenuShortcut)
            {
                string programsMenu = Environment.GetFolderPath(Environment.SpecialFolder.Programs);
                string menuFolder = Path.Combine(programsMenu, "پرتاب");
                ShortcutHelper.Create(
                    Path.Combine(menuFolder, "پرتاب (Partab).lnk"),
                    exePath,
                    installDir,
                    iconPath,
                    "پرتاب — انتقال فایل شبکه داخلی");
                ShortcutHelper.Create(
                    Path.Combine(menuFolder, "حذف پرتاب.lnk"),
                    uninstallPath,
                    installDir,
                    iconPath,
                    "حذف برنامه پرتاب");
            }

            onProgress(90, "ثبت برنامه در ویندوز...");
            long sizeKb = new FileInfo(exePath).Length / 1024;
            using (RegistryKey key = Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\Partab"))
            {
                key.SetValue("DisplayName", "پرتاب (Partab)");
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

            onProgress(100, "نصب با موفقیت تکمیل شد!");
            return exePath;
        }
    }

    internal sealed class SetupForm : Form
    {
        private readonly TextBox _dirBox;
        private readonly Button _browseBtn;
        private readonly CheckBox _desktopChk;
        private readonly CheckBox _startMenuChk;
        private readonly CheckBox _launchChk;
        private readonly ProgressBar _progress;
        private readonly Label _statusLabel;
        private readonly Button _installBtn;
        private readonly Button _cancelBtn;
        private bool _installing;

        public SetupForm()
        {
            Text = "نصب پرتاب (Partab 0.1.0)";
            ClientSize = new Size(470, 350);
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            RightToLeft = RightToLeft.Yes;
            RightToLeftLayout = true;
            BackColor = Color.FromArgb(15, 23, 42);
            ForeColor = Color.FromArgb(241, 245, 249);
            Font = new Font("Tahoma", 9.5f);

            try
            {
                using (Stream ico = Assembly.GetExecutingAssembly().GetManifestResourceStream("partab.ico"))
                {
                    if (ico != null) Icon = new Icon(ico);
                }
            }
            catch { }

            PictureBox logo = new PictureBox();
            logo.Size = new Size(48, 48);
            logo.Location = new Point(22, 20);
            logo.SizeMode = PictureBoxSizeMode.Zoom;
            if (Icon != null) logo.Image = Icon.ToBitmap();
            Controls.Add(logo);

            Label title = new Label();
            title.Text = "نصب برنامه پرتاب (Partab)";
            title.Font = new Font("Tahoma", 13f, FontStyle.Bold);
            title.AutoSize = true;
            title.Location = new Point(82, 20);
            Controls.Add(title);

            Label subtitle = new Label();
            subtitle.Text = "انتقال مستقیم فایل و پوشه در شبکه داخلی، بدون مصرف اینترنت";
            subtitle.ForeColor = Color.FromArgb(148, 163, 184);
            subtitle.AutoSize = true;
            subtitle.Location = new Point(82, 49);
            Controls.Add(subtitle);

            Label dirLbl = new Label();
            dirLbl.Text = "مسیر نصب:";
            dirLbl.AutoSize = true;
            dirLbl.Location = new Point(22, 92);
            Controls.Add(dirLbl);

            _dirBox = new TextBox();
            _dirBox.Text = InstallEngine.DefaultInstallDir();
            _dirBox.RightToLeft = RightToLeft.No;
            _dirBox.BackColor = Color.FromArgb(8, 13, 26);
            _dirBox.ForeColor = Color.FromArgb(241, 245, 249);
            _dirBox.BorderStyle = BorderStyle.FixedSingle;
            _dirBox.Location = new Point(22, 114);
            _dirBox.Size = new Size(332, 26);
            Controls.Add(_dirBox);

            _browseBtn = new Button();
            _browseBtn.Text = "انتخاب...";
            _browseBtn.FlatStyle = FlatStyle.Flat;
            _browseBtn.BackColor = Color.FromArgb(30, 41, 59);
            _browseBtn.ForeColor = Color.FromArgb(241, 245, 249);
            _browseBtn.Location = new Point(364, 113);
            _browseBtn.Size = new Size(84, 28);
            _browseBtn.Click += OnBrowseClick;
            Controls.Add(_browseBtn);

            _desktopChk = new CheckBox();
            _desktopChk.Text = "ایجاد میانبر روی دسکتاپ (Desktop)";
            _desktopChk.Checked = true;
            _desktopChk.AutoSize = true;
            _desktopChk.Location = new Point(22, 156);
            Controls.Add(_desktopChk);

            _startMenuChk = new CheckBox();
            _startMenuChk.Text = "افزودن به منوی استارت (Start Menu)";
            _startMenuChk.Checked = true;
            _startMenuChk.AutoSize = true;
            _startMenuChk.Location = new Point(22, 184);
            Controls.Add(_startMenuChk);

            _launchChk = new CheckBox();
            _launchChk.Text = "اجرای پرتاب بلافاصله پس از پایان نصب";
            _launchChk.Checked = true;
            _launchChk.AutoSize = true;
            _launchChk.Location = new Point(22, 212);
            Controls.Add(_launchChk);

            _statusLabel = new Label();
            _statusLabel.Text = "آماده نصب";
            _statusLabel.ForeColor = Color.FromArgb(148, 163, 184);
            _statusLabel.AutoSize = true;
            _statusLabel.Location = new Point(22, 248);
            Controls.Add(_statusLabel);

            _progress = new ProgressBar();
            _progress.Minimum = 0;
            _progress.Maximum = 100;
            _progress.Location = new Point(22, 270);
            _progress.Size = new Size(426, 16);
            Controls.Add(_progress);

            _installBtn = new Button();
            _installBtn.Text = "نصب پرتاب";
            _installBtn.FlatStyle = FlatStyle.Flat;
            _installBtn.FlatAppearance.BorderSize = 0;
            _installBtn.BackColor = Color.FromArgb(56, 189, 248);
            _installBtn.ForeColor = Color.FromArgb(6, 34, 56);
            _installBtn.Font = new Font("Tahoma", 9.5f, FontStyle.Bold);
            _installBtn.Location = new Point(22, 298);
            _installBtn.Size = new Size(130, 34);
            _installBtn.Click += OnInstallClick;
            Controls.Add(_installBtn);

            _cancelBtn = new Button();
            _cancelBtn.Text = "انصراف";
            _cancelBtn.FlatStyle = FlatStyle.Flat;
            _cancelBtn.BackColor = Color.FromArgb(30, 41, 59);
            _cancelBtn.ForeColor = Color.FromArgb(241, 245, 249);
            _cancelBtn.Location = new Point(162, 298);
            _cancelBtn.Size = new Size(92, 34);
            _cancelBtn.Click += delegate { if (!_installing) Close(); };
            Controls.Add(_cancelBtn);

            AcceptButton = _installBtn;
            CancelButton = _cancelBtn;
        }

        private void OnBrowseClick(object sender, EventArgs e)
        {
            using (FolderBrowserDialog dlg = new FolderBrowserDialog())
            {
                dlg.Description = "انتخاب پوشه نصب پرتاب";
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

        private void OnInstallClick(object sender, EventArgs e)
        {
            string targetDir = (_dirBox.Text ?? "").Trim();
            if (string.IsNullOrEmpty(targetDir))
            {
                MessageBox.Show("لطفاً مسیر نصب را مشخص کنید.", Text, MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }

            _installing = true;
            _installBtn.Enabled = false;
            _cancelBtn.Enabled = false;
            _browseBtn.Enabled = false;
            _dirBox.Enabled = false;
            _desktopChk.Enabled = false;
            _startMenuChk.Enabled = false;
            _launchChk.Enabled = false;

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
                        delegate(int pct, string msg)
                        {
                            if (!IsDisposed)
                            {
                                BeginInvoke((MethodInvoker)delegate()
                                {
                                    _progress.Value = Math.Min(100, Math.Max(0, pct));
                                    _statusLabel.Text = msg;
                                });
                            }
                        });

                    if (!IsDisposed)
                    {
                        BeginInvoke((MethodInvoker)delegate()
                        {
                            _installing = false;
                            if (launchAfter)
                            {
                                ProcessStartInfo psi = new ProcessStartInfo(exePath);
                                psi.WorkingDirectory = targetDir;
                                psi.UseShellExecute = true;
                                Process.Start(psi);
                                Close();
                            }
                            else
                            {
                                MessageBox.Show(
                                    "پرتاب با موفقیت نصب شد و میانبر آن ایجاد گردید.",
                                    Text,
                                    MessageBoxButtons.OK,
                                    MessageBoxIcon.Information,
                                    MessageBoxDefaultButton.Button1,
                                    MessageBoxOptions.RightAlign | MessageBoxOptions.RtlReading);
                                Close();
                            }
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
                            _installBtn.Enabled = true;
                            _cancelBtn.Enabled = true;
                            _browseBtn.Enabled = true;
                            _dirBox.Enabled = true;
                            _desktopChk.Enabled = true;
                            _startMenuChk.Enabled = true;
                            _launchChk.Enabled = true;
                            _statusLabel.Text = "خطا در نصب";
                            MessageBox.Show(
                                "نصب ناموفق بود:\n" + ex.Message,
                                Text,
                                MessageBoxButtons.OK,
                                MessageBoxIcon.Error,
                                MessageBoxDefaultButton.Button1,
                                MessageBoxOptions.RightAlign | MessageBoxOptions.RtlReading);
                        });
                    }
                }
            });
            worker.IsBackground = true;
            worker.Start();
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
                string exePath = InstallEngine.RunInstall(InstallEngine.DefaultInstallDir(), true, true, delegate { });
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
