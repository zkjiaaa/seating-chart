import { TABLE_SIZE_PRESETS } from "./types";
import type { Locale } from "./i18n/types";
import type {
  EntreeChoice,
  Guest,
  PresetId,
  RoomLandmark,
  SeatingPlan,
  SeatingTable,
  SpecialNeedTag,
} from "@/lib/types";

export interface PresetMeta {
  id: PresetId;
  name: string;
  category: "Wedding" | "Classroom" | "Banquet";
  summary: string;
  seatCount: number;
  tableCount: number;
  build: (locale?: Locale) => SeatingPlan;
}

function makeGuest(opts: {
  id: string;
  name: string;
  group: string;
  household?: string;
  entree?: EntreeChoice;
  needs?: SpecialNeedTag[];
  tableId?: string | null;
  seatIndex?: number | null;
  locked?: boolean;
  notes?: string;
  avoidIds?: string[];
}): Guest {
  return {
    id: opts.id,
    name: opts.name,
    group: opts.group,
    household: opts.household ?? "",
    entree: opts.entree ?? "standard",
    needs: opts.needs ?? [],
    tableId: opts.tableId ?? null,
    seatIndex: opts.seatIndex ?? null,
    locked: Boolean(opts.locked && opts.tableId),
    notes: opts.notes ?? "",
    avoidIds: opts.avoidIds ?? [],
  };
}

function buildWeddingClassic(): SeatingPlan {
  const tables: SeatingTable[] = [
    { id: "t-head", name: "Sweetheart & Party", shape: "head", orientation: "horizontal", sizeLabel: "12ft King's Table", capacity: 8, x: 500, y: 135 },
    { id: "t-1", name: "Table 1", shape: "round", orientation: "horizontal", sizeLabel: '60" Round', capacity: 8, x: 195, y: 320 },
    { id: "t-2", name: "Table 2", shape: "round", orientation: "horizontal", sizeLabel: '60" Round', capacity: 8, x: 500, y: 320 },
    { id: "t-3", name: "Table 3", shape: "round", orientation: "horizontal", sizeLabel: '60" Round', capacity: 8, x: 805, y: 320 },
    { id: "t-4", name: "Table 4", shape: "round", orientation: "horizontal", sizeLabel: '60" Round', capacity: 8, x: 195, y: 505 },
    { id: "t-5", name: "Table 5", shape: "round", orientation: "horizontal", sizeLabel: '60" Round', capacity: 8, x: 500, y: 505 },
    { id: "t-6", name: "Table 6", shape: "round", orientation: "horizontal", sizeLabel: '60" Round', capacity: 8, x: 805, y: 505 },
  ];

  const landmarks: RoomLandmark[] = [
    { id: "lm-dance", label: "Dance Floor", kind: "dance-floor", x: 390, y: 20, width: 220, height: 48 },
    { id: "lm-bar", label: "Bar & Catering", kind: "bar", x: 810, y: 24, width: 155, height: 44 },
    { id: "lm-entry", label: "Entrance", kind: "entrance", x: 35, y: 24, width: 135, height: 44 },
  ];

  const guests: Guest[] = [
    makeGuest({ id: "g-1", name: "Hannah Miller", group: "Wedding Party", household: "Miller-Carter", entree: "fish", tableId: "t-head", seatIndex: 0, locked: true, notes: "Bride" }),
    makeGuest({ id: "g-2", name: "Daniel Carter", group: "Wedding Party", household: "Miller-Carter", entree: "beef", tableId: "t-head", seatIndex: 1, locked: true, notes: "Groom" }),
    makeGuest({ id: "g-3", name: "Claire Bennett", group: "Wedding Party", household: "Bennett +1", entree: "vegetarian", tableId: "t-head", seatIndex: 2, notes: "Maid of Honor" }),
    makeGuest({ id: "g-4", name: "Owen Brooks", group: "Wedding Party", household: "Brooks", entree: "beef", tableId: "t-head", seatIndex: 3, notes: "Best Man" }),
    makeGuest({ id: "g-5", name: "Maya Patel", group: "Wedding Party", household: "Patel-Reed", entree: "vegan", needs: ["gluten-free"], tableId: "t-head", seatIndex: 4 }),
    makeGuest({ id: "g-6", name: "Lucas Reed", group: "Wedding Party", household: "Patel-Reed", entree: "chicken", tableId: "t-head", seatIndex: 5 }),
    makeGuest({ id: "g-7", name: "Robert Miller", group: "Bride Family", household: "Miller Parents", entree: "beef", tableId: "t-1", seatIndex: 0, locked: true }),
    makeGuest({ id: "g-8", name: "Susan Miller", group: "Bride Family", household: "Miller Parents", entree: "fish", needs: ["gluten-free"], tableId: "t-1", seatIndex: 1, locked: true }),
    makeGuest({ id: "g-9", name: "Grace O'Connor", group: "Bride Family", household: "O'Connor Family", entree: "chicken", tableId: "t-1", seatIndex: 2 }),
    makeGuest({ id: "g-10", name: "Patrick O'Connor", group: "Bride Family", household: "O'Connor Family", entree: "beef", tableId: "t-1", seatIndex: 3 }),
    makeGuest({ id: "g-11", name: "Evelyn Shaw", group: "Bride Family", household: "Shaw", entree: "fish", needs: ["dairy-free", "wheelchair"], tableId: "t-1", seatIndex: 4, notes: "Needs aisle access" }),
    makeGuest({ id: "g-12", name: "Leo Miller", group: "Bride Family", household: "O'Connor Family", entree: "kids-meal", needs: ["high-chair"], tableId: "t-1", seatIndex: 5 }),
    makeGuest({ id: "g-13", name: "David Carter", group: "Groom Family", household: "Carter Parents", entree: "beef", tableId: "t-2", seatIndex: 0, locked: true }),
    makeGuest({ id: "g-14", name: "Patricia Carter", group: "Groom Family", household: "Carter Parents", entree: "chicken", tableId: "t-2", seatIndex: 1, locked: true }),
    makeGuest({ id: "g-15", name: "Rachel Kim", group: "Groom Family", household: "Kim Couple", entree: "vegetarian", tableId: "t-2", seatIndex: 2 }),
    makeGuest({ id: "g-16", name: "Samuel Kim", group: "Groom Family", household: "Kim Couple", entree: "beef", tableId: "t-2", seatIndex: 3 }),
    makeGuest({ id: "g-17", name: "Nora Alvarez", group: "Groom Family", household: "Alvarez", entree: "fish", needs: ["nut-allergy"], tableId: "t-2", seatIndex: 4, notes: "Severe tree nut allergy" }),
    makeGuest({ id: "g-18", name: "Chloe Park", group: "College Friends", household: "Park", entree: "vegan", tableId: "t-3", seatIndex: 0 }),
    makeGuest({ id: "g-19", name: "Marcus Vance", group: "College Friends", household: "Vance", entree: "beef", tableId: "t-3", seatIndex: 1, avoidIds: ["g-25"] }),
    makeGuest({ id: "g-20", name: "Sofia Morales", group: "College Friends", household: "Morales-Wright", entree: "chicken", needs: ["gluten-free"], tableId: "t-3", seatIndex: 2 }),
    makeGuest({ id: "g-21", name: "Ethan Wright", group: "College Friends", household: "Morales-Wright", entree: "beef", tableId: "t-3", seatIndex: 3 }),
    makeGuest({ id: "g-22", name: "Priya Nair", group: "Coworkers", household: "Nair", entree: "vegetarian", tableId: "t-4", seatIndex: 0 }),
    makeGuest({ id: "g-23", name: "Jordan Ellis", group: "Coworkers", household: "Ellis", entree: "chicken", tableId: "t-4", seatIndex: 1 }),
    makeGuest({ id: "g-24", name: "Tessa Lindholm", group: "Coworkers", household: "Lindholm", entree: "fish", tableId: "t-4", seatIndex: 2 }),
    // Unseated sample guests including a couple household + keep-apart rule
    makeGuest({ id: "g-25", name: "Devon Price", group: "College Friends", household: "Price-Chen", entree: "beef", notes: "Keep separate from Marcus", avoidIds: ["g-19"] }),
    makeGuest({ id: "g-26", name: "Natalie Chen", group: "College Friends", household: "Price-Chen", entree: "fish", needs: ["dairy-free"] }),
    makeGuest({ id: "g-27", name: "Liam Gallagher", group: "Groom Family", entree: "chicken" }),
    makeGuest({ id: "g-28", name: "Avery Foster", group: "Coworkers", entree: "fish", needs: ["kosher-halal"] }),
    makeGuest({ id: "g-29", name: "Elena Rossi", group: "Family Friends", household: "Rossi-Silva", entree: "vegetarian" }),
    makeGuest({ id: "g-30", name: "Mateo Silva", group: "Family Friends", household: "Rossi-Silva", entree: "beef" }),
  ];

  return {
    version: 2,
    title: "Hannah & Daniel's Reception",
    subtitle: "Saturday, June 19, 2027 · Garden Pavilion",
    presetId: "wedding-classic",
    room: { width: 48, depth: 32, unit: "ft" },
    tables,
    guests,
    landmarks,
    updatedAt: "2027-01-01T00:00:00.000Z",
  };
}

function buildWeddingBanquet(): SeatingPlan {
  const tables: SeatingTable[] = [
    { id: "tb-head", name: "Sweetheart Table", shape: "head", orientation: "horizontal", sizeLabel: "4ft Sweetheart", capacity: 2, x: 500, y: 120 },
    { id: "tb-1", name: "Long Table A", shape: "rectangle", orientation: "horizontal", sizeLabel: "10ft Farm Table", capacity: 14, x: 260, y: 315 },
    { id: "tb-2", name: "Long Table B", shape: "rectangle", orientation: "horizontal", sizeLabel: "10ft Farm Table", capacity: 14, x: 740, y: 315 },
    { id: "tb-3", name: "Long Table C", shape: "rectangle", orientation: "horizontal", sizeLabel: "10ft Farm Table", capacity: 14, x: 500, y: 500 },
  ];
  const landmarks: RoomLandmark[] = [
    { id: "lm-arch", label: "Ceremony Arch", kind: "stage", x: 390, y: 20, width: 220, height: 44 },
    { id: "lm-bar2", label: "Wine Bar", kind: "bar", x: 820, y: 24, width: 145, height: 44 },
  ];
  const guests: Guest[] = [
    makeGuest({ id: "gb-1", name: "Claire Laurent", group: "Wedding Party", household: "Laurent-Bennett", entree: "fish", tableId: "tb-head", seatIndex: 0, locked: true }),
    makeGuest({ id: "gb-2", name: "Noah Bennett", group: "Wedding Party", household: "Laurent-Bennett", entree: "beef", tableId: "tb-head", seatIndex: 1, locked: true }),
    makeGuest({ id: "gb-3", name: "Anne Laurent", group: "Bride Family", household: "Laurent Parents", entree: "vegetarian", tableId: "tb-1", seatIndex: 0 }),
    makeGuest({ id: "gb-4", name: "Henri Laurent", group: "Bride Family", household: "Laurent Parents", entree: "beef", tableId: "tb-1", seatIndex: 1 }),
    makeGuest({ id: "gb-5", name: "Camille Moreau", group: "Bride Family", entree: "chicken", needs: ["gluten-free"], tableId: "tb-1", seatIndex: 2 }),
    makeGuest({ id: "gb-6", name: "Arthur Bennett", group: "Groom Family", household: "Bennett Parents", entree: "beef", tableId: "tb-2", seatIndex: 0 }),
    makeGuest({ id: "gb-7", name: "Diane Bennett", group: "Groom Family", household: "Bennett Parents", entree: "fish", needs: ["dairy-free"], tableId: "tb-2", seatIndex: 1 }),
    makeGuest({ id: "gb-8", name: "Oliver Grant", group: "College Friends", household: "Grant-Ramirez", entree: "chicken", tableId: "tb-3", seatIndex: 0 }),
    makeGuest({ id: "gb-9", name: "Zoe Ramirez", group: "College Friends", household: "Grant-Ramirez", entree: "vegan", tableId: "tb-3", seatIndex: 1 }),
    makeGuest({ id: "gb-10", name: "Samira Haddad", group: "Coworkers", entree: "fish", needs: ["kosher-halal"] }),
    makeGuest({ id: "gb-11", name: "Benji Park", group: "Coworkers", entree: "beef", needs: ["nut-allergy"] }),
    makeGuest({ id: "gb-12", name: "Ruby Caldwell", group: "Family Friends", entree: "kids-meal", needs: ["high-chair"] }),
  ];

  return {
    version: 2,
    title: "Vineyard Long-Table Dinner",
    subtitle: "Intimate Farm-Table Reception · 44 Seats",
    presetId: "wedding-banquet",
    room: { width: 44, depth: 28, unit: "ft" },
    tables,
    guests,
    landmarks,
    updatedAt: "2027-01-01T00:00:00.000Z",
  };
}

function buildWeddingUShape(): SeatingPlan {
  const tables: SeatingTable[] = [
    { id: "tu-head", name: "Center Head Table", shape: "head", orientation: "horizontal", sizeLabel: "10ft Farm Table", capacity: 10, x: 500, y: 140 },
    { id: "tu-left", name: "West Wing Table", shape: "rectangle", orientation: "vertical", sizeLabel: "8ft Banquet", capacity: 12, x: 220, y: 380 },
    { id: "tu-right", name: "East Wing Table", shape: "rectangle", orientation: "vertical", sizeLabel: "8ft Banquet", capacity: 12, x: 780, y: 380 },
  ];
  const landmarks: RoomLandmark[] = [
    { id: "lm-dance-u", label: "Courtyard Dance Floor", kind: "dance-floor", x: 390, y: 340, width: 220, height: 110 },
    { id: "lm-entry-u", label: "Garden Gate", kind: "entrance", x: 425, y: 565, width: 150, height: 42 },
  ];
  const guests: Guest[] = [
    makeGuest({ id: "gu-1", name: "Emma Hayes", group: "Wedding Party", household: "Hayes Couple", entree: "fish", tableId: "tu-head", seatIndex: 0, locked: true }),
    makeGuest({ id: "gu-2", name: "Liam Hayes", group: "Wedding Party", household: "Hayes Couple", entree: "beef", tableId: "tu-head", seatIndex: 1, locked: true }),
    makeGuest({ id: "gu-3", name: "Margaret Hayes", group: "Bride Family", household: "Hayes Parents", entree: "chicken", needs: ["gluten-free"], tableId: "tu-left", seatIndex: 0 }),
    makeGuest({ id: "gu-4", name: "Thomas Hayes", group: "Bride Family", household: "Hayes Parents", entree: "beef", tableId: "tu-left", seatIndex: 1 }),
    makeGuest({ id: "gu-5", name: "Isabella Cruz", group: "Groom Family", household: "Cruz Parents", entree: "vegetarian", tableId: "tu-right", seatIndex: 0 }),
    makeGuest({ id: "gu-6", name: "Mateo Cruz", group: "Groom Family", household: "Cruz Parents", entree: "beef", tableId: "tu-right", seatIndex: 1 }),
    makeGuest({ id: "gu-7", name: "Aiden Brooks", group: "College Friends", household: "Brooks-Novak", entree: "chicken" }),
    makeGuest({ id: "gu-8", name: "Mila Novak", group: "College Friends", household: "Brooks-Novak", entree: "vegan" }),
  ];

  return {
    version: 2,
    title: "Courtyard U-Shape Micro-Wedding",
    subtitle: "34 Seats · Open Center Floor",
    presetId: "wedding-u-shape",
    room: { width: 36, depth: 26, unit: "ft" },
    tables,
    guests,
    landmarks,
    updatedAt: "2027-01-01T00:00:00.000Z",
  };
}

function buildClassroomPods(): SeatingPlan {
  const tables: SeatingTable[] = [
    { id: "cp-1", name: "Pod 1", shape: "pod", orientation: "horizontal", sizeLabel: "4-Desk Pod", capacity: 4, x: 200, y: 245 },
    { id: "cp-2", name: "Pod 2", shape: "pod", orientation: "horizontal", sizeLabel: "4-Desk Pod", capacity: 4, x: 500, y: 245 },
    { id: "cp-3", name: "Pod 3", shape: "pod", orientation: "horizontal", sizeLabel: "4-Desk Pod", capacity: 4, x: 800, y: 245 },
    { id: "cp-4", name: "Pod 4", shape: "pod", orientation: "horizontal", sizeLabel: "4-Desk Pod", capacity: 4, x: 200, y: 470 },
    { id: "cp-5", name: "Pod 5", shape: "pod", orientation: "horizontal", sizeLabel: "4-Desk Pod", capacity: 4, x: 500, y: 470 },
    { id: "cp-6", name: "Pod 6", shape: "pod", orientation: "horizontal", sizeLabel: "4-Desk Pod", capacity: 4, x: 800, y: 470 },
  ];
  const landmarks: RoomLandmark[] = [
    { id: "lm-wb", label: "Whiteboard & Front of Room", kind: "whiteboard", x: 310, y: 24, width: 380, height: 48 },
    { id: "lm-door", label: "Hallway Door", kind: "entrance", x: 35, y: 24, width: 165, height: 44 },
  ];
  const students = [
    ["Ava Thompson", "Group A", true, "504 front-row seating"],
    ["Noah Garcia", "Group A", false, "Keep apart from Liam"],
    ["Sophia Nguyen", "Group A", false, ""],
    ["Liam O'Brien", "Group A", false, ""],
    ["Mia Johnson", "Group B", false, ""],
    ["Lucas Martinez", "Group B", false, "EpiPen in nurse office"],
    ["Amelia Brown", "Group B", false, ""],
    ["Elijah Davis", "Group B", false, ""],
    ["Harper Wilson", "Group C", false, ""],
    ["Ethan Anderson", "Group C", false, ""],
    ["Evelyn Taylor", "Group C", false, ""],
    ["Mason Thomas", "Group C", false, ""],
    ["Abigail Moore", "Group D", false, ""],
    ["Logan Jackson", "Group D", false, ""],
    ["Emily White", "Group D", false, ""],
    ["James Harris", "Group D", false, ""],
    ["Chloe Martin", "Group A", false, ""],
    ["Benjamin Lee", "Group B", false, ""],
    ["Aria Perez", "Group C", false, ""],
    ["Henry Clark", "Group D", false, ""],
  ] as const;

  const guests: Guest[] = students.map(([name, group, locked, notes], idx) => {
    const podIdx = Math.floor(idx / 4);
    const seatIdx = idx % 4;
    const id = `cs-${idx + 1}`;
    const avoidIds = idx === 1 ? ["cs-4"] : idx === 3 ? ["cs-2"] : [];
    const needs: SpecialNeedTag[] = idx === 5 ? ["nut-allergy"] : [];
    return makeGuest({
      id,
      name,
      group,
      needs,
      tableId: idx < 16 ? tables[podIdx].id : null,
      seatIndex: idx < 16 ? seatIdx : null,
      locked: locked && idx < 16,
      notes,
      avoidIds,
    });
  });

  return {
    version: 2,
    title: "Room 204 · 5th Grade Pods",
    subtitle: "24 Seats · 6 Collaborative Tables",
    presetId: "classroom-pods",
    room: { width: 32, depth: 24, unit: "ft" },
    tables,
    guests,
    landmarks,
    updatedAt: "2027-01-01T00:00:00.000Z",
  };
}

function buildClassroomRows(): SeatingPlan {
  const tables: SeatingTable[] = [
    { id: "cr-1", name: "Row 1 (Front)", shape: "rectangle", orientation: "horizontal", sizeLabel: "6-Desk Row", capacity: 6, x: 500, y: 175 },
    { id: "cr-2", name: "Row 2", shape: "rectangle", orientation: "horizontal", sizeLabel: "6-Desk Row", capacity: 6, x: 500, y: 315 },
    { id: "cr-3", name: "Row 3", shape: "rectangle", orientation: "horizontal", sizeLabel: "6-Desk Row", capacity: 6, x: 500, y: 455 },
    { id: "cr-4", name: "Row 4 (Back)", shape: "rectangle", orientation: "horizontal", sizeLabel: "6-Desk Row", capacity: 6, x: 500, y: 560 },
  ];
  const landmarks: RoomLandmark[] = [
    { id: "lm-wb2", label: "Whiteboard & Projector", kind: "whiteboard", x: 310, y: 20, width: 380, height: 46 },
  ];
  const guests: Guest[] = [
    makeGuest({ id: "gr-1", name: "Daniel Park", group: "Group A", tableId: "cr-1", seatIndex: 0, locked: true, notes: "Front row for vision" }),
    makeGuest({ id: "gr-2", name: "Zara Patel", group: "Group A", tableId: "cr-1", seatIndex: 1 }),
    makeGuest({ id: "gr-3", name: "Caleb Brooks", group: "Group A", tableId: "cr-1", seatIndex: 2 }),
    makeGuest({ id: "gr-4", name: "Hannah Kim", group: "Group B", tableId: "cr-2", seatIndex: 0 }),
    makeGuest({ id: "gr-5", name: "Julian Rivera", group: "Group B", tableId: "cr-2", seatIndex: 1 }),
    makeGuest({ id: "gr-6", name: "Nora Stewart", group: "Group B", tableId: "cr-2", seatIndex: 2 }),
    makeGuest({ id: "gr-7", name: "Isaac Flores", group: "Group C" }),
    makeGuest({ id: "gr-8", name: "Stella Rogers", group: "Group C" }),
  ];

  return {
    version: 2,
    title: "Period 3 · Exam & Lecture Rows",
    subtitle: "24 Desks · 4 Front-Facing Rows",
    presetId: "classroom-rows",
    room: { width: 30, depth: 24, unit: "ft" },
    tables,
    guests,
    landmarks,
    updatedAt: "2027-01-01T00:00:00.000Z",
  };
}

function buildBanquetGala(): SeatingPlan {
  const tables: SeatingTable[] = [
    { id: "bg-1", name: "VIP Table 1", shape: "round", orientation: "horizontal", sizeLabel: '72" Round', capacity: 10, x: 200, y: 245 },
    { id: "bg-2", name: "VIP Table 2", shape: "round", orientation: "horizontal", sizeLabel: '72" Round', capacity: 10, x: 500, y: 245 },
    { id: "bg-3", name: "Sponsor 3", shape: "round", orientation: "horizontal", sizeLabel: '72" Round', capacity: 10, x: 800, y: 245 },
    { id: "bg-4", name: "Table 4", shape: "round", orientation: "horizontal", sizeLabel: '72" Round', capacity: 10, x: 200, y: 475 },
    { id: "bg-5", name: "Table 5", shape: "round", orientation: "horizontal", sizeLabel: '72" Round', capacity: 10, x: 500, y: 475 },
    { id: "bg-6", name: "Table 6", shape: "round", orientation: "horizontal", sizeLabel: '72" Round', capacity: 10, x: 800, y: 475 },
  ];
  const landmarks: RoomLandmark[] = [
    { id: "lm-stage", label: "Main Stage & Podium", kind: "stage", x: 330, y: 22, width: 340, height: 48 },
    { id: "lm-bar3", label: "Reception Bar", kind: "bar", x: 810, y: 24, width: 155, height: 44 },
  ];
  const guests: Guest[] = [
    makeGuest({ id: "ga-1", name: "Dr. Helena Vance", group: "Speakers", entree: "vegetarian", tableId: "bg-1", seatIndex: 0, locked: true, notes: "Keynote Speaker" }),
    makeGuest({ id: "ga-2", name: "Marcus Sterling", group: "VIP", entree: "beef", tableId: "bg-1", seatIndex: 1, locked: true, notes: "Board Chair" }),
    makeGuest({ id: "ga-3", name: "Alicia Gomez", group: "VIP", entree: "fish", needs: ["gluten-free"], tableId: "bg-1", seatIndex: 2 }),
    makeGuest({ id: "ga-4", name: "Kenji Takahashi", group: "Sponsors", entree: "beef", tableId: "bg-2", seatIndex: 0 }),
    makeGuest({ id: "ga-5", name: "Lauren Mitchell", group: "Sponsors", entree: "vegan", tableId: "bg-2", seatIndex: 1 }),
    makeGuest({ id: "ga-6", name: "Devon Brooks", group: "Table Leads", entree: "chicken", tableId: "bg-3", seatIndex: 0 }),
    makeGuest({ id: "ga-7", name: "Priya Sharma", group: "Speakers", entree: "fish", needs: ["kosher-halal"] }),
    makeGuest({ id: "ga-8", name: "Victor Lindqvist", group: "VIP", entree: "beef", needs: ["dairy-free", "wheelchair"] }),
  ];

  return {
    version: 2,
    title: "Annual Community Awards Gala",
    subtitle: "Grand Ballroom · 60 Seats",
    presetId: "banquet-gala",
    room: { width: 60, depth: 40, unit: "ft" },
    tables,
    guests,
    landmarks,
    updatedAt: "2027-01-01T00:00:00.000Z",
  };
}

function buildChineseStarter(plan: SeatingPlan): SeatingPlan {
  const settings: Record<PresetId, [string, number, number]> = {
    "wedding-classic": ["林晚 & 周远 婚宴", 16, 11],
    "wedding-banquet": ["庄园长桌婚宴", 16, 10],
    "wedding-u-shape": ["庭院 U 型小型婚宴", 14, 10],
    "classroom-pods": ["五年级 2 班 · 小组协作", 12, 10],
    "classroom-rows": ["高二 3 班 · 讲授与考场排座", 12, 10],
    "banquet-gala": ["年度品牌答谢晚宴", 18, 12],
  };
  const [title, width, depth] = settings[plan.presetId];
  const classroom = plan.presetId.startsWith("classroom");
  const corporate = plan.presetId === "banquet-gala";
  const names = ["林晚", "周远", "陈欣", "赵铭", "王悦", "刘洋", "林建国", "沈梅", "周志明", "许兰", "陈安", "陈宁", "赵晨", "李晴", "吴桐", "郑宇", "孙悦", "何嘉", "唐乐", "徐可", "陆川", "顾宁", "宋妍", "江帆", "程星", "叶青", "许诺", "夏言", "苏禾", "方圆", "邵文", "袁清", "董旭", "孟瑶", "罗欣", "韩松", "梁月", "杜林", "蒋悦", "谢晨", "冯乐", "邓嘉", "马宁", "朱妍", "胡安", "高远", "彭青", "曾可", "潘星", "田禾", "白舟", "姚悦", "钟宁", "石川", "秦语", "任嘉", "温澜", "莫言", "舒晴", "齐乐"];
  plan.title = title;
  plan.subtitle = classroom ? "新学期 · 兼顾视线与小组协作" : "2027 年 6 月 19 日 · 锦绣花园宴会厅";
  plan.room = { width, depth, unit: "m" };
  plan.tables = plan.tables.map((t, i) => ({ ...t, name: t.shape === "head" ? "主桌" : classroom ? `${i + 1} ${t.shape === "pod" ? "组" : "排"}` : `${plan.presetId === "banquet-gala" && i < 2 ? "贵宾 " : ""}${t.shape === "round" && plan.presetId === "wedding-classic" ? i : i + 1} 号桌`,
    ...(plan.presetId === "wedding-classic" && i > 0 ? { capacity: 10, sizeLabel: '72" Round', y: i > 3 ? 525 : 320 } : {}) }));
  plan.tables = plan.tables.map(t => ({ ...t, sizeLabel: TABLE_SIZE_PRESETS[t.shape].includes(t.sizeLabel) ? t.sizeLabel : TABLE_SIZE_PRESETS[t.shape][0] }));
  if (plan.presetId === "classroom-rows") plan.tables = plan.tables.map((t, i) => ({ ...t, y: 180 + i * 160 }));
  plan.landmarks = plan.landmarks.map(l => ({ ...l, label: l.kind === "entrance" ? (classroom ? "教室门" : "宴会厅入口") : l.kind === "bar" ? (corporate ? "接待水吧" : "签到与水吧") : l.kind === "whiteboard" ? "黑板与讲台" : corporate ? "主舞台与讲台" : "舞台 / 舞池" }));
  const households = new Map<string, string>();
  plan.guests = plan.guests.map((g, i) => {
    if (g.household && !households.has(g.household)) households.set(g.household, `${names[i % names.length]}一家`);
    return { ...g, name: names[i % names.length], group: classroom ? `第 ${"ABCD".indexOf(g.group.slice(-1)) + 1} 组` : corporate ? ({ Speakers: "演讲嘉宾", VIP: "贵宾", Sponsors: "赞助商", "Table Leads": "桌长" }[g.group] ?? "来宾") : i < 6 ? "新人亲友" : "亲友来宾", household: households.get(g.household) ?? "", notes: g.notes ? (classroom ? "请安排前排，便于看清投影" : corporate ? (g.notes === "Keynote Speaker" ? "主旨演讲嘉宾" : g.notes === "Board Chair" ? "董事会主席" : "请留意餐食与通行需求") : i === 0 ? "新娘" : i === 1 ? "新郎" : "请留意餐食与通行需求") : "" };
  });
  if (plan.presetId === "wedding-classic") {
    plan.landmarks = plan.landmarks.map(l => l.kind === "entrance" ? { ...l, width: 170 } : l);
    plan.guests = plan.guests.filter(g => g.tableId).map(g => ({ ...g, avoidIds: [] }));
    plan.guests[6].avoidIds = [plan.guests[8].id];
    plan.guests[8].avoidIds = [plan.guests[6].id];
    for (let i = 0; i < 6; i++) plan.guests.push(makeGuest({ id: `zh-extra-${i}`, name: ["温澜", "舒晴", "齐乐", "白舟", "姚悦", "钟宁"][i], group: "待安排亲友", household: i < 2 ? "温家" : "", avoidIds: i === 0 ? ["zh-extra-2"] : i === 2 ? ["zh-extra-0"] : [] }));
  }
  return plan;
}

export const SEATING_PRESETS: PresetMeta[] = [
  {
    id: "wedding-classic",
    name: "Classic Wedding Rounds",
    category: "Wedding",
    summary: 'King\'s head table plus six 60" rounds with households, entrées, allergies, and high chairs.',
    seatCount: 56,
    tableCount: 7,
    build: (locale = "en") => locale === "zh" ? buildChineseStarter(buildWeddingClassic()) : buildWeddingClassic(),
  },
  {
    id: "wedding-banquet",
    name: "Long Banquet Tables",
    category: "Wedding",
    summary: "Sweetheart table for two paired with three 10ft farm tables for vineyard dinners.",
    seatCount: 44,
    tableCount: 4,
    build: (locale = "en") => locale === "zh" ? buildChineseStarter(buildWeddingBanquet()) : buildWeddingBanquet(),
  },
  {
    id: "wedding-u-shape",
    name: "Courtyard U-Shape",
    category: "Wedding",
    summary: "Open courtyard dining with vertical wing tables around a central dance floor.",
    seatCount: 34,
    tableCount: 3,
    build: (locale = "en") => locale === "zh" ? buildChineseStarter(buildWeddingUShape()) : buildWeddingUShape(),
  },
  {
    id: "classroom-pods",
    name: "Classroom Group Pods",
    category: "Classroom",
    summary: "Six 4-student pods facing the whiteboard with locked 504/IEP front-row seats.",
    seatCount: 24,
    tableCount: 6,
    build: (locale = "en") => locale === "zh" ? buildChineseStarter(buildClassroomPods()) : buildClassroomPods(),
  },
  {
    id: "classroom-rows",
    name: "Classroom Rows",
    category: "Classroom",
    summary: "Four front-facing rows of six desks for lectures, labs, or testing days.",
    seatCount: 24,
    tableCount: 4,
    build: (locale = "en") => locale === "zh" ? buildChineseStarter(buildClassroomRows()) : buildClassroomRows(),
  },
  {
    id: "banquet-gala",
    name: "Gala & Banquet Ballroom",
    category: "Banquet",
    summary: 'Six 72" ballroom rounds facing a main stage for fundraisers and corporate dinners.',
    seatCount: 60,
    tableCount: 6,
    build: (locale = "en") => locale === "zh" ? buildChineseStarter(buildBanquetGala()) : buildBanquetGala(),
  },
];

export function getPresetById(id: PresetId): PresetMeta {
  return SEATING_PRESETS.find((p) => p.id === id) || SEATING_PRESETS[0];
}
