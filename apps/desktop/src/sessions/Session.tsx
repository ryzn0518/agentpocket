import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  IconAlertCircle,
  IconArrowDown,
  IconArrowUp,
  IconCheck,
  IconChevronDown,
  IconChevronUp,
  IconHistory,
  IconLoader2,
  IconRefresh,
  IconShieldCheck,
  IconTerminal2,
  IconX,
} from "@tabler/icons-react";
import {
  canReply,
  editKey,
  machineOf,
  parseAnsi,
  reviewSummary,
  stateLabel,
  targetOf,
  titleOf,
  toolName,
  verifiedApproval,
  type Agent,
  type Edit,
  type Frame,
  type Menu,
} from "./model.ts";
import { useWorkspaceRead, type Edits } from "./useWorkspace.ts";
import {
  lineText,
  splitLines,
} from "../../../mobile/src/vendor/collie/blocks.ts";
import type { AnsiSegment } from "../../../mobile/src/vendor/collie/ansi.ts";

export function AgentIcon({ agent }: { agent: Agent }) {
  const tool = toolName(agent);
  const logo =
    tool === "Claude Code" ? "claude" : tool === "Codex" ? "codex" : "terminal";
  return (
    <span className={"ws-logo " + logo} aria-hidden="true">
      {logo === "terminal" ? <IconTerminal2 /> : <span />}
    </span>
  );
}

type Props = {
  agent: Agent;
  gateway: string;
  profile: string;
  failed?: string;
  refresh: () => void;
  edits: Edits;
};
export function Session({
  agent,
  gateway,
  profile,
  failed,
  refresh,
  edits,
}: Props) {
  const [history, setHistory] = useState(false);
  const [raw, setRaw] = useState(false);
  const key = editKey(profile, agent);
  const slot = edits.read(key);
  const target = targetOf(gateway, agent);
  const { data, again, error, stale } = useWorkspaceRead<Frame>(
    profile,
    { op: "screen", target, history },
    history ? 0 : agent.agent_status === "working" ? 850 : 1750,
    slot.revision,
  );
  useEffect(() => {
    if (stale) refresh();
  }, [stale, refresh]);
  const approval = useMemo(
    () =>
      data && !history && data.dialog ? verifiedApproval(agent, data) : null,
    [agent, data, history],
  );
  const frozen = !!(
    error ||
    failed ||
    !data ||
    history ||
    slot.busy ||
    slot.uncertain
  );
  const action = data?.dialog?.id || data?.menu?.id;
  const answered = !!action && slot.answered === action;
  function send(edit: Edit) {
    if (frozen || answered) return;
    void edits.send(profile, key, target, edit).then(refresh);
  }
  const status = error || failed;
  const content =
    !raw && approval?.review ? approval.review.before : data?.text;
  const caption = [
    toolName(agent),
    agent.backend === "rex" ? "Rex" : machineOf(agent),
    agent.pane_id.split("/").at(-1),
  ].join("  ·  ");
  const issue = status || slot.message;
  const other = !!agent.title && agent.title !== titleOf(agent);
  return (
    <article className="ws-detail" aria-label="当前会话">
      <div className="ws-bar">
        <AgentIcon agent={agent} />
        <div className="ws-about">
          <h2 title={titleOf(agent)}>{titleOf(agent)}</h2>
          <small title={caption}>{caption}</small>
        </div>
        <span className="ws-state">
          <i className={"ws-dot " + agent.agent_status} />
          {stateLabel[agent.agent_status]}
        </span>
        <button
          className="ws-icon"
          aria-pressed={history}
          onClick={() => setHistory(!history)}
          title={history ? "返回实时" : "查看历史输出"}
          aria-label={history ? "返回实时" : "查看历史输出"}
        >
          <IconHistory />
        </button>
        <button
          className="ws-icon"
          aria-pressed={raw}
          onClick={() => setRaw(!raw)}
          title={raw ? "自动换行" : "终端原文"}
          aria-label={raw ? "自动换行" : "终端原文"}
        >
          <IconTerminal2 />
        </button>
        <button
          className="ws-icon"
          title="刷新画面"
          aria-label="刷新画面"
          onClick={() => {
            refresh();
            again();
          }}
        >
          <IconRefresh />
        </button>
      </div>
      {other && (
        <div className="ws-topic" title={agent.title!}>
          {agent.title}
        </div>
      )}
      {history && (
        <div className="ws-note" role="status">
          <IconHistory />
          历史输出 · 只读
          <div className="space" />
          <button className="link" onClick={() => setHistory(false)}>
            回到实时
          </button>
        </div>
      )}
      {data ? (
        <Output
          key={history ? "history" : "live"}
          text={content ?? ""}
          raw={raw}
          prompt={!!approval}
        />
      ) : (
        <div className="ws-placeholder">
          {status ? (
            <IconAlertCircle />
          ) : (
            <>
              <IconLoader2 className="spin" />
              正在读取画面
            </>
          )}
        </div>
      )}
      {issue && (
        <div
          className={"ws-note " + (status || slot.failed ? "ws-warn" : "")}
          role="status"
        >
          {status || slot.failed ? <IconAlertCircle /> : <IconCheck />}
          <span>{issue}</span>
          <div className="space" />
          {status ? (
            <button
              className="link"
              onClick={() => {
                refresh();
                again();
              }}
            >
              重试读取
            </button>
          ) : (
            <button
              className="link"
              onClick={() =>
                edits.patch(key, {
                  message: undefined,
                  failed: false,
                  uncertain: false,
                })
              }
            >
              {slot.uncertain ? "我已核对" : "关闭"}
            </button>
          )}
        </div>
      )}
      {!history && (
        <div className="ws-bottom">
          {answered ? (
            <div className="ws-info">已处理，等待终端更新</div>
          ) : approval && data?.dialog ? (
            <Permission
              key={data.dialog.id}
              approval={approval}
              disabled={frozen}
              raw={raw}
              toggleRaw={() => setRaw(!raw)}
              onChoose={(option_id) =>
                send({ op: "answer", dialog_id: data.dialog!.id, option_id })
              }
            />
          ) : data?.menu ? (
            <Selection
              key={data.menu.id}
              menu={data.menu}
              disabled={frozen}
              send={send}
            />
          ) : data?.dialog || agent.agent_status === "blocked" ? (
            <div className="ws-info">
              <IconAlertCircle />
              请在原终端核对并处理此提示
            </div>
          ) : !agent.agent || agent.agent_status === "unknown" ? (
            <div className="ws-info">普通终端仅供查看</div>
          ) : (
            <Composer
              agent={agent}
              busy={!!slot.busy}
              text={slot.draft}
              update={(draft) =>
                edits.patch(key, {
                  draft,
                  ...(!slot.uncertain
                    ? { message: undefined, failed: false }
                    : {}),
                })
              }
              enabled={!frozen && canReply(agent, data, slot.draft)}
              send={() => send({ op: "reply", text: slot.draft })}
            />
          )}
        </div>
      )}
    </article>
  );
}

function renderRun(run: AnsiSegment, i: number) {
  // Don't let terminal colours hide text on a light or dark system theme.
  const color = run.fg ?? "";
  const rgb = color.match(/^rgb\((\d+),(\d+),(\d+)\)$/);
  const indexed = color.match(/^var\(--ansi-(\d+)\)$/);
  let hue = indexed
    ? ["", "red", "green", "gold", "blue", "blue", "green", ""][
        Number(indexed[1]) % 8
      ]
    : "";
  if (rgb) {
    const [r, g, b] = rgb.slice(1).map(Number);
    if (g > r + 20 && g > b + 8) hue = "green";
    else if (b > r + 22) hue = "blue";
    else if (r > g + 26) hue = "red";
    else if (r > b + 26) hue = "gold";
  }
  return (
    <span
      key={i}
      className={[
        hue,
        run.dim || run.muted ? "muted" : "",
        run.bold ? "bold" : "",
        run.inverse ? "inverse" : "",
        run.underline ? "underline" : "",
        run.strike ? "strike" : "",
        run.italic ? "italic" : "",
      ].join(" ")}
    >
      {run.text}
    </span>
  );
}
const Runs = memo(function Runs({ text, raw }: { text: string; raw: boolean }) {
  const segments = parseAnsi(text);
  if (raw || text.length > 150000) return <>{segments.map(renderRun)}</>;
  const lines = splitLines(segments);
  return (
    <>
      {lines.map((line, i) => {
        const content = lineText(line);
        const style = /^[›❯]\s+\S/u.test(content)
          ? "ws-request"
          : /^\s*[─╌━]{6,}\s*$/u.test(content)
            ? "ws-rule"
            : "";
        return (
          <span key={i} className={style}>
            {line.segments.map(renderRun)}
            {!style && i < lines.length - 1 ? "\n" : ""}
          </span>
        );
      })}
    </>
  );
});
function Output({
  text,
  raw,
  prompt,
}: {
  text: string;
  raw: boolean;
  prompt: boolean;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const [older, mark] = useState(false);
  const bottom = useCallback(() => {
    const node = scroller.current;
    if (node) node.scrollTop = node.scrollHeight;
    follow.current = true;
    mark(false);
  }, []);
  useLayoutEffect(() => {
    if (follow.current) bottom();
    else mark(true);
  }, [text, raw, bottom]);
  useEffect(() => {
    const node = scroller.current!;
    const size = new ResizeObserver(() => {
      if (follow.current) bottom();
    });
    size.observe(node);
    return () => size.disconnect();
  }, [bottom]);
  return (
    <div className="ws-display">
      <div
        className="ws-screen"
        ref={scroller}
        tabIndex={0}
        role="region"
        aria-label="终端输出"
        onScroll={(e) => {
          const el = e.currentTarget;
          follow.current =
            el.scrollHeight - el.scrollTop - el.clientHeight < 35;
          if (follow.current) mark(false);
        }}
      >
        {text.trim() ? (
          <pre className={raw ? "raw" : ""}>
            <Runs raw={raw} text={raw ? text : text.trimEnd()} />
          </pre>
        ) : (
          <div className="ws-placeholder">
            {prompt ? "当前会话正在等待授权" : "暂无输出"}
          </div>
        )}
      </div>
      {older && (
        <button className="ws-jump" onClick={bottom}>
          查看最新
          <IconArrowDown />
        </button>
      )}
    </div>
  );
}

type Approval = NonNullable<ReturnType<typeof verifiedApproval>>;
function Permission({
  approval,
  disabled,
  raw,
  toggleRaw,
  onChoose,
}: {
  approval: Approval;
  disabled: boolean;
  raw: boolean;
  toggleRaw: () => void;
  onChoose: (id: string) => void;
}) {
  const [details, expand] = useState(false);
  const review = approval.review;
  const summary = review && reviewSummary(review);
  return (
    <section className="ws-permission" aria-label="授权请求">
      <div className="ws-perm-label">
        <IconShieldCheck />
        {approval.provider} · {summary?.title ?? approval.title}
        <div className="space" />
        <button
          className="link"
          onClick={() => expand(!details)}
          aria-expanded={details}
        >
          {details ? "收起" : "详情"}
          {details ? <IconChevronDown /> : <IconChevronUp />}
        </button>
      </div>
      {summary?.caution && <p className="ws-caution">{summary.caution}</p>}
      {summary?.location && <p>{summary.location}</p>}
      {details ? (
        <div className="ws-full">
          {review?.tools && (
            <details>
              <summary>此前的工具输出</summary>
              <pre>{review.tools.text}</pre>
            </details>
          )}
          {review?.reason && <p>{review.reason}</p>}
          {review && (
            <pre>
              {review.input ? review.input.lines.join("\n") : review.code}
            </pre>
          )}
          {approval.rules.length > 0 && (
            <p>如需长期授权或切换模式，请在原终端选择。</p>
          )}
          <button className="link" onClick={toggleRaw}>
            {raw ? "返回换行视图" : "查看终端原文"}
          </button>
        </div>
      ) : (
        summary && !raw && <pre className="ws-snippet">{summary.snippet}</pre>
      )}
      <div className="ws-perm-actions">
        <button
          className="primary"
          disabled={disabled}
          onClick={() => onChoose(approval.allow.id)}
        >
          <IconCheck />
          继续一次
        </button>
        <button disabled={disabled} onClick={() => onChoose(approval.deny.id)}>
          <IconX />
          拒绝
        </button>
      </div>
    </section>
  );
}

function Selection({
  menu,
  disabled,
  send,
}: {
  menu: Menu;
  disabled: boolean;
  send: (action: Edit) => void;
}) {
  const multi = menu.kind === "multi-select";
  const [ids, setIds] = useState(() =>
    menu.options
      .filter((o) => (multi ? o.checked : o.selected))
      .map((o) => o.id),
  );
  const apply = (choice: Extract<Edit, { op: "menu" }>["choice"]) =>
    send({ op: "menu", menu_id: menu.id, choice });
  return (
    <section className="ws-menu">
      <h3>{menu.title}</h3>
      <div className="ws-options">
        {menu.options.map((o) => (
          <label key={o.id}>
            <input
              type={multi ? "checkbox" : "radio"}
              name="session-choice"
              disabled={disabled}
              checked={ids.includes(o.id)}
              onChange={(e) =>
                setIds(
                  multi
                    ? e.target.checked
                      ? [...ids, o.id]
                      : ids.filter((i) => i !== o.id)
                    : [o.id],
                )
              }
            />
            <span>
              {o.label} {o.description && <small>{o.description}</small>}
            </span>
          </label>
        ))}
      </div>
      <div className="ws-perm-actions">
        {menu.actions
          .filter((a) => !a.adjustment)
          .map((a) => (
            <button
              key={a.id}
              disabled={disabled || (!a.cancel && !multi && !ids.length)}
              className={a.cancel ? "" : "primary"}
              onClick={() =>
                apply(
                  a.cancel
                    ? { action_id: a.id }
                    : {
                        apply: {
                          action_id: a.id,
                          ...(multi
                            ? { checked_ids: ids }
                            : { option_id: ids[0] }),
                        },
                      },
                )
              }
            >
              {a.label}
            </button>
          ))}
      </div>
    </section>
  );
}

function Composer({
  agent,
  text,
  update,
  send,
  enabled,
  busy,
}: {
  agent: Agent;
  text: string;
  update: (s: string) => void;
  send: () => void;
  enabled: boolean;
  busy: boolean;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  const working = agent.agent_status === "working";
  const rex = agent.backend === "rex";
  useLayoutEffect(() => {
    const t = input.current!;
    t.style.height = "auto";
    t.style.height = Math.min(t.scrollHeight, 128) + "px";
  }, [text]);
  return (
    <div className="ws-composer">
      <textarea
        ref={input}
        rows={1}
        value={text}
        maxLength={8000}
        aria-label="回复当前会话"
        placeholder={
          working ? "正在工作，可以先写草稿…" : "回复 " + toolName(agent) + "…"
        }
        onChange={(e) => update(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && e.metaKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            if (enabled && !e.repeat) send();
          }
        }}
      />
      <div className="ws-compose-bar">
        <small>
          {working
            ? "等待 Agent 空闲"
            : rex
              ? "Rex 仅支持单行回复"
              : "⌘ ↵ 发送"}
        </small>
        <div className="space" />
        <button
          className="primary"
          disabled={!enabled}
          title="发送到当前会话 (⌘↵)"
          onClick={send}
        >
          {busy ? <IconLoader2 className="spin" /> : <IconArrowUp />}发送
        </button>
      </div>
    </div>
  );
}
