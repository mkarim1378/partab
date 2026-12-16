using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Reflection;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("حذف پرتاب (Partab Uninstaller)")]
[assembly: AssemblyProduct("Partab")]
[assembly: AssemblyVersion("0.1.0.0")]

namespace PartabInstaller
{
    internal static class UninstallProgram
    {
        private static void TryGracefulShutdown(string installDir)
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
                // Not running or already closed.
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
                catch
                {
                    // Ignore inaccessible processes.
                }
                finally
                {
                    p.Dispose();
                }
            }
        }

        private static void DeleteFileSafe(string filePath)
        {
            try
            {
                if (File.Exists(filePath)) File.Delete(filePath);
            }
            catch
            {
                // Best effort.
            }
        }

        private static void DeleteDirSafe(string dirPath)
        {
            try
            {
                if (Directory.Exists(dirPath)) Directory.Delete(dirPath, true);
            }
            catch
            {
                // Best effort.
            }
        }

        [STAThread]
        private static int Main(string[] args)
        {
            Application.EnableVisualStyles();
            bool silent = false;
            for (int i = 0; i < args.Length; i++)
            {
                if (string.Equals(args[i], "/S", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(args[i], "--silent", StringComparison.OrdinalIgnoreCase))
                {
                    silent = true;
                }
            }

            if (!silent)
            {
                DialogResult confirm = MessageBox.Show(
                    "آیا مطمئن هستید که می‌خواهید برنامه «پرتاب» را حذف کنید؟\n(فایل‌های دریافت‌شده در پوشه Downloads حذف نمی‌شوند.)",
                    "حذف پرتاب (Partab)",
                    MessageBoxButtons.YesNo,
                    MessageBoxIcon.Question,
                    MessageBoxDefaultButton.Button2,
                    MessageBoxOptions.RightAlign | MessageBoxOptions.RtlReading);
                if (confirm != DialogResult.Yes) return 0;
            }

            string installDir = Path.GetDirectoryName(Application.ExecutablePath);
            TryGracefulShutdown(installDir);

            try
            {
                using (RegistryKey runKey = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run", true))
                {
                    if (runKey != null) runKey.DeleteValue("Partab", false);
                }
            }
            catch { }

            try
            {
                Registry.CurrentUser.DeleteSubKeyTree(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\Partab", false);
            }
            catch { }

            string desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
            DeleteFileSafe(Path.Combine(desktop, "پرتاب (Partab).lnk"));
            DeleteFileSafe(Path.Combine(desktop, "پرتاب.lnk"));

            string programsMenu = Environment.GetFolderPath(Environment.SpecialFolder.Programs);
            DeleteDirSafe(Path.Combine(programsMenu, "پرتاب"));

            DeleteFileSafe(Path.Combine(installDir, "partab.exe"));
            DeleteFileSafe(Path.Combine(installDir, "partab.ico"));

            // Schedule self-cleanup of uninstall.exe and the install folder after exit.
            try
            {
                string selfExe = Application.ExecutablePath;
                string cmdArgs = "/c ping 127.0.0.1 -n 3 >nul & del /f /q \"" + selfExe + "\" & rmdir \"" + installDir + "\" 2>nul";
                ProcessStartInfo psi = new ProcessStartInfo("cmd.exe", cmdArgs);
                psi.CreateNoWindow = true;
                psi.UseShellExecute = false;
                psi.WindowStyle = ProcessWindowStyle.Hidden;
                Process.Start(psi);
            }
            catch { }

            if (!silent)
            {
                MessageBox.Show(
                    "برنامه پرتاب با موفقیت از سیستم حذف شد.",
                    "حذف پرتاب (Partab)",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Information,
                    MessageBoxDefaultButton.Button1,
                    MessageBoxOptions.RightAlign | MessageBoxOptions.RtlReading);
            }
            return 0;
        }
    }
}
