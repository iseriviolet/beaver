export const woodlandScenes = ['moose', 'fox', 'heron', 'owl', 'hare', 'bear'] as const
export type WoodlandScene = (typeof woodlandScenes)[number]
