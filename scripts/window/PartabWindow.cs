using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("Partab")]
[assembly: AssemblyDescription("Partab Desktop Window")]
[assembly: AssemblyProduct("Partab")]
[assembly: AssemblyVersion("0.1.0.0")]

namespace PartabWindowHost
{
    [StructLayout(LayoutKind.Sequential)]
    internal struct RECT
    {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [StructLayout(LayoutKind.Sequential)]
    internal struct POINT
    {
        public int X;
        public int Y;
    }

    [StructLayout(LayoutKind.Sequential)]
    internal struct MINMAXINFO
    {
        public POINT ptReserved;
        public POINT ptMaxSize;
        public POINT ptMaxPosition;
        public POINT ptMinTrackSize;
        public POINT ptMaxTrackSize;
    }

    [StructLayout(LayoutKind.Sequential)]
    internal struct EventRegistrationToken
    {
        public long Value;
    }

    [StructLayout(LayoutKind.Sequential)]
    internal struct PROPERTYKEY
    {
        public Guid fmtid;
        public uint pid;
    }

    [StructLayout(LayoutKind.Explicit)]
    internal struct PROPVARIANT
    {
        [FieldOffset(0)] public ushort vt;
        [FieldOffset(8)] public IntPtr pwszVal;
    }

    [ComImport]
    [Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IPropertyStore
    {
        int GetCount(out uint cProps);
        int GetAt(uint iProp, out PROPERTYKEY pkey);
        int GetValue(ref PROPERTYKEY key, out PROPVARIANT pv);
        int SetValue(ref PROPERTYKEY key, ref PROPVARIANT pv);
        int Commit();
    }

    [ComImport]
    [Guid("4E8A3389-C9D8-4BD2-B6B5-124FEE6CC14D")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler
    {
        [PreserveSig]
        int Invoke(int errorCode, ICoreWebView2Environment createdEnvironment);
    }

    [ComImport]
    [Guid("6C4819F3-C9B7-4260-8127-C9F5BDE7F68C")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface ICoreWebView2CreateCoreWebView2ControllerCompletedHandler
    {
        [PreserveSig]
        int Invoke(int errorCode, ICoreWebView2Controller createdController);
    }

    [ComImport]
    [Guid("57213F19-00E6-49FA-8E07-898EA01ECBD2")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface ICoreWebView2WebMessageReceivedEventHandler
    {
        [PreserveSig]
        int Invoke(IntPtr sender, IntPtr args);
    }

    [ComImport]
    [Guid("15E1C6A3-C72A-4DF3-91D7-D097FBEC6BFD")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface ICoreWebView2PermissionRequestedEventHandler
    {
        [PreserveSig]
        int Invoke(IntPtr sender, IntPtr args);
    }

    [ComImport]
    [Guid("B96D755E-0319-4E92-A296-23436F46A1FC")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface ICoreWebView2Environment
    {
        [PreserveSig]
        int CreateCoreWebView2Controller(IntPtr parentWindow, ICoreWebView2CreateCoreWebView2ControllerCompletedHandler handler);
    }

    [ComImport]
    [Guid("4D00C0D1-9434-4EB6-8078-8697A560334F")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface ICoreWebView2Controller
    {
        [PreserveSig] int get_IsVisible([MarshalAs(UnmanagedType.Bool)] out bool isVisible);
        [PreserveSig] int put_IsVisible([MarshalAs(UnmanagedType.Bool)] bool isVisible);
        [PreserveSig] int get_Bounds(out RECT bounds);
        [PreserveSig] int put_Bounds(RECT bounds);
        [PreserveSig] int get_ZoomFactor(out double zoomFactor);
        [PreserveSig] int put_ZoomFactor(double zoomFactor);
        [PreserveSig] int add_ZoomFactorChanged(IntPtr eventHandler, out EventRegistrationToken token);
        [PreserveSig] int remove_ZoomFactorChanged(EventRegistrationToken token);
        [PreserveSig] int SetBoundsAndZoomFactor(RECT bounds, double zoomFactor);
        [PreserveSig] int MoveFocus(int reason);
        [PreserveSig] int add_MoveFocusRequested(IntPtr eventHandler, out EventRegistrationToken token);
        [PreserveSig] int remove_MoveFocusRequested(EventRegistrationToken token);
        [PreserveSig] int add_GotFocus(IntPtr eventHandler, out EventRegistrationToken token);
        [PreserveSig] int remove_GotFocus(EventRegistrationToken token);
        [PreserveSig] int add_LostFocus(IntPtr eventHandler, out EventRegistrationToken token);
        [PreserveSig] int remove_LostFocus(EventRegistrationToken token);
        [PreserveSig] int add_AcceleratorKeyPressed(IntPtr eventHandler, out EventRegistrationToken token);
        [PreserveSig] int remove_AcceleratorKeyPressed(EventRegistrationToken token);
        [PreserveSig] int get_ParentWindow(out IntPtr parentWindow);
        [PreserveSig] int put_ParentWindow(IntPtr parentWindow);
        [PreserveSig] int NotifyParentWindowPositionChanged();
        [PreserveSig] int Close();
        [PreserveSig] int get_CoreWebView2(out ICoreWebView2 coreWebView2);
    }

    [ComImport]
    [Guid("E562E4F0-D7FA-43AC-8D71-C05150499F00")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface ICoreWebView2Settings
    {
        [PreserveSig] int get_IsScriptEnabled([MarshalAs(UnmanagedType.Bool)] out bool isScriptEnabled);
        [PreserveSig] int put_IsScriptEnabled([MarshalAs(UnmanagedType.Bool)] bool isScriptEnabled);
        [PreserveSig] int get_IsWebMessageEnabled([MarshalAs(UnmanagedType.Bool)] out bool isWebMessageEnabled);
        [PreserveSig] int put_IsWebMessageEnabled([MarshalAs(UnmanagedType.Bool)] bool isWebMessageEnabled);
        [PreserveSig] int get_AreDefaultScriptDialogsEnabled([MarshalAs(UnmanagedType.Bool)] out bool areDefaultScriptDialogsEnabled);
        [PreserveSig] int put_AreDefaultScriptDialogsEnabled([MarshalAs(UnmanagedType.Bool)] bool areDefaultScriptDialogsEnabled);
        [PreserveSig] int get_IsStatusBarEnabled([MarshalAs(UnmanagedType.Bool)] out bool isStatusBarEnabled);
        [PreserveSig] int put_IsStatusBarEnabled([MarshalAs(UnmanagedType.Bool)] bool isStatusBarEnabled);
        [PreserveSig] int get_AreDevToolsEnabled([MarshalAs(UnmanagedType.Bool)] out bool areDevToolsEnabled);
        [PreserveSig] int put_AreDevToolsEnabled([MarshalAs(UnmanagedType.Bool)] bool areDevToolsEnabled);
        [PreserveSig] int get_AreDefaultContextMenusEnabled([MarshalAs(UnmanagedType.Bool)] out bool enabled);
        [PreserveSig] int put_AreDefaultContextMenusEnabled([MarshalAs(UnmanagedType.Bool)] bool enabled);
    }

    [ComImport]
    [Guid("0F99A40C-E962-4207-9E92-E37342764F65")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface ICoreWebView2WebMessageReceivedEventArgs
    {
        [PreserveSig] int get_Source([MarshalAs(UnmanagedType.LPWStr)] out string source);
        [PreserveSig] int get_WebMessageAsJson([MarshalAs(UnmanagedType.LPWStr)] out string webMessageAsJson);
        [PreserveSig] int TryGetWebMessageAsString([MarshalAs(UnmanagedType.LPWStr)] out string webMessageAsString);
    }

    [ComImport]
    [Guid("973AE2EF-FF18-4894-8FB2-3C758F046810")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface ICoreWebView2PermissionRequestedEventArgs
    {
        [PreserveSig] int get_Uri([MarshalAs(UnmanagedType.LPWStr)] out string uri);
        [PreserveSig] int get_PermissionKind(out int permissionKind);
        [PreserveSig] int get_IsUserInitiated([MarshalAs(UnmanagedType.Bool)] out bool isUserInitiated);
        [PreserveSig] int get_State(out int state);
        [PreserveSig] int put_State(int state);
    }

    [ComImport]
    [Guid("76ECEACB-0462-4D94-AC83-423A6793775E")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface ICoreWebView2
    {
        [PreserveSig] int get_Settings(out ICoreWebView2Settings settings);
        [PreserveSig] int get_Source([MarshalAs(UnmanagedType.LPWStr)] out string uri);
        [PreserveSig] int Navigate([MarshalAs(UnmanagedType.LPWStr)] string uri);
        [PreserveSig] int NavigateToString([MarshalAs(UnmanagedType.LPWStr)] string htmlContent);
        [PreserveSig] int add_NavigationStarting(IntPtr eventHandler, out EventRegistrationToken token);
        [PreserveSig] int remove_NavigationStarting(EventRegistrationToken token);
        [PreserveSig] int add_ContentLoading(IntPtr eventHandler, out EventRegistrationToken token);
        [PreserveSig] int remove_ContentLoading(EventRegistrationToken token);
        [PreserveSig] int add_SourceChanged(IntPtr eventHandler, out EventRegistrationToken token);
        [PreserveSig] int remove_SourceChanged(EventRegistrationToken token);
        [PreserveSig] int add_HistoryChanged(IntPtr eventHandler, out EventRegistrationToken token);
        [PreserveSig] int remove_HistoryChanged(EventRegistrationToken token);
        [PreserveSig] int add_NavigationCompleted(IntPtr eventHandler, out EventRegistrationToken token);
        [PreserveSig] int remove_NavigationCompleted(EventRegistrationToken token);
        [PreserveSig] int add_FrameNavigationStarting(IntPtr eventHandler, out EventRegistrationToken token);
        [PreserveSig] int remove_FrameNavigationStarting(EventRegistrationToken token);
        [PreserveSig] int add_FrameNavigationCompleted(IntPtr eventHandler, out EventRegistrationToken token);
        [PreserveSig] int remove_FrameNavigationCompleted(EventRegistrationToken token);
        [PreserveSig] int add_ScriptDialogOpening(IntPtr eventHandler, out EventRegistrationToken token);
        [PreserveSig] int remove_ScriptDialogOpening(EventRegistrationToken token);
        [PreserveSig] int add_PermissionRequested(ICoreWebView2PermissionRequestedEventHandler eventHandler, out EventRegistrationToken token);
        [PreserveSig] int remove_PermissionRequested(EventRegistrationToken token);
        [PreserveSig] int add_ProcessFailed(IntPtr eventHandler, out EventRegistrationToken token);
        [PreserveSig] int remove_ProcessFailed(EventRegistrationToken token);
        [PreserveSig] int AddScriptToExecuteOnDocumentCreated([MarshalAs(UnmanagedType.LPWStr)] string javaScript, IntPtr handler);
        [PreserveSig] int RemoveScriptToExecuteOnDocumentCreated([MarshalAs(UnmanagedType.LPWStr)] string id);
        [PreserveSig] int ExecuteScript([MarshalAs(UnmanagedType.LPWStr)] string javaScript, IntPtr handler);
        [PreserveSig] int CapturePreview(int imageFormat, IntPtr imageStream, IntPtr handler);
        [PreserveSig] int Reload();
        [PreserveSig] int PostWebMessageAsJson([MarshalAs(UnmanagedType.LPWStr)] string webMessageAsJson);
        [PreserveSig] int PostWebMessageAsString([MarshalAs(UnmanagedType.LPWStr)] string webMessageAsString);
        [PreserveSig] int add_WebMessageReceived(ICoreWebView2WebMessageReceivedEventHandler handler, out EventRegistrationToken token);
        [PreserveSig] int remove_WebMessageReceived(EventRegistrationToken token);
    }

    internal static class Native
    {
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        public static extern IntPtr LoadLibrary(string lpFileName);

        [DllImport("kernel32.dll", CharSet = CharSet.Ansi, SetLastError = true)]
        public static extern IntPtr GetProcAddress(IntPtr hModule, string procName);

        [UnmanagedFunctionPointer(CallingConvention.StdCall)]
        public delegate int CreateWebViewEnvironmentWithOptionsInternalFn(
            [MarshalAs(UnmanagedType.Bool)] bool checkEdgeInstall,
            int runtimeType,
            [MarshalAs(UnmanagedType.LPWStr)] string userDataFolder,
            IntPtr environmentOptions,
            ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler handler);

        [UnmanagedFunctionPointer(CallingConvention.StdCall)]
        public delegate int TryGetWebMessageAsStringFn(IntPtr thisPtr, out IntPtr strPtr);

        [UnmanagedFunctionPointer(CallingConvention.StdCall)]
        public delegate int GetUriFn(IntPtr thisPtr, out IntPtr strPtr);

        [UnmanagedFunctionPointer(CallingConvention.StdCall)]
        public delegate int PutPermissionStateFn(IntPtr thisPtr, int state);

        [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
        public static extern int SetCurrentProcessExplicitAppUserModelID([MarshalAs(UnmanagedType.LPWStr)] string appId);

        [DllImport("shell32.dll")]
        public static extern int SHGetPropertyStoreForWindow(IntPtr hwnd, ref Guid iid, out IPropertyStore propertyStore);

        [DllImport("ole32.dll")]
        public static extern int PropVariantClear(ref PROPVARIANT pvar);

        [DllImport("user32.dll")]
        public static extern bool ReleaseCapture();

        [DllImport("user32.dll")]
        public static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);

        [DllImport("dwmapi.dll")]
        public static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);
    }

    internal static class WebView2Locator
    {
        private static readonly string ClientGuid = "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";

        public static string FindEmbeddedDll()
        {
            string arch = Environment.Is64BitProcess ? "x64" : "x86";
            string[] regRoots = new string[]
            {
                @"HKEY_LOCAL_MACHINE\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\" + ClientGuid,
                @"HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\EdgeUpdate\Clients\" + ClientGuid,
                @"HKEY_CURRENT_USER\Software\Microsoft\EdgeUpdate\Clients\" + ClientGuid,
            };

            string pf86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
            string pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);

            foreach (string regKey in regRoots)
            {
                try
                {
                    object pvObj = Registry.GetValue(regKey, "pv", null);
                    string pv = pvObj != null ? pvObj.ToString() : null;
                    if (string.IsNullOrEmpty(pv)) continue;

                    string[] bases = new string[]
                    {
                        Path.Combine(pf86, @"Microsoft\EdgeWebView\Application"),
                        Path.Combine(pf, @"Microsoft\EdgeWebView\Application"),
                        Path.Combine(local, @"Microsoft\EdgeWebView\Application"),
                    };
                    foreach (string b in bases)
                    {
                        string candidate = Path.Combine(b, pv, "EBWebView", arch, "EmbeddedBrowserWebView.dll");
                        if (File.Exists(candidate)) return candidate;
                    }
                }
                catch { }
            }

            // Fallback: scan EdgeWebView\Application directly
            string[] roots = new string[]
            {
                Path.Combine(pf86, @"Microsoft\EdgeWebView\Application"),
                Path.Combine(pf, @"Microsoft\EdgeWebView\Application"),
                Path.Combine(local, @"Microsoft\EdgeWebView\Application"),
            };
            foreach (string r in roots)
            {
                try
                {
                    if (!Directory.Exists(r)) continue;
                    string[] dirs = Directory.GetDirectories(r);
                    Array.Sort(dirs);
                    Array.Reverse(dirs);
                    foreach (string d in dirs)
                    {
                        string candidate = Path.Combine(d, "EBWebView", arch, "EmbeddedBrowserWebView.dll");
                        if (File.Exists(candidate)) return candidate;
                    }
                }
                catch { }
            }

            return null;
        }
    }

    internal sealed class PartabForm : Form,
        ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler,
        ICoreWebView2CreateCoreWebView2ControllerCompletedHandler,
        ICoreWebView2WebMessageReceivedEventHandler,
        ICoreWebView2PermissionRequestedEventHandler
    {
        private readonly string _url;
        private readonly string _userDataDir;
        private readonly string _relaunchExe;
        private readonly string _iconPath;
        private readonly EventWaitHandle _activateEvent;

        private ICoreWebView2Environment _env;
        private ICoreWebView2Controller _controller;
        private ICoreWebView2 _webview;
        private bool _closing;
        private bool _allowExit;
        private NotifyIcon _trayIcon;
        private ContextMenuStrip _trayMenu;

        private const int WM_NCCALCSIZE = 0x0083;
        private const int WM_NCHITTEST = 0x0084;
        private const int WM_GETMINMAXINFO = 0x0024;
        private const int WM_NCLBUTTONDOWN = 0x00A1;
        private const int HTCAPTION = 2;
        private const int HTLEFT = 10;
        private const int HTRIGHT = 11;
        private const int HTTOP = 12;
        private const int HTTOPLEFT = 13;
        private const int HTTOPRIGHT = 14;
        private const int HTBOTTOM = 15;
        private const int HTBOTTOMLEFT = 16;
        private const int HTBOTTOMRIGHT = 17;

        public PartabForm(string url, string userDataDir, string relaunchExe, string iconPath, EventWaitHandle activateEvent)
        {
            _url = url;
            _userDataDir = userDataDir;
            _relaunchExe = relaunchExe;
            _iconPath = iconPath;
            _activateEvent = activateEvent;

            Text = "Partab";
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.CenterScreen;
            Size = new Size(1080, 780);
            MinimumSize = new Size(760, 540);
            BackColor = Color.FromArgb(11, 15, 28);

            if (!string.IsNullOrEmpty(iconPath) && File.Exists(iconPath))
            {
                try { Icon = new Icon(iconPath); } catch { }
            }

            InitTrayIcon();
            StartActivateListener();
        }

        private void InitTrayIcon()
        {
            _trayMenu = new ContextMenuStrip();
            _trayMenu.RightToLeft = RightToLeft.Yes;
            _trayMenu.ShowImageMargin = false;
            _trayMenu.BackColor = Color.FromArgb(16, 21, 38);
            _trayMenu.ForeColor = Color.FromArgb(241, 245, 249);

            ToolStripMenuItem openItem = new ToolStripMenuItem("باز کردن Partab");
            openItem.Font = new Font("Segoe UI", 9.5f, FontStyle.Bold);
            openItem.Click += delegate { ShowAndFocusWindow(); };

            ToolStripMenuItem downloadsItem = new ToolStripMenuItem("باز کردن پوشه دانلودها");
            downloadsItem.Click += delegate { OpenDownloadsFolder(); };

            ToolStripMenuItem copyUrlItem = new ToolStripMenuItem("کپی نشانی شبکه داخلی");
            copyUrlItem.Click += delegate { CopyLanAddress(); };

            ToolStripMenuItem exitItem = new ToolStripMenuItem("خروج کامل از Partab");
            exitItem.ForeColor = Color.FromArgb(248, 113, 113);
            exitItem.Click += delegate { QuitApplication(); };

            _trayMenu.Items.Add(openItem);
            _trayMenu.Items.Add(downloadsItem);
            _trayMenu.Items.Add(copyUrlItem);
            _trayMenu.Items.Add(new ToolStripSeparator());
            _trayMenu.Items.Add(exitItem);

            _trayIcon = new NotifyIcon();
            _trayIcon.Text = "Partab";
            _trayIcon.Icon = Icon ?? SystemIcons.Application;
            _trayIcon.ContextMenuStrip = _trayMenu;
            _trayIcon.Visible = true;
            _trayIcon.MouseClick += delegate(object s, MouseEventArgs e)
            {
                if (e.Button == MouseButtons.Left)
                {
                    ShowAndFocusWindow();
                }
            };
            _trayIcon.DoubleClick += delegate { ShowAndFocusWindow(); };
        }

        private void ShowAndFocusWindow()
        {
            if (IsDisposed) return;
            if (!Visible) Show();
            if (WindowState == FormWindowState.Minimized)
            {
                WindowState = FormWindowState.Normal;
            }
            Activate();
            BringToFront();
        }

        private string ApiBaseUrl()
        {
            Uri u = new Uri(_url);
            return u.GetLeftPart(UriPartial.Authority);
        }

        private void OpenDownloadsFolder()
        {
            ThreadPool.QueueUserWorkItem(delegate
            {
                try
                {
                    HttpWebRequest req = (HttpWebRequest)WebRequest.Create(ApiBaseUrl() + "/api/open-downloads");
                    req.Method = "POST";
                    req.Timeout = 2000;
                    req.ContentLength = 0;
                    using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse()) { }
                }
                catch
                {
                    try
                    {
                        string dl = Path.Combine(
                            Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
                            "Downloads",
                            "Partab");
                        Directory.CreateDirectory(dl);
                        Process.Start(new ProcessStartInfo("explorer.exe", dl) { UseShellExecute = true });
                    }
                    catch { }
                }
            });
        }

        private void CopyLanAddress()
        {
            ThreadPool.QueueUserWorkItem(delegate
            {
                try
                {
                    HttpWebRequest req = (HttpWebRequest)WebRequest.Create(ApiBaseUrl() + "/api/info");
                    req.Method = "GET";
                    req.Timeout = 2000;
                    string json;
                    using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                    using (StreamReader sr = new StreamReader(resp.GetResponseStream()))
                    {
                        json = sr.ReadToEnd();
                    }
                    string ip = ExtractJsonString(json, "ip");
                    int port = ExtractJsonInt(json, "port", 41235);
                    if (!string.IsNullOrEmpty(ip))
                    {
                        string lanUrl = "http://" + ip + ":" + port;
                        BeginInvoke((MethodInvoker)delegate
                        {
                            try
                            {
                                Clipboard.SetText(lanUrl);
                                _trayIcon.ShowBalloonTip(2000, "Partab", "نشانی شبکه داخلی کپی شد:\n" + lanUrl, ToolTipIcon.Info);
                            }
                            catch { }
                        });
                    }
                }
                catch { }
            });
        }

        private static string ExtractJsonString(string json, string key)
        {
            string pattern = "\"" + key + "\":\"";
            int idx = json.IndexOf(pattern, StringComparison.Ordinal);
            if (idx < 0) return null;
            int start = idx + pattern.Length;
            int end = json.IndexOf('"', start);
            return end > start ? json.Substring(start, end - start) : null;
        }

        private static int ExtractJsonInt(string json, string key, int fallback)
        {
            string pattern = "\"" + key + "\":";
            int idx = json.IndexOf(pattern, StringComparison.Ordinal);
            if (idx < 0) return fallback;
            int start = idx + pattern.Length;
            int end = start;
            while (end < json.Length && char.IsDigit(json[end])) end++;
            int val;
            return (end > start && int.TryParse(json.Substring(start, end - start), out val)) ? val : fallback;
        }

        private void QuitApplication()
        {
            _allowExit = true;
            ThreadPool.QueueUserWorkItem(delegate
            {
                try
                {
                    HttpWebRequest req = (HttpWebRequest)WebRequest.Create(ApiBaseUrl() + "/api/shutdown");
                    req.Method = "POST";
                    req.Timeout = 1500;
                    req.ContentLength = 0;
                    using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse()) { }
                }
                catch { }
                try
                {
                    if (!IsDisposed) BeginInvoke((MethodInvoker)delegate { Close(); });
                }
                catch { }
            });
        }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.Style |= 0x00020000 | 0x00080000; // WS_MINIMIZEBOX | WS_SYSMENU
                return cp;
            }
        }

        private void StartActivateListener()
        {
            if (_activateEvent == null) return;
            Thread t = new Thread(delegate()
            {
                while (!_closing)
                {
                    try
                    {
                        if (_activateEvent.WaitOne(500))
                        {
                            if (_closing || IsDisposed) break;
                            BeginInvoke((MethodInvoker)delegate()
                            {
                                ShowAndFocusWindow();
                            });
                        }
                    }
                    catch { break; }
                }
            });
            t.IsBackground = true;
            t.Start();
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            ApplyTaskbarProperties();
            ApplyDwmAttributes();
        }

        private void ApplyDwmAttributes()
        {
            try
            {
                int dark = 1;
                Native.DwmSetWindowAttribute(Handle, 20, ref dark, sizeof(int)); // DWMWA_USE_IMMERSIVE_DARK_MODE
                int cornerPref = 2; // DWMWCP_ROUND
                Native.DwmSetWindowAttribute(Handle, 33, ref cornerPref, sizeof(int)); // DWMWA_WINDOW_CORNER_PREFERENCE
            }
            catch { }
        }

        private void ApplyTaskbarProperties()
        {
            try
            {
                Guid iid = new Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99");
                IPropertyStore store;
                int hr = Native.SHGetPropertyStoreForWindow(Handle, ref iid, out store);
                if (hr != 0 || store == null) return;

                Guid fmtid = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3");
                SetPropString(store, fmtid, 5, "Partab.Desktop"); // PKEY_AppUserModel_ID
                SetPropString(store, fmtid, 4, "Partab"); // PKEY_AppUserModel_RelaunchDisplayNameResource
                if (!string.IsNullOrEmpty(_relaunchExe))
                {
                    SetPropString(store, fmtid, 2, "\"" + _relaunchExe + "\""); // PKEY_AppUserModel_RelaunchCommand
                }
                if (!string.IsNullOrEmpty(_iconPath) && File.Exists(_iconPath))
                {
                    SetPropString(store, fmtid, 3, _iconPath + ",0"); // PKEY_AppUserModel_RelaunchIconResource
                }
                store.Commit();
                Marshal.ReleaseComObject(store);
            }
            catch { }
        }

        private static void SetPropString(IPropertyStore store, Guid fmtid, uint pid, string value)
        {
            PROPERTYKEY key = new PROPERTYKEY { fmtid = fmtid, pid = pid };
            PROPVARIANT pv = new PROPVARIANT { vt = 31, pwszVal = Marshal.StringToCoTaskMemUni(value) }; // VT_LPWSTR
            try
            {
                store.SetValue(ref key, ref pv);
            }
            finally
            {
                Native.PropVariantClear(ref pv);
            }
        }

        protected override void OnLoad(EventArgs e)
        {
            base.OnLoad(e);
            InitWebView2();
        }

        private void InitWebView2()
        {
            string dllPath = WebView2Locator.FindEmbeddedDll();
            if (string.IsNullOrEmpty(dllPath))
            {
                FallbackToBrowserAndExit();
                return;
            }

            IntPtr hMod = Native.LoadLibrary(dllPath);
            if (hMod == IntPtr.Zero)
            {
                FallbackToBrowserAndExit();
                return;
            }

            IntPtr proc = Native.GetProcAddress(hMod, "CreateWebViewEnvironmentWithOptionsInternal");
            if (proc == IntPtr.Zero)
            {
                FallbackToBrowserAndExit();
                return;
            }

            Directory.CreateDirectory(_userDataDir);
            Native.CreateWebViewEnvironmentWithOptionsInternalFn createEnv =
                (Native.CreateWebViewEnvironmentWithOptionsInternalFn)Marshal.GetDelegateForFunctionPointer(
                    proc, typeof(Native.CreateWebViewEnvironmentWithOptionsInternalFn));

            int hr = createEnv(true, 0, _userDataDir, IntPtr.Zero, this);
            if (hr != 0)
            {
                FallbackToBrowserAndExit();
            }
        }

        private void FallbackToBrowserAndExit()
        {
            try
            {
                Process.Start(new ProcessStartInfo(_url) { UseShellExecute = true });
            }
            catch { }
            Close();
        }

        int ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler.Invoke(int errorCode, ICoreWebView2Environment createdEnvironment)
        {
            if (errorCode != 0 || createdEnvironment == null)
            {
                FallbackToBrowserAndExit();
                return 0;
            }
            _env = createdEnvironment;
            _env.CreateCoreWebView2Controller(Handle, this);
            return 0;
        }

        int ICoreWebView2CreateCoreWebView2ControllerCompletedHandler.Invoke(int errorCode, ICoreWebView2Controller createdController)
        {
            if (errorCode != 0 || createdController == null)
            {
                FallbackToBrowserAndExit();
                return 0;
            }
            _controller = createdController;
            _controller.get_CoreWebView2(out _webview);

            if (_webview != null)
            {
                ICoreWebView2Settings settings;
                if (_webview.get_Settings(out settings) == 0 && settings != null)
                {
                    settings.put_IsStatusBarEnabled(false);
                    settings.put_AreDefaultContextMenusEnabled(true);
                    settings.put_AreDevToolsEnabled(false);
                }

                EventRegistrationToken tok;
                _webview.add_WebMessageReceived(this, out tok);
                _webview.add_PermissionRequested(this, out tok);
                _webview.Navigate(_url);
            }

            SyncWebViewBounds();
            NotifyMaximizeState();
            return 0;
        }

        int ICoreWebView2PermissionRequestedEventHandler.Invoke(IntPtr sender, IntPtr args)
        {
            try
            {
                if (args == IntPtr.Zero) return 0;
                IntPtr vtable = Marshal.ReadIntPtr(args);
                Native.GetUriFn getUri = (Native.GetUriFn)Marshal.GetDelegateForFunctionPointer(
                    Marshal.ReadIntPtr(vtable, 3 * IntPtr.Size), typeof(Native.GetUriFn));
                IntPtr uriPtr;
                if (getUri(args, out uriPtr) == 0 && uriPtr != IntPtr.Zero)
                {
                    string uri = Marshal.PtrToStringUni(uriPtr);
                    Marshal.FreeCoTaskMem(uriPtr);
                    if (!string.IsNullOrEmpty(uri) && uri.StartsWith("http://localhost:", StringComparison.OrdinalIgnoreCase))
                    {
                        Native.PutPermissionStateFn putState = (Native.PutPermissionStateFn)Marshal.GetDelegateForFunctionPointer(
                            Marshal.ReadIntPtr(vtable, 7 * IntPtr.Size), typeof(Native.PutPermissionStateFn));
                        putState(args, 1); // COREWEBVIEW2_PERMISSION_STATE_ALLOW
                    }
                }
            }
            catch { }
            return 0;
        }

        int ICoreWebView2WebMessageReceivedEventHandler.Invoke(IntPtr sender, IntPtr args)
        {
            try
            {
                if (args == IntPtr.Zero) return 0;
                IntPtr vtable = Marshal.ReadIntPtr(args);
                Native.TryGetWebMessageAsStringFn tryGetMsg = (Native.TryGetWebMessageAsStringFn)Marshal.GetDelegateForFunctionPointer(
                    Marshal.ReadIntPtr(vtable, 5 * IntPtr.Size), typeof(Native.TryGetWebMessageAsStringFn));
                IntPtr strPtr;
                if (tryGetMsg(args, out strPtr) != 0 || strPtr == IntPtr.Zero) return 0;
                string msg = Marshal.PtrToStringUni(strPtr);
                Marshal.FreeCoTaskMem(strPtr);
                if (string.IsNullOrEmpty(msg)) return 0;

                if (msg == "window:minimize")
                {
                    WindowState = FormWindowState.Minimized;
                }
                else if (msg == "window:close")
                {
                    Hide();
                }
                else if (msg == "window:quit")
                {
                    _allowExit = true;
                    Close();
                }
                else if (msg == "window:drag")
                {
                    Native.ReleaseCapture();
                    Native.SendMessage(Handle, WM_NCLBUTTONDOWN, (IntPtr)HTCAPTION, IntPtr.Zero);
                }
            }
            catch { }
            return 0;
        }

        private void NotifyMaximizeState()
        {
            if (_webview == null) return;
            try
            {
                string stateStr = (WindowState == FormWindowState.Maximized) ? "maximized" : "normal";
                _webview.PostWebMessageAsString("window:state:" + stateStr);
            }
            catch { }
        }

        private void SyncWebViewBounds()
        {
            if (_controller == null) return;
            RECT r = new RECT
            {
                Left = 0,
                Top = 0,
                Right = ClientSize.Width,
                Bottom = ClientSize.Height,
            };
            _controller.put_Bounds(r);
        }

        protected override void OnResize(EventArgs e)
        {
            base.OnResize(e);
            SyncWebViewBounds();
            NotifyMaximizeState();
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == WM_NCCALCSIZE && m.WParam != IntPtr.Zero)
            {
                m.Result = IntPtr.Zero;
                return;
            }
            base.WndProc(ref m);
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            if (!_allowExit && e.CloseReason == CloseReason.UserClosing)
            {
                e.Cancel = true;
                Hide();
                return;
            }
            _closing = true;
            try
            {
                if (_trayIcon != null)
                {
                    _trayIcon.Visible = false;
                    _trayIcon.Dispose();
                    _trayIcon = null;
                }
            }
            catch { }
            try { if (_trayMenu != null) _trayMenu.Dispose(); } catch { }
            try { if (_controller != null) _controller.Close(); } catch { }
            base.OnFormClosing(e);
        }
    }

    internal static class Program
    {
        private static bool IsBackendAlive(string url)
        {
            try
            {
                Uri u = new Uri(url);
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(u.GetLeftPart(UriPartial.Authority) + "/api/info");
                req.Timeout = 800;
                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                {
                    return (int)resp.StatusCode == 200;
                }
            }
            catch
            {
                return false;
            }
        }

        private static void EnsureBackendRunning(string url, string relaunchExe)
        {
            if (IsBackendAlive(url)) return;
            if (string.IsNullOrEmpty(relaunchExe) || !File.Exists(relaunchExe)) return;
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo(relaunchExe, "--no-open");
                psi.WorkingDirectory = Path.GetDirectoryName(relaunchExe);
                psi.UseShellExecute = true;
                Process.Start(psi);
                for (int i = 0; i < 30; i++)
                {
                    Thread.Sleep(150);
                    if (IsBackendAlive(url)) break;
                }
            }
            catch { }
        }

        [STAThread]
        private static int Main(string[] args)
        {
            Native.SetCurrentProcessExplicitAppUserModelID("Partab.Desktop");

            string url = "http://localhost:41235";
            string userDataDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
                "Partab",
                "webview2-profile");
            string exeDir = Path.GetDirectoryName(Application.ExecutablePath);
            string relaunchExe = Path.Combine(exeDir, "partab.exe");
            string iconPath = Path.Combine(exeDir, "partab.ico");

            bool launchedByServer = false;
            for (int i = 0; i < args.Length; i++)
            {
                string a = args[i];
                if (a.StartsWith("--url=", StringComparison.OrdinalIgnoreCase))
                    url = a.Substring(6);
                else if (a.StartsWith("--user-data-dir=", StringComparison.OrdinalIgnoreCase))
                    userDataDir = a.Substring(16);
                else if (a.StartsWith("--relaunch=", StringComparison.OrdinalIgnoreCase))
                    relaunchExe = a.Substring(11);
                else if (a.StartsWith("--icon=", StringComparison.OrdinalIgnoreCase))
                    iconPath = a.Substring(7);
                else if (string.Equals(a, "--launched-by-server", StringComparison.OrdinalIgnoreCase))
                    launchedByServer = true;
            }

            bool createdNew;
            using (EventWaitHandle activateEvent = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\PartabWindowActivate", out createdNew))
            {
                if (!createdNew)
                {
                    activateEvent.Set();
                    return 0;
                }

                if (!launchedByServer)
                {
                    EnsureBackendRunning(url, relaunchExe);
                }

                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Application.Run(new PartabForm(url, userDataDir, relaunchExe, iconPath, activateEvent));
            }
            return 0;
        }
    }
}
