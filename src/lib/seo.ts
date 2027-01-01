import { buildLocalePath, LOCALE_HTML_LANG, type Locale } from "./i18n/types";
import type { Metadata } from "next";
import type { PresetId } from "@/lib/types";

export const SITE_URL = "https://seating.215lab.com";
export const SITE_NAME = "Seating Chart Maker";
export const STUDIO_URL = "https://www.215lab.com";
export const STUDIO_LOGO_URL = "https://www.215lab.com/brand/215lab-logo-512.png";
export const OG_IMAGE_PATH = "/og-image.png";
export const OG_IMAGE_ZH_PATH = "/og-image-zh.png";
export function getOgImagePath(locale: Locale = "en") {
  return locale === "zh" ? OG_IMAGE_ZH_PATH : OG_IMAGE_PATH;
}
export const SUPPORT_EMAIL = "hello@215lab.com";
export const SUPPORT_MAILTO = `mailto:${SUPPORT_EMAIL}`;

export function buildCanonicalUrl(path: string, locale: Locale = "en"): string {
  const localized = buildLocalePath(locale, path);
  const clean = localized === "/" ? "" : localized;
  return `${SITE_URL}${clean}`;
}

/**
 * Always returns a complete OpenGraph object so child pages never drop og:image
 * via Next.js shallow metadata merging.
 */
export function buildOpenGraph(opts: {
  title: string;
  description: string;
  path: string;
  locale?: Locale;
}): NonNullable<Metadata["openGraph"]> {
  return {
    locale: opts.locale === "zh" ? "zh_CN" : "en_US",
    type: "website",
    siteName: SITE_NAME,
    title: opts.title,
    description: opts.description,
    url: buildCanonicalUrl(opts.path, opts.locale),
    images: [
      {
        url: getOgImagePath(opts.locale),
        width: 1200,
        height: 630,
        alt: opts.title,
      },
    ],
  };
}

export function buildPageMetadata(opts: {
  title: string;
  description: string;
  path: string;
  keywords: string[];
  locale?: Locale;
}): Metadata {
  const canonical = buildCanonicalUrl(opts.path, opts.locale);
  const useAbsoluteTitle = opts.locale !== "zh" && (/seating chart/i.test(opts.title) || opts.title.length > 44);
  return {
    title: useAbsoluteTitle ? { absolute: opts.title } : opts.title,
    description: opts.description,
    keywords: opts.keywords,
    alternates: {
      canonical,
      languages: { "x-default": buildCanonicalUrl(opts.path), en: buildCanonicalUrl(opts.path), "zh-CN": buildCanonicalUrl(opts.path, "zh") },
    },
    openGraph: buildOpenGraph(opts),
    twitter: {
      card: "summary_large_image",
      title: opts.title,
      description: opts.description,
      images: [getOgImagePath(opts.locale)],
    },
  };
}

export interface SeoStep {
  name: string;
  text: string;
}

export interface SeoFaq {
  question: string;
  answer: string;
}

export interface LandingPageConfig {
  slug: string;
  path: string;
  navLabel: string;
  defaultPreset: PresetId;
  metaTitle: string;
  metaDescription: string;
  keywords: string[];
  heroEyebrow: string;
  heroTitle: string;
  heroSubtitle: string;
  howToTitle: string;
  steps: SeoStep[];
  tipsTitle: string;
  tips: Array<{ title: string; body: string }>;
  faqs: SeoFaq[];
}

export const LANDING_PAGES: Record<string, LandingPageConfig> = {
  home: {
    slug: "home",
    path: "/",
    navLabel: "Seating Planner",
    defaultPreset: "wedding-classic",
    metaTitle: "Free Seating Chart Maker (No Sign-Up, Printable PDF)",
    metaDescription:
      "Arrange tables and guests for weddings, banquets, or classrooms right in your browser. Export printable seating posters, catering rosters, and place cards as PDF without creating an account.",
    keywords: [
      "free seating chart maker",
      "wedding seating chart maker",
      "seating chart generator",
      "printable seating chart",
      "table seating planner no signup",
    ],
    heroEyebrow: "No Sign-Up · Import The Knot / Zola CSV · Free Core Exports",
    heroTitle: "Free Seating Chart Maker",
    heroSubtitle:
      "Import your RSVP CSV from The Knot or Zola, keep couples and households together, track entrées, allergies, and high chairs, and export print-ready posters, venue floor plans, and place cards.",
    howToTitle: "How to make a seating chart in 3 steps",
    steps: [
      {
        name: "Upload your RSVP CSV or paste your guest list",
        text: "Upload exported CSV files from The Knot, Zola, WithJoy, or Google Sheets to combine names, keep households grouped, and skip declined RSVPs automatically.",
      },
      {
        name: "Arrange tables, lock VIPs, and catch conflicts",
        text: "Set your room dimensions, rotate banquet tables, drag room areas like the dance floor or bar, lock key seats, and let Keep-Apart alerts catch awkward pairings.",
      },
      {
        name: "Export free venue sheets or 18×24\" print-shop boards",
        text: "Download Catering CSV, US Letter/A4 rosters, and Minimalist posters free with no watermark, or sign in with Google and buy the $9 Print-Ready Pass once for 18×24\"/24×36\" foam-board posters, 2D Floor Plan PDF, 5×7\" table numbers, and 6 wedding themes.",
      },
    ],
    tipsTitle: "Built around real wedding and event-day pain points",
    tips: [
      {
        title: "Keep couples together and conflicting guests apart",
        body: "Tag couples, families, and plus-ones with a shared Household label so Auto-Seat keeps them at one table, while Keep-Apart rules flag conflicts instantly.",
      },
      {
        title: "Separate entrées from allergies and high chairs",
        body: "Track Beef, Chicken, Fish, Vegetarian, Vegan, or Kids Meal independently from Gluten-Free, Nut Allergy, High Chair, and Wheelchair needs so catering totals stay exact.",
      },
      {
        title: "Skip manual Canva edits after last-minute cancellations",
        body: "When a guest cancels three days before the wedding, remove one name and re-export your alphabetical 18×24\" or 24×36\" poster PDF in seconds.",
      },
    ],
    faqs: [
      {
        question: "What is free versus included in the $9 Print-Ready Pass?",
        answer:
          "All planning tools (up to 400 guests, The Knot/Zola CSV import, household binding, keep-apart alerts, seat locking, JSON backups) plus Catering CSV, US Letter/A4 catering sheets, and Minimalist Letter/A4 posters and place cards are 100% free with no watermark and no sign-up. The optional $9 one-time Print-Ready Pass is linked to your Google account and unlocks 18×24\" and 24×36\" print-shop poster PDFs, the 2D Venue Setup Floor Plan PDF, 5×7\" table number signs, and all 6 designer stationery themes.",
      },
      {
        question: "Can I import my guest list exported from The Knot or Zola?",
        answer:
          "Yes. Click Import CSV to upload your guest list file directly. The importer detects First and Last Name columns, Party/Household units, Entrée choices, and Dietary notes while automatically skipping Declined RSVPs.",
      },
      {
        question: "What happens if I open someone else's shared link?",
        answer:
          "Shared links open in isolated preview mode with a banner at the top, leaving your own saved browser draft untouched unless you explicitly choose to replace it.",
      },
      {
        question: "Are the 18×24\" and 24×36\" posters ready for Staples or FedEx foam board printing?",
        answer:
          "Yes. Large-format poster PDFs export at exact physical inch dimensions (18×24 or 24×36 inches) with legible spacing designed for matte foam-board printing at Staples, FedEx Office, or local print shops.",
      },
    ],
  },
  "wedding-seating-chart-ideas": {
    slug: "wedding-seating-chart-ideas",
    path: "/wedding-seating-chart-ideas",
    navLabel: "Wedding Ideas",
    defaultPreset: "wedding-banquet",
    metaTitle: "Wedding Seating Chart Ideas & Interactive Layout Presets",
    metaDescription:
      "Compare classic round tables, long farm banquet layouts, and U-shape courtyard seating plans. Load any wedding layout preset into the free planner and print your entrance poster.",
    keywords: [
      "wedding seating chart ideas",
      "wedding table layout ideas",
      "sweetheart table seating chart",
      "long banquet table wedding seating",
      "printable wedding seating chart",
    ],
    heroEyebrow: "Wedding Layouts · Sweetheart, Rounds, Farm Tables & U-Shape",
    heroTitle: "Wedding Seating Chart Ideas",
    heroSubtitle:
      "Test real reception layouts before locking in rentals. Switch between Classic Rounds, Long Farm Tables, and Courtyard U-Shape presets above, then print an alphabetical entrance poster.",
    howToTitle: "How to choose the right reception table layout",
    steps: [
      {
        name: "Match the table shape to your guest count",
        text: "Round 60-inch tables comfortably fit 8 guests and make conversation easy. Long banquet tables work best in narrow barns, vineyards, and courtyard spaces.",
      },
      {
        name: "Anchor the room with the sweetheart or head table",
        text: "Place the couple facing the dance floor with clear sightlines to both parents' tables, leaving at least 5 feet between table edges for catering trays.",
      },
      {
        name: "Export an alphabetical sign for 60+ guests",
        text: "Once your table assignments are settled, export an alphabetical by-last-name poster so guests spot their table in seconds instead of crowding the entrance.",
      },
    ],
    tipsTitle: "Three wedding seating layouts that work in real venues",
    tips: [
      {
        title: "Classic rounds around a central dance floor",
        body: "Seat immediate families closest to the sweetheart table, college friends near the dance floor, and older relatives slightly farther from the DJ speakers.",
      },
      {
        title: "Sweetheart table plus long farm tables",
        body: "Giving the couple a private table for two avoids splitting the wedding party from their partners and creates a clean focal point for toasts.",
      },
      {
        title: "U-shape seating for 25 to 45 guests",
        body: "For micro-weddings and estate dinners, three connected banquet wings wrap around an open dance floor so every guest feels part of one conversation.",
      },
    ],
    faqs: [
      {
        question: "Should a wedding seating chart be alphabetical or grouped by table?",
        answer:
          "For weddings with more than 60 guests, alphabetical by last name is much faster to scan at the door. Under 60 guests, grouped by table works well and lets guests see who else is at their table.",
      },
      {
        question: "How many people should sit at a 60-inch round wedding table?",
        answer:
          "Eight guests is the comfortable sweet spot for a 60-inch round table. You can squeeze ten for tight spaces, though elbow room drops once glassware and chargers are set.",
      },
      {
        question: "Where should parents sit at a wedding reception?",
        answer:
          "Seat both sets of parents at Tables 1 and 2 with a direct view of the sweetheart table and podium. If parents are divorced, give each parent their own host table with close family.",
      },
    ],
  },
  "how-to-organize-a-wedding-seating-chart": {
    slug: "how-to-organize-a-wedding-seating-chart",
    path: "/how-to-organize-a-wedding-seating-chart",
    navLabel: "How to Organize",
    defaultPreset: "wedding-classic",
    metaTitle: "How to Organize a Wedding Seating Chart Step by Step",
    metaDescription:
      "Follow a stress-free workflow to group wedding guests, handle divorced parents or keep-apart conflicts, track dietary allergies, and export venue catering sheets without spreadsheets.",
    keywords: [
      "how to organize a wedding seating chart",
      "how to make a wedding seating chart",
      "wedding seating chart etiquette",
      "wedding guest grouping tool",
      "wedding dietary seating chart",
    ],
    heroEyebrow: "Step-by-Step Workflow · Grouping, Conflicts & Catering Handoff",
    heroTitle: "How to Organize a Wedding Seating Chart",
    heroSubtitle:
      "Skip sticky notes and fragile spreadsheets. Group guests by social circle, lock keep-apart pairs, tag meal allergies, and hand your caterer a clean table-by-table sheet.",
    howToTitle: "The 3-pass method wedding planners actually use",
    steps: [
      {
        name: "Pass 1: Group guests by how they know you",
        text: "Before placing anyone at a table, label every RSVP with a social circle such as Bride Family, Groom Family, College Friends, or Coworkers.",
      },
      {
        name: "Pass 2: Seat VIPs and keep-apart pairs first",
        text: "Place your wedding party and both families first, and add keep-apart rules for any relatives or exes who need separate corners of the room.",
      },
      {
        name: "Pass 3: Verify allergies and export venue files",
        text: "Check the dietary counter, then download both the Catering Roster PDF/CSV for your venue coordinator and the printable Place Cards for table setup.",
      },
    ],
    tipsTitle: "Common seating headaches and how to solve them",
    tips: [
      {
        title: "Avoid the dreaded singles table",
        body: "Seat solo guests alongside friends they already know or with outgoing couples who share hobbies or work backgrounds.",
      },
      {
        title: "Give every guest at least one familiar face",
        body: "Even at mixed tables, pair guests in twos or fours so nobody spends dinner making cold small talk with seven strangers.",
      },
      {
        title: "Wait until two weeks before the wedding to print",
        body: "Last-minute cancellations always happen. Keep your plan saved as a JSON backup so you can swap a seat and reprint one place-card sheet in two minutes.",
      },
    ],
    faqs: [
      {
        question: "When should you finalize a wedding seating chart?",
        answer:
          "Start drafting 4 to 5 weeks before the wedding as RSVPs arrive, send the preliminary count to your caterer 2 weeks out, and print your entrance poster 4 to 5 days before the event.",
      },
      {
        question: "How do I seat divorced parents without tension?",
        answer:
          "Seat each parent at their own table surrounded by their partner, siblings, and close friends, positioned on opposite sides of the room with equal sightlines to the couple.",
      },
      {
        question: "Do caterers need place cards with dietary icons?",
        answer:
          "Most plated-dinner venues ask for a subtle meal indicator on each place card plus a master table roster. Our place card PDF includes optional compact dietary badges for servers.",
      },
    ],
  },
  "classroom-seating-chart-maker": {
    slug: "classroom-seating-chart-maker",
    path: "/classroom-seating-chart-maker",
    navLabel: "Classroom",
    defaultPreset: "classroom-pods",
    metaTitle: "Free Classroom Seating Chart Maker (No Sign-Up & PDF)",
    metaDescription:
      "Build classroom desk pods or rows in seconds with zero login. Set keep-apart student rules, shuffle seats fairly each quarter, and print a clean chart for substitute teachers.",
    keywords: [
      "classroom seating chart maker",
      "free classroom seating chart generator",
      "random seating chart generator",
      "teacher seating plan maker",
      "classroom desk arrangement tool",
    ],
    heroEyebrow: "For Teachers · Desk Pods, Exam Rows & Conflict-Safe Shuffle",
    heroTitle: "Free Classroom Seating Chart Maker",
    heroSubtitle:
      "Arrange student pods or front-facing rows right in your browser. Tag students who need front-row seating or should sit apart, shuffle cleanly for a new unit, and print a substitute folder copy.",
    howToTitle: "How to set up a classroom chart in under two minutes",
    steps: [
      {
        name: "Paste your class roster",
        text: "Copy student names straight from your gradebook or Google Sheet into Bulk Paste. Add optional reading groups or seating notes like Front Row.",
      },
      {
        name: "Pick pods or rows and set keep-apart pairs",
        text: "Start with 4-student collaborative pods or 6-desk lecture rows, then mark any chatty pairs with Keep Apart so warnings appear if they share a pod.",
      },
      {
        name: "Shuffle cleanly and print for your sub folder",
        text: "Use Shuffle Seats to rotate the room at the start of a new quarter while honoring keep-apart rules, then export a one-page chart PDF.",
      },
    ],
    tipsTitle: "Built for everyday classroom rotations",
    tips: [
      {
        title: "Keep-apart rules survive random shuffles",
        body: "Unlike basic randomizers, our Shuffle Seats tool avoids placing flagged pairs in the same pod or row whenever an open conflict-free seat exists.",
      },
      {
        title: "Save separate JSON files per class period",
        body: "Teach five periods? Save Period 1 through Period 5 as small JSON files on your desktop and reload any class in one click without an account.",
      },
      {
        title: "Keep student rosters on this device",
        body: "Stay signed out for browser-only seating charts without uploads. Check your school’s data policy before enabling cloud sync.",
      },
    ],
    faqs: [
      {
        question: "Are student names uploaded to a server?",
        answer:
          "Signed-out rosters stay entirely in your browser. After Google sign-in, cloud charts including student names auto-save to Cloudflare D1. Sync up to 20 charts across devices and delete them anytime in My Charts.",
      },
      {
        question: "Can I randomly shuffle seats while keeping certain students apart?",
        answer:
          "Yes. Open any student's tag editor to add Keep Apart pairs, then click Shuffle Seats. The generator checks conflict rules while placing students.",
      },
      {
        question: "Can I switch between group pods and testing rows?",
        answer:
          "Yes. You can load the Classroom Rows preset or change any individual table's shape and seat count without retyping your roster.",
      },
    ],
  },
  "banquet-seating-chart-maker": {
    slug: "banquet-seating-chart-maker",
    path: "/banquet-seating-chart-maker",
    navLabel: "Banquet & Gala",
    defaultPreset: "banquet-gala",
    metaTitle: "Banquet & Event Seating Chart Maker (Free Printable PDF)",
    metaDescription:
      "Plan corporate galas, fundraisers, rehearsal dinners, and holiday banquets online with zero sign-up. Track VIP tables, dietary needs, and print entrance posters and catering sheets.",
    keywords: [
      "banquet seating chart maker",
      "event seating chart maker",
      "gala seating chart template",
      "dinner party seating chart generator",
      "free table seating planner",
    ],
    heroEyebrow: "Corporate Galas, Fundraisers, Rehearsal Dinners & Holiday Feasts",
    heroTitle: "Banquet & Event Seating Chart Maker",
    heroSubtitle:
      "Organize VIPs, sponsors, speakers, and dinner guests across ballroom rounds or long banquet tables. Export check-in posters, catering allergy totals, and printable place cards for free.",
    howToTitle: "How to coordinate a banquet or gala floor plan",
    steps: [
      {
        name: "Import your RSVP list with VIP and meal tags",
        text: "Paste guest names, table sponsor groups, and meal selections directly from your registration spreadsheet.",
      },
      {
        name: "Place VIP and sponsor tables near the stage",
        text: "Arrange 8-seat or 10-seat ballroom rounds around the podium and reception bar, renaming each table for sponsors or honorees.",
      },
      {
        name: "Export check-in posters and catering sheets",
        text: "Download an alphabetical check-in poster for the registration desk, a catering CSV with allergy counts, and cut-ready tent place cards.",
      },
    ],
    tipsTitle: "Practical tools for volunteer committees and event teams",
    tips: [
      {
        title: "Rename tables for sponsors or honorees",
        body: "Replace generic numbers with sponsor names or VIP labels so both your entrance poster and place cards match event signage.",
      },
      {
        title: "Share a read-only preview with your committee",
        body: "Generate a share link or export a JSON snapshot so co-organizers can review table placements without creating paid software seats.",
      },
      {
        title: "Handle dietary requests in one master export",
        body: "The catering summary aggregates Vegan, Vegetarian, Gluten-Free, Kosher/Halal, and allergy counts across the entire ballroom automatically.",
      },
    ],
    faqs: [
      {
        question: "How many guests can I plan in the free banquet maker?",
        answer:
          "You can add up to 400 guests and 60 tables in a single floor plan, and multi-page PDF exports paginate posters, rosters, and place cards automatically.",
      },
      {
        question: "Can I export the final table list to Excel?",
        answer:
          "Yes. In Export Studio, click Download Catering CSV to export a spreadsheet-ready file listing Table, Seat, Guest Name, Group, Dietary, and Notes.",
      },
      {
        question: "Can I customize table names for sponsors?",
        answer:
          "Yes. Click any table on the floor plan to edit its name, shape, and seat count at any time.",
      },
    ],
  },
};

export const SIBLING_LANDING_LINKS = Object.values(LANDING_PAGES).map((p) => ({
  path: p.path,
  label: p.navLabel,
  title: p.heroTitle,
  description: p.heroSubtitle,
}));

export function buildWebApplicationLd(page: LandingPageConfig, locale: Locale = "en") {
  return {
    inLanguage: LOCALE_HTML_LANG[locale],
    "@context": "https://schema.org",
    "@type": "WebApplication",
    name: page.heroTitle,
    url: buildCanonicalUrl(page.path, locale),
    image: `${SITE_URL}${getOgImagePath(locale)}`,
    applicationCategory: "UtilitiesApplication",
    operatingSystem: "Any",
    isAccessibleForFree: true,
    description: page.metaDescription,
    featureList: locale === "zh" ? [
      "从 The Knot、Zola、WithJoy、Google Sheets 和 Excel 导入 RSVP CSV",
      "交互式场地平面图、房间尺寸、租赁桌型规格与可旋转宴会桌",
      "家庭同桌、分开就座冲突提示及重要席位锁定",
      "主菜统计、过敏需求、婴儿椅与轮椅需求记录",
      "免费餐饮 CSV 与 Letter/A4 PDF；可选一次性 9 美元打印通行证提供大幅海报、二维平面图和桌号牌",
    ] : [
      "Direct RSVP CSV import from The Knot, Zola, WithJoy, Google Sheets, and Excel",
      "Interactive room floor plan with room dimensions, rental table specs, rotatable banquet tables, and draggable room areas",
      "Household keep-together binding, keep-apart conflict warnings, and seat locking for VIPs or 504/IEP front-row students",
      "Separate entrée counts and allergy, high chair, and wheelchair tracking",
      "Free Catering CSV and US Letter/A4 PDFs plus an optional $9 one-time Print-Ready Pass linked to your Google account for 18x24 and 24x36 posters, 2D Floor Plan PDF, and 5x7 table numbers",
    ],
    offers: {
      "@type": "Offer",
      price: "0",
      priceCurrency: "USD",
    },
    publisher: {
      "@type": "Organization",
      name: "215lab",
      url: STUDIO_URL,
      logo: STUDIO_LOGO_URL,
    },
  };
}

export function buildHowToLd(page: LandingPageConfig, locale: Locale = "en") {
  return {
    inLanguage: LOCALE_HTML_LANG[locale],
    "@context": "https://schema.org",
    "@type": "HowTo",
    name: page.howToTitle,
    description: page.metaDescription,
    step: page.steps.map((s, idx) => ({
      "@type": "HowToStep",
      position: idx + 1,
      name: s.name,
      text: s.text,
    })),
  };
}

export function buildFaqLd(page: LandingPageConfig, locale: Locale = "en") {
  return {
    inLanguage: LOCALE_HTML_LANG[locale],
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: page.faqs.map((faq) => ({
      "@type": "Question",
      name: faq.question,
      acceptedAnswer: {
        "@type": "Answer",
        text: faq.answer,
      },
    })),
  };
}

export function buildBreadcrumbLd(page: LandingPageConfig, locale: Locale = "en") {
  const items = [
    {
      "@type": "ListItem",
      position: 1,
      name: locale === "zh" ? "座位安排工具" : "Seating Chart Maker",
      item: buildCanonicalUrl("/", locale),
    },
  ];
  if (page.path !== "/") {
    items.push({
      "@type": "ListItem",
      position: 2,
      name: page.heroTitle,
      item: buildCanonicalUrl(page.path, locale),
    });
  }
  return {
    inLanguage: LOCALE_HTML_LANG[locale],
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items,
  };
}

export const LANDING_PAGES_ZH: Record<string, LandingPageConfig> = Object.fromEntries(
  Object.entries(LANDING_PAGES).map(([key, page], index) => {
    const titles = ["免费座位安排工具", "婚礼座位表灵感", "婚礼座位安排指南", "教室座位表工具", "宴会座位安排工具"];
    return [key, { ...page, navLabel: titles[index], metaTitle: titles[index] + "｜在线制作与 PDF 导出",
      metaDescription: [
        "免费在线制作座位表，导入宾客名单、调整桌位并导出无水印基础 PDF。适用于婚礼、宴会和教室，无需注册。",
        "探索圆桌、长桌与 U 形婚礼座位布局，加载预设安排亲友座位，并导出可打印的婚宴座位表。",
        "从宾客分组到重要席位安排、冲突检查和餐饮交接，按步骤完成婚礼座位表。",
        "免费制作教室座位表，安排小组桌或考试排座，设置学生分开就座规则，调整并打印，无需注册。",
        "在线安排宴会、年会与晚宴座位，管理贵宾桌和饮食需求，导出签到海报、席位卡及餐饮名单。"
      ][index],
      keywords: [["免费座位表", "活动排座", "婚宴座位安排"], ["婚礼布局灵感", "圆桌婚礼", "长桌婚宴"], ["婚宴排座步骤", "亲友分组", "婚礼席位检查"], ["课堂排座", "学生座位表", "教室洗牌"], ["宴会圆桌", "晚宴排座", "贵宾桌安排"]][index], heroTitle: titles[index],
      heroEyebrow: "无需注册 · 导入 CSV · 免费基础导出",
      heroSubtitle: [
        "导入宾客名单，安排亲友同桌，检查座位冲突，并导出海报、餐饮名单和席位卡。",
        "比较圆桌、长桌与 U 形婚宴布局，根据场地和人数选择方案，再导出入口座位海报。",
        "按亲友关系整理名单，先安排双方家人和重要宾客，再核对餐食与过敏需求，交接给现场团队。",
        "粘贴学生名单，选择小组桌或面向讲台的排座，设置分开就座规则，调整后打印座位表。",
        "安排贵宾、赞助商与演讲嘉宾，按舞台和动线布置宴会桌位，导出签到海报与餐饮名单。"
      ][index],
      howToTitle: "三步完成座位安排",
      steps: [
        ["导入活动名单", "按家庭或小组整理宾客，导入 CSV 或粘贴姓名。", "安排桌位", "按场地人数选择桌型，拖动桌位并检查冲突。", "核对交接", "核对饮食需求，导出海报和餐饮名单。"],
        ["比较婚礼布局", "根据场地尺寸比较圆桌、长桌与 U 形布局。", "安排亲友", "按亲友关系分桌，预留新人桌与通行动线。", "预览效果", "调整桌名与布局，导出入口座位海报。"],
        ["确认出席名单", "按双方家人、亲友和家庭整理婚宴宾客。", "先安排重要席位", "锁定新人及双方家人座位，再安排其他宾客并检查冲突。", "完成餐饮交接", "核对主菜、过敏与儿童需求，导出餐饮名单。"],
        ["导入学生名单", "粘贴学生姓名，按班级或学习小组整理。", "设置课堂规则", "按讲台方向布置桌位，为需要前排的学生锁定座位并设置分开规则。", "洗牌与打印", "保留锁定座位，对其余学生洗牌，检查结果后打印。"],
        ["整理晚宴宾客", "按贵宾、演讲嘉宾与参会团队分组。", "布置宴会圆桌", "围绕舞台安排圆桌，检查桌位容量与服务通道。", "交接现场团队", "核对桌号与餐食，导出签到海报、席位卡和餐饮名单。"],
      ][index].reduce<{ name: string; text: string }[]>((rows, value, i, values) => i % 2 ? rows : [...rows, { name: value, text: values[i + 1] }], []),
      tipsTitle: "排座实用提示",
      tips: [
        [{ title: "照顾同伴", body: "让宾客与熟悉的人同桌，并预留通道。" }],
        [{ title: "先量场地", body: "比较桌型前核对舞台、入口与通道尺寸。" }],
        [{ title: "先锁定重要席位", body: "先确认双方家人，再按家庭安排其他宾客。" }],
        [{ title: "照顾学习需求", body: "为需要靠近讲台的学生锁定前排，洗牌后再次检查分开规则。" }],
        [{ title: "留出服务空间", body: "圆桌之间预留餐饮服务和轮椅通道。" }],
      ][index],
      faqs: [
        [{ question: "适合哪些活动？", answer: "可用于婚宴和活动排座，支持名单导入、桌位调整及基础 PDF 导出。" }],
        [{ question: "如何比较婚礼桌型？", answer: "加载预设后调整圆桌与长桌，依据场地尺寸比较动线和容量。" }],
        [{ question: "婚宴排座从哪里开始？", answer: "先确认出席名单与家庭分组，再安排双方家人和重要宾客，最后检查餐食及冲突。" }],
        [{ question: "洗牌会移动锁定学生吗？", answer: "锁定座位保持原位，其余学生重新分配，并尽量遵守分开就座规则。" }],
        [{ question: "如何交接晚宴圆桌安排？", answer: "确认桌号与贵宾席位后导出签到海报和餐饮名单，供入口及服务团队使用。" }],
      ][index]
    }];
  })
);
export function getLandingPages(locale: Locale = "en") { return locale === "zh" ? LANDING_PAGES_ZH : LANDING_PAGES; }
export function getSiblingLandingLinks(locale: Locale = "en") {
  return Object.values(getLandingPages(locale)).map(p => ({ path: buildLocalePath(locale, p.path), label: p.navLabel, title: p.heroTitle, description: p.heroSubtitle }));
}
