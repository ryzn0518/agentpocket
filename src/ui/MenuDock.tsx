import { useState } from "react";
import { Text } from "react-native";
import type { HerdrMenu, HerdrMenuInput } from "../herdr/contracts.ts";
import {
  InteractionAction,
  InteractionOption,
  InteractionPanel,
} from "./InteractionPanel.tsx";
import { themedStyles } from "./AppTheme.tsx";
import { directMenuAction } from "./menuSelection.ts";

export function MenuDock({
  menu,
  disabled,
  busy,
  manual,
  nativeApply,
  onManual,
  onAction,
}: {
  menu: HerdrMenu;
  disabled: boolean;
  busy: boolean;
  manual: boolean;
  nativeApply: boolean;
  onManual(): void;
  onAction(choice: HerdrMenuInput["choice"]): void;
}) {
  const { styles } = useStyles();
  const multi = menu.kind === "multi-select";
  const [selected, setSelected] = useState(
    menu.options.find((o) => o.selected)?.id,
  );
  const [checked, setChecked] = useState(() =>
    menu.options.filter((o) => o.checked).map((o) => o.id),
  );
  const applyAction = directMenuAction(menu, nativeApply);
  const dirty = multi
    ? menu.options.some((o) => Boolean(o.checked) !== checked.includes(o.id))
    : menu.options.find((o) => o.selected)?.id !== selected;
  return (
    <InteractionPanel
      title={menu.title}
      manual={manual}
      onManual={onManual}
      hint={
        busy
          ? "正在应用选择…"
          : nativeApply
            ? multi
              ? `已选择 ${checked.length} 项，确认后应用`
              : applyAction
                ? `点选后立即应用 · ${applyAction.label}`
                : "选好条目后，选择应用方式"
            : "点选移动高亮，再确认应用"
      }
      actions={menu.actions
        .filter((a) => !nativeApply || a.id !== "92")
        .filter((a) => !applyAction || a.id !== applyAction.id)
        .map((action) => (
          <InteractionAction
            key={action.id}
            label={action.label}
            disabled={
              disabled || (nativeApply && Boolean(action.adjustment) && dirty)
            }
            primary={!action.cancel && !action.adjustment}
            onPress={() =>
              onAction(
                nativeApply && !action.cancel && !action.adjustment
                  ? {
                      apply: {
                        action_id: action.id,
                        ...(multi
                          ? { checked_ids: checked }
                          : { option_id: selected }),
                      },
                    }
                  : { action_id: action.id },
              )
            }
          />
        ))}
    >
      {menu.effort && (
        <Text style={styles.hint}>
          推理强度 · {menu.effort}
          {dirty ? " · 应用选择后可调整" : ""}
        </Text>
      )}
      {menu.options.map((option) => (
        <InteractionOption
          key={option.id}
          label={option.label}
          immediate={Boolean(applyAction)}
          description={option.description}
          selected={nativeApply ? selected === option.id : option.selected}
          checked={
            multi
              ? nativeApply
                ? checked.includes(option.id)
                : option.checked
              : undefined
          }
          disabled={
            disabled || !menu.canNavigate || (!nativeApply && option.selected)
          }
          onPress={() => {
            if (!nativeApply) {
              onAction({ option_id: option.id });
              return;
            }
            if (applyAction) {
              onAction({
                apply: { action_id: applyAction.id, option_id: option.id },
              });
              return;
            }
            setSelected(option.id);
            if (multi)
              setChecked((old) =>
                old.includes(option.id)
                  ? old.filter((id) => id !== option.id)
                  : [...old, option.id],
              );
          }}
        />
      ))}
    </InteractionPanel>
  );
}
const useStyles = themedStyles((colors) => ({
  hint: { color: colors.sessionMeta, fontSize: 12, lineHeight: 18 },
}));
