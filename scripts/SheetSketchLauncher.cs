using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace SheetSketchLauncher
{
    static class Program
    {
        [STAThread]
        static void Main()
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new LauncherForm());
        }
    }

    public class LauncherForm : Form
    {
        private readonly string baseDir;
        private readonly Label statusLabel;
        private readonly Label urlLabel;
        private readonly Label hintLabel;
        private readonly Button openBrowserBtn;
        private readonly Button toggleModeBtn;
        private readonly Button exitBtn;

        private Process serverProcess;
        private volatile bool isShuttingDown = false;
        private volatile bool isAiMode = false;
        private volatile bool browserOpened = false;
        private int generation = 0;

        public LauncherForm()
        {
            baseDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar);
            isAiMode = CanUseAiMode();

            Text = "오선악보 스케치 에디터 실행기";
            FormBorderStyle = FormBorderStyle.FixedSingle;
            MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(440, 198);
            Font = new Font("Malgun Gothic", 9.5f, FontStyle.Regular);
            BackColor = Color.FromArgb(248, 250, 252);

            var titleLabel = new Label
            {
                Text = "오선악보 스케치 에디터",
                Font = new Font("Malgun Gothic", 12.5f, FontStyle.Bold),
                ForeColor = Color.FromArgb(15, 23, 42),
                Location = new Point(20, 16),
                Size = new Size(400, 28)
            };

            statusLabel = new Label
            {
                Text = "서버를 시작하는 중...",
                ForeColor = Color.FromArgb(30, 64, 175),
                Location = new Point(20, 50),
                Size = new Size(400, 24)
            };

            urlLabel = new Label
            {
                Text = GetCurrentUrl(),
                ForeColor = Color.FromArgb(71, 85, 105),
                Location = new Point(20, 74),
                Size = new Size(400, 22)
            };

            hintLabel = new Label
            {
                Text = "이 창을 닫으면 로컬 서버가 안전하게 종료됩니다.",
                Font = new Font("Malgun Gothic", 8.5f, FontStyle.Regular),
                ForeColor = Color.FromArgb(100, 116, 139),
                Location = new Point(20, 100),
                Size = new Size(400, 32)
            };

            openBrowserBtn = new Button
            {
                Text = "브라우저 열기",
                Location = new Point(20, 144),
                Size = new Size(124, 34),
                Enabled = false
            };
            openBrowserBtn.Click += (s, e) => OpenBrowser(GetCurrentUrl());

            toggleModeBtn = new Button
            {
                Text = isAiMode ? "기본 모드로 전환" : "AI 모드로 전환",
                Location = new Point(156, 144),
                Size = new Size(144, 34)
            };
            toggleModeBtn.Click += (s, e) => SwitchMode(!isAiMode);

            exitBtn = new Button
            {
                Text = "종료",
                Location = new Point(312, 144),
                Size = new Size(108, 34)
            };
            exitBtn.Click += (s, e) => Close();

            Controls.Add(titleLabel);
            Controls.Add(statusLabel);
            Controls.Add(urlLabel);
            Controls.Add(hintLabel);
            Controls.Add(openBrowserBtn);
            Controls.Add(toggleModeBtn);
            Controls.Add(exitBtn);

            Load += (s, e) => StartServer();
            FormClosing += (s, e) =>
            {
                isShuttingDown = true;
                StopServerProcess();
            };
        }

        private string GetCurrentUrl()
        {
            return isAiMode ? "http://localhost:8888/" : "http://127.0.0.1:4173/";
        }

        private bool CommandExists(string name)
        {
            try
            {
                var psi = new ProcessStartInfo("where.exe", name)
                {
                    CreateNoWindow = true,
                    UseShellExecute = false,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true
                };
                using (var p = Process.Start(psi))
                {
                    if (p == null) return false;
                    p.WaitForExit(3000);
                    return p.ExitCode == 0;
                }
            }
            catch
            {
                return false;
            }
        }

        private bool CanUseAiMode()
        {
            if (!CommandExists("netlify")) return false;
            string envPath = Path.Combine(baseDir, ".env");
            if (File.Exists(envPath)) return true;
            string envKey = Environment.GetEnvironmentVariable("GEMINI_API_KEY");
            return !string.IsNullOrWhiteSpace(envKey);
        }

        private void SwitchMode(bool nextAiMode)
        {
            if (nextAiMode && !CommandExists("netlify"))
            {
                MessageBox.Show(
                    "netlify CLI가 설치되어 있지 않습니다.\nPowerShell에서 'npm install -g netlify-cli'를 먼저 실행하세요.",
                    "AI 모드 전환 불가",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Warning);
                return;
            }

            StopServerProcess();
            isAiMode = nextAiMode;
            toggleModeBtn.Text = isAiMode ? "기본 모드로 전환" : "AI 모드로 전환";
            urlLabel.Text = GetCurrentUrl();
            openBrowserBtn.Enabled = false;
            browserOpened = false;
            StartServer();
        }

        private void StartServer()
        {
            int currentGen = Interlocked.Increment(ref generation);
            string url = GetCurrentUrl();
            SetStatus(
                isAiMode ? "AI 프록시 포함 서버(netlify dev) 준비 중..." : "로컬 서버(vite preview) 준비 중...",
                Color.FromArgb(30, 64, 175));
            hintLabel.Text = isAiMode
                ? "AI 모드: .env의 GEMINI_API_KEY로 /api/gemini-patch 사용"
                : "기본 모드: 오프라인 편집·재생·A4 인쇄 전용 (AI 미포함)";

            var thread = new Thread(() =>
            {
                if (!CommandExists("node"))
                {
                    SafeUi(() =>
                    {
                        SetStatus("Node.js가 설치되어 있지 않습니다.", Color.FromArgb(185, 28, 28));
                        hintLabel.Text = "https://nodejs.org 에서 Node.js를 설치 후 다시 실행하세요.";
                    });
                    return;
                }

                string pkgPath = Path.Combine(baseDir, "package.json");
                if (!File.Exists(pkgPath))
                {
                    SafeUi(() =>
                    {
                        SetStatus("package.json을 찾을 수 없습니다.", Color.FromArgb(185, 28, 28));
                        hintLabel.Text = "실행 파일을 악보생성기 프로젝트 폴더 안에 두세요.";
                    });
                    return;
                }

                if (!Directory.Exists(Path.Combine(baseDir, "node_modules")))
                {
                    SafeUi(() => SetStatus("패키지 설치 중(npm install)...", Color.FromArgb(30, 64, 175)));
                    if (!RunBlockingCmd("npm.cmd install"))
                    {
                        SafeUi(() => SetStatus("npm install 실패", Color.FromArgb(185, 28, 28)));
                        return;
                    }
                }

                if (!isAiMode && !File.Exists(Path.Combine(baseDir, "dist", "index.html")))
                {
                    SafeUi(() => SetStatus("정적 번들 빌드 중(npm run build)...", Color.FromArgb(30, 64, 175)));
                    if (!RunBlockingCmd("npm.cmd run build"))
                    {
                        SafeUi(() => SetStatus("npm run build 실패", Color.FromArgb(185, 28, 28)));
                        return;
                    }
                }

                if (isShuttingDown || currentGen != generation) return;

                string command = isAiMode
                    ? "netlify dev --no-open --skip-gitignore"
                    : "npm.cmd run preview -- --host 127.0.0.1 --port 4173 --strictPort";

                var psi = new ProcessStartInfo("cmd.exe", "/c chcp 65001 >nul & " + command)
                {
                    WorkingDirectory = baseDir,
                    CreateNoWindow = true,
                    UseShellExecute = false,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true,
                    StandardOutputEncoding = Encoding.UTF8,
                    StandardErrorEncoding = Encoding.UTF8
                };

                try
                {
                    var proc = new Process { StartInfo = psi, EnableRaisingEvents = true };
                    proc.Exited += (sender, args) =>
                    {
                        if (!isShuttingDown && currentGen == generation)
                        {
                            SafeUi(() =>
                            {
                                SetStatus("서버가 종료되었습니다.", Color.FromArgb(185, 28, 28));
                                openBrowserBtn.Enabled = false;
                            });
                        }
                    };
                    proc.OutputDataReceived += (s, e) => { };
                    proc.ErrorDataReceived += (s, e) => { };

                    if (!proc.Start())
                    {
                        SafeUi(() => SetStatus("서버 프로세스 시작 실패", Color.FromArgb(185, 28, 28)));
                        return;
                    }
                    proc.BeginOutputReadLine();
                    proc.BeginErrorReadLine();
                    serverProcess = proc;
                }
                catch (Exception ex)
                {
                    SafeUi(() => SetStatus("시작 오류: " + ex.Message, Color.FromArgb(185, 28, 28)));
                    return;
                }

                // 서버 응답 대기 후 브라우저 자동 실행 (최대 45초)
                bool ready = WaitForServer(url, currentGen, 45000);
                if (isShuttingDown || currentGen != generation) return;

                if (ready)
                {
                    SafeUi(() =>
                    {
                        SetStatus(
                            isAiMode ? "실행 중 (AI 프록시 활성)" : "실행 중 (기본 로컬 모드)",
                            Color.FromArgb(6, 95, 70));
                        openBrowserBtn.Enabled = true;
                        if (!browserOpened)
                        {
                            browserOpened = true;
                            OpenBrowser(url);
                        }
                    });
                }
                else
                {
                    SafeUi(() =>
                    {
                        SetStatus("서버 응답 대기 시간이 초과되었습니다.", Color.FromArgb(185, 28, 28));
                        openBrowserBtn.Enabled = true;
                    });
                }
            });
            thread.IsBackground = true;
            thread.Start();
        }

        private bool RunBlockingCmd(string cmdLine)
        {
            try
            {
                var psi = new ProcessStartInfo("cmd.exe", "/c " + cmdLine)
                {
                    WorkingDirectory = baseDir,
                    CreateNoWindow = true,
                    UseShellExecute = false
                };
                using (var p = Process.Start(psi))
                {
                    if (p == null) return false;
                    p.WaitForExit();
                    return p.ExitCode == 0;
                }
            }
            catch
            {
                return false;
            }
        }

        private bool WaitForServer(string url, int currentGen, int timeoutMs)
        {
            var sw = Stopwatch.StartNew();
            while (!isShuttingDown && currentGen == generation && sw.ElapsedMilliseconds < timeoutMs)
            {
                if (serverProcess != null && serverProcess.HasExited) return false;
                try
                {
                    var req = (HttpWebRequest)WebRequest.Create(url);
                    req.Timeout = 1000;
                    req.Method = "GET";
                    using (var resp = (HttpWebResponse)req.GetResponse())
                    {
                        if ((int)resp.StatusCode >= 200 && (int)resp.StatusCode < 500)
                        {
                            return true;
                        }
                    }
                }
                catch (WebException wex)
                {
                    if (wex.Response != null)
                    {
                        wex.Response.Close();
                        return true;
                    }
                }
                catch
                {
                }
                Thread.Sleep(500);
            }
            return false;
        }

        private void StopServerProcess()
        {
            var proc = serverProcess;
            serverProcess = null;
            if (proc == null) return;
            try
            {
                if (!proc.HasExited)
                {
                    var killer = new ProcessStartInfo("taskkill.exe", "/T /F /PID " + proc.Id)
                    {
                        CreateNoWindow = true,
                        UseShellExecute = false
                    };
                    using (var kp = Process.Start(killer))
                    {
                        if (kp != null) kp.WaitForExit(4000);
                    }
                }
            }
            catch
            {
            }
            finally
            {
                try { proc.Dispose(); } catch { }
            }
        }

        private void OpenBrowser(string url)
        {
            try
            {
                Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
            }
            catch (Exception ex)
            {
                MessageBox.Show("브라우저를 열지 못했습니다: " + ex.Message, "오류", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }

        private void SetStatus(string text, Color color)
        {
            statusLabel.Text = text;
            statusLabel.ForeColor = color;
        }

        private void SafeUi(Action action)
        {
            if (IsDisposed || !IsHandleCreated) return;
            try
            {
                BeginInvoke(action);
            }
            catch
            {
            }
        }
    }
}
