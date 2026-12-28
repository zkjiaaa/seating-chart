export type TableShape = "round" | "rectangle" | "head" | "pod";
export type TableOrientation = "horizontal" | "vertical";
export type RoomUnit = "ft" | "m";

export type EntreeChoice =
  | "standard"
  | "beef"
  | "chicken"
  | "fish"
  | "vegetarian"
  | "vegan"
  | "kids-meal";

export type SpecialNeedTag =
  | "gluten-free"
  | "nut-allergy"
  | "dairy-free"
  | "kosher-halal"
  | "high-chair"
  | "wheelchair";

export type PresetId =
  | "wedding-classic"
  | "wedding-banquet"
  | "wedding-u-shape"
  | "classroom-pods"
  | "classroom-rows"
  | "banquet-gala";

export type LandmarkKind =
  | "dance-floor"
  | "stage"
  | "entrance"
  | "bar"
  | "dj"
  | "cake"
  | "whiteboard";

export interface Guest {
  id: string;
  name: string;
  group: string;
  household: string; // Couples / families / +1s sharing the same label stay together
  entree: EntreeChoice;
  needs: SpecialNeedTag[];
  notes: string;
  tableId: string | null;
  seatIndex: number | null;
  locked: boolean; // Pinned guests stay put during Auto-Seat and Shuffle
  avoidIds: string[];
}

export interface SeatingTable {
  id: string;
  name: string;
  shape: TableShape;
  orientation: TableOrientation;
  sizeLabel: string; // e.g., `60" Round`, `8ft Banquet`, `4ft Sweetheart`
  capacity: number;
  x: number; // 0..1000 virtual room width
  y: number; // 0..8000 virtual room height
  rotation?: number; // Integer degrees, 0..359
}

export interface RoomLandmark {
  id: string;
  label: string;
  kind: LandmarkKind;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RoomDimensions {
  width: number;
  depth: number;
  unit: RoomUnit;
}

export interface SeatingPlan {
  version: 2;
  title: string;
  subtitle: string;
  presetId: PresetId;
  room: RoomDimensions;
  tables: SeatingTable[];
  guests: Guest[];
  landmarks: RoomLandmark[];
  updatedAt: string;
}

export type PosterThemeId =
  | "slate"
  | "ivory"
  | "botanical"
  | "black-tie"
  | "terracotta"
  | "editorial";

export type PosterSortMode = "alphabetical" | "by-table";
export type PaperSize = "letter" | "a4" | "18x24" | "24x36";
export type ExportKind =
  | "poster"
  | "floor-plan"
  | "catering"
  | "place-cards"
  | "table-numbers";

export const ENTREE_LABELS: Record<
  EntreeChoice,
  { label: string; short: string; color: string }
> = {
  standard: { label: "Standard", short: "", color: "#78716c" },
  beef: { label: "Beef", short: "B", color: "#7f1d1d" },
  chicken: { label: "Chicken", short: "C", color: "#92400e" },
  fish: { label: "Fish", short: "F", color: "#075985" },
  vegetarian: { label: "Vegetarian", short: "V", color: "#3f7d58" },
  vegan: { label: "Vegan", short: "VG", color: "#1f6f50" },
  "kids-meal": { label: "Kids Meal", short: "KID", color: "#c2410c" },
};

export const SPECIAL_NEED_LABELS: Record<
  SpecialNeedTag,
  { label: string; short: string; color: string; isFacility?: boolean }
> = {
  "gluten-free": { label: "Gluten-Free", short: "GF", color: "#b45309" },
  "nut-allergy": { label: "Nut Allergy", short: "NUT", color: "#b91c1c" },
  "dairy-free": { label: "Dairy-Free", short: "DF", color: "#0369a1" },
  "kosher-halal": { label: "Kosher / Halal", short: "KH", color: "#6d28d9" },
  "high-chair": {
    label: "High Chair",
    short: "HC",
    color: "#9a3412",
    isFacility: true,
  },
  wheelchair: {
    label: "Wheelchair",
    short: "ADA",
    color: "#1d4ed8",
    isFacility: true,
  },
};

export const TABLE_SIZE_PRESETS: Record<TableShape, string[]> = {
  round: ['60" Round', '72" Round', '48" Round'],
  rectangle: ["8ft Banquet", "6ft Banquet", "10ft Farm Table"],
  head: ["4ft Sweetheart", "8ft Head Table", "12ft King's Table"],
  pod: ["4-Desk Pod", "6-Desk Pod", "Lab Table"],
};

export const LANDMARK_PRESETS: Array<{
  kind: LandmarkKind;
  label: string;
  width: number;
  height: number;
}> = [
  { kind: "dance-floor", label: "Dance Floor", width: 220, height: 52 },
  { kind: "bar", label: "Bar & Catering", width: 155, height: 46 },
  { kind: "dj", label: "DJ / Band", width: 150, height: 46 },
  { kind: "stage", label: "Stage / Arch", width: 210, height: 46 },
  { kind: "entrance", label: "Entrance", width: 135, height: 44 },
  { kind: "cake", label: "Cake & Gift Table", width: 155, height: 44 },
  { kind: "whiteboard", label: "Whiteboard", width: 320, height: 46 },
];

export const GROUP_COLORS: Record<string, string> = {
  "Wedding Party": "#c25e3e",
  "Bride Family": "#3d5a4c",
  "Groom Family": "#3b5978",
  "College Friends": "#8a5a36",
  Coworkers: "#5b5575",
  "Family Friends": "#5c7457",
  VIP: "#9a3412",
  Sponsors: "#334155",
  Speakers: "#3d5a4c",
  "Table Leads": "#854d0e",
  "Group A": "#3d5a4c",
  "Group B": "#3b5978",
  "Group C": "#c25e3e",
  "Group D": "#6b5b7b",
};

export function getGroupColor(group: string): string {
  if (!group.trim()) return "#57534e";
  if (GROUP_COLORS[group]) return GROUP_COLORS[group];
  const palette = [
    "#3d5a4c",
    "#3b5978",
    "#c25e3e",
    "#6b5b7b",
    "#8a5a36",
    "#4b6b5d",
    "#7c4d3e",
  ];
  let hash = 0;
  for (let i = 0; i < group.length; i++) {
    hash = (hash * 31 + group.charCodeAt(i)) >>> 0;
  }
  return palette[hash % palette.length];
}

export interface BlueprintTransform { offsetX: number; offsetY: number; scale: number; locked: boolean; }
export type CanvasToolMode = "select" | "hand";
export type CanvasLodLevel = 1 | 2 | 3;
