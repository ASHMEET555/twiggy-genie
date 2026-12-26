import { describe, expect, it } from "vitest";
import {
  REQUIRED_EVAL_TOKEN_PATH,
  REQUIRED_MCP_PATH,
  REQUIRED_MCP_TOOLS,
} from "@twiggy/contracts";

describe("required judge contract names", () => {
  it("keeps the eval token path exact", () => {
    expect(REQUIRED_EVAL_TOKEN_PATH).toBe("/api/eval/token");
  });

  it("keeps the MCP path exact", () => {
    expect(REQUIRED_MCP_PATH).toBe("/mcp");
  });

  it("keeps the eight tool names exact and in brief order", () => {
    expect([...REQUIRED_MCP_TOOLS]).toEqual([
      "search_restaurants",
      "get_menu",
      "add_to_cart",
      "view_cart",
      "preview_order",
      "place_order",
      "track_order",
      "cancel_order",
    ]);
  });
});
