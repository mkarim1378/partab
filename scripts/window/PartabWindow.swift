import AppKit
import Foundation
import WebKit

private let activateNotificationName = Notification.Name("ir.partab.app.activate")

final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKUIDelegate, WKNavigationDelegate, WKScriptMessageHandler, WKDownloadDelegate {
    private var window: NSWindow!
    private var webView: WKWebView!
    private var statusItem: NSStatusItem!
    private var lockFd: Int32 = -1
    private var allowTerminate = false

    private let targetUrlString: String
    private let relaunchPath: String
    private let launchedByServer: Bool

    init(url: String, relaunchPath: String, launchedByServer: Bool) {
        self.targetUrlString = url
        self.relaunchPath = relaunchPath
        self.launchedByServer = launchedByServer
        super.init()
    }

    func acquireSingleInstanceLock() -> Bool {
        let lockPath = NSTemporaryDirectory() + "partab-ui-\(getuid()).lock"
        let fd = open(lockPath, O_CREAT | O_RDWR, 0o600)
        if fd < 0 { return true }
        if flock(fd, LOCK_EX | LOCK_NB) != 0 {
            close(fd)
            return false
        }
        lockFd = fd
        return true
    }

    private func isBackendAlive() -> Bool {
        guard let baseUrl = URL(string: targetUrlString),
              var comps = URLComponents(url: baseUrl, resolvingAgainstBaseURL: false) else {
            return false
        }
        comps.path = "/api/info"
        comps.query = nil
        guard let infoUrl = comps.url else { return false }

        let sem = DispatchSemaphore(value: 0)
        var ok = false
        var req = URLRequest(url: infoUrl)
        req.timeoutInterval = 0.8
        let task = URLSession.shared.dataTask(with: req) { _, resp, _ in
            if let http = resp as? HTTPURLResponse, http.statusCode == 200 {
                ok = true
            }
            sem.signal()
        }
        task.resume()
        _ = sem.wait(timeout: .now() + 1.0)
        return ok
    }

    private func ensureBackendRunning() {
        if isBackendAlive() { return }
        guard !relaunchPath.isEmpty, FileManager.default.isExecutableFile(atPath: relaunchPath) else {
            return
        }
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: relaunchPath)
        proc.arguments = ["--no-open"]
        proc.currentDirectoryURL = URL(fileURLWithPath: relaunchPath).deletingLastPathComponent()
        do {
            try proc.run()
            for _ in 0..<30 {
                Thread.sleep(forTimeInterval: 0.15)
                if isBackendAlive() { break }
            }
        } catch {
            // Best effort backend start.
        }
    }

    private func shutdownBackendSync() {
        guard let baseUrl = URL(string: targetUrlString),
              var comps = URLComponents(url: baseUrl, resolvingAgainstBaseURL: false) else {
            return
        }
        comps.path = "/api/shutdown"
        comps.query = nil
        guard let shutdownUrl = comps.url else { return }

        let sem = DispatchSemaphore(value: 0)
        var req = URLRequest(url: shutdownUrl)
        req.httpMethod = "POST"
        req.timeoutInterval = 1.0
        URLSession.shared.dataTask(with: req) { _, _, _ in
            sem.signal()
        }.resume()
        _ = sem.wait(timeout: .now() + 1.2)
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        if !acquireSingleInstanceLock() {
            DistributedNotificationCenter.default().postNotificationName(
                activateNotificationName,
                object: nil,
                userInfo: nil,
                deliverImmediately: true
            )
            NSApp.terminate(nil)
            return
        }

        if !launchedByServer {
            ensureBackendRunning()
        }

        setupMainMenu()
        setupStatusItem()
        setupWindow()

        DistributedNotificationCenter.default().addObserver(
            self,
            selector: #selector(handleActivateNotification),
            name: activateNotificationName,
            object: nil
        )

        showMainWindow()
    }

    @objc private func handleActivateNotification() {
        DispatchQueue.main.async { [weak self] in
            self?.showMainWindow()
        }
    }

    private func setupMainMenu() {
        let mainMenu = NSMenu()

        let appMenuItem = NSMenuItem()
        mainMenu.addItem(appMenuItem)
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "باز کردن پرتاب", action: #selector(showMainWindowAction), keyEquivalent: "o")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "خروج از پرتاب", action: #selector(quitAppAction), keyEquivalent: "q")
        appMenuItem.submenu = appMenu

        let editMenuItem = NSMenuItem()
        mainMenu.addItem(editMenuItem)
        let editMenu = NSMenu(title: "Edit")
        editMenu.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
        editMenu.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "Z")
        editMenu.addItem(.separator())
        editMenu.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editMenuItem.submenu = editMenu

        let windowMenuItem = NSMenuItem()
        mainMenu.addItem(windowMenuItem)
        let windowMenu = NSMenu(title: "Window")
        windowMenu.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windowMenu.addItem(withTitle: "Close", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        windowMenuItem.submenu = windowMenu

        NSApp.mainMenu = mainMenu
    }

    private func setupStatusItem() {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        if let button = statusItem.button {
            if #available(macOS 11.0, *),
               let img = NSImage(systemSymbolName: "paperplane.fill", accessibilityDescription: "Partab") {
                img.isTemplate = true
                button.image = img
            } else {
                button.title = "پ"
            }
            button.toolTip = "Partab — انتقال فایل در شبکه داخلی"
        }

        let menu = NSMenu()
        let openItem = NSMenuItem(title: "باز کردن پرتاب", action: #selector(showMainWindowAction), keyEquivalent: "")
        openItem.target = self
        menu.addItem(openItem)
        menu.addItem(.separator())
        let quitItem = NSMenuItem(title: "خروج از پرتاب", action: #selector(quitAppAction), keyEquivalent: "")
        quitItem.target = self
        menu.addItem(quitItem)
        statusItem.menu = menu
    }

    private func setupWindow() {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.userContentController.add(self, name: "partab")

        let contentRect = NSRect(x: 0, y: 0, width: 1080, height: 780)
        window = NSWindow(
            contentRect: contentRect,
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = "Partab"
        window.minSize = NSSize(width: 420, height: 560)
        window.center()
        window.isReleasedWhenClosed = false
        window.appearance = NSAppearance(named: .darkAqua)
        window.backgroundColor = NSColor(srgbRed: 0.043, green: 0.059, blue: 0.11, alpha: 1.0)
        window.titlebarAppearsTransparent = true
        window.delegate = self

        webView = WKWebView(frame: contentRect, configuration: config)
        webView.autoresizingMask = [.width, .height]
        webView.uiDelegate = self
        webView.navigationDelegate = self
        webView.setValue(false, forKey: "drawsBackground")

        if let url = URL(string: targetUrlString) {
            webView.load(URLRequest(url: url))
        }

        window.contentView = webView
    }

    @objc private func showMainWindowAction() {
        showMainWindow()
    }

    @objc private func quitAppAction() {
        allowTerminate = true
        shutdownBackendSync()
        NSApp.terminate(nil)
    }

    func showMainWindow() {
        if window.isMiniaturized {
            window.deminiaturize(nil)
        }
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag {
            showMainWindow()
        }
        return true
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if !allowTerminate {
            shutdownBackendSync()
        }
        return .terminateNow
    }

    func applicationWillTerminate(_ notification: Notification) {
        if lockFd >= 0 {
            flock(lockFd, LOCK_UN)
            close(lockFd)
            lockFd = -1
        }
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        if allowTerminate {
            return true
        }
        sender.orderOut(nil)
        return false
    }

    // MARK: - WKScriptMessageHandler
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? String else { return }
        switch body {
        case "window:minimize":
            window.miniaturize(nil)
        case "window:close":
            window.orderOut(nil)
        case "window:quit":
            allowTerminate = true
            NSApp.terminate(nil)
        default:
            break
        }
    }

    // MARK: - WKUIDelegate (File & Directory Pickers)
    func webView(
        _ webView: WKWebView,
        runOpenPanelWith parameters: WKOpenPanelParameters,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping ([URL]?) -> Void
    ) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        if parameters.allowsDirectories {
            panel.canChooseDirectories = true
            panel.canChooseFiles = false
        } else {
            panel.canChooseDirectories = false
            panel.canChooseFiles = true
        }
        panel.beginSheetModal(for: window) { response in
            completionHandler(response == .OK ? panel.urls : nil)
        }
    }

    // MARK: - WKNavigationDelegate & WKDownloadDelegate
    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        if navigationAction.shouldPerformDownload {
            if #available(macOS 11.3, *) {
                decisionHandler(.download)
                return
            }
        }
        if let url = navigationAction.request.url {
            let host = url.host?.lowercased() ?? ""
            let isLocal = host == "localhost" || host == "127.0.0.1"
            if !isLocal && (url.scheme == "http" || url.scheme == "https") {
                NSWorkspace.shared.open(url)
                decisionHandler(.cancel)
                return
            }
        }
        decisionHandler(.allow)
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationResponse: WKNavigationResponse,
        decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void
    ) {
        if !navigationResponse.canShowMIMEType {
            if #available(macOS 11.3, *) {
                decisionHandler(.download)
                return
            }
        }
        decisionHandler(.allow)
    }

    @available(macOS 11.3, *)
    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    @available(macOS 11.3, *)
    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    @available(macOS 11.3, *)
    func download(
        _ download: WKDownload,
        decideDestinationUsing response: URLResponse,
        suggestedFilename: String,
        completionHandler: @escaping (URL?) -> Void
    ) {
        let downloads = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first
            ?? FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Downloads")
        let partabDir = downloads.appendingPathComponent("Partab", isDirectory: true)
        try? FileManager.default.createDirectory(at: partabDir, withIntermediateDirectories: true)

        let base = (suggestedFilename as NSString).lastPathComponent
        let cleanName = base.isEmpty ? "download" : base
        var dest = partabDir.appendingPathComponent(cleanName)
        var counter = 1
        while FileManager.default.fileExists(atPath: dest.path) {
            let ext = (cleanName as NSString).pathExtension
            let stem = (cleanName as NSString).deletingPathExtension
            let numbered = ext.isEmpty ? "\(stem) (\(counter))" : "\(stem) (\(counter)).\(ext)"
            dest = partabDir.appendingPathComponent(numbered)
            counter += 1
        }
        completionHandler(dest)
    }
}

// MARK: - CLI Entry
var url = "http://localhost:41235"
let bundleMacOSDir = URL(fileURLWithPath: CommandLine.arguments[0]).deletingLastPathComponent()
var relaunchPath = bundleMacOSDir.appendingPathComponent("partab").path
var launchedByServer = false

for arg in CommandLine.arguments.dropFirst() {
    if arg.hasPrefix("--url=") {
        url = String(arg.dropFirst(6))
    } else if arg.hasPrefix("--relaunch=") {
        relaunchPath = String(arg.dropFirst(11))
    } else if arg == "--launched-by-server" {
        launchedByServer = true
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let delegate = AppDelegate(url: url, relaunchPath: relaunchPath, launchedByServer: launchedByServer)
app.delegate = delegate
app.run()
