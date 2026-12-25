import { Image } from "react-native";

// Tabler Icons 3.34.1, MIT (licenses/tabler-icons-MIT.txt). Tinted native assets.
const icons = {
  back: require("../../assets/board/chevron-left.png"),
  forward: require("../../assets/board/chevron-right.png"),
  sessions: require("../../assets/board/stack-2.png"),
  keyboard: require("../../assets/board/keyboard.png"),
  send: require("../../assets/board/arrow-up.png"),
  down: require("../../assets/board/arrow-down.png"),
  plus: require("../../assets/board/plus.png"),
  dots: require("../../assets/board/dots.png"),
  codex: require("../../assets/board/brand-openai.png"),
  // Simple Icons 15.20.0 (CC0), icons/claude.svg, rasterized for native tint.
  claude: require("../../assets/board/claude.png"),
  code: require("../../assets/board/code.png"),
  terminal: require("../../assets/board/terminal-2.png"),
  machine: require("../../assets/board/device-laptop.png"),
  settings: require("../../assets/board/settings.png"),
  refresh: require("../../assets/board/refresh.png"),
  clear: require("../../assets/board/x.png"),
  chevron: require("../../assets/board/chevron-down.png"),
  search: require("../../assets/board/search.png"),
  star: require("../../assets/board/star.png"),
  pinned: require("../../assets/board/star-filled.png"),
};

export function BoardIcon({
  name,
  color,
  size = 20,
}: {
  name: keyof typeof icons;
  color: string;
  size?: number;
}) {
  return (
    <Image
      accessible={false}
      source={icons[name]}
      tintColor={color}
      style={{ width: size, height: size }}
    />
  );
}
