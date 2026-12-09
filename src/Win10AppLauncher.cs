using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace PersonalCrmWin10
{
    internal static class Program
    {
        private const int MaxBodyBytes = 20 * 1024 * 1024; // 20 MB
        private static readonly object FileLock = new object();
        private static readonly Encoding Utf8NoBom = new UTF8Encoding(false);

        private static readonly Dictionary<string, string> StaticAllowlist = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
        {
            { "/", "index.html" },
            { "/index.html", "index.html" },
            { "/styles.css", "styles.css" },
            { "/app.js", "app.js" },
            { "/assets/app-icon.svg", @"assets\app-icon.svg" },
            { "/assets/app-icon.ico", @"assets\app-icon.ico" },
            { "/favicon.ico", @"assets\app-icon.ico" }
        };

        private static string _baseDir;
        private static string _dataDir;
        private static string _backupDir;
        private static string _dataFilePath;
        private static string _sessionToken;
        private static int _actualPort;
        private static TcpListener _listener;
        private static volatile bool _running = true;

        [STAThread]
        private static int Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            bool serverOnly = false;
            int requestedPort = 0;

            if (args != null)
            {
                foreach (string rawArg in args)
                {
                    if (string.IsNullOrEmpty(rawArg)) continue;
                    string arg = rawArg.Trim();
                    if (string.Equals(arg, "--server-only", StringComparison.OrdinalIgnoreCase))
                    {
                        serverOnly = true;
                    }
                    else if (arg.StartsWith("--port=", StringComparison.OrdinalIgnoreCase))
                    {
                        int p;
                        if (int.TryParse(arg.Substring("--port=".Length), out p) && p >= 0 && p <= 65535)
                        {
                            requestedPort = p;
                        }
                    }
                }
            }

            try
            {
                _baseDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
                _dataDir = Path.Combine(_baseDir, "data");
                _backupDir = Path.Combine(_dataDir, "backups");
                _dataFilePath = Path.Combine(_dataDir, "customers_data.json");
                _sessionToken = GenerateRandomHexToken(32);

                string indexPath = Path.Combine(_baseDir, "index.html");
                if (!File.Exists(indexPath))
                {
                    MessageBox.Show(
                        "找不到主程式頁面 index.html。\n請確認執行檔與 index.html、styles.css、app.js 放在同一個資料夾內。",
                        "個人客戶人資管理系統 — 啟動錯誤",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Error
                    );
                    return 1;
                }

                Directory.CreateDirectory(_dataDir);
                Directory.CreateDirectory(_backupDir);

                _listener = new TcpListener(IPAddress.Loopback, requestedPort);
                _listener.Start();
                _actualPort = ((IPEndPoint)_listener.LocalEndpoint).Port;

                Thread acceptThread = new Thread(AcceptLoop);
                acceptThread.IsBackground = true;
                acceptThread.Start();

                string appUrl = "http://127.0.0.1:" + _actualPort + "/";

                if (serverOnly)
                {
                    Console.WriteLine("READY_" + _actualPort);
                    while (_running)
                    {
                        Thread.Sleep(250);
                    }
                    return 0;
                }

                string browserExe = FindChromiumBrowser();
                if (!string.IsNullOrEmpty(browserExe))
                {
                    string profileDir = Path.Combine(_dataDir, ".browser_profile");
                    Directory.CreateDirectory(profileDir);

                    string arguments =
                        "--app=\"" + appUrl + "\" " +
                        "--window-size=1280,840 " +
                        "--user-data-dir=\"" + profileDir + "\" " +
                        "--no-first-run " +
                        "--no-default-browser-check";

                    ProcessStartInfo psi = new ProcessStartInfo
                    {
                        FileName = browserExe,
                        Arguments = arguments,
                        WorkingDirectory = _baseDir,
                        UseShellExecute = false
                    };

                    using (Process proc = Process.Start(psi))
                    {
                        if (proc != null)
                        {
                            proc.WaitForExit();
                        }
                    }
                }
                else
                {
                    Process.Start(new ProcessStartInfo(appUrl) { UseShellExecute = true });
                    RunFallbackStatusDialog(appUrl);
                }

                StopServer();
                return 0;
            }
            catch (Exception ex)
            {
                StopServer();
                MessageBox.Show(
                    "系統啟動時發生錯誤：\n" + ex.Message,
                    "個人客戶人資管理系統 — 錯誤",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error
                );
                return 1;
            }
        }

        private static string GenerateRandomHexToken(int byteLength)
        {
            byte[] bytes = new byte[byteLength];
            using (RNGCryptoServiceProvider rng = new RNGCryptoServiceProvider())
            {
                rng.GetBytes(bytes);
            }
            StringBuilder sb = new StringBuilder(byteLength * 2);
            for (int i = 0; i < bytes.Length; i++)
            {
                sb.Append(bytes[i].ToString("x2"));
            }
            return sb.ToString();
        }

        private static bool FixedTimeEquals(string a, string b)
        {
            if (a == null || b == null) return false;
            byte[] ba = Encoding.UTF8.GetBytes(a);
            byte[] bb = Encoding.UTF8.GetBytes(b);
            if (ba.Length != bb.Length) return false;
            int diff = 0;
            for (int i = 0; i < ba.Length; i++)
            {
                diff |= ba[i] ^ bb[i];
            }
            return diff == 0;
        }

        private static bool IsValidHostHeader(string hostHeader)
        {
            if (string.IsNullOrEmpty(hostHeader)) return false;
            string expectedIp = "127.0.0.1:" + _actualPort;
            string expectedLocal = "localhost:" + _actualPort;
            return string.Equals(hostHeader, expectedIp, StringComparison.OrdinalIgnoreCase) ||
                   string.Equals(hostHeader, expectedLocal, StringComparison.OrdinalIgnoreCase);
        }

        private static bool IsValidOriginHeader(string originHeader)
        {
            if (string.IsNullOrEmpty(originHeader)) return true;
            string expectedIp = "http://127.0.0.1:" + _actualPort;
            string expectedLocal = "http://localhost:" + _actualPort;
            return string.Equals(originHeader, expectedIp, StringComparison.OrdinalIgnoreCase) ||
                   string.Equals(originHeader, expectedLocal, StringComparison.OrdinalIgnoreCase);
        }

        private static void StopServer()
        {
            _running = false;
            try
            {
                if (_listener != null) _listener.Stop();
            }
            catch
            {
            }
        }

        private static string FindChromiumBrowser()
        {
            string pf86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
            string pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            string localApp = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);

            string[] candidates = new string[]
            {
                Path.Combine(pf86, @"Microsoft\Edge\Application\msedge.exe"),
                Path.Combine(pf, @"Microsoft\Edge\Application\msedge.exe"),
                Path.Combine(localApp, @"Microsoft\Edge\Application\msedge.exe"),
                Path.Combine(pf, @"Google\Chrome\Application\chrome.exe"),
                Path.Combine(pf86, @"Google\Chrome\Application\chrome.exe"),
                Path.Combine(localApp, @"Google\Chrome\Application\chrome.exe")
            };

            foreach (string path in candidates)
            {
                if (!string.IsNullOrEmpty(path) && File.Exists(path))
                {
                    return path;
                }
            }
            return null;
        }

        private static void RunFallbackStatusDialog(string url)
        {
            using (Form form = new Form())
            {
                form.Text = "個人客戶人資管理系統";
                form.Size = new Size(440, 175);
                form.FormBorderStyle = FormBorderStyle.FixedDialog;
                form.MaximizeBox = false;
                form.StartPosition = FormStartPosition.CenterScreen;
                try
                {
                    form.Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
                }
                catch
                {
                }

                Label lbl = new Label();
                lbl.Text = "個人客戶人資管理系統執行中（本機網址：" + url + "）\n\n關閉此視窗將會停止本機存檔服務。";
                lbl.AutoSize = false;
                lbl.SetBounds(20, 20, 390, 65);

                Button btnOpen = new Button();
                btnOpen.Text = "重新開啟畫面";
                btnOpen.SetBounds(130, 95, 130, 32);
                btnOpen.Click += delegate
                {
                    Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
                };

                Button btnExit = new Button();
                btnExit.Text = "結束程式";
                btnExit.SetBounds(275, 95, 110, 32);
                btnExit.Click += delegate { form.Close(); };

                form.Controls.Add(lbl);
                form.Controls.Add(btnOpen);
                form.Controls.Add(btnExit);
                Application.Run(form);
            }
        }

        private static void AcceptLoop()
        {
            while (_running)
            {
                try
                {
                    TcpClient client = _listener.AcceptTcpClient();
                    ThreadPool.QueueUserWorkItem(HandleClient, client);
                }
                catch
                {
                    if (!_running) break;
                }
            }
        }

        private static void HandleClient(object stateObj)
        {
            using (TcpClient client = (TcpClient)stateObj)
            {
                try
                {
                    client.ReceiveTimeout = 15000;
                    client.SendTimeout = 15000;

                    using (NetworkStream stream = client.GetStream())
                    {
                        HttpRequestData req = ReadHttpRequest(stream);
                        if (req == null) return;

                        if (req.PayloadTooLarge)
                        {
                            WriteJsonError(stream, 413, "請求資料超過 20 MB 上限");
                            return;
                        }

                        string hostHeader;
                        req.Headers.TryGetValue("Host", out hostHeader);
                        if (!IsValidHostHeader(hostHeader))
                        {
                            WriteJsonError(stream, 403, "Forbidden Host");
                            return;
                        }

                        if (string.Equals(req.Method, "GET", StringComparison.OrdinalIgnoreCase) &&
                            string.Equals(req.Path, "/api/health", StringComparison.OrdinalIgnoreCase))
                        {
                            string healthJson = "{\"ok\":true,\"mode\":\"win10-desktop\",\"dataPath\":\"data\\\\customers_data.json\"}";
                            WriteResponse(stream, 200, "OK", "application/json; charset=utf-8", Utf8NoBom.GetBytes(healthJson));
                            return;
                        }

                        if (string.Equals(req.Path, "/api/data", StringComparison.OrdinalIgnoreCase))
                        {
                            string tokenHeader;
                            req.Headers.TryGetValue("X-App-Token", out tokenHeader);
                            if (!FixedTimeEquals(tokenHeader, _sessionToken))
                            {
                                WriteJsonError(stream, 403, "未授權的本機存取權杖");
                                return;
                            }

                            if (string.Equals(req.Method, "GET", StringComparison.OrdinalIgnoreCase))
                            {
                                string responseJson;
                                lock (FileLock)
                                {
                                    if (File.Exists(_dataFilePath))
                                    {
                                        string existingJson = File.ReadAllText(_dataFilePath, Utf8NoBom).Trim();
                                        if (existingJson.StartsWith("{"))
                                        {
                                            responseJson = "{\"exists\":true,\"data\":" + existingJson + "}";
                                        }
                                        else
                                        {
                                            responseJson = "{\"exists\":false}";
                                        }
                                    }
                                    else
                                    {
                                        responseJson = "{\"exists\":false}";
                                    }
                                }
                                WriteResponse(stream, 200, "OK", "application/json; charset=utf-8", Utf8NoBom.GetBytes(responseJson));
                                return;
                            }

                            if (string.Equals(req.Method, "POST", StringComparison.OrdinalIgnoreCase))
                            {
                                string originHeader;
                                req.Headers.TryGetValue("Origin", out originHeader);
                                if (!IsValidOriginHeader(originHeader))
                                {
                                    WriteJsonError(stream, 403, "Forbidden Origin");
                                    return;
                                }

                                string bodyText = Utf8NoBom.GetString(req.Body ?? new byte[0]).Trim();
                                if (string.IsNullOrEmpty(bodyText) || !bodyText.StartsWith("{") || !bodyText.EndsWith("}"))
                                {
                                    WriteJsonError(stream, 400, "無效的 JSON 資料格式");
                                    return;
                                }

                                SaveDataWithBackup(bodyText);
                                WriteResponse(stream, 200, "OK", "application/json; charset=utf-8", Utf8NoBom.GetBytes("{\"ok\":true}"));
                                return;
                            }

                            WriteJsonError(stream, 405, "Method Not Allowed");
                            return;
                        }

                        if (!string.Equals(req.Method, "GET", StringComparison.OrdinalIgnoreCase) &&
                            !string.Equals(req.Method, "HEAD", StringComparison.OrdinalIgnoreCase))
                        {
                            WriteJsonError(stream, 405, "Method Not Allowed");
                            return;
                        }

                        ServeStaticFile(stream, req.Path, string.Equals(req.Method, "HEAD", StringComparison.OrdinalIgnoreCase));
                    }
                }
                catch
                {
                }
            }
        }

        private static void SaveDataWithBackup(string jsonText)
        {
            lock (FileLock)
            {
                Directory.CreateDirectory(_dataDir);
                Directory.CreateDirectory(_backupDir);

                if (File.Exists(_dataFilePath))
                {
                    string stamp = DateTime.Now.ToString("yyyyMMdd_HHmmss_fff");
                    string backupPath = Path.Combine(_backupDir, "backup_" + stamp + ".json");
                    File.Copy(_dataFilePath, backupPath, true);
                    PruneBackups(20);
                }

                string tmpPath = _dataFilePath + ".tmp";
                File.WriteAllText(tmpPath, jsonText, Utf8NoBom);
                File.Copy(tmpPath, _dataFilePath, true);
                File.Delete(tmpPath);
            }
        }

        private static void PruneBackups(int maxCount)
        {
            try
            {
                string[] files = Directory.GetFiles(_backupDir, "backup_*.json");
                if (files.Length <= maxCount) return;

                Array.Sort(files, StringComparer.OrdinalIgnoreCase);
                int toDelete = files.Length - maxCount;
                for (int i = 0; i < toDelete; i++)
                {
                    File.Delete(files[i]);
                }
            }
            catch
            {
            }
        }

        private static void ServeStaticFile(NetworkStream stream, string requestPath, bool headOnly)
        {
            string relPath;
            if (!StaticAllowlist.TryGetValue(requestPath ?? string.Empty, out relPath))
            {
                WriteResponse(stream, 403, "Forbidden", "text/plain; charset=utf-8", Utf8NoBom.GetBytes("Forbidden"));
                return;
            }

            string fullPath = Path.GetFullPath(Path.Combine(_baseDir, relPath));
            string fullBase = Path.GetFullPath(_baseDir) + Path.DirectorySeparatorChar;

            if (!fullPath.StartsWith(fullBase, StringComparison.OrdinalIgnoreCase))
            {
                WriteResponse(stream, 403, "Forbidden", "text/plain; charset=utf-8", Utf8NoBom.GetBytes("Forbidden"));
                return;
            }

            if (!File.Exists(fullPath))
            {
                WriteResponse(stream, 404, "Not Found", "text/plain; charset=utf-8", Utf8NoBom.GetBytes("Not Found"));
                return;
            }

            byte[] content;
            if (string.Equals(relPath, "index.html", StringComparison.OrdinalIgnoreCase))
            {
                string html = File.ReadAllText(fullPath, Utf8NoBom);
                html = html.Replace(
                    "<meta name=\"app-token\" content=\"\" />",
                    "<meta name=\"app-token\" content=\"" + _sessionToken + "\" />"
                );
                content = Utf8NoBom.GetBytes(html);
            }
            else
            {
                content = File.ReadAllBytes(fullPath);
            }

            string contentType = GetContentType(fullPath);
            WriteResponse(stream, 200, "OK", contentType, headOnly ? new byte[0] : content, content.Length);
        }

        private static string GetContentType(string filePath)
        {
            string ext = Path.GetExtension(filePath).ToLowerInvariant();
            switch (ext)
            {
                case ".html": return "text/html; charset=utf-8";
                case ".css": return "text/css; charset=utf-8";
                case ".js": return "application/javascript; charset=utf-8";
                case ".json": return "application/json; charset=utf-8";
                case ".md": return "text/markdown; charset=utf-8";
                case ".svg": return "image/svg+xml";
                case ".ico": return "image/x-icon";
                case ".png": return "image/png";
                default: return "application/octet-stream";
            }
        }

        private static void WriteJsonError(NetworkStream stream, int statusCode, string message)
        {
            string escaped = message.Replace("\\", "\\\\").Replace("\"", "\\\"");
            byte[] payload = Utf8NoBom.GetBytes("{\"ok\":false,\"error\":\"" + escaped + "\"}");
            WriteResponse(stream, statusCode, "Error", "application/json; charset=utf-8", payload);
        }

        private static void WriteResponse(NetworkStream stream, int statusCode, string reason, string contentType, byte[] body, int? explicitContentLength = null)
        {
            int len = explicitContentLength.HasValue ? explicitContentLength.Value : body.Length;
            string headers =
                "HTTP/1.1 " + statusCode + " " + reason + "\r\n" +
                "Content-Type: " + contentType + "\r\n" +
                "Content-Length: " + len + "\r\n" +
                "Cache-Control: no-store, no-cache, must-revalidate\r\n" +
                "X-Content-Type-Options: nosniff\r\n" +
                "X-Frame-Options: DENY\r\n" +
                "Referrer-Policy: no-referrer\r\n" +
                "Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'\r\n" +
                "Connection: close\r\n" +
                "\r\n";

            byte[] headerBytes = Encoding.ASCII.GetBytes(headers);
            stream.Write(headerBytes, 0, headerBytes.Length);
            if (body.Length > 0)
            {
                stream.Write(body, 0, body.Length);
            }
            stream.Flush();
        }

        private sealed class HttpRequestData
        {
            public string Method;
            public string Path;
            public Dictionary<string, string> Headers;
            public byte[] Body;
            public bool PayloadTooLarge;
        }

        private static HttpRequestData ReadHttpRequest(NetworkStream stream)
        {
            byte[] buffer = new byte[8192];
            using (MemoryStream ms = new MemoryStream())
            {
                int headerEndIndex = -1;
                while (headerEndIndex < 0)
                {
                    int read = stream.Read(buffer, 0, buffer.Length);
                    if (read <= 0) return null;
                    ms.Write(buffer, 0, read);
                    if (ms.Length > 65536) return null;
                    headerEndIndex = FindHeaderTerminator(ms.GetBuffer(), (int)ms.Length);
                }

                byte[] allBytes = ms.ToArray();
                string headerText = Encoding.ASCII.GetString(allBytes, 0, headerEndIndex);
                string[] lines = headerText.Split(new[] { "\r\n" }, StringSplitOptions.None);
                if (lines.Length == 0) return null;

                string[] reqParts = lines[0].Split(' ');
                if (reqParts.Length < 2) return null;

                string method = reqParts[0].Trim();
                string rawTarget = reqParts[1].Trim();
                int qIdx = rawTarget.IndexOf('?');
                string path = qIdx >= 0 ? rawTarget.Substring(0, qIdx) : rawTarget;

                Dictionary<string, string> headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                int contentLength = 0;
                for (int i = 1; i < lines.Length; i++)
                {
                    int colon = lines[i].IndexOf(':');
                    if (colon <= 0) continue;
                    string key = lines[i].Substring(0, colon).Trim();
                    string val = lines[i].Substring(colon + 1).Trim();
                    headers[key] = val;
                    if (string.Equals(key, "Content-Length", StringComparison.OrdinalIgnoreCase))
                    {
                        int parsed;
                        if (int.TryParse(val, out parsed) && parsed >= 0)
                        {
                            contentLength = parsed;
                        }
                    }
                }

                if (contentLength > MaxBodyBytes)
                {
                    return new HttpRequestData
                    {
                        Method = method,
                        Path = path,
                        Headers = headers,
                        Body = null,
                        PayloadTooLarge = true
                    };
                }

                int bodyStart = headerEndIndex + 4;
                int alreadyReadBody = allBytes.Length - bodyStart;
                byte[] body = new byte[contentLength];
                if (contentLength > 0)
                {
                    int toCopy = Math.Min(alreadyReadBody, contentLength);
                    if (toCopy > 0)
                    {
                        Buffer.BlockCopy(allBytes, bodyStart, body, 0, toCopy);
                    }
                    int offset = toCopy;
                    while (offset < contentLength)
                    {
                        int read = stream.Read(body, offset, contentLength - offset);
                        if (read <= 0) break;
                        offset += read;
                    }
                }

                return new HttpRequestData
                {
                    Method = method,
                    Path = path,
                    Headers = headers,
                    Body = body,
                    PayloadTooLarge = false
                };
            }
        }

        private static int FindHeaderTerminator(byte[] data, int length)
        {
            for (int i = 0; i <= length - 4; i++)
            {
                if (data[i] == 13 && data[i + 1] == 10 && data[i + 2] == 13 && data[i + 3] == 10)
                {
                    return i;
                }
            }
            return -1;
        }
    }
}
