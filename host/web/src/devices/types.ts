export interface CustomKeycodeDef {
  name: string;
  title: string;
  shortName: string;
}

export interface PhysicalKeyDef {
  id: string;
  row: number;
  col: number;
  x: number;
  y: number;
  w: number;
  h: number;
  x2?: number;
  y2?: number;
  w2?: number;
  h2?: number;
  color?: string;
  zone?: 'alphas' | 'modifiers' | 'f-row' | 'nav' | 'arrows' | 'wasd' | 'space';
  ledIndices?: number[];
  layoutOption?: { optionIndex: number; choiceIndex: number };
}

export interface ViaMenuControl {
  label: string;
  type: 'range' | 'dropdown' | 'color' | 'toggle';
  content: [string, number, number]; // [id, channel, valueId]
  options?: unknown;
  showIf?: string;
}

export interface ViaMenuSection {
  label: string;
  content: Array<{
    label: string;
    content: ViaMenuControl[];
  }>;
}

export interface ViaDeviceDefinition {
  id: string; // e.g. "320f:5055"
  name: string;
  vendorId: number;
  productId: number;
  matrix: { rows: number; cols: number };
  isCrush80: boolean;
  customKeycodeBase: number;
  customKeycodes: CustomKeycodeDef[];
  layerNames: string[];
  keys: PhysicalKeyDef[];
  menus: ViaMenuSection[];
  layoutLabels: Array<string | string[]>;
}

export interface Crush80LayoutOptions {
  enterStyle: 'ansi' | 'iso';
  backspaceStyle: 'standard' | 'split';
  spacebarStyle: 'standard' | 'split';
  showF13: boolean;
}

export const DEFAULT_CRUSH80_LAYOUT_OPTIONS: Crush80LayoutOptions = {
  enterStyle: 'ansi',
  backspaceStyle: 'standard',
  spacebarStyle: 'standard',
  showF13: true,
};
