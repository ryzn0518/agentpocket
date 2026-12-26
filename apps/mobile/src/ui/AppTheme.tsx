import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  type ReactNode,
} from "react";
import { Appearance, useColorScheme } from "react-native";
import type { ThemeMode } from "../appearance.ts";
import { darkColors, lightColors, type ThemeColors } from "./theme.ts";

const ThemeContext = createContext<{
  colors: ThemeColors;
  scheme: "light" | "dark";
}>({ colors: darkColors, scheme: "dark" });
export function AppThemeProvider({
  mode,
  children,
}: {
  mode: ThemeMode;
  children: ReactNode;
}) {
  const system = useColorScheme();
  const scheme =
    mode === "system" ? (system === "light" ? "light" : "dark") : mode;
  const value = useMemo(
    () => ({ colors: scheme === "light" ? lightColors : darkColors, scheme }),
    [scheme],
  );
  // Native dialogs and keyboards follow the chosen application appearance.
  useEffect(() => {
    Appearance.setColorScheme(mode === "system" ? "auto" : mode);
  }, [mode]);
  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
}
export const useAppTheme = () => useContext(ThemeContext);
export function themedStyles<T extends object>(
  factory: (colors: ThemeColors) => T,
) {
  const cache = new WeakMap<ThemeColors, T>();
  return function useStyles() {
    const theme = useAppTheme();
    let styles = cache.get(theme.colors);
    if (!styles) {
      styles = factory(theme.colors);
      cache.set(theme.colors, styles);
    }
    return { ...theme, styles };
  };
}
