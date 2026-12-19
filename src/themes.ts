import type { ThemeMode } from "./contract";
export interface ThemeMeta {
  id: ThemeMode;
  name: string;
  tagline: string;
  mode: "dark" | "light";
  swatches: [string, string, string, string];
}
export const THEMES: ThemeMeta[] = [
  {
    id: "dark",
    name: "Woodland Dark",
    tagline: "Original warm forest slate",
    mode: "dark",
    swatches: ["#1c1f1d", "#242926", "#7fa884", "#c9a66b"],
  },
  {
    id: "light",
    name: "Woodland Light",
    tagline: "Original linen paper",
    mode: "light",
    swatches: ["#f4f1ea", "#fbf9f4", "#3b6a4c", "#9c6e38"],
  },
  {
    id: "nord",
    name: "Nord",
    tagline: "Calm polar night & frost",
    mode: "dark",
    swatches: ["#2e3440", "#3b4252", "#88c0d0", "#a3be8c"],
  },
  {
    id: "gruvbox",
    name: "Gruvbox Material",
    tagline: "Warm retro studio charcoal",
    mode: "dark",
    swatches: ["#282828", "#3b3735", "#cc8b65", "#9dab70"],
  },
  {
    id: "everforest",
    name: "Everforest",
    tagline: "Soft sage & misty moss",
    mode: "dark",
    swatches: ["#2d353b", "#3d484d", "#a7c080", "#dbbc7f"],
  },
  {
    id: "mist",
    name: "Pine Mist",
    tagline: "Serene Nordic daylight",
    mode: "light",
    swatches: ["#eef2f3", "#f7f9fa", "#2d6a6a", "#3f6b4e"],
  },
];
