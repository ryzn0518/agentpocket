import * as Schema from "effect/Schema";

export const HerdrAgent = Schema.Struct({
  backend: Schema.optionalKey(Schema.Literals(["herdr", "rex"])),
  capabilities: Schema.optionalKey(Schema.Array(Schema.String)),
  pane_id: Schema.String,
  terminal_id: Schema.String,
  agent: Schema.NullOr(Schema.String),
  name: Schema.NullOr(Schema.String),
  title: Schema.NullOr(Schema.String),
  agent_status: Schema.Literals([
    "idle",
    "working",
    "blocked",
    "done",
    "unknown",
  ]),
});
export type HerdrAgent = typeof HerdrAgent.Type;

export const HerdrMachine = Schema.Struct({
  name: Schema.String,
  state: Schema.String,
  why: Schema.NullOr(Schema.String),
});

export const HerdrSnapshot = Schema.Struct({
  protocol: Schema.Literal("t3-herdr-v1"),
  gateway_id: Schema.String,
  agents: Schema.Array(HerdrAgent),
  offline_backends: Schema.optionalKey(Schema.Array(Schema.String)),
  machines: Schema.optionalKey(Schema.Array(HerdrMachine)),
  capabilities: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type HerdrSnapshot = typeof HerdrSnapshot.Type;
export const HerdrEventNotice = Schema.Struct({
  gateway_id: Schema.String,
  cursor: Schema.String,
  connected: Schema.Boolean,
  changed: Schema.Boolean,
});

export const HerdrDialog = Schema.Struct({
  id: Schema.String,
  family: Schema.Literals(["permission", "select", "trust", "plan"]),
  question: Schema.String,
  subject: Schema.String,
  rules: Schema.optionalKey(
    Schema.Array(Schema.Struct({ id: Schema.String, label: Schema.String })),
  ),
  options: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      label: Schema.String,
      description: Schema.optionalKey(Schema.String),
    }),
  ),
});
export type HerdrDialog = typeof HerdrDialog.Type;
export const HerdrMenu = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  kind: Schema.optionalKey(
    Schema.Literals(["model", "select", "multi-select"]),
  ),
  effort: Schema.optionalKey(Schema.String),
  canNavigate: Schema.Boolean,
  options: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      label: Schema.String,
      description: Schema.String,
      selected: Schema.Boolean,
      checked: Schema.optionalKey(Schema.Boolean),
    }),
  ),
  actions: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      label: Schema.String,
      cancel: Schema.Boolean,
      adjustment: Schema.optionalKey(Schema.Boolean),
    }),
  ),
});
export type HerdrMenu = typeof HerdrMenu.Type;
export const HerdrOutput = Schema.Struct({
  text: Schema.String,
  dialog: Schema.optionalKey(HerdrDialog),
  menu: Schema.optionalKey(HerdrMenu),
});
export const HerdrMenuInput = Schema.Struct({
  gateway_id: Schema.String,
  request_id: Schema.String,
  pane_id: Schema.String,
  terminal_id: Schema.String,
  menu_id: Schema.String,
  // Moving the highlight never confirms. Confirmation is a separate action.
  choice: Schema.Union([
    Schema.Struct({
      apply: Schema.Struct({
        action_id: Schema.String,
        option_id: Schema.optionalKey(Schema.String),
        checked_ids: Schema.optionalKey(Schema.Array(Schema.String)),
      }),
    }),
    Schema.Struct({ option_id: Schema.String }),
    Schema.Struct({ action_id: Schema.String }),
  ]),
});
export type HerdrMenuInput = typeof HerdrMenuInput.Type;
export const HerdrAnswer = Schema.Struct({
  gateway_id: Schema.String,
  request_id: Schema.String,
  pane_id: Schema.String,
  terminal_id: Schema.String,
  dialog_id: Schema.String,
  option_id: Schema.String,
  confirmed_rule: Schema.optionalKey(Schema.String),
});
export type HerdrAnswer = typeof HerdrAnswer.Type;

export const HerdrPrompt = Schema.Struct({
  gateway_id: Schema.String,
  request_id: Schema.String,
  pane_id: Schema.String,
  terminal_id: Schema.String,
  text: Schema.String,
  attachments: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type HerdrPrompt = typeof HerdrPrompt.Type;

export const HerdrKey = Schema.Literals([
  "up",
  "down",
  "left",
  "right",
  "enter",
  "esc",
  "tab",
  "space",
  "backspace",
  "ctrl+c",
  "1",
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
  "y",
  "n",
  "s",
]);
export type HerdrKey = typeof HerdrKey.Type;
export const HerdrKeys = Schema.Struct({
  gateway_id: Schema.String,
  request_id: Schema.String,
  pane_id: Schema.String,
  terminal_id: Schema.String,
  keys: Schema.Array(HerdrKey),
});
export type HerdrKeys = typeof HerdrKeys.Type;

export const HerdrPromptReceipt = Schema.Struct({ submitted: Schema.Boolean });

export const HerdrConnection = Schema.Struct({
  origin: Schema.String,
  token: Schema.String,
});
export type HerdrConnection = typeof HerdrConnection.Type;
