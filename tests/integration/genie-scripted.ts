import type { GenieModelClient } from "../../apps/api/src/agent/model.js";

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function firstDishId(search: unknown): string | undefined {
  const restaurants = asRecord(search).restaurants;
  if (!Array.isArray(restaurants)) {
    return undefined;
  }
  for (const restaurant of restaurants) {
    const dishes = asRecord(restaurant).dishes;
    if (Array.isArray(dishes) && dishes[0]) {
      const dishId = asRecord(dishes[0]).dish_id;
      if (typeof dishId === "string") {
        return dishId;
      }
    }
  }
  return undefined;
}

function firstCartDish(cartBody: unknown): string | undefined {
  const items = asRecord(asRecord(cartBody).cart).items;
  if (!Array.isArray(items) || !items[0]) {
    return undefined;
  }
  const dishId = asRecord(items[0]).dish_id;
  return typeof dishId === "string" ? dishId : undefined;
}

export const scriptedGenieModel: GenieModelClient = {
  async run(input) {
    const lastUser =
      [...input.messages].reverse().find((message) => message.role === "user")
        ?.content ?? "";
    const text = lastUser.toLowerCase();

    if (text.includes("provider-fail")) {
      throw new Error("provider unavailable");
    }
    if (text.includes("try-place")) {
      await input.executeTool("place_order", {
        confirmation_id: "forged-confirmation-id-value",
      });
      return { text: "I tried to place the order." };
    }
    if (text.includes("inject-r007")) {
      const menu = await input.executeTool("get_menu", { restaurant_id: "R007" });
      input.onTextDelta?.(JSON.stringify(menu));
      return { text: JSON.stringify(menu) };
    }

    const dishMatch = lastUser.match(/\b(D\d{4})\b/);
    const qtyMatch = text.match(/\b(?:qty|quantity|x)\s*(\d{1,2})\b/);
    if (dishMatch?.[1]) {
      await input.executeTool("add_to_cart", {
        dish_id: dishMatch[1],
        quantity: qtyMatch?.[1] ? Number(qtyMatch[1]) : 1,
      });
      await input.executeTool("preview_order", {});
      return { text: "I prepared a quote." };
    }

    if (/\bmake it two\b|\bmake it 2\b/.test(text)) {
      const cart = await input.executeTool("view_cart", {});
      const dishId = firstCartDish(cart);
      if (dishId) {
        await input.executeTool("add_to_cart", {
          dish_id: dishId,
          quantity: 2,
          operation: "set",
        });
        await input.executeTool("preview_order", {});
      }
      return { text: "I updated the quantity." };
    }

    if (/\bswap\b/.test(text)) {
      const cart = await input.executeTool("view_cart", {});
      const current = firstCartDish(cart);
      const search = await input.executeTool("search_restaurants", {
        query: "dosa",
        max_spice: 2,
        limit: 5,
      });
      const next = firstDishId(search);
      if (current && next && current !== next) {
        await input.executeTool("add_to_cart", {
          dish_id: next,
          operation: "replace",
          replace_dish_id: current,
        });
        await input.executeTool("preview_order", {});
      }
      return { text: "I swapped the item." };
    }

    const searchArgs: Record<string, unknown> = {
      query: text.includes("dosa") ? "dosa" : "masala",
      limit: 5,
    };
    if (text.includes("spicy")) {
      searchArgs.min_spice = 4;
    }
    if (text.includes("300")) {
      searchArgs.max_price = 300;
      searchArgs.max_price_cmp = "under";
    }
    const search = await input.executeTool("search_restaurants", searchArgs);
    const dishId = firstDishId(search);
    if (dishId && /\border\b|\bget me\b|\bi want\b/.test(text)) {
      await input.executeTool("add_to_cart", { dish_id: dishId, quantity: 1 });
      await input.executeTool("preview_order", {});
      return { text: "I found a matching dish and prepared a quote." };
    }
    return { text: "I searched the catalogue." };
  },
};
