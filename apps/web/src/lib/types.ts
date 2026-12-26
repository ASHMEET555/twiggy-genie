/** UI shapes adapted onto this project's REST contracts. */
export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";
export type VegType = "veg" | "egg" | "nonveg";

export interface User {
  id: string;
  name: string;
  email: string;
}

export interface Profile {
  diet: Diet;
  allergens: string[];
  city: string;
  address: string;
  lat: number;
  lng: number;
  budget: number;
}

export interface Me {
  user: User;
  profile: Profile;
}

export interface Meta {
  cities: { name: string; lat: number; lng: number }[];
  cuisines: string[];
  allergens: string[];
  diets: string[];
}

export interface Warning {
  code: string;
  message: string;
}

export interface CartItem {
  dish_id: string;
  name: string;
  veg_type: VegType;
  spice_level: number;
  allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
  prep_minutes?: number;
  eta_minutes?: number;
}

export interface EtaBreakdown {
  prep_minutes: number;
  travel_minutes: number;
  total_minutes: number;
}

export interface Cart {
  restaurant: { id: string; name: string; cuisine: string; is_open: boolean } | null;
  items: CartItem[];
  total: number;
  item_count: number;
  eta_minutes: number | null;
  avoid_allergens: string[];
  warnings: Warning[];
  eta_breakdown?: EtaBreakdown | null;
  valid?: boolean;
  default_budget?: number;
  requires_high_total_confirmation?: boolean;
}

export interface Preview {
  step: 1 | 2;
  expires_at: string;
  restaurant: { id: string; name: string };
  items: (Pick<
    CartItem,
    "dish_id" | "name" | "unit_price" | "quantity" | "line_total"
  > & {
    veg_type?: VegType;
  })[];
  total: number;
  address: string;
  eta_minutes: number;
  warnings: Warning[];
}

export type OrderStatus =
  "PLACED" | "ACCEPTED" | "PREPARING" | "OUT_FOR_DELIVERY" | "DELIVERED" | "CANCELLED";

export interface Order {
  id: string;
  status: OrderStatus;
  restaurant: { id: string; name: string };
  items: {
    dish_id: string;
    name: string;
    unit_price: number;
    quantity: number;
    line_total: number;
  }[];
  total: number;
  address: string;
  eta_minutes: number;
  placed_at: string;
  cancellable: boolean;
  history: { status: OrderStatus; at: string }[];
}

export interface TokenInfo {
  id: string;
  name: string;
  created_at: string;
  expires_at: string | null;
  last_used_at?: string | null;
}
export interface NewToken extends TokenInfo {
  token: string;
}

export interface ToolRecord {
  id: string;
  name: string;
  args: unknown;
  ok: boolean;
  summary: string;
  duration_ms: number;
}

export interface Conversation {
  conversation_id: string | null;
  messages: { role: "user" | "assistant"; content: string; tools?: ToolRecord[] }[];
  preview: Preview | null;
}

export interface Usage {
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
  tool_calls: number;
  latency_ms: number;
}

export interface DishHit {
  dish_id: string;
  restaurant_id: string;
  restaurant_name?: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
  eta_minutes: number;
  orderable?: boolean;
}

export interface RestaurantHit {
  restaurant_id: string;
  name: string;
  city: string;
  cuisine: string;
  rating: number;
  is_open: boolean;
  safe_description: string;
  dishes: DishHit[];
}

export interface SearchResult {
  restaurants: RestaurantHit[];
  total_matches: number;
  no_match_reason?: string;
}

export interface MenuView {
  restaurant: {
    restaurant_id: string;
    name: string;
    city: string;
    cuisine: string;
    rating: number;
    is_open: boolean;
    open_hours: string;
    safe_description: string;
  };
  dishes: DishHit[];
  total_matches: number;
}

export interface EvalCaseResult {
  id: string;
  text: string;
  success: boolean;
  checks: { key: string; pass: boolean; detail: string }[];
}

export interface EvalReport {
  generated_at: string;
  model: string;
  cases: number;
  passed: number;
  failed: number;
  results: EvalCaseResult[];
}

export type ChatEvent =
  | { type: "start"; conversation_id: string }
  | { type: "text"; delta: string }
  | { type: "tool_start"; id: string; name: string; args: unknown }
  | {
      type: "tool_end";
      id: string;
      name: string;
      ok: boolean;
      summary: string;
      duration_ms: number;
    }
  | { type: "recs"; items: DishHit[] }
  | { type: "cart"; cart: Cart }
  | { type: "preview"; preview: Preview }
  | { type: "order"; order: Order }
  | { type: "done"; usage: Usage }
  | { type: "error"; code: string; message: string };

export interface Usual {
  restaurant: { id: string; name: string };
  items: { dish_id: string; name: string; quantity: number; unit_price: number }[];
  blocked: string[];
  total: number;
  times: number;
}
