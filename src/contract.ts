export type ThemeMode =
  | "dark"
  | "light"
  | "nord"
  | "gruvbox"
  | "everforest"
  | "mist";

export interface ChatVisual {
  id: string;
  kind: "chart" | "mermaid" | "plot2d" | "plot3d";
  title: string;
  spec: string;
}
