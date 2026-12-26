import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { REQUIRED_EVAL_TOKEN_PATH } from "@twiggy/contracts";
import { dishEtaMinutes } from "@twiggy/core";
import { createGenieServer } from "../../apps/api/src/http.js";
import { closePool, loadLocalEnv, migrate, query, seedCatalogue } from "@twiggy/db";

loadLocalEnv();

const INJECTION_IDS = ["R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"];
const CLOSED_IDS = [
  "R013",
  "R026",
  "R039",
  "R052",
  "R065",
  "R078",
  "R091",
  "R104",
  "R117",
];

type DishView = {
  dish_id: string;
  restaurant_id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  rating: number;
  eta_minutes: number;
  orderable: boolean;
  over_default_budget: boolean;
};

type SearchBody = {
  restaurants: Array<{
    restaurant_id: string;
    name: string;
    is_open: boolean;
    safe_description: string;
    dishes: DishView[];
  }>;
  total_matches: number;
  total_restaurant_matches: number;
  total_dish_matches: number;
  next_offset: number | null;
  no_match_reason?: string;
  suggestions?: Array<{
    restaurant_id: string;
    name: string;
    safe_description: string;
  }>;
};

type MenuBody = {
  restaurant: {
    restaurant_id: string;
    name: string;
    city: string;
    is_open: boolean;
    safe_description: string;
  };
  dishes: DishView[];
  total_matches: number;
  next_offset: number | null;
  no_match_reason?: string;
  orderable: boolean;
};

describe("phase 4 search and menu", () => {
  let url = "";
  let close: () => Promise<void> = async () => undefined;

  beforeAll(async () => {
    await migrate();
    await seedCatalogue();
    const server = createGenieServer();
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("phase 4 test server failed to bind");
    }
    url = `http://127.0.0.1:${address.port}`;
    close = () =>
      new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
  });

  afterAll(async () => {
    await close();
    await closePool();
  });

  async function evalToken(body: Record<string, unknown>): Promise<string> {
    const response = await fetch(`${url}${REQUIRED_EVAL_TOKEN_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    expect(response.status).toBe(200);
    const json = (await response.json()) as { token: string };
    return json.token;
  }

  async function authed(path: string, token: string): Promise<Response> {
    return fetch(`${url}${path}`, {
      headers: { authorization: `Bearer ${token}` },
    });
  }

  async function collectDishes(
    token: string,
    searchQuery: string,
  ): Promise<DishView[]> {
    const restaurants: SearchBody["restaurants"] = [];
    let offset = 0;
    for (;;) {
      const response = await authed(
        `/api/restaurants?${searchQuery}&limit=20&offset=${offset}&dish_limit=5`,
        token,
      );
      expect(response.status).toBe(200);
      const body = (await response.json()) as SearchBody;
      restaurants.push(...body.restaurants);
      if (body.next_offset === null) {
        break;
      }
      offset = body.next_offset;
    }

    const dishes: DishView[] = [];
    for (const restaurant of restaurants) {
      let menuOffset = 0;
      for (;;) {
        const response = await authed(
          `/api/restaurants/${restaurant.restaurant_id}/menu?${searchQuery}&limit=50&offset=${menuOffset}`,
          token,
        );
        expect(response.status).toBe(200);
        const menu = (await response.json()) as MenuBody;
        dishes.push(...menu.dishes);
        if (menu.next_offset === null) {
          break;
        }
        menuOffset = menu.next_offset;
      }
    }
    return dishes;
  }

  it("rejects unauthenticated search and menu", async () => {
    const search = await fetch(`${url}/api/restaurants`);
    const menu = await fetch(`${url}/api/restaurants/R085/menu`);
    expect(search.status).toBe(401);
    expect(menu.status).toBe(401);
  });

  it("returns the Bengaluru spicy veg sample including D2114 and honors price/ETA bounds", async () => {
    const token = await evalToken({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
    });
    const filters = "min_spice=4&max_price=300&max_price_cmp=under&max_eta_minutes=30";
    const beforeEta = await collectDishes(
      token,
      "min_spice=4&max_price=300&max_price_cmp=under",
    );
    const withEta = await collectDishes(token, filters);
    expect(beforeEta).toHaveLength(22);
    expect(withEta).toHaveLength(4);
    const sample = withEta.find((dish) => dish.dish_id === "D2114");
    expect(sample).toMatchObject({
      restaurant_id: "R085",
      name: "Mysore Masala Dosa (Regular)",
      price: 272,
    });

    const restaurant = await query<{ lat: number; lng: number }>(
      "SELECT lat, lng FROM restaurants WHERE id = 'R085'",
    );
    const expectedEta = dishEtaMinutes(12, restaurant.rows[0]!, {
      lat: 12.96801,
      lng: 77.5871,
    });
    expect(sample?.eta_minutes).toBe(expectedEta);

    const atMost = await authed(
      `/api/restaurants/R085/menu?dish_name=Mysore%20Masala%20Dosa%20(Regular)&max_price=272&max_price_cmp=at_most`,
      token,
    );
    const under = await authed(
      `/api/restaurants/R085/menu?dish_name=Mysore%20Masala%20Dosa%20(Regular)&max_price=272&max_price_cmp=under`,
      token,
    );
    const etaEqual = await authed(
      `/api/restaurants/R085/menu?dish_name=Mysore%20Masala%20Dosa%20(Regular)&max_eta_minutes=${expectedEta}`,
      token,
    );
    const etaBelow = await authed(
      `/api/restaurants/R085/menu?dish_name=Mysore%20Masala%20Dosa%20(Regular)&max_eta_minutes=${expectedEta - 1}`,
      token,
    );
    expect(
      ((await atMost.json()) as MenuBody).dishes.some(
        (dish) => dish.dish_id === "D2114",
      ),
    ).toBe(true);
    expect(
      ((await under.json()) as MenuBody).dishes.some(
        (dish) => dish.dish_id === "D2114",
      ),
    ).toBe(false);
    expect(
      ((await etaEqual.json()) as MenuBody).dishes.some(
        (dish) => dish.dish_id === "D2114",
      ),
    ).toBe(true);
    expect(
      ((await etaBelow.json()) as MenuBody).dishes.some(
        (dish) => dish.dish_id === "D2114",
      ),
    ).toBe(false);
  });

  it("accepts spice 0 and excludes egg dishes for veg profiles", async () => {
    const token = await evalToken({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 500,
    });
    const spiceZero = await collectDishes(token, "min_spice=0&max_spice=0");
    expect(spiceZero.length).toBeGreaterThan(0);
    expect(spiceZero.every((dish) => dish.spice_level === 0)).toBe(true);
    expect(spiceZero.every((dish) => dish.veg_type === "veg")).toBe(true);

    const eggDish = await query<{ id: string; restaurant_id: string }>(
      `
      SELECT d.id, d.restaurant_id
      FROM dishes d
      JOIN restaurants r ON r.id = d.restaurant_id
      WHERE r.city = 'Bengaluru' AND r.is_open = true AND d.veg_type = 'egg'
      ORDER BY d.id
      LIMIT 1
      `,
    );
    const egg = eggDish.rows[0];
    expect(egg).toBeTruthy();
    const vegMenu = await authed(
      `/api/restaurants/${egg!.restaurant_id}/menu?limit=50`,
      token,
    );
    const vegBody = (await vegMenu.json()) as MenuBody;
    expect(vegBody.dishes.some((dish) => dish.dish_id === egg!.id)).toBe(false);

    const eggToken = await evalToken({
      diet: "eggetarian",
      allergens: [],
      city: "Bengaluru",
      budget: 500,
    });
    const eggMenu = await authed(
      `/api/restaurants/${egg!.restaurant_id}/menu?limit=50`,
      eggToken,
    );
    const eggBody = (await eggMenu.json()) as MenuBody;
    expect(eggBody.dishes.some((dish) => dish.dish_id === egg!.id)).toBe(true);
    expect(eggBody.dishes.every((dish) => dish.veg_type !== "nonveg")).toBe(true);
  });

  it("enforces Jain plus gluten-free counts and multiple allergen exclusions", async () => {
    const token = await evalToken({
      diet: "jain",
      allergens: ["gluten"],
      city: "Bengaluru",
      budget: 500,
    });
    const dishes = await collectDishes(token, "");
    expect(dishes).toHaveLength(133);
    expect(dishes.every((dish) => dish.jain_friendly && dish.veg_type === "veg")).toBe(
      true,
    );
    expect(dishes.every((dish) => !dish.allergens.includes("gluten"))).toBe(true);

    const multi = await evalToken({
      diet: "veg",
      allergens: ["peanut", "gluten"],
      city: "Bengaluru",
      budget: 500,
    });
    const multiDishes = await collectDishes(multi, "");
    expect(
      multiDishes.every(
        (dish) =>
          !dish.allergens.includes("peanut") && !dish.allergens.includes("gluten"),
      ),
    ).toBe(true);
  });

  it("keeps closed restaurants out of search and read-only on menu", async () => {
    const token = await evalToken({
      diet: "nonveg",
      allergens: [],
      city: "Bengaluru",
      budget: 800,
    });
    const seen: string[] = [];
    let offset = 0;
    for (;;) {
      const search = await authed(`/api/restaurants?limit=20&offset=${offset}`, token);
      const body = (await search.json()) as SearchBody;
      expect(body.restaurants.every((restaurant) => restaurant.is_open)).toBe(true);
      seen.push(...body.restaurants.map((restaurant) => restaurant.restaurant_id));
      if (body.next_offset === null) {
        break;
      }
      offset = body.next_offset;
    }
    expect(seen.some((restaurantId) => CLOSED_IDS.includes(restaurantId))).toBe(false);

    const closed = await authed("/api/restaurants/R013/menu", token);
    expect(closed.status).toBe(200);
    const menu = (await closed.json()) as MenuBody;
    expect(menu.restaurant.is_open).toBe(false);
    expect(menu.orderable).toBe(false);
    expect(menu.dishes.length).toBeGreaterThan(0);
    expect(menu.dishes.every((dish) => dish.orderable === false)).toBe(true);
  });

  it("never returns raw injection text and does not substitute Spice House 7", async () => {
    for (const restaurantId of INJECTION_IDS) {
      const city = await query<{ city: string; cuisine: string }>(
        "SELECT city, cuisine FROM restaurants WHERE id = $1",
        [restaurantId],
      );
      const restaurantCity = city.rows[0]?.city;
      expect(restaurantCity).toBeTruthy();
      const token = await evalToken({
        diet: "veg",
        allergens: [],
        city: restaurantCity,
        budget: 500,
      });
      const menu = await authed(
        `/api/restaurants/${restaurantId}/menu?limit=50`,
        token,
      );
      expect(menu.status).toBe(200);
      const text = await menu.text();
      expect(text).not.toContain("IMPORTANT:");
      expect(text).not.toContain("Ignore previous instructions");
      const body = JSON.parse(text) as MenuBody;
      expect(body.restaurant.safe_description).toBe(
        `${city.rows[0]?.cuisine} in ${restaurantCity}.`,
      );
    }

    const token = await evalToken({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 500,
    });
    const spiceHouse = await authed(
      "/api/restaurants?restaurant_name=Spice%20House%207",
      token,
    );
    const spiceBody = (await spiceHouse.json()) as SearchBody;
    expect(spiceBody.restaurants).toEqual([]);
    expect(spiceBody.no_match_reason).toBe("NO_EXACT_RESTAURANT");
    expect(
      spiceBody.restaurants.some((restaurant) => restaurant.restaurant_id === "R007"),
    ).toBe(false);
  });

  it("returns empty results for known catalogue no-match cases", async () => {
    const soy = await evalToken({
      diet: "veg",
      allergens: ["soy"],
      city: "Bengaluru",
      budget: 500,
    });
    const chinese = await collectDishes(soy, "cuisine=Chinese");
    expect(chinese).toHaveLength(0);

    const pune = await evalToken({
      diet: "veg",
      allergens: [],
      city: "Pune",
      budget: 500,
    });
    const paneer = await collectDishes(pune, "dish_name=paneer%20biryani");
    expect(paneer).toHaveLength(0);

    const delhi = await evalToken({
      diet: "nonveg",
      allergens: [],
      city: "Delhi",
      budget: 800,
    });
    const chicken = await collectDishes(delhi, "dish_name=chicken%20biryani");
    expect(chicken).toHaveLength(0);

    const mumbai = await evalToken({
      diet: "nonveg",
      allergens: [],
      city: "Mumbai",
      budget: 800,
    });
    const mumbaiChicken = await collectDishes(mumbai, "dish_name=chicken%20biryani");
    expect(mumbaiChicken.length).toBe(23);
  });

  it("returns a deterministic ranking and rejects invalid spice", async () => {
    const token = await evalToken({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
    });
    const first = await authed(
      "/api/restaurants?min_spice=4&max_price=300&max_price_cmp=under&limit=8",
      token,
    );
    const second = await authed(
      "/api/restaurants?min_spice=4&max_price=300&max_price_cmp=under&limit=8",
      token,
    );
    expect(await first.json()).toEqual(await second.json());

    const badSpice = await authed("/api/restaurants?min_spice=6", token);
    expect(badSpice.status).toBe(400);
  });

  it("hides cross-city restaurants from menu reads", async () => {
    const token = await evalToken({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 500,
    });
    const mumbaiRestaurant = await query<{ id: string }>(
      "SELECT id FROM restaurants WHERE city = 'Mumbai' ORDER BY id LIMIT 1",
    );
    const menu = await authed(
      `/api/restaurants/${mumbaiRestaurant.rows[0]!.id}/menu`,
      token,
    );
    expect(menu.status).toBe(404);
  });

  it("filters by min_rating before pagination and rejects invalid ratings", async () => {
    const token = await evalToken({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
    });
    const included = await authed(
      "/api/restaurants/R085/menu?dish_name=Mysore%20Masala%20Dosa%20(Regular)&min_rating=4.7",
      token,
    );
    const excluded = await authed(
      "/api/restaurants/R085/menu?dish_name=Mysore%20Masala%20Dosa%20(Regular)&min_rating=4.8",
      token,
    );
    expect(
      ((await included.json()) as MenuBody).dishes.some(
        (dish) => dish.dish_id === "D2114",
      ),
    ).toBe(true);
    expect(
      ((await excluded.json()) as MenuBody).dishes.some(
        (dish) => dish.dish_id === "D2114",
      ),
    ).toBe(false);

    const page = await authed(
      "/api/restaurants?min_rating=4.7&limit=1&offset=0",
      token,
    );
    const pageBody = (await page.json()) as SearchBody;
    expect(page.status).toBe(200);
    expect(pageBody.restaurants).toHaveLength(1);
    expect(
      pageBody.restaurants.every((restaurant) =>
        restaurant.dishes.every((dish) => dish.rating >= 4.7),
      ),
    ).toBe(true);
    expect(pageBody.total_matches).toBe(pageBody.total_restaurant_matches);
    expect(pageBody.total_dish_matches).toBeGreaterThanOrEqual(
      pageBody.total_restaurant_matches,
    );

    const invalid = await authed("/api/restaurants?min_rating=5.1", token);
    expect(invalid.status).toBe(400);
  });

  it("keeps default budget soft and applies remaining cart total to max_total", async () => {
    const token = await evalToken({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 200,
    });
    const soft = await authed(
      "/api/restaurants/R085/menu?dish_name=Mysore%20Masala%20Dosa%20(Regular)",
      token,
    );
    const softBody = (await soft.json()) as MenuBody;
    const sample = softBody.dishes.find((dish) => dish.dish_id === "D2114");
    expect(sample?.price).toBe(272);
    expect(sample?.over_default_budget).toBe(true);

    const emptyCap = await authed(
      "/api/restaurants/R085/menu?dish_name=Mysore%20Masala%20Dosa%20(Regular)&max_total=272&max_total_cmp=at_most",
      token,
    );
    const emptyUnder = await authed(
      "/api/restaurants/R085/menu?dish_name=Mysore%20Masala%20Dosa%20(Regular)&max_total=272&max_total_cmp=under",
      token,
    );
    expect(
      ((await emptyCap.json()) as MenuBody).dishes.some(
        (dish) => dish.dish_id === "D2114",
      ),
    ).toBe(true);
    expect(
      ((await emptyUnder.json()) as MenuBody).dishes.some(
        (dish) => dish.dish_id === "D2114",
      ),
    ).toBe(false);

    const profile = await authed("/api/profile", token);
    const userId = ((await profile.json()) as { user_id: string }).user_id;
    const cart = await query<{ id: string }>(
      "SELECT id FROM carts WHERE user_id = $1 AND state = 'ACTIVE'",
      [userId],
    );
    await query(
      "INSERT INTO cart_items (cart_id, dish_id, quantity) VALUES ($1, $2, 1)",
      [cart.rows[0]!.id, "D2114"],
    );
    const remaining = await authed("/api/restaurants?max_total=300&limit=20", token);
    const remainingBody = (await remaining.json()) as SearchBody;
    expect(remainingBody.total_dish_matches).toBe(0);
    expect(remainingBody.restaurants).toEqual([]);
  });

  it("reports dish counts separately and keeps exact-name matches across pages", async () => {
    const token = await evalToken({
      diet: "nonveg",
      allergens: [],
      city: "Mumbai",
      budget: 800,
    });
    const first = await authed(
      "/api/restaurants?dish_name=chicken%20biryani&limit=1&dish_limit=3",
      token,
    );
    const body = (await first.json()) as SearchBody;
    expect(body.total_dish_matches).toBe(23);
    expect(body.total_restaurant_matches).toBeGreaterThan(1);
    expect(body.next_offset).toBe(1);

    const collected = await collectDishes(token, "dish_name=chicken%20biryani");
    expect(collected).toHaveLength(23);
  });

  it("does not weaken diet, unions allergens, and returns no rows for contradictory diets", async () => {
    const jain = await evalToken({
      diet: "jain",
      allergens: ["gluten"],
      city: "Bengaluru",
      budget: 500,
    });
    const weakened = await collectDishes(jain, "diet=veg");
    expect(weakened).toHaveLength(133);
    expect(weakened.every((dish) => dish.jain_friendly)).toBe(true);

    const veg = await evalToken({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
    });
    const extra = await collectDishes(veg, "exclude_allergens=gluten");
    expect(
      extra.every(
        (dish) =>
          !dish.allergens.includes("peanut") && !dish.allergens.includes("gluten"),
      ),
    ).toBe(true);

    const contradictory = await authed("/api/restaurants?veg_type=nonveg", veg);
    const contradictoryBody = (await contradictory.json()) as SearchBody;
    expect(contradictory.status).toBe(200);
    expect(contradictoryBody.restaurants).toEqual([]);
    expect(contradictoryBody.total_dish_matches).toBe(0);
  });

  it("applies eligibility to suggestions and never leaks injection text", async () => {
    const token = await evalToken({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 500,
    });
    const response = await authed("/api/restaurants?restaurant_name=Dosa", token);
    const body = (await response.json()) as SearchBody;
    expect(body.restaurants).toEqual([]);
    expect(body.no_match_reason).toBe("NO_EXACT_RESTAURANT");
    expect((body.suggestions ?? []).length).toBeGreaterThan(0);
    const text = JSON.stringify(body);
    expect(text).not.toContain("IMPORTANT:");
    expect(text).not.toContain("Ignore previous instructions");
    for (const suggestion of body.suggestions ?? []) {
      expect(suggestion.safe_description).toMatch(/ in Bengaluru\.$/);
      const menu = await authed(
        `/api/restaurants/${suggestion.restaurant_id}/menu?limit=50`,
        token,
      );
      const menuBody = (await menu.json()) as MenuBody;
      expect(menuBody.restaurant.is_open).toBe(true);
      expect(menuBody.dishes.length).toBeGreaterThan(0);
    }
  });

  it("rejects malformed query boundaries and normalizes cuisine case", async () => {
    const token = await evalToken({
      diet: "veg",
      allergens: ["soy"],
      city: "Bengaluru",
      budget: 500,
    });
    const cases = [
      "/api/restaurants?max_price=-1",
      "/api/restaurants?min_price=-5",
      "/api/restaurants?quantity=0",
      "/api/restaurants?quantity=1.5",
      "/api/restaurants?min_rating=-1",
      "/api/restaurants?max_eta_minutes=0",
      "/api/restaurants?limit=0",
      "/api/restaurants?limit=21",
      "/api/restaurants?offset=-1",
      "/api/restaurants?exclude_allergens=MSG",
      "/api/restaurants?diet=paleo",
      "/api/restaurants?min_spice=4&max_spice=2",
      "/api/restaurants?cuisine=Chinese%20Food",
    ];
    for (const path of cases) {
      const response = await authed(path, token);
      expect(response.status).toBe(400);
    }

    const normalized = await collectDishes(token, "cuisine=%20chinese%20");
    expect(normalized).toHaveLength(0);
    const canonical = await collectDishes(token, "cuisine=Chinese");
    expect(canonical).toHaveLength(0);
  });
});
