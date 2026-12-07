import { expect, test, type Page } from "@playwright/test";

const SET_CODE = "TST";
const SET_NAME = "Reveal Proof";
const GENERATION_ORDER = [
  { name: "Amber Relic", rarity: "rare", label: "Rare" },
  { name: "Dawn Scout", rarity: "common", label: "Common" },
  { name: "Sunweaver", rarity: "mythic", label: "Mythic" },
  { name: "River Guide", rarity: "uncommon", label: "Uncommon" },
  { name: "Night Watch", rarity: "common", label: "Common" },
] as const;
const REVEAL_ORDER = [1, 4, 3, 0, 2].map((index) => GENERATION_ORDER[index]);
const COUNT = GENERATION_ORDER.length;
const BASICS = ["Plains", "Island", "Swamp", "Mountain", "Forest"];

function draftPools() {
  return {
    tst: {
      code: SET_CODE,
      name: SET_NAME,
      release_date: null,
      pack_variants: [{
        contents: GENERATION_ORDER.map(({ name }) => ({ slot: name, count: 1, choices: [{ sheet: name, weight: 1 }] })),
        weight: 1,
      }],
      pack_variants_total_weight: 1,
      sheets: Object.fromEntries(GENERATION_ORDER.map(({ name, rarity }, index) => [name, {
        cards: [{ name, set_code: SET_CODE, collector_number: String(index + 1), rarity, weight: 1 }],
        total_weight: 1,
        foil: false,
        balance_colors: false,
      }])),
      prints: [],
      basic_lands: [],
    },
  };
}

function cardDatabase() {
  return Object.fromEntries([...GENERATION_ORDER.map(({ name }) => name), ...BASICS].map((name) => {
    const basic = BASICS.includes(name);
    return [name.toLowerCase(), {
      name,
      mana_cost: { type: "NoCost" },
      card_type: { supertypes: basic ? ["Basic"] : [], core_types: [basic ? "Land" : "Creature"], subtypes: [] },
      power: basic ? null : "1",
      toughness: basic ? null : "1",
      loyalty: null,
      defense: null,
      oracle_text: null,
      abilities: [],
      triggers: [],
      static_abilities: [],
      replacements: [],
      keywords: [],
      bracket_signals: { game_changer: false, mass_land_denial: false, efficient_tutor: false, extra_turn: false },
    }];
  }));
}

async function startSealed(page: Page) {
  await page.route("**/draft-pools.json", (route) => route.fulfill({ json: draftPools() }));
  await page.route("**/scryfall-sets.json", (route) => route.fulfill({ json: {} }));
  await page.route("**/card-data.json", (route) => route.fulfill({ json: cardDatabase() }));
  await page.route("https://**.scryfall.io/**", (route) => route.abort());
  await page.route("https://api.scryfall.com/**", (route) => route.abort());
  await page.goto("/draft");
  await page.getByRole("button", { name: /^Sealed/ }).click();
  const add = page.getByRole("button", { name: `Add a pack of ${SET_NAME}` });
  for (let pack = 0; pack < 6; pack++) await add.click();
  await page.getByRole("button", { name: "Start Sealed", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Open your sealed pool" })).toBeVisible();
}

async function buildDeck(page: Page) {
  await page.getByRole("button", { name: "View your pool" }).click();
  await expect(page.getByRole("heading", { name: "Your sealed pool" })).toBeVisible();
  await page.getByRole("button", { name: "Build deck", exact: true }).click();
  await expect(page.getByRole("button", { name: "Submit Deck", exact: true })).toBeVisible();
}

function open(page: Page) {
  return page.getByRole("button", { name: "Open pack", exact: true }).click();
}

function spotlight(page: Page) {
  return page.locator("[data-sealed-spotlight]");
}

function gridFaces(page: Page) {
  return page.locator("[data-sealed-grid-face]");
}

async function bounds(page: Page) {
  return page.locator("[data-sealed-stage], [data-sealed-controls]").evaluateAll((elements) =>
    elements.map((element) => {
      let x = 0;
      let y = 0;
      for (let node = element as HTMLElement | null; node; node = node.offsetParent as HTMLElement | null) {
        x += node.offsetLeft;
        y += node.offsetTop;
      }
      const { width, height } = element.getBoundingClientRect();
      return [x, y, width, height];
    }),
  );
}

async function faceGeometry(page: Page) {
  return page.locator("[data-sealed-slot]").evaluateAll((slots) =>
    slots.map((slot) => {
      const face = slot.querySelector<HTMLElement>("[data-sealed-grid-face]");
      if (!face) return false;
      const a = slot.getBoundingClientRect();
      const b = face.getBoundingClientRect();
      return [a.x, a.y, a.width, a.height].every((value, index) =>
        Math.abs(value - [b.x, b.y, b.width, b.height][index]) < 1,
      ) && getComputedStyle(face).transform === "none";
    }),
  );
}

for (const width of [375, 1280]) {
  test(`hands off the revealed faces and fans the rest without shifting the layout at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await startSealed(page);
    await page.evaluate(async () => { await document.fonts.ready; });
    const closed = await bounds(page);
    await open(page);
    await expect(page.locator("[data-sealed-tear]")).toBeAttached();
    expect(await bounds(page)).toEqual(closed);
    await expect(spotlight(page)).toBeVisible();
    await expect(spotlight(page)).toHaveAccessibleName(REVEAL_ORDER[0].name);
    expect(await bounds(page)).toEqual(closed);

    for (const unseen of REVEAL_ORDER.slice(1)) {
      await expect(page.getByText(unseen.name, { exact: true })).toHaveCount(0);
      await expect(page.getByAltText(unseen.name, { exact: true })).toHaveCount(0);
    }
    await page.getByRole("button", { name: "Next card" }).click();
    await expect(spotlight(page)).toHaveAccessibleName(REVEAL_ORDER[1].name);
    await page.getByRole("button", { name: "Show all" }).click();
    expect(await bounds(page)).toEqual(closed);
    await expect(gridFaces(page)).toHaveCount(2);
    await expect(page.locator("[data-sealed-fan]")).toHaveCount(COUNT - 2);
    await expect(gridFaces(page)).toHaveCount(COUNT);
    await expect(spotlight(page)).toHaveCount(0);

    await page.getByRole("button", { name: "Next pack" }).click();
    await page.getByRole("button", { name: "Open all packs" }).click();
    await buildDeck(page);
  });
}

test("reveals the whole booster in engine order with rare and mythic glow", async ({ page }) => {
  await startSealed(page);
  await open(page);
  for (const [index, card] of REVEAL_ORDER.entries()) {
    await expect(spotlight(page)).toHaveAccessibleName(card.name);
    await expect(page.getByRole("status")).toHaveText(`Card ${index + 1} of ${COUNT} · ${card.label}`);
    await expect(page.locator("[data-sealed-glow]")).toHaveCount(card.rarity === "rare" || card.rarity === "mythic" ? 1 : 0);
    await page.getByRole("button", { name: index === COUNT - 1 ? "See the pack" : "Next card" }).click();
  }
  await expect(gridFaces(page)).toHaveCount(COUNT);
  await page.getByRole("button", { name: "Next pack" }).click();
  await page.getByRole("button", { name: "Open all packs" }).click();
  await buildDeck(page);
});

test("Show all and Skip interrupt the tear, and Skip interrupts a running fan", async ({ page }) => {
  await startSealed(page);
  await open(page);
  await expect(page.locator("[data-sealed-tear]")).toBeAttached();
  await page.getByRole("button", { name: "Show all" }).click();
  await expect(page.locator("[data-sealed-fan]")).toHaveCount(COUNT);
  await expect(page.locator("[data-sealed-tear]")).toHaveCount(0);
  await page.getByRole("button", { name: "Skip animation" }).click();
  await expect(gridFaces(page)).toHaveCount(COUNT);
  expect(await faceGeometry(page)).toEqual(Array(COUNT).fill(true));

  await page.getByRole("button", { name: "Next pack" }).click();
  await open(page);
  await expect(page.locator("[data-sealed-tear]")).toBeAttached();
  await page.getByRole("button", { name: "Skip animation" }).click();
  await expect(page.locator("[data-sealed-tear]")).toHaveCount(0);
  expect(await faceGeometry(page)).toEqual(Array(COUNT).fill(true));

  await page.getByRole("button", { name: "Next pack" }).click();
  await open(page);
  await expect(spotlight(page)).toHaveAccessibleName(REVEAL_ORDER[0].name);
  await page.getByRole("button", { name: "Skip animation" }).click();
  expect(await faceGeometry(page)).toEqual(Array(COUNT).fill(true));

  await page.getByRole("button", { name: "Next pack" }).click();
  await open(page);
  await expect(spotlight(page)).toHaveAccessibleName(REVEAL_ORDER[0].name);
  await expect(spotlight(page)).toHaveCSS("transform", "none");
  await page.getByRole("button", { name: "Skip animation" }).click();
  expect(await faceGeometry(page)).toEqual(Array(COUNT).fill(true));

  await page.getByRole("button", { name: "Next pack" }).click();
  await page.getByRole("button", { name: "Open all packs" }).click();
  await buildDeck(page);
});

test("reduced motion opens the full grid directly and reaches deckbuilding", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await startSealed(page);
  await open(page);
  await expect(gridFaces(page)).toHaveCount(COUNT);
  await expect(page.locator("[data-sealed-tear], [data-sealed-spotlight], [data-sealed-fan]")).toHaveCount(0);
  expect(await faceGeometry(page)).toEqual(Array(COUNT).fill(true));
  for (let pack = 1; pack < 6; pack++) {
    await page.getByRole("button", { name: "Next pack" }).click();
    await open(page);
    await expect(gridFaces(page)).toHaveCount(COUNT);
  }
  await buildDeck(page);
});
