import { useEffect, useMemo, useRef, useState } from "react";
import {
  IconArrowLeft,
  IconSearch,
  IconX,
  IconRefresh,
  IconMessages,
  IconInbox,
  IconAlertCircle,
  IconLoader2,
  IconArrowDown,
} from "@tabler/icons-react";
import {
  editKey,
  matchList,
  machineOf,
  nextPending,
  sessionKey,
  stateLabel,
  titleOf,
  toolName,
  type Filter,
  type Snapshot,
} from "./model.ts";
import { useWorkspaceRead, type Edits } from "./useWorkspace.ts";
import { Session, AgentIcon } from "./Session.tsx";
import "./workspace.css";

type Props = {
  profile: string;
  home: () => void;
  edits: Edits;
  waiting: boolean;
  available: boolean;
  reason: string;
};
export function Workspace({
  profile,
  home,
  edits,
  waiting,
  available,
  reason,
}: Props) {
  const [query, setQuery] = useState("");
  const [filter, chooseFilter] = useState<Filter>("all");
  const [selection, select] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const { data, error, again } = useWorkspaceRead<Snapshot>(
    available ? profile : "",
    { op: "list" },
    3200,
  );
  const agents = data?.agents ?? [];
  const rows = useMemo(
    () => matchList(agents, filter, query),
    [agents, filter, query],
  );
  // A status refresh may move the selected item out of the pending list.
  // Keep that terminal open until the user explicitly moves to another one.
  const current = selection
    ? agents.find((a) => sessionKey(a) === selection)
    : rows[0];
  const currentKey = current ? sessionKey(current) : "";
  const pending = agents.filter((a) => a.agent_status === "blocked");
  const next = nextPending(agents, currentKey);
  const canJump = next && sessionKey(next) !== currentKey;
  function jump() {
    if (!next) return;
    setQuery("");
    chooseFilter("all");
    select(sessionKey(next));
  }
  function searchFor(text: string) {
    setQuery(text);
    select("");
  }
  // Keep the selected terminal fixed while the status sort changes.
  useEffect(() => {
    if (currentKey && selection !== currentKey) select(currentKey);
    list.current
      ?.querySelector('[aria-current="true"]')
      ?.scrollIntoView({ block: "nearest" });
  }, [currentKey, selection]);
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (e.isComposing) return;
      if (e.metaKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        search.current?.focus();
        search.current?.select();
      } else if (e.altKey && e.key === "ArrowDown" && canJump) {
        e.preventDefault();
        jump();
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  });
  const filters: [Filter, string, number][] = [
    ["all", "全部", agents.length],
    ["blocked", "待处理", pending.length],
    [
      "working",
      "工作中",
      agents.filter((a) => a.agent_status === "working").length,
    ],
  ];
  return (
    <section className="workspace" aria-label="会话工作台">
      <aside className="ws-rail">
        <div className="ws-brand">
          <button
            className="ws-quiet"
            onClick={home}
            title="返回运行概览"
            aria-label="返回运行概览"
          >
            <IconArrowLeft />
            <img alt="" src="icon.png" />
            AgentPocket Hub
          </button>
          <div className="space" />
          <button
            className="ws-icon"
            title="刷新会话"
            aria-label="刷新会话"
            disabled={!available}
            onClick={again}
          >
            <IconRefresh />
          </button>
        </div>
        <div className="ws-top">
          <h1>会话</h1>
          <div className="ws-query">
            <IconSearch />
            <input
              aria-label="搜索会话"
              placeholder="搜索会话、机器或 Agent"
              ref={search}
              value={query}
              onChange={(e) => searchFor(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  searchFor("");
                  e.currentTarget.blur();
                }
              }}
            />
            {query ? (
              <button
                className="ws-icon"
                onClick={() => searchFor("")}
                aria-label="清空搜索"
              >
                <IconX />
              </button>
            ) : (
              <kbd>⌘ K</kbd>
            )}
          </div>
          <div className="ws-tabs" role="group" aria-label="筛选会话">
            {filters.map(([key, label, n]) => (
              <button
                key={key}
                aria-pressed={filter === key}
                onClick={() => {
                  select("");
                  chooseFilter(key);
                }}
              >
                {label} <span>{n}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="ws-rows" ref={list}>
          {rows.map((a, i) => {
            const key = sessionKey(a);
            const sub =
              a.title && a.title !== titleOf(a) ? a.title : toolName(a);
            const edit = edits.read(editKey(profile, a));
            const badge = edit.uncertain
              ? "待核对"
              : edit.busy
                ? "提交中"
                : edit.draft.trim()
                  ? "草稿"
                  : "";
            return (
              <div key={key}>
                {filter === "all" &&
                  rows[i - 1]?.agent_status !== a.agent_status && (
                    <div className="ws-group">
                      <i className={"ws-dot " + a.agent_status} />
                      {stateLabel[a.agent_status]}
                    </div>
                  )}
                <button
                  className="ws-item"
                  aria-current={currentKey === key}
                  title={[titleOf(a), sub, a.pane_id].join("\n")}
                  onClick={() => select(key)}
                >
                  <AgentIcon agent={a} />
                  <span className="ws-item-copy">
                    <strong>{titleOf(a)}</strong>
                    <span>
                      {badge && <b className="ws-draft">{badge} · </b>}
                      {sub}
                    </span>
                    <small>
                      {a.backend === "rex" ? "Rex" : machineOf(a)} ·{" "}
                      {a.pane_id.split("/").at(-1)}
                    </small>
                  </span>
                </button>
              </div>
            );
          })}
          {available && data && !rows.length && (
            <p className="ws-no-match">
              {query
                ? "没有匹配的会话"
                : filter === "blocked"
                  ? "没有待处理的会话"
                  : filter === "working"
                    ? "没有工作中的会话"
                    : "暂无会话"}
            </p>
          )}
        </div>
        {data?.offline_backends?.length ? (
          <div className="ws-offline">
            <IconAlertCircle />
            {data.offline_backends.join("、")} 暂不可用
          </div>
        ) : null}
        <div className="ws-foot">
          <span>
            <i className={available && !error && data ? "online" : ""} />
            {available && !error && data
              ? waiting
                ? "仅本机"
                : "Hub 在线"
              : "未连接"}
          </span>
          <button
            className="ws-quiet"
            title="下一个待处理会话 (⌥↓)"
            disabled={!canJump || !!error}
            onClick={jump}
          >
            下一待办
            <IconArrowDown />
          </button>
        </div>
      </aside>
      {!available ? (
        <div className="ws-placeholder">
          <IconAlertCircle />
          <h2>{reason}</h2>
          <button onClick={home}>返回运行概览</button>
        </div>
      ) : !data ? (
        <div className="ws-placeholder">
          {error ? (
            <>
              <IconAlertCircle />
              <h2>无法读取会话</h2>
              <p>{error}</p>
              <button onClick={again}>重试</button>
            </>
          ) : (
            <>
              <IconLoader2 className="spin" />
              正在读取会话
            </>
          )}
        </div>
      ) : current ? (
        <Session
          key={JSON.stringify([profile, data.gateway_id, currentKey])}
          agent={current}
          gateway={data.gateway_id}
          profile={profile}
          refresh={again}
          failed={error}
          edits={edits}
        />
      ) : (
        <div className="ws-placeholder">
          {filter === "blocked" ? <IconInbox /> : <IconMessages />}
          <h2>
            {selection
              ? "原会话已结束或暂时不可用"
              : query
                ? "没有匹配的会话"
                : !agents.length
                  ? "先在 Herdr 或 Rex 中打开会话"
                  : filter === "blocked"
                    ? "待办已清空"
                    : "当前没有工作中的会话"}
          </h2>
          {(selection || query || filter !== "all") && (
            <button
              onClick={() => {
                searchFor("");
                chooseFilter("all");
              }}
            >
              查看全部
            </button>
          )}
          {error && <p>{error}</p>}
        </div>
      )}
    </section>
  );
}
