import { CustomKeycodeDef, PhysicalKeyDef, ViaDeviceDefinition, ViaMenuSection } from './types';

function parseHexOrDec(val: unknown): number {
  if (typeof val === 'number') return val;
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (trimmed.toLowerCase().startsWith('0x')) {
      return Number.parseInt(trimmed.slice(2), 16);
    }
    return Number.parseInt(trimmed, 10);
  }
  return 0;
}

interface KleProps {
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  x2?: number;
  y2?: number;
  w2?: number;
  h2?: number;
  c?: string;
}

/**
 * Parses a standard VIA / KLE `layouts.keymap` array into positioned PhysicalKeyDefs.
 */
export function parseKleKeymap(keymapRows: unknown[], seenLayoutChoices?: Set<string>): PhysicalKeyDef[] {
  const keys: PhysicalKeyDef[] = [];
  let cursorY = 0;
  let currentColor = '#2a2f3a';
  const seenCoords = new Set<string>();

  for (const rowItem of keymapRows) {
    if (!Array.isArray(rowItem)) continue;

    let cursorX = 0;
    let nextProps: KleProps = {};

    for (const entry of rowItem) {
      if (typeof entry === 'object' && entry !== null) {
        const props = entry as KleProps;
        if (typeof props.c === 'string') currentColor = props.c;
        if (typeof props.y === 'number') cursorY += props.y;
        if (typeof props.x === 'number') cursorX += props.x;
        nextProps = {
          w: props.w ?? nextProps.w,
          h: props.h ?? nextProps.h,
          x2: props.x2 ?? nextProps.x2,
          y2: props.y2 ?? nextProps.y2,
          w2: props.w2 ?? nextProps.w2,
          h2: props.h2 ?? nextProps.h2,
        };
        continue;
      }

      if (typeof entry === 'string') {
        const w = nextProps.w ?? 1;
        const h = nextProps.h ?? 1;
        const lines = entry.split('\n');
        const coordPart = (lines[0] ?? '').trim();
        const optPart = (lines[3] ?? '').trim();

        const [rStr, cStr] = coordPart.split(',');
        const row = Number.parseInt(rStr, 10);
        const col = Number.parseInt(cStr, 10);

        let layoutOption: { optionIndex: number; choiceIndex: number } | undefined;
        if (optPart.includes(',')) {
          const [oStr, chStr] = optPart.split(',');
          const optionIndex = Number.parseInt(oStr, 10);
          const choiceIndex = Number.parseInt(chStr, 10);
          if (Number.isFinite(optionIndex) && Number.isFinite(choiceIndex)) {
            layoutOption = { optionIndex, choiceIndex };
          }
        }

        if (Number.isFinite(row) && Number.isFinite(col)) {
          // When no layout selection is filtered yet, keep first occurrence per (row, col) unless tagged with choice
          const dedupeKey = layoutOption
            ? `${row},${col}:${layoutOption.optionIndex}:${layoutOption.choiceIndex}`
            : `${row},${col}`;

          const includeDefault =
            !layoutOption ||
            layoutOption.choiceIndex === 0 ||
            Boolean(seenLayoutChoices?.has(`${layoutOption.optionIndex}:${layoutOption.choiceIndex}`));
          if (!seenCoords.has(dedupeKey) && includeDefault) {
            seenCoords.add(dedupeKey);
            const key: PhysicalKeyDef = {
              id: `${row},${col}-${keys.length}`,
              row,
              col,
              x: cursorX,
              y: cursorY,
              w,
              h,
              color: currentColor,
              layoutOption,
            };
            if (typeof nextProps.w2 === 'number' || typeof nextProps.h2 === 'number') {
              key.x2 = cursorX + (nextProps.x2 ?? 0);
              key.y2 = cursorY + (nextProps.y2 ?? 0);
              key.w2 = nextProps.w2 ?? w;
              key.h2 = nextProps.h2 ?? h;
            }
            keys.push(key);
          }
        }

        cursorX += w;
        nextProps = {};
      }
    }

    cursorY += 1;
  }

  return keys;
}

export function parseViaDeviceJson(
  jsonText: string,
  protocolVersion = 11
): ViaDeviceDefinition {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(jsonText) as Record<string, unknown>;
  } catch {
    throw new Error('Invalid VIA JSON: failed to parse JSON syntax.');
  }

  if (!raw || typeof raw !== 'object') {
    throw new Error('Invalid VIA JSON: root must be a JSON object.');
  }

  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : 'Custom VIA Device';
  const vendorId = parseHexOrDec(raw.vendorId);
  const productId = parseHexOrDec(raw.productId);
  if (!vendorId || !productId) {
    throw new Error('Invalid VIA JSON: missing valid "vendorId" and "productId".');
  }

  const matrixRaw = raw.matrix as { rows?: number; cols?: number } | undefined;
  if (!matrixRaw || typeof matrixRaw.rows !== 'number' || typeof matrixRaw.cols !== 'number') {
    throw new Error('Invalid VIA JSON: missing "matrix": { "rows", "cols" }.');
  }

  const layoutsRaw = raw.layouts as { keymap?: unknown[]; labels?: Array<string | string[]> } | undefined;
  if (!layoutsRaw || !Array.isArray(layoutsRaw.keymap)) {
    throw new Error('Invalid VIA JSON: missing "layouts.keymap" array.');
  }

  const customKeycodes: CustomKeycodeDef[] = Array.isArray(raw.customKeycodes)
    ? raw.customKeycodes.map((c) => {
        const obj = c as Partial<CustomKeycodeDef>;
        return {
          name: String(obj.name ?? 'Custom'),
          title: String(obj.title ?? obj.name ?? 'Custom Keycode'),
          shortName: String(obj.shortName ?? obj.name ?? 'CUSTOM'),
        };
      })
    : [];

  const menus: ViaMenuSection[] = Array.isArray(raw.menus) ? (raw.menus as ViaMenuSection[]) : [];
  const customKeycodeBase =
    vendorId === 0x320f && (productId === 0x5055 || productId === 0x5088)
      ? 0x7f00
      : protocolVersion >= 12
        ? 0x7e00
        : 0x5f80;

  return {
    id: `${vendorId.toString(16).padStart(4, '0')}:${productId.toString(16).padStart(4, '0')}`,
    name,
    vendorId,
    productId,
    matrix: { rows: matrixRaw.rows, cols: matrixRaw.cols },
    isCrush80: vendorId === 0x320f && (productId === 0x5055 || productId === 0x5088),
    customKeycodeBase,
    customKeycodes,
    layerNames: ['Layer 0', 'Layer 1', 'Layer 2', 'Layer 3'],
    keys: parseKleKeymap(layoutsRaw.keymap),
    menus,
    layoutLabels: Array.isArray(layoutsRaw.labels) ? layoutsRaw.labels : [],
  };
}

/**
 * Evaluates simple VIA menu `showIf` expressions like `{id_qmk_rgb_matrix_effect} != 0 && ...`.
 */
export function evaluateViaShowIf(expr: string | undefined, valuesByControlId: Record<string, number>): boolean {
  if (!expr || !expr.trim()) return true;
  const clauses = expr.split('&&').map((s) => s.trim());

  for (const clause of clauses) {
    const match = /^\{([a-zA-Z0-9_]+)\}\s*(!=|==|>|<|>=|<=)\s*(-?\d+)$/.exec(clause);
    if (!match) continue;
    const [, id, op, numStr] = match;
    const actual = valuesByControlId[id] ?? 0;
    const target = Number.parseInt(numStr, 10);
    if (op === '!=' && !(actual !== target)) return false;
    if (op === '==' && !(actual === target)) return false;
    if (op === '>' && !(actual > target)) return false;
    if (op === '<' && !(actual < target)) return false;
    if (op === '>=' && !(actual >= target)) return false;
    if (op === '<=' && !(actual <= target)) return false;
  }

  return true;
}
