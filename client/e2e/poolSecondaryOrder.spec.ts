/// <reference lib="dom" />
import { expect, test, type Locator, type Page } from "@playwright/test";

const SET_CODE = "TST";
const SET_NAME = "Pool Order Set";
const CARDS = [
  { name: "Aster Golem", color: "U", shard: "Blue", cmc: 5, type: "Creature" },
  { name: "Zephyr Spark", color: "U", shard: "Blue", cmc: 1, type: "Instant" },
  { name: "Crimson Guard", color: "R", shard: "Red", cmc: 3, type: "Creature" },
] as const;
const [high, low, red] = CARDS;
const BASICS = ["Plains", "Island", "Swamp", "Mountain", "Forest"];

// Each booster contains one of every card. Serve the fixture catalogs locally;
// the production client still starts the event and projects the pool in WASM.
async function serveDraftData(page: Page): Promise<void> {
  const sheets = Object.fromEntries(CARDS.map((card, index) => [String(index), {
    cards: [{
      name: card.name, set_code: SET_CODE, collector_number: String(index + 1),
      rarity: "common", weight: 1, colors: [card.color], cmc: card.cmc, type_line: card.type,
      limited_removal: card === low,
    }],
    total_weight: 1,
    foil: false,
    balance_colors: false,
  }]));
  await page.route("**/draft-pools.json", (route) => route.fulfill({ json: {
    tst: {
      code: SET_CODE, name: SET_NAME, release_date: null, prints: [], basic_lands: [], sheets,
      pack_variants: [{
        weight: 1, contents: Object.keys(sheets).map((sheet) => ({
          slot: sheet, count: 1, choices: [{ sheet, weight: 1 }],
        })),
      }],
      pack_variants_total_weight: 1,
    },
  } }));
  await page.route("**/card-data.json", (route) => route.fulfill({ json: Object.fromEntries(
    [...CARDS.map((card) => card.name), ...BASICS].map((name) => {
      const card = CARDS.find((entry) => entry.name === name);
      const creature = card?.type === "Creature";
      return [name.toLowerCase(), {
        name,
        mana_cost: card ? { type: "Cost", shards: [card.shard], generic: card.cmc - 1 } : { type: "NoCost" },
        card_type: { supertypes: card ? [] : ["Basic"], core_types: [card?.type ?? "Land"], subtypes: [] },
        power: creature ? "1" : null, toughness: creature ? "1" : null,
        loyalty: null, defense: null, oracle_text: null,
        abilities: [], triggers: [], static_abilities: [], replacements: [], keywords: [],
        bracket_signals: { game_changer: false, mass_land_denial: false, extra_turn: false, efficient_tutor: false },
      }];
    }),
  ) }));
  for (const file of ["scryfall-data", "scryfall-sets", "scryfall-printings", "scryfall-printings-singletons"]) {
    await page.route(`**/${file}.json`, (route) => route.fulfill({ json: {} }));
  }
}

async function startSealed(page: Page): Promise<void> {
  await page.getByRole("button", { name: /^Sealed/ }).click();
  await page.getByRole("button", { name: `Add a pack of ${SET_NAME}` }).click();
  await page.getByRole("button", { name: `Fill the remaining 5 packs with ${SET_NAME}` }).click();
  await page.getByRole("button", { name: "Start Sealed", exact: true }).click();
  await page.getByRole("button", { name: "Open all packs", exact: true }).click();
  await page.getByRole("button", { name: "View your pool", exact: true }).click();
  await page.getByRole("button", { name: "Build deck", exact: true }).click();
}

async function startQuickDraft(page: Page): Promise<void> {
  await page.getByRole("button", { name: /^Quick Draft/ }).click();
  await page.getByRole("button", { name: `Add a pack of ${SET_NAME}` }).click();
  await page.getByRole("button", { name: "Start Draft", exact: true }).click();
  await page.getByRole("button", { name: "Start Drafting", exact: true }).click();

  const activation = page.locator("[data-pack-card-activation]");
  for (const [round, card] of CARDS.entries()) {
    for (let pick = 1; pick <= CARDS.length; pick++) {
      await expect(page.locator("[data-pack-toolbar]").getByText(
        `Pack ${round + 1} Pick ${pick}`, { exact: true },
      )).toBeVisible();
      // Pick one different card first each round, from the unopened booster.
      // Later picks may depend on what the bots took from the other boosters.
      const chosen = pick === 1
        ? activation.and(page.getByRole("button", { name: card.name, exact: true }))
        : activation.first();
      await chosen.click();
      await page.getByRole("button", { name: "Confirm Pick", exact: true }).click();
    }
  }
}

function inspect(deck: Locator, name: string): Locator {
  return deck.getByRole("button", { name: `Inspect ${name}`, exact: true });
}

function column(deck: Locator, index: number): Locator {
  return deck.locator(`[data-board-column="${index}"]`);
}

function cardLabels(stack: Locator): Promise<(string | null)[]> {
  return stack.locator("[data-instance-id] > button").evaluateAll(
    (cards) => cards.map((card) => card.getAttribute("aria-label")),
  );
}

function placement(deck: Locator) {
  return deck.locator("[data-board-row]").evaluateAll((rows) => rows.map((row) => ({
    column: row.closest("[data-board-column]")?.getAttribute("data-board-column"),
    row: row.getAttribute("data-board-row"),
    ids: Array.from(row.querySelectorAll("[data-instance-id]"), (card) => card.getAttribute("data-instance-id")),
  })));
}

async function chooseOrder(page: Page, deck: Locator, label: string, choice: string): Promise<void> {
  const select = deck.getByRole("button", { name: label, exact: true });
  await select.click();
  await page.getByRole("option", { name: choice, exact: true }).click();
  // Preferences update when the asynchronous engine ordering has committed.
  await expect(select).toHaveText(choice);
}

async function verifyBoard(page: Page, total: number) {
  const deck = page.locator('[data-zone="deck"]');
  await expect(deck.locator("[data-board-row] [data-instance-id]")).toHaveCount(total);
  for (const card of CARDS) await expect(inspect(deck, card.name).first()).toBeVisible();
  const highCount = await inspect(deck, high.name).count();
  const lowCount = await inspect(deck, low.name).count();
  const redCount = await inspect(deck, red.name).count();
  const stacks = {
    high: Array<string>(highCount).fill(`Inspect ${high.name}`),
    low: Array<string>(lowCount).fill(`Inspect ${low.name}`),
    red: Array<string>(redCount).fill(`Inspect ${red.name}`),
  };

  await chooseOrder(page, deck, "Group by", "Type");
  await expect.poll(() => cardLabels(column(deck, 0))).toEqual([...stacks.red, ...stacks.high]);
  await chooseOrder(page, deck, "Then order by", "Name");
  await chooseOrder(page, deck, "Group by", "Color");
  await expect.poll(() => cardLabels(column(deck, 0))).toEqual([...stacks.high, ...stacks.low]);
  await chooseOrder(page, deck, "Then order by", "Mana value");
  await expect.poll(() => cardLabels(column(deck, 0))).toEqual([...stacks.low, ...stacks.high]);

  await deck.getByRole("button", { name: "Swap grouping and order", exact: true }).click();
  const group = deck.getByRole("button", { name: "Group by", exact: true });
  const order = deck.getByRole("button", { name: "Then order by", exact: true });
  await expect(group).toHaveText("Mana value");
  await expect(order).toHaveText("Color");
  await expect.poll(() => cardLabels(column(deck, 5))).toEqual(stacks.high);

  // Put a card in a different column from its calculated home. A re-layout
  // triggered by clearing filters would send it back to the mana value 1 column.
  await inspect(column(deck, 1), low.name).first().press("Control+ArrowRight");
  await expect(inspect(column(deck, 2), low.name)).toHaveCount(1);
  const before = await placement(deck);
  await deck.getByRole("button", { name: "Filters", exact: true }).click();
  const filters = page.getByRole("group", { name: "Filters", exact: true });
  const count = (shown: number) => filters.getByText(`Showing ${shown} of ${total}`, { exact: true });
  const blue = filters.getByRole("button", { name: "Blue", exact: true });
  const creatures = filters.getByRole("button", { name: "Creature", exact: true });
  const minimum = filters.getByRole("combobox", { name: "Minimum mana value" });

  await creatures.click();
  await expect(count(highCount + redCount)).toBeVisible();
  await expect(inspect(deck, low.name)).toHaveCount(0);
  await creatures.click();
  await expect(count(total)).toBeVisible();
  await blue.click();
  await expect(count(highCount + lowCount)).toBeVisible();
  await expect(inspect(deck, red.name)).toHaveCount(0);
  await minimum.selectOption("5");
  await expect(count(highCount)).toBeVisible();
  await expect(inspect(deck, low.name)).toHaveCount(0);
  await creatures.click();
  await expect(creatures).toHaveAttribute("aria-pressed", "true");
  await expect(inspect(deck, high.name)).toHaveCount(highCount);

  await minimum.selectOption("0");
  await creatures.click();
  await blue.click();
  await expect(count(total)).toBeVisible();
  await expect.poll(() => placement(deck)).toEqual(before);

  await filters.getByRole("button", { name: "Reset", exact: true }).click();
  await expect(group).toHaveText("Color");
  await expect(order).toHaveText("Mana value");
  await expect.poll(() => cardLabels(column(deck, 0))).toEqual([...stacks.low, ...stacks.high]);
  return { highCount, lowCount };
}

test("Sealed deckbuilding orders and filters physical pool cards in WASM", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await serveDraftData(page);
  await page.goto("/draft");
  await startSealed(page);
  const { highCount, lowCount } = await verifyBoard(page, 6 * CARDS.length);

  await page.setViewportSize({ width: 800, height: 900 });
  const pool = page.getByRole("region", { name: "Card pool", exact: true });
  await pool.getByRole("button", { name: "Group by", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Group by", exact: true });
  await dialog.getByRole("group", { name: "Then order by" }).getByRole("button", { name: "Name", exact: true }).click();
  const blueCards = pool.locator("[data-instance-id] > button:first-child")
    .filter({ hasText: /^(Aster Golem|Zephyr Spark)$/ });
  await expect(blueCards).toHaveText([
    ...Array<string>(highCount).fill(high.name), ...Array<string>(lowCount).fill(low.name),
  ]);
});

test("Sealed re-sort separates removal and restores ordinary grouping when toggled off", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await serveDraftData(page);
  await page.goto("/draft");
  await startSealed(page);
  const deck = page.locator('[data-zone="deck"]');
  const toggle = deck.getByRole("checkbox", { name: "Removal pile" });
  const lastColumn = deck.locator("[data-board-column]").last();
  await expect(inspect(deck, low.name)).toHaveCount(6);
  await toggle.click();
  await expect(toggle).toBeChecked();
  await expect(lastColumn.getByText("Removal", { exact: true })).toBeVisible();
  await expect(inspect(lastColumn, low.name)).toHaveCount(6);
  await expect(lastColumn.locator("[data-instance-id]")).toHaveCount(6);
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await expect(lastColumn.getByText("Removal", { exact: true })).toHaveCount(0);
  await expect(inspect(column(deck, 0), low.name)).toHaveCount(6);
});

test("Quick Draft deckbuilding orders and filters physical pool cards in WASM", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await serveDraftData(page);
  await page.goto("/draft");
  await startQuickDraft(page);
  await verifyBoard(page, 3 * CARDS.length);
});
