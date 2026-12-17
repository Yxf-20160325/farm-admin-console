using UnityEngine;
using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Text;
using System.Threading;

/// <summary>
/// 客户端 HTTP 上报与配置轮询（对接 web/API.md 的 public 接口）。
///
/// 设计约束：
/// - 兼容老 Mono/.NET 3.5：只用 HttpWebRequest + 后台线程，不用 HttpClient / UnityWebRequest / 第三方 DLL。
/// - 服务端地址默认是占位符；部署时把 baseUrl 替换为真实域名，并把 enabled 设为 true。
/// - 网络异常一律吞掉，警告日志做节流，绝不让联网失败影响游戏逻辑。
/// - 用户回调（注册/配置）统一投递到主线程队列，由 MonoBehaviour 驱动在 Update 里消费。
/// - 本文件不引用 Newtonsoft/JsonDotNet，避免程序集引用风险；只解析需要的扁平字段。
///
/// 这个脚本放在 Assets/Scripts/Common 下且没有 namespace，调用方（同样无命名空间的启动脚本）
/// 可以直接 AnalyticsReporter.Register(...) 使用。
/// </summary>
public static class AnalyticsReporter
{
    #region 配置

    /// <summary>
    /// 总开关。部署前必须把 baseUrl 改为真实域名，并显式设为 true；
    /// 联网开关。已接入线上服务，设为 true；如需暂停上报改回 false 即可。
    /// </summary>
    public static bool enabled = true;

    /// <summary>
    /// 服务根地址（已部署）。接口路径前缀固定为 /api/client/...。
    /// 接口路径前缀固定为 /api/client/...。
    /// </summary>
    public static string baseUrl = "https://farm-admin-console-production.up.railway.app";

    /// <summary>默认轮询间隔（秒）；服务端配置回来后会覆盖它。</summary>
    public static int defaultPollIntervalSec = 300;

    /// <summary>HTTP 超时（毫秒）。</summary>
    public static int timeoutMs = 8000;

    // 运行时轮询间隔；StartPolling / PollOnce 会用 defaultPollIntervalSec 重写。
    static int pollIntervalSec = 300;

    const string PlayerIdKey = "analytics_player_id";
    const string TokenKey = "analytics_token";

    #endregion

    #region 回调数据结构

    /// <summary>注册回包。</summary>
    public class RegisterResult
    {
        public string playerId;
        public string token;
    }

    /// <summary>配置回包：只把 UI/逻辑需要的字段交回调用方，原始 JSON 也保留供扩展。</summary>
    public class ConfigResult
    {
        public long serverTime;
        public int pollIntervalSec;
        public string rawJson;   // 完整配置原文：missions / events / announcements / settings 等
    }

    #endregion

    #region 主线程分发器与初始化

    static bool dispatcherReady;
    static string pollingDriverName = "AnalyticsReporterPollingDriver";

    /// <summary>
    /// 场景加载后自动初始化：enabled=false 时完全不做事；
    /// 部署后把 enabled 设为 true 即可自动注册、拉配置并开始轮询。
    /// 使用 RuntimeInitializeOnLoadMethod 与项目里 GmLauncher/FreeMode 保持同一风格。
    /// </summary>
    [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]
    static void Boot()
    {
        if (!enabled) return;
        EnsureDispatcherOnMainThread();
        // 自动接管 Unity 的错误日志：Error / Exception / Assert 都会上报。
        Application.logMessageReceived -= OnUnityLog;
        Application.logMessageReceived += OnUnityLog;

        Register(SystemInfo.deviceUniqueIdentifier, PlatformName(), Application.version, null);
        FetchConfig(null);
        StartPolling();
    }

    /// <summary>确保回调队列有主线程消费者；只能从主线程调用。</summary>
    static void EnsureDispatcherOnMainThread()
    {
        if (dispatcherReady) return;
        AnalyticsReporterMainThreadDispatcher.EnsureInstance();
        dispatcherReady = true;
    }

    /// <summary>把回调投递到主线程队列（可能从后台 HTTP 线程调用）。</summary>
    static void InvokeCallback<T>(Action<T> callback, T value)
    {
        if (callback == null) return;
        // 未初始化的 dispatcher 不接回调；所有公开入口都会先 EnsureDispatcherOnMainThread。
        if (!dispatcherReady) return;
        AnalyticsReporterMainThreadDispatcher.Post(delegate() { callback(value); });
    }

    #endregion

    #region 日志节流

    static string lastWarning = "";
    static int lastWarningTick = -10000;

    /// <summary>相同警告 10 秒内只打一次，避免失败联网刷屏。用 TickCount 以兼容后台线程。</summary>
    static void Warn(string message)
    {
        if (string.IsNullOrEmpty(message)) return;
        int now = Environment.TickCount;
        if (message == lastWarning && unchecked(now - lastWarningTick) < 10000) return;
        lastWarning = message;
        lastWarningTick = now;
        Debug.LogWarning("[AnalyticsReporter] " + message);
    }
    // 错误自动上报的节流：同一条消息默认 10 秒内只上报一次，避免同一错误刷屏。
    static readonly Dictionary<string,int> errorReportTicks = new Dictionary<string,int>();
    public static int errorThrottleMs = 10000;

    /// <summary>
    /// 挂在 Application.logMessageReceived 上：把游戏里的 Error/Exception/Assert
    /// 自动上报到后台。只处理错误级别，普通日志和警告忽略，避免递归（本类的警告是 LogWarning）。
    /// </summary>
    static void OnUnityLog(string condition, string stackTrace, LogType type)
    {
        if (!enabled) return;
        if (type != LogType.Error && type != LogType.Exception && type != LogType.Assert) return;
        if (string.IsNullOrEmpty(condition)) return;

        // 截断过长消息，并做节流。键用前缀，避免带动态数字的消息淹掉节流。
        string message = condition.Length > 500 ? condition.Substring(0, 500) : condition;
        string key = message;
        int now = Environment.TickCount;
        lock (errorReportTicks) {
            int last;
            if (errorReportTicks.TryGetValue(key, out last) && unchecked(now - last) < errorThrottleMs) return;
            errorReportTicks[key] = now;
            // 简单清理：条目过多时清空，避免无限增长
            if (errorReportTicks.Count > 200) errorReportTicks.Clear();
        }

        // logMessageReceived 可能在任意线程触发；统一投递到主线程再上报。
        AnalyticsReporterMainThreadDispatcher.Post(delegate() { ReportError(message, stackTrace ?? ""); });
    }

    #endregion

    #region 对外 API

    /// <summary>确保已注册并拿到 playerId；未注册时用 deviceId 自动走 /client/register。</summary>
    public static string EnsurePlayerId()
    {
        string playerId = PlayerPrefs.GetString(PlayerIdKey, "");
        if (!string.IsNullOrEmpty(playerId)) return playerId;

        Register(SystemInfo.deviceUniqueIdentifier, PlatformName(), Application.version, null);
        return PlayerPrefs.GetString(PlayerIdKey, "");
    }

    /// <summary>
    /// 注册：POST /client/register {deviceId, platform, appVersion}。
    /// 成功后把 playerId/token 保存到 PlayerPrefs；回调在主线程执行。
    /// </summary>
    public static void Register(string deviceId, string platform, string appVersion)
    {
        Register(deviceId, platform, appVersion, null);
    }

    public static void Register(string deviceId, string platform, string appVersion,
                                Action<RegisterResult> callback)
    {
        EnsureDispatcherOnMainThread();
        if (!enabled)
        {
            InvokeCallback(callback, null);
            return;
        }

        if (string.IsNullOrEmpty(deviceId)) deviceId = SystemInfo.deviceUniqueIdentifier;
        if (string.IsNullOrEmpty(platform)) platform = PlatformName();
        if (string.IsNullOrEmpty(appVersion)) appVersion = Application.version;

        JsonObject body = new JsonObject();
        body.Set("deviceId", deviceId);
        body.Set("platform", platform);
        body.Set("appVersion", appVersion);

        string token = PlayerPrefs.GetString(TokenKey, "");
        HttpPost("/client/register", body.ToJson(), token, delegate(string response)
        {
            JsonObject root = Unwrap(JsonObject.Parse(response));
            if (root == null) { Warn("注册响应解析失败"); InvokeCallback(callback, null); return; }
            if (root.GetString("ok") == "false") { Warn("注册被拒绝: " + root.GetString("error")); InvokeCallback(callback, null); return; }

            string playerId = root.GetString("playerId");
            string newToken = root.GetString("token");
            if (!string.IsNullOrEmpty(playerId)) PlayerPrefs.SetString(PlayerIdKey, playerId);
            if (!string.IsNullOrEmpty(newToken)) PlayerPrefs.SetString(TokenKey, newToken);
            PlayerPrefs.Save();

            RegisterResult result = new RegisterResult();
            result.playerId = playerId;
            result.token = newToken;
            InvokeCallback(callback, result);
        });
    }

    /// <summary>
    /// 上传存档：POST /client/save。
    /// 上报 mission/diamond/heart/coin/materials/products/guidedLevels/raw。
    /// </summary>
    public static void UploadSave()
    {
        if (!enabled) return;
        WithPlayerId(delegate(string playerId)
        {
            JsonObject body = new JsonObject();
            body.Set("playerId", playerId);
            body.Set("mission", VariableSystem.mission);
            body.Set("diamond", VariableSystem.diamond);
            body.Set("heart", VariableSystem.heart);
            body.Set("coin", CommonObjectScript.dollar);
            body.Set("materials", IntArrayJson(CommonObjectScript.arrayMaterials));
            body.Set("products", IntArrayJson(CommonObjectScript.arrayProducts));
            body.Set("guidedLevels", BoolListJson(VariableSystem.guidedLevels));
            // 本项目的存档散落在 PlayerPrefs，拼一个原始快照放进 raw。
            body.SetRaw("raw", RawSaveJson());

            HttpPost("/client/save", body.ToJson(), PlayerPrefs.GetString(TokenKey, ""), null);
        });
    }

    /// <summary>上报事件：POST /client/event {playerId,type,level,payload}。</summary>
    public static void ReportEvent(string type, int level, string payloadJson)
    {
        if (!enabled) return;
        WithPlayerId(delegate(string playerId)
        {
            JsonObject body = new JsonObject();
            body.Set("playerId", playerId);
            body.Set("type", type);
            body.Set("level", level);
            body.SetRaw("payload", string.IsNullOrEmpty(payloadJson) ? "{}" : payloadJson);
            HttpPost("/client/event", body.ToJson(), PlayerPrefs.GetString(TokenKey, ""), null);
        });
    }

    /// <summary>上报普通错误：POST /client/error {playerId,message,stack}。</summary>
    public static void ReportError(string message, string stack)
    {
        if (!enabled) return;
        WithPlayerId(delegate(string playerId)
        {
            JsonObject body = new JsonObject();
            body.Set("playerId", playerId);
            body.Set("message", message);
            body.Set("stack", stack);
            HttpPost("/client/error", body.ToJson(), PlayerPrefs.GetString(TokenKey, ""), null);
        });
    }

    /// <summary>上报崩溃 blob：POST /client/crash {playerId,hash,summary,blobBase64}。</summary>
    public static void ReportCrash(string hash, string summary, string blobBase64)
    {
        if (!enabled) return;
        WithPlayerId(delegate(string playerId)
        {
            JsonObject body = new JsonObject();
            body.Set("playerId", playerId);
            body.Set("hash", hash);
            body.Set("summary", summary);
            body.Set("blobBase64", blobBase64);
            HttpPost("/client/crash", body.ToJson(), PlayerPrefs.GetString(TokenKey, ""), null);
        });
    }

    /// <summary>
    /// 拉配置：GET /client/config?appVersion&amp;deviceId。
    /// 回调在主线程执行；serverTime/pollIntervalSec 会填入 ConfigResult，完整配置在 rawJson。
    /// </summary>
    public static void FetchConfig(Action<ConfigResult> callback)
    {
        EnsureDispatcherOnMainThread();
        if (!enabled) { InvokeCallback(callback, null); return; }

        string appVersion = Application.version;
        string deviceId = SystemInfo.deviceUniqueIdentifier;
        string url = "/client/config?appVersion=" + UrlEncode(appVersion)
                   + "&deviceId=" + UrlEncode(deviceId);
        string token = PlayerPrefs.GetString(TokenKey, "");

        HttpGet(url, token, delegate(string response)
        {
            JsonObject root = Unwrap(JsonObject.Parse(response));
            ConfigResult result = new ConfigResult();
            result.rawJson = response;
            if (root != null)
            {
                long st;
                if (long.TryParse(root.GetString("serverTime"), out st)) result.serverTime = st;
                int pi;
                if (int.TryParse(root.GetString("pollIntervalSec"), out pi) && pi > 0)
                    result.pollIntervalSec = pi;
            }
            InvokeCallback(callback, result);
        });
    }

    /// <summary>拆掉统一的 {ok,data} 外层；老接口没有 data 时原样返回。</summary>
    static JsonObject Unwrap(JsonObject root)
    {
        if (root == null) return null;
        JsonObject data = root.GetObject("data");
        return data != null ? data : root;
    }

    /// <summary>有 playerId 直接执行；没有则先注册，注册成功后再执行（不丢首次上报）。</summary>
    static void WithPlayerId(Action<string> action)
    {
        string playerId = PlayerPrefs.GetString(PlayerIdKey, "");
        if (!string.IsNullOrEmpty(playerId)) { action(playerId); return; }

        Register(SystemInfo.deviceUniqueIdentifier, PlatformName(), Application.version,
                 delegate(RegisterResult result)
                 {
                     if (result != null && !string.IsNullOrEmpty(result.playerId)) action(result.playerId);
                 });
    }

    /// <summary>CDKEY 核销：POST /api/redeem {playerId,code}，回调返回服务端 message。</summary>
    public static void Redeem(string code, Action<string> callback)
    {
        EnsureDispatcherOnMainThread();
        if (!enabled) { InvokeCallback(callback, ""); return; }

        WithPlayerId(delegate(string playerId)
        {
            JsonObject body = new JsonObject();
            body.Set("playerId", playerId);
            body.Set("code", code);
            HttpPost("/redeem", body.ToJson(), PlayerPrefs.GetString(TokenKey, ""), delegate(string response)
            {
                JsonObject root = Unwrap(JsonObject.Parse(response));
                string message = root == null ? "" : root.GetString("message");
                InvokeCallback(callback, message);
            });
        });
    }

    #endregion

    #region 定时轮询

    static bool polling;
    static float lastPollRealtime;

    /// <summary>开启定时轮询：每 pollIntervalSec 拉配置 + 上传存档。</summary>
    public static void StartPolling()
    {
        pollIntervalSec = defaultPollIntervalSec > 0 ? defaultPollIntervalSec : 300;
        if (!enabled || polling) return;
        EnsureDispatcherOnMainThread();
        polling = true;
        lastPollRealtime = 0f;

        if (GameObject.Find(pollingDriverName) != null) return;
        GameObject go = new GameObject(pollingDriverName);
        UnityEngine.Object.DontDestroyOnLoad(go);
        go.AddComponent<AnalyticsReporterPollingDriver>();
    }

    /// <summary>停止定时轮询（不销毁驱动对象，下次 StartPolling 复用）。</summary>
    public static void StopPolling()
    {
        polling = false;
    }

    /// <summary>是否正在轮询。</summary>
    public static bool IsPolling { get { return polling; } }
    /// <summary>供轮询驱动读取当前间隔（只读）。</summary>
    public static int CurrentPollIntervalSec { get { return pollIntervalSec; } }

    /// <summary>供轮询驱动读取上次轮询时间（只读）。</summary>
    public static float LastPollRealtime { get { return lastPollRealtime; } }

    /// <summary>执行一次轮询：配置 + 存档。由驱动对象在 Update 中按间隔调用。</summary>
    public static void PollOnce()
    {
        if (!polling || !enabled) return;
        lastPollRealtime = Time.realtimeSinceStartup;

        FetchConfig(delegate(ConfigResult config)
        {
            if (config != null && config.pollIntervalSec > 0)
            {
                pollIntervalSec = config.pollIntervalSec;
                if (pollIntervalSec < 30) pollIntervalSec = 30;
            }
        });
        UploadSave();
    }

    #endregion

    #region HTTP 层（后台线程 + 同步 GetResponse）

    static string ApiUrl(string path)
    {
        string root = baseUrl;
        if (string.IsNullOrEmpty(root)) root = "https://api.example.com";
        if (root.EndsWith("/")) root = root.Substring(0, root.Length - 1);
        if (string.IsNullOrEmpty(path)) path = "";
        else if (path[0] != '/') path = "/" + path;
        return root + "/api" + path;
    }

    static void HttpPost(string path, string bodyJson, string token, Action<string> onResponse)
    {
        RunHttp(delegate
        {
            HttpWebRequest request = (HttpWebRequest)WebRequest.Create(ApiUrl(path));
            request.Method = "POST";
            request.ContentType = "application/json; charset=utf-8";
            request.Timeout = timeoutMs;
            request.ReadWriteTimeout = timeoutMs;
            byte[] bytes = Encoding.UTF8.GetBytes(bodyJson ?? "{}");
            request.ContentLength = bytes.Length;
            if (!string.IsNullOrEmpty(token)) request.Headers["Authorization"] = "Bearer " + token;

            using (Stream stream = request.GetRequestStream())
            {
                stream.Write(bytes, 0, bytes.Length);
            }
            using (WebResponse response = request.GetResponse())
            using (Stream stream = response.GetResponseStream())
            using (StreamReader reader = new StreamReader(stream, Encoding.UTF8))
            {
                return reader.ReadToEnd();
            }
        }, onResponse);
    }

    static void HttpGet(string path, string token, Action<string> onResponse)
    {
        RunHttp(delegate
        {
            HttpWebRequest request = (HttpWebRequest)WebRequest.Create(ApiUrl(path));
            request.Method = "GET";
            request.Timeout = timeoutMs;
            request.ReadWriteTimeout = timeoutMs;
            if (!string.IsNullOrEmpty(token)) request.Headers["Authorization"] = "Bearer " + token;

            using (WebResponse response = request.GetResponse())
            using (Stream stream = response.GetResponseStream())
            using (StreamReader reader = new StreamReader(stream, Encoding.UTF8))
            {
                return reader.ReadToEnd();
            }
        }, onResponse);
    }

    /// <summary>后台线程执行同步 HTTP；异常静默吞掉，警告节流，不把异常抛给游戏。</summary>
    static void RunHttp(Func<string> work, Action<string> onResponse)
    {
        Thread thread = new Thread(delegate()
        {
            try
            {
                string response = work();
                if (onResponse != null) InvokeCallback(onResponse, response);
            }
            catch (ThreadAbortException) { }
            catch (Exception e)
            {
                Warn("HTTP 请求失败: " + e.Message);
            }
        });
        thread.IsBackground = true;
        thread.Name = "AnalyticsReporterHttp";
        try { thread.Start(); }
        catch (Exception e) { Warn("无法启动 HTTP 线程: " + e.Message); }
    }

    #endregion

    #region 工具

    static string PlatformName()
    {
#if UNITY_EDITOR
        return "editor";
#elif UNITY_ANDROID
        return "android";
#elif UNITY_IPHONE || UNITY_IOS
        return "ios";
#else
        return Application.platform.ToString();
#endif
    }

    static string UrlEncode(string value)
    {
        if (string.IsNullOrEmpty(value)) return "";
        return Uri.EscapeDataString(value);
    }

    static string IntArrayJson(int[] values)
    {
        if (values == null) return "[]";
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < values.Length; i++)
        {
            if (i > 0) sb.Append(',');
            sb.Append(values[i]);
        }
        sb.Append(']');
        return sb.ToString();
    }

    static string BoolListJson(List<bool> values)
    {
        if (values == null) return "[]";
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < values.Count; i++)
        {
            if (i > 0) sb.Append(',');
            sb.Append(values[i] ? "true" : "false");
        }
        sb.Append(']');
        return sb.ToString();
    }

    /// <summary>把散落在 PlayerPrefs 的存档字段拼成 raw 快照。</summary>
    static string RawSaveJson()
    {
        StringBuilder sb = new StringBuilder("{");
        sb.Append("\"language\":").Append(JsonObject.Escape(PlayerPrefs.GetString("language", "")));
        sb.Append(",\"heart\":").Append(VariableSystem.heart);
        sb.Append(",\"diamond\":").Append(VariableSystem.diamond);
        sb.Append(",\"mission\":").Append(VariableSystem.mission);
        sb.Append(",\"guidedLevels\":").Append(JsonObject.Escape(PlayerPrefs.GetString("guidedLevels", "")));
        sb.Append('}');
        return sb.ToString();
    }

    #endregion

    #region 极简 JSON 读写（无第三方依赖）

    /// <summary>
    /// 只覆盖本项目需要的 JSON：字符串/数字/布尔/null 的扁平对象和一层 data 包装。
    /// 不做完整 JSON 解析，也不依赖 Newtonsoft，避免老 Unity 程序集引用风险。
    /// </summary>
    sealed class JsonObject
    {
        readonly Dictionary<string, string> values = new Dictionary<string, string>();

        public void Set(string key, string value)
        {
            values[key] = Escape(value);
        }

        public void Set(string key, int value)
        {
            values[key] = value.ToString(System.Globalization.CultureInfo.InvariantCulture);
        }

        public void Set(string key, long value)
        {
            values[key] = value.ToString(System.Globalization.CultureInfo.InvariantCulture);
        }

        public void SetRaw(string key, string rawJson)
        {
            values[key] = rawJson;
        }

        public string GetString(string key)
        {
            string raw;
            if (!values.TryGetValue(key, out raw)) return "";
            return Decode(raw);
        }

        public JsonObject GetObject(string key)
        {
            string raw;
            if (!values.TryGetValue(key, out raw)) return null;
            if (string.IsNullOrEmpty(raw) || raw[0] != '{') return null;
            return Parse(raw);
        }

        public string ToJson()
        {
            StringBuilder sb = new StringBuilder("{");
            bool first = true;
            foreach (KeyValuePair<string, string> pair in values)
            {
                if (!first) sb.Append(',');
                first = false;
                sb.Append(Escape(pair.Key));
                sb.Append(':');
                sb.Append(pair.Value);
            }
            sb.Append('}');
            return sb.ToString();
        }

        public static JsonObject Parse(string json)
        {
            if (string.IsNullOrEmpty(json)) return null;
            JsonObject result = new JsonObject();
            int i = 0;
            SkipSpace(json, ref i);
            if (i >= json.Length || json[i] != '{') return null;
            i++;
            SkipSpace(json, ref i);
            if (i < json.Length && json[i] == '}') return result;

            while (i < json.Length)
            {
                SkipSpace(json, ref i);
                if (i >= json.Length) return null;
                string key = ParseString(json, ref i);
                if (key == null) return null;
                SkipSpace(json, ref i);
                if (i >= json.Length || json[i] != ':') return null;
                i++;
                SkipSpace(json, ref i);
                string raw = ParseValue(json, ref i);
                if (raw == null) return null;
                result.values[key] = raw;
                SkipSpace(json, ref i);
                if (i < json.Length && json[i] == ',') { i++; continue; }
                if (i < json.Length && json[i] == '}') return result;
                return null;
            }
            return null;
        }

        static void SkipSpace(string s, ref int i)
        {
            while (i < s.Length && (s[i] == ' ' || s[i] == '\t' || s[i] == '\r' || s[i] == '\n')) i++;
        }

        // 解析并解转义一个带引号的 JSON 字符串（用于 key / 取值）。
        static string ParseString(string s, ref int i)
        {
            if (i >= s.Length || s[i] != '"') return null;
            i++;
            StringBuilder sb = new StringBuilder();
            while (i < s.Length)
            {
                char c = s[i++];
                if (c == '"') return sb.ToString();
                if (c != '\\') { sb.Append(c); continue; }
                if (i >= s.Length) break;
                char e = s[i++];
                switch (e)
                {
                    case '"': sb.Append('"'); break;
                    case '\\': sb.Append('\\'); break;
                    case '/': sb.Append('/'); break;
                    case 'b': sb.Append('\b'); break;
                    case 'f': sb.Append('\f'); break;
                    case 'n': sb.Append('\n'); break;
                    case 'r': sb.Append('\r'); break;
                    case 't': sb.Append('\t'); break;
                    case 'u':
                        if (i + 4 > s.Length) return null;
                        string hex = s.Substring(i, 4);
                        i += 4;
                        try { sb.Append((char)Convert.ToInt32(hex, 16)); }
                        catch { sb.Append('?'); }
                        break;
                    default: sb.Append(e); break;
                }
            }
            return null;
        }

        // 读取一个值的原始 JSON 文本（保持引号/转义，供 GetString 再解码）。
        static string ParseValue(string s, ref int i)
        {
            SkipSpace(s, ref i);
            if (i >= s.Length) return null;
            if (s[i] == '"') return ParseRawString(s, ref i);
            if (s[i] == '{' || s[i] == '[') return ParseContainer(s, ref i);
            int start = i;
            while (i < s.Length && s[i] != ',' && s[i] != '}' && s[i] != ']' &&
                   s[i] != ' ' && s[i] != '\t' && s[i] != '\r' && s[i] != '\n') i++;
            return s.Substring(start, i - start);
        }

        static string ParseRawString(string s, ref int i)
        {
            int start = i;
            i++; // 跳过开引号
            bool escaped = false;
            while (i < s.Length)
            {
                char c = s[i++];
                if (escaped) { escaped = false; continue; }
                if (c == '\\') { escaped = true; continue; }
                if (c == '"') return s.Substring(start, i - start);
            }
            return null;
        }

        // 整体取走 {...} / [...] 块，忽略里面的转义引号。
        static string ParseContainer(string s, ref int i)
        {
            char open = s[i];
            char close = open == '{' ? '}' : ']';
            int depth = 0;
            bool inString = false;
            bool escaped = false;
            int start = i;
            while (i < s.Length)
            {
                char c = s[i++];
                if (inString)
                {
                    if (escaped) escaped = false;
                    else if (c == '\\') escaped = true;
                    else if (c == '"') inString = false;
                    continue;
                }
                if (c == '"') inString = true;
                else if (c == open) depth++;
                else if (c == close)
                {
                    depth--;
                    if (depth == 0) return s.Substring(start, i - start);
                }
            }
            return null;
        }

        /// <summary>把普通字符串转成带引号的 JSON 字符串（外部也会用）。</summary>
        public static string Escape(string value)
        {
            if (value == null) return "null";
            StringBuilder sb = new StringBuilder("\"");
            for (int i = 0; i < value.Length; i++)
            {
                char c = value[i];
                switch (c)
                {
                    case '"': sb.Append("\\\""); break;
                    case '\\': sb.Append("\\\\"); break;
                    case '\b': sb.Append("\\b"); break;
                    case '\f': sb.Append("\\f"); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\t': sb.Append("\\t"); break;
                    default:
                        if (c < ' ') sb.Append("\\u").Append(((int)c).ToString("x4"));
                        else sb.Append(c);
                        break;
                }
            }
            sb.Append('"');
            return sb.ToString();
        }

        static string Decode(string raw)
        {
            if (raw == null) return "";
            if (raw.Length >= 2 && raw[0] == '"' && raw[raw.Length - 1] == '"')
            {
                int i = 0;
                string decoded = ParseString(raw, ref i);
                return decoded ?? "";
            }
            return raw == "null" ? "" : raw;
        }
    }

    #endregion
}

/// <summary>
/// 主线程回调队列消费者。放在文件顶层（而不是嵌套类），避免老 Unity 对嵌套 MonoBehaviour 的限制。
/// </summary>
sealed class AnalyticsReporterMainThreadDispatcher : MonoBehaviour
{
    static AnalyticsReporterMainThreadDispatcher instance;
    static readonly Queue<Action> queue = new Queue<Action>();
    static readonly object queueLock = new object();

    public static void EnsureInstance()
    {
        if (instance != null) return;
        GameObject go = new GameObject("AnalyticsReporterDispatcher");
        instance = go.AddComponent<AnalyticsReporterMainThreadDispatcher>();
        UnityEngine.Object.DontDestroyOnLoad(go);
    }

    public static void Post(Action action)
    {
        if (action == null) return;
        lock (queueLock) queue.Enqueue(action);
    }

    void Update()
    {
        while (true)
        {
            Action action = null;
            lock (queueLock)
            {
                if (queue.Count > 0) action = queue.Dequeue();
            }
            if (action == null) break;
            try { action(); }
            catch (Exception e) { Debug.LogWarning("[AnalyticsReporter] 回调异常: " + e.Message); }
        }
    }
}

/// <summary>定时轮询驱动：Update + Time.realtimeSinceStartup 计时，不依赖 InvokeRepeating。</summary>
sealed class AnalyticsReporterPollingDriver : MonoBehaviour
{
    void Update()
    {
        if (!AnalyticsReporter.IsPolling) return;
        // 间隔字段是私有的，通过 public 属性暴露给驱动，避免跨类直接访问。
        float interval = (float)AnalyticsReporter.CurrentPollIntervalSec;
        if (interval < 30f) interval = 30f;
        if (Time.realtimeSinceStartup - AnalyticsReporter.LastPollRealtime < interval) return;
        AnalyticsReporter.PollOnce();
    }
}
