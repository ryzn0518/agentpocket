import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Workspace } from "./sessions/Workspace.tsx";
import { useEdits } from "./sessions/useWorkspace.ts";
import {
  IconLayoutDashboard,
  IconMessages,
  IconQrcode,
  IconActivityHeartbeat,
  IconFileText,
  IconRefresh,
  IconPower,
  IconPlayerStop,
  IconCircleCheck,
  IconCircleX,
  IconMinus,
  IconChevronDown,
  IconNetwork,
  IconArrowUpRight,
  IconDownload,
  IconTerminal2,
  IconServer,
  IconShieldCheck,
  IconX,
  IconArrowRight,
  IconAlertCircle,
  IconDeviceDesktop,
  IconClock,
  IconStack2,
  IconRadar,
  IconEyeOff,
  IconDeviceMobile,
  IconLoader2,
} from "@tabler/icons-react";
import "./style.css";
type Status = {
  profile: string;
  running: boolean;
  loaded: boolean;
  healthy: boolean;
  managed: boolean;
  network: boolean;
  networks: string[];
  currentNetwork: string | null;
  activeProfile: string | null;
  waiting: boolean;
  herdr: boolean | null;
  rex: boolean | null;
  tokenOk: boolean;
  issue: string | null;
  uptime: string | null;
  address: string | null;
  auto: boolean;
  version: string;
  bundledUpdate: string | null;
  rust: boolean;
  lastClientSeconds: number | null;
  stats: null | {
    total: number;
    blocked: number;
    working: number;
    done: number;
    other: number;
  };
};
type Logs = [string, number][][];
type Code = { rows: string[]; origin: string; profile: string };
const tabs = [
  ["overview", "运行概览", IconLayoutDashboard],
  ["sessions", "会话工作台", IconMessages],
  ["pair", "手机配对", IconQrcode],
  ["check", "连接诊断", IconActivityHeartbeat],
  ["logs", "运行日志", IconFileText],
] as const;
type Tab = (typeof tabs)[number][0];
type Action = "start" | "stop" | "restart" | "update";
const actions = {
  create: "新建",
  start: "启动",
  stop: "停止",
  restart: "重启",
  update: "更新",
};
function call<T>(op: string, profile = "", expected?: string) {
  return invoke<T>("hub", { op, profile, expected });
}
function NetBirdShortcut({ conceal }: { conceal: () => void }) {
  const [installed, setInstalled] = useState<boolean | null>(null);
  const [pending, setPending] = useState(false);
  const [note, setNote] = useState("");
  const [failed, setFailed] = useState(false);
  const generation = useRef(0);
  async function detect() {
    const id = ++generation.current;
    try {
      const found = await call<boolean>("netBirdInstalled");
      if (generation.current === id) setInstalled(found);
    } catch {
      if (generation.current === id) {
        setInstalled(null);
        setFailed(true);
        setNote("无法检测 NetBird，请重试。");
      }
    }
  }
  useEffect(() => {
    void detect();
    const focus = () => {
      setNote("");
      setFailed(false);
      void detect();
    };
    window.addEventListener("focus", focus);
    return () => {
      generation.current++;
      window.removeEventListener("focus", focus);
    };
  }, []);
  useEffect(() => {
    if (!note || failed) return;
    const timeout = setTimeout(() => setNote(""), 9000);
    return () => clearTimeout(timeout);
  }, [note, failed]);
  async function activate(guide: boolean) {
    if (pending) return;
    conceal();
    setPending(true);
    setNote("");
    setFailed(false);
    try {
      if (installed === null && !guide) return await detect();
      await call(guide ? "installGuide" : "openNetBird");
      setNote(
        guide ? "安装后回到这里即可打开。" : "在屏幕右上角菜单栏查看 NetBird。",
      );
    } catch (e) {
      setFailed(true);
      setNote(String(e));
      void detect();
    } finally {
      setPending(false);
    }
  }
  const label =
    installed === null
      ? failed
        ? "重新检测 NetBird"
        : "正在检测 NetBird"
      : installed
        ? "打开 NetBird"
        : "下载 NetBird";
  return (
    <div className="netbird">
      <button
        disabled={pending || (installed === null && !failed)}
        aria-busy={pending}
        title={
          installed === null
            ? label
            : installed
              ? "打开本机 NetBird，在 Mac 菜单栏查看连接"
              : "在浏览器中打开 NetBird 官方 macOS 下载与安装指南"
        }
        onClick={() => activate(installed === false)}
      >
        {installed === false ? <IconDownload /> : <IconNetwork />}
        {label}
        <IconArrowUpRight />
      </button>
      <small role="status" className={failed ? "warn" : ""}>
        {note}
        {failed && installed !== false && (
          <button
            className="link"
            onClick={() => activate(true)}
            disabled={pending}
          >
            安装指南
          </button>
        )}
      </small>
    </div>
  );
}
function QR({ code }: { code: Code }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!,
      ctx = canvas.getContext("2d")!;
    const size = code.rows.length;
    canvas.width = canvas.height = (size + 8) * 8;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#000";
    code.rows.forEach((row, y) =>
      [...row].forEach((c, x) => {
        if (c === "1") ctx.fillRect((4 + x) * 8, (4 + y) * 8, 8, 8);
      }),
    );
    return () => ctx.clearRect(0, 0, canvas.width, canvas.height);
  }, [code]);
  return <canvas aria-label="含访问令牌的配对二维码" ref={ref} />;
}
function Checks({ s, full = false }: { s: Status; full?: boolean }) {
  const rows: [
    typeof IconNetwork,
    string,
    boolean | null,
    string,
    string,
    string?,
  ][] = [
    [
      IconNetwork,
      "NetBird",
      s.network,
      "当前网络与监听地址匹配",
      "检查 NetBird 是否连接到原网络",
      "请连接已添加的网络，或添加当前网络",
    ],
    [
      IconServer,
      "Hub 服务",
      s.healthy,
      "已在本机核对进程、端口和令牌",
      s.running ? "检查端口、令牌与 Hub 版本" : "请启动当前配置的 Hub",
      "网络就绪后自动开始监听",
    ],
    [
      IconTerminal2,
      "Herdr",
      s.herdr,
      "本机服务可以连接",
      "请打开 Herdr，检查本机 socket",
    ],
    [
      IconStack2,
      "Rex",
      s.rex,
      "本机服务可以连接",
      "请打开 Rex，检查本机 socket",
    ],
  ];
  if (full)
    rows.splice(
      1,
      0,
      [
        IconDeviceDesktop,
        "系统服务",
        s.running,
        "后台进程运行中",
        s.managed ? "检查是否已启动服务" : "未找到 LaunchAgent",
      ],
      [
        IconShieldCheck,
        "配对凭据",
        s.tokenOk,
        "本机令牌格式和权限正常",
        "检查令牌文件和权限",
        "连接后检查对应网络的令牌",
      ],
    );
  return (
    <div className="panel rows">
      {rows.map(([Icon, name, ok, good, bad, pending]) => {
        const waiting = s.waiting && pending;
        const neutral = waiting || ok === null;
        return (
          <div className="row" key={name}>
            <Icon />
            <strong>{name}</strong>
            <span className="detail">
              {waiting || (ok === null ? "当前配置未启用" : ok ? good : bad)}
            </span>
            <span className={"state " + (neutral ? "" : ok ? "ok" : "warn")}>
              {waiting ? (
                <IconClock />
              ) : ok === null ? (
                <IconMinus />
              ) : ok ? (
                <IconCircleCheck />
              ) : (
                <IconCircleX />
              )}
              {waiting
                ? "等待中"
                : ok === null
                  ? "未配置"
                  : ok
                    ? "正常"
                    : "未通过"}
            </span>
          </div>
        );
      })}
    </div>
  );
}
function Summary({ stats }: { stats: NonNullable<Status["stats"]> }) {
  const rows = [
    ["待处理", stats.blocked, "#d88832"],
    ["工作中", stats.working, "#208368"],
    ["已完成", stats.done, "#6b8aaa"],
    ["其他", stats.other, "#adb8b4"],
  ] as const;
  return (
    <div className="summary">
      <div className="numbers">
        {rows.map(([name, n, c]) => (
          <span key={name}>
            <i style={{ background: c }} />
            {name} <b>{n}</b>
          </span>
        ))}
      </div>
      <div className="meter">
        {rows.map(
          ([name, n, c]) =>
            n > 0 && <div key={name} style={{ flex: n, background: c }} />,
        )}
      </div>
    </div>
  );
}
function App() {
  const edits = useEdits();
  const [concealed, conceal] = useState(false);
  const [profiles, setProfiles] = useState<string[] | null>(null),
    [profile, select] = useState(""),
    [s, set] = useState<Status | null>(null),
    [tab, setTab] = useState<Tab>("overview"),
    [message, error] = useState(""),
    [updated, time] = useState(""),
    [working, busy] = useState(false),
    [installed, setInstalled] = useState(""),
    [action, confirm] = useState<Action | "create" | null>(null),
    [code, qr] = useState<Code | null>(null),
    [logs, lines] = useState<Logs>([[], []]);
  const epoch = useRef(0),
    pairId = useRef(0),
    lock = useRef(false),
    modal = useRef<HTMLDialogElement>(null);
  function hide() {
    pairId.current++;
    qr(null);
  }
  function navigate(page: Tab) {
    hide();
    confirm(null);
    setTab(page);
  }
  async function discover() {
    try {
      const names = await call<string[]>("profiles");
      setProfiles(names);
      select(names[0] || "");
      error("");
    } catch (e) {
      error(String(e));
      setProfiles([]);
    }
  }
  async function refresh(op: "status" | Action = "status") {
    if (!profile || lock.current) return;
    const id = ++epoch.current;
    lock.current = true;
    busy(true);
    error("");
    try {
      const result = await call<Status>(op, profile);
      if (epoch.current !== id) return;
      set(result);
      if (op === "update") setInstalled(result.version);
      else if (result.loaded || result.running) setInstalled("");
      time(new Date().toLocaleTimeString("zh-CN", { hour12: false }));
      if (
        !result.healthy ||
        result.address !== code?.origin ||
        result.activeProfile !== code?.profile
      )
        hide();
    } catch (e) {
      if (epoch.current === id) {
        hide();
        set(null);
        error(String(e));
      }
    } finally {
      if (id === epoch.current) {
        lock.current = false;
        busy(false);
      }
    }
  }
  async function create() {
    if (lock.current) return;
    busy(true);
    lock.current = true;
    try {
      const created = await call<string>(
        "create",
        profile,
        s?.currentNetwork ?? undefined,
      );
      setProfiles(await call<string[]>("profiles"));
      choose(created);
      navigate("overview");
      if (created === profile) set(await call<Status>("status", created));
    } catch (e) {
      error(String(e));
    } finally {
      lock.current = false;
      busy(false);
    }
  }
  async function pair() {
    const id = ++pairId.current;
    error("");
    busy(true);
    lock.current = true;
    try {
      const c = await call<Code>("pair", profile);
      if (
        id === pairId.current &&
        c.origin === s?.address &&
        c.profile === s?.activeProfile &&
        document.hasFocus()
      )
        qr(c);
      else if (id === pairId.current) error("请刷新 Hub 状态后重新显示");
    } catch (e) {
      if (id === pairId.current) error(String(e));
    } finally {
      busy(false);
      lock.current = false;
    }
  }
  useEffect(() => {
    void discover();
    void call<string>("initialTab").then((page) => {
      if (page === "pair" || page === "sessions") setTab(page);
    });
    const subscriptions = [
      listen<Tab>("navigate", (e) => navigate(e.payload)),
      listen("conceal", () => {
        hide();
        conceal(true);
      }),
    ];
    const reveal = () => conceal(false);
    window.addEventListener("focus", reveal);
    window.addEventListener("blur", hide);
    return () => {
      window.removeEventListener("focus", reveal);
      window.removeEventListener("blur", hide);
      subscriptions.forEach((p) => p.then((f) => f()));
    };
  }, []);
  useEffect(() => {
    if (!code) return;
    const id = setTimeout(hide, 60000);
    return () => clearTimeout(id);
  }, [code]);
  useEffect(() => {
    if (action) modal.current?.showModal();
    else modal.current?.close();
  }, [action]);
  useEffect(() => {
    if (!profile || tab !== "logs") return;
    let disposed = false;
    call<Logs>("logs", profile)
      .then((rows) => {
        if (!disposed) lines(rows);
      })
      .catch((e) => {
        if (!disposed) error(String(e));
      });
    return () => {
      disposed = true;
    };
  }, [profile, tab, updated]);
  useEffect(() => {
    if (!profile) return;
    if (!s || s.profile !== profile) void refresh();
    const check = () => {
      if (
        !concealed &&
        document.visibilityState === "visible" &&
        !modal.current?.open
      )
        void refresh();
    };
    const id = setInterval(
      check,
      tab === "sessions"
        ? 15000
        : tab === "pair" || s?.waiting || (s?.networks?.length ?? 0) > 1
          ? 5000
          : tab === "logs"
            ? 6500
            : 20000,
    );
    window.addEventListener("focus", check);
    return () => {
      clearInterval(id);
      window.removeEventListener("focus", check);
    };
  }, [profile, tab, code, s?.waiting, s?.networks?.length, concealed]);
  function choose(p: string) {
    hide();
    set(null);
    setInstalled("");
    lines([[], []]);
    select(p);
    time("");
    confirm(null);
  }
  const ready = s?.healthy && s.network;
  const canUpdate =
    s?.managed && s.bundledUpdate && !s.loaded && !s.running && s.tokenOk;
  const client =
    typeof s?.lastClientSeconds === "number" && s.lastClientSeconds < 60
      ? "近 1 分钟有客户端通过认证"
      : "近 1 分钟暂无客户端请求";
  const names = s?.networks ?? [];
  const sharing = !!s?.auto && !!s.managed && names.length > 0;
  const configured = !!s?.currentNetwork && names.includes(s.currentNetwork);
  const adding = action === "create" && !!profile;
  const canAdd =
    sharing && !!s?.currentNetwork && !configured && !s?.bundledUpdate;
  const state = s?.waiting
    ? "等待网络"
    : s?.issue
      ? s.running
        ? "需要检查"
        : "已停止"
      : "运行正常";
  if (tab === "sessions") {
    return (
      <Workspace
        key={profile}
        profile={profile}
        home={() => navigate("overview")}
        edits={edits}
        waiting={!!s?.waiting}
        available={
          !!(!concealed && s?.managed && s.running && !s.bundledUpdate)
        }
        reason={
          profiles?.length === 0
            ? message || "请先配置 Hub"
            : !s || concealed
              ? message || "正在读取 Hub 状态"
              : s.bundledUpdate
                ? "请先更新 Hub 服务"
                : !s.managed
                  ? "请使用本机托管的 Hub"
                  : "请先启动 Hub"
        }
      />
    );
  }
  return (
    <>
      <aside>
        <div className="brand">
          <img src="icon.png" width="41" height="41" alt="" />
          AgentPocket Hub
        </div>
        {(!sharing || (profiles?.length ?? 0) > 1) && (
          <>
            <div className="profile">
              <label>Hub 配置</label>
              {!profile && (
                <button
                  className="link"
                  disabled={working || profiles === null}
                  onClick={() => confirm("create")}
                >
                  新建
                </button>
              )}
            </div>
            <div className="select">
              <IconDeviceDesktop />
              <select
                aria-label="Hub 配置"
                value={profile}
                disabled={working || !profiles?.length}
                onChange={(e) => choose(e.target.value)}
              >
                {profiles?.length ? (
                  profiles.map((p) => <option key={p}>{p}</option>)
                ) : (
                  <option>暂无配置</option>
                )}
              </select>
              <IconChevronDown />
            </div>
          </>
        )}
        {sharing && (
          <section className="networks" aria-label="已添加的 NetBird 网络">
            <div className="profile">
              <label>NetBird 网络</label>
              <button
                className="link"
                disabled={working}
                onClick={() => confirm("create")}
              >
                添加
              </button>
            </div>
            <ul>
              {names.map((name) => (
                <li
                  key={name}
                  className={name === s.currentNetwork ? "current" : ""}
                >
                  <i
                    className={
                      name === s.currentNetwork && s.healthy ? "online" : ""
                    }
                  />
                  <span title={name}>{name}</span>
                  {name === s.currentNetwork && <small>当前</small>}
                </li>
              ))}
            </ul>
          </section>
        )}
        <nav>
          {tabs.map(([page, name, Icon]) => (
            <button
              key={page}
              className={tab === page ? "active" : ""}
              onClick={() => navigate(page)}
            >
              <Icon />
              {name}
            </button>
          ))}
        </nav>
        <NetBirdShortcut conceal={hide} />
        <div className="bottom">
          <strong>
            <i className={s?.healthy ? "online" : ""} />
            {s
              ? s.healthy
                ? "Hub 在线"
                : s.waiting
                  ? "等待网络"
                  : s.running
                    ? "Hub 异常"
                    : "Hub 已停止"
              : profiles?.length === 0
                ? "尚未配置 Hub"
                : "等待检测"}
          </strong>
          {s && (
            <small>
              {s.rust ? "Hub 服务" : "待升级"} · {s.version}
            </small>
          )}
        </div>
      </aside>
      <main>
        <header>
          <h1>{tabs.find((t) => t[0] === tab)?.[1]}</h1>
          <div className="space" />
          <small>
            {working ? "正在检查…" : updated && "更新于 " + updated}
          </small>
          <button
            className="icon"
            aria-label="刷新"
            disabled={working}
            onClick={() => (profile ? refresh() : discover())}
          >
            <IconRefresh className={working ? "spin" : ""} />
          </button>
        </header>
        {message && (
          <div role="alert" className="note warn">
            <IconAlertCircle />
            {message}
          </div>
        )}
        {!s && !message && (
          <div className="empty">
            {profiles?.length === 0 ? (
              <>
                <IconServer />
                <h2>未找到 Hub 配置</h2>
                <p>用左下角的快捷按钮打开或下载 NetBird。</p>
                <p>连接网络并打开 Herdr 后，点左上方「新建」。</p>
                <button onClick={discover}>重新检测</button>
              </>
            ) : (
              <>
                <IconLoader2 className="spin" />
                正在读取 Hub 状态
              </>
            )}
          </div>
        )}
        {s && tab === "overview" && (
          <>
            <section className="hero panel">
              <div className="heroTop">
                <div className={"beacon " + (s.issue ? "amber" : "")}>
                  <IconRadar />
                </div>
                <div>
                  <h2>{state}</h2>
                  <p className="mono">
                    {s.address ||
                      (s.waiting
                        ? "尚未监听，已添加的网络连上后自动恢复"
                        : "暂无可用的监听地址")}
                  </p>
                </div>
                <div className="space" />
                <button
                  className="primary"
                  disabled={!ready}
                  onClick={() => navigate("pair")}
                >
                  <IconQrcode />
                  手机配对
                </button>
              </div>
              <div className="controls">
                <IconClock />
                <small>
                  {s.uptime
                    ? "已运行 " + s.uptime
                    : s.auto
                      ? "自动绑定 NetBird"
                      : "固定监听地址"}
                </small>
                <div className="space" />
                {s.loaded && (
                  <button
                    disabled={working || !s.managed}
                    onClick={() => confirm("restart")}
                  >
                    <IconRefresh />
                    重启
                  </button>
                )}
                <button
                  className={s.loaded ? "stop" : ""}
                  disabled={working || !s.managed}
                  onClick={() => confirm(s.loaded ? "stop" : "start")}
                >
                  {s.loaded ? <IconPlayerStop /> : <IconPower />}
                  {s.loaded ? "停止" : "启动"}
                </button>
              </div>
            </section>
            {s.bundledUpdate && s.managed && s.tokenOk ? (
              <div className="serviceUpdate" role="status">
                <IconArrowUpRight />
                <div>
                  <strong>
                    Hub 服务 {s.version} → {s.bundledUpdate}
                  </strong>
                  <small>
                    {canUpdate
                      ? "更新后点「启动」，手机可沿用原配对。"
                      : "桌面应用已带新版服务。先点「停止」再更新，原配对会保留。"}
                  </small>
                </div>
                {canUpdate && (
                  <button disabled={working} onClick={() => confirm("update")}>
                    更新服务
                  </button>
                )}
              </div>
            ) : installed &&
              installed === s.version &&
              !s.running &&
              !s.loaded ? (
              <p className="note" role="status">
                <IconCircleCheck />
                已更新到 {s.version}，点「启动」恢复手机连接。
              </p>
            ) : null}
            {s.issue &&
              (s.running ||
                !s.tokenOk ||
                (!s.bundledUpdate && installed !== s.version)) && (
                <p className="note warn">
                  <IconAlertCircle />
                  {s.waiting && canAdd
                    ? "当前网络「" + s.currentNetwork + "」还没有添加。"
                    : s.issue}
                  {s.waiting && canAdd && (
                    <button
                      className="link"
                      disabled={working}
                      onClick={() => confirm("create")}
                    >
                      添加网络
                    </button>
                  )}
                </p>
              )}
            <div className="heading">
              <h3>会话概况</h3>
              <small>{s.stats && "共 " + s.stats.total + " 个"}</small>
              <div className="space" />
              <button className="link" onClick={() => navigate("sessions")}>
                打开工作台
                <IconArrowRight />
              </button>
            </div>
            {s.stats ? (
              <Summary stats={s.stats} />
            ) : (
              <p className="sub">
                {s.waiting ? "连接后显示会话统计" : "暂时无法获取会话统计"}
              </p>
            )}
            <div className="heading">
              <h3>连接状态</h3>
              <button className="link" onClick={() => navigate("check")}>
                查看诊断
                <IconArrowRight />
              </button>
            </div>
            <Checks s={s} />
          </>
        )}
        {s && tab === "check" && (
          <>
            <p className="sub">{client}。手机能否连通请在手机端验证。</p>
            <Checks s={s} full />
            <p className="note">
              <IconShieldCheck />
              {s.issue ||
                "本机 Hub 可用。如果手机仍然超时，请核对两端的 NetBird 网络、访问策略及手机保存的地址。"}
            </p>
            <button disabled={working} onClick={() => refresh()}>
              <IconRefresh />
              重新检测
            </button>
          </>
        )}
        {s && tab === "pair" && (
          <>
            <div className="pair panel">
              <div className="qr">
                {code ? <QR code={code} /> : <IconQrcode />}
              </div>
              <div className="guide">
                <h2>连接手机</h2>
                <p>
                  手机打开「连接配置」，点「＋
                  添加」→「扫描二维码」。首次连接可直接扫码。确认后点「保存并连接」。
                </p>
                <p className="mono">{s.address}</p>
                <p>{s.issue || client}</p>
                {code ? (
                  <button onClick={hide}>
                    <IconEyeOff />
                    立即隐藏
                  </button>
                ) : (
                  <button
                    className="primary"
                    disabled={working || !ready}
                    onClick={pair}
                  >
                    <IconDeviceMobile />
                    显示配对码
                  </button>
                )}
              </div>
            </div>
            <p className="note">
              <IconShieldCheck />
              二维码包含 Hub 访问令牌，请勿分享。离开窗口或显示 60
              秒后自动隐藏，令牌本身仍然有效。
            </p>
            {!ready && (
              <button onClick={() => navigate("check")}>
                检查连接
                <IconArrowRight />
              </button>
            )}
          </>
        )}
        {s && tab === "logs" && (
          <>
            <p className="sub">
              每个日志最多显示最近 100
              条，按新到旧排列。仅显示事件类型，隐藏路径、地址及原始内容。
            </p>
            {logs.map((rows, i) => (
              <section key={i}>
                <div className="heading">
                  <h3>{i ? "错误日志" : "服务日志"}</h3>
                </div>
                <div className="panel rows">
                  {!rows.length ? (
                    <p className="row">暂无记录</p>
                  ) : (
                    rows.map(([l, n], j) => (
                      <div className="row" key={j}>
                        <IconFileText />
                        <strong>{l}</strong>
                        <div className="space" />
                        <small>{n} 次</small>
                      </div>
                    ))
                  )}
                </div>
              </section>
            ))}
          </>
        )}
      </main>
      <dialog ref={modal} onCancel={() => confirm(null)}>
        {action && (
          <>
            <h2>
              {adding
                ? canAdd
                  ? "添加网络「" + s?.currentNetwork + "」"
                  : "如何添加网络"
                : action === "create"
                  ? "新建独立的 AgentPocket Hub"
                  : actions[action] + "Hub「" + profile + "」"}
              ？
            </h2>
            <p>
              {adding
                ? canAdd
                  ? "这个网络将使用现有 Hub 和终端。首次连接时，请用手机扫描该网络的配对码。原有网络的配对不受影响。"
                  : s?.bundledUpdate
                    ? "请先把 Hub 服务更新到桌面应用附带的版本。"
                    : "先在 NetBird 切换到要添加的网络，再回到这里点「添加」。以后切换已添加的网络时，Hub 会自动跟随。"
                : action === "create"
                  ? "使用当前网络和本机的默认 Herdr 服务。创建后点启动，后续登录时自动运行。其他网络可以添加到同一份 Hub。"
                  : action === "update"
                    ? `将这份配置的服务从 ${s?.version} 更新至 ${s?.bundledUpdate}。保留端口、令牌和终端配置。更新完成后，请手动启动服务。`
                    : action === "start"
                      ? "将启动这份配置对应的后台服务。"
                      : "会中断手机与当前 Hub 的连接，Herdr 和 Rex 会话继续运行。"}
            </p>
            <div className="controls">
              <div className="space" />
              <button autoFocus onClick={() => confirm(null)}>
                <IconX />
                {adding && !canAdd ? "知道了" : "取消"}
              </button>
              {(!adding || canAdd) && (
                <button
                  className={action === "stop" ? "danger" : "primary"}
                  disabled={working || (action === "update" && !canUpdate)}
                  onClick={() => {
                    confirm(null);
                    void (action === "create" ? create() : refresh(action));
                  }}
                >
                  确认{adding ? "添加" : actions[action]}
                </button>
              )}
            </div>
          </>
        )}
      </dialog>
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
