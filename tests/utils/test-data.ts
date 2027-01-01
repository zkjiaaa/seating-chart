import type { SeatingPlan } from "@/lib/types";
import type { CloudPlanDetail, CloudPlanSummary } from "@/lib/cloud-plan-types";

export const KNOT_SAMPLE_CSV = [
  "First Name,Last Name,Party,Relationship,RSVP,Meal,Dietary Notes",
  "Alice,Walker,Walker Family,Bride Family,Attending,Beef,Gluten-Free",
  "Bob,Walker,Walker Family,Bride Family,Attending,Fish,",
  "Charlie,Declined,Declined Party,Friends,Declined,Chicken,",
  "Diana,Prince,Themyscira,VIP,Yes,Vegan,Nut Allergy",
  "Evan,Stone,,Coworkers,Not Attending,Beef,",
  "Fiona,Green,Green Couple,College Friends,Accepted,Vegetarian,High Chair",
  "George,Green,Green Couple,College Friends,Accepted,Chicken,Wheelchair",
].join("\n");

export const LARGE_ATTENDING_CSV = [
  "First Name,Last Name,Party,Group,RSVP,Meal",
  ...Array.from({ length: 18 }, (_, i) =>
    `Guest${i + 1},Test${i + 1},Party${Math.floor(i / 2) + 1},Friends,Attending,Chicken`,
  ),
].join("\n");

export const HEADERLESS_CSV = [
  "Mina Park,Bride Family,Vegan,Park Couple",
  "Noah Park,Bride Family,Beef,Park Couple",
  "Owen Lee,Coworkers,Fish,",
].join("\n");

// Minimal valid 2x2 RGBA PNG (69 bytes, passes parseImageHeaderDimensions & Image onload)
export const VALID_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC";

export function makeValidPngBuffer(): Buffer {
  return Buffer.from(VALID_PNG_BASE64, "base64");
}

export function makeSamplePlanJson(overrides: Partial<SeatingPlan> = {}): SeatingPlan {
  return {
    version: 2,
    title: "Autumn Gala Backup",
    subtitle: "October 12, 2027 · Glass Conservatory",
    presetId: "wedding-classic",
    room: { width: 50, depth: 34, unit: "ft" },
    tables: [
      {
        id: "t-backup-1",
        name: "Conservatory 1",
        shape: "round",
        orientation: "horizontal",
        sizeLabel: '60" Round',
        capacity: 8,
        x: 240,
        y: 260,
      },
      {
        id: "t-backup-2",
        name: "Conservatory 2",
        shape: "round",
        orientation: "horizontal",
        sizeLabel: '60" Round',
        capacity: 8,
        x: 640,
        y: 260,
      },
    ],
    guests: [
      {
        id: "g-b1",
        name: "Clara Oswald",
        group: "VIP",
        household: "Oswald",
        entree: "fish",
        needs: ["gluten-free"],
        notes: "Window seat",
        tableId: "t-backup-1",
        seatIndex: 0,
        locked: true,
        avoidIds: [],
      },
      {
        id: "g-b2",
        name: "Arthur Pendelton",
        group: "VIP",
        household: "Oswald",
        entree: "beef",
        needs: [],
        notes: "",
        tableId: "t-backup-1",
        seatIndex: 1,
        locked: false,
        avoidIds: [],
      },
      {
        id: "g-b3",
        name: "Sora Takahashi",
        group: "Friends",
        household: "",
        entree: "vegan",
        needs: ["nut-allergy"],
        notes: "",
        tableId: null,
        seatIndex: null,
        locked: false,
        avoidIds: [],
      },
    ],
    landmarks: [
      {
        id: "lm-b1",
        label: "Garden Stage",
        kind: "stage",
        x: 340,
        y: 24,
        width: 240,
        height: 48,
      },
    ],
    updatedAt: "2027-01-01T10:00:00.000Z",
    ...overrides,
  };
}

export function makeCloudPlanDetail(
  id: string,
  title: string,
  revision = 1,
  overrides: Partial<SeatingPlan> = {},
): CloudPlanDetail {
  const plan = makeSamplePlanJson({ title, ...overrides });
  return {
    id,
    title: plan.title,
    presetId: plan.presetId,
    guestCount: plan.guests.length,
    tableCount: plan.tables.length,
    revision,
    updatedAt: "2027-01-01T12:00:00.000Z",
    createdAt: "2027-01-01T10:00:00.000Z",
    plan,
  };
}

export function toCloudSummary(detail: CloudPlanDetail): CloudPlanSummary {
  const { plan: _unused, ...summary } = detail;
  void _unused;
  return summary;
}
