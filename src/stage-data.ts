/** What the page's script needs to draw one service diagram. Written by stage.ts, read by viewer/. */
export type StageData = {
  title: string;
  services: { name: string; label: string; note: string; ref?: string; keys: string[] }[];
  /** The same services laid out across and down; the viewer takes the first that fits. */
  layouts: StageLayout[];
  steps: {
    messages: { from: string; to: string; label: string; ref?: string; edge: number }[];
    /** For each service, each state's value after this step, and the value it replaced. */
    state: Record<string, { value: string; was?: string }[]>;
  }[];
};
export type StageLayout = {
  width: number;
  height: number;
  boxes: { x: number; y: number; width: number; height: number }[];
  /** `from` is where the path starts, so a reply runs along it backwards. */
  edges: { from: string; path: string; label: { x: number; y: number; width: number; height: number } }[];
};
