import { useEffect, useRef, useState } from "react";
import { Ticket } from "../components/Ticket";
import { TicketSheet } from "../components/TicketSheet";
import { DietMark, LoadError, Loading, Spice } from "../components/ui";
import { api } from "../lib/api";
import { money } from "../lib/format";
import { messageOf, useMediaQuery } from "../lib/hooks";
import { Link } from "../lib/router";
import type { DishHit, MenuView, RestaurantHit } from "../lib/types";
import { useSession } from "../state/session";
import type { Workspace } from "../state/useWorkspace";

export function Discover({ workspace }: { workspace: Workspace }) {
  const { meta, me } = useSession();
  const [query, setQuery] = useState("");
  const [cuisine, setCuisine] = useState("");
  const [restaurants, setRestaurants] = useState<RestaurantHit[] | null>(null);
  const [reason, setReason] = useState<string | null>(null);
  const [rescue, setRescue] = useState<RestaurantHit[]>([]);
  const [menu, setMenu] = useState<MenuView | null>(null);
  const [menuBusy, setMenuBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const wide = useMediaQuery("(min-width: 960px)");

  const load = async (rescueMode = false) => {
    setError(null);
    const params = new URLSearchParams({ limit: "12", dish_limit: "3" });
    if (query.trim()) params.set("query", query.trim());
    if (cuisine) params.set("cuisine", cuisine);
    try {
      const result = await api.search(params);
      setRestaurants(result.restaurants);
      setReason(result.no_match_reason ?? null);
      if (result.restaurants.length === 0 && !rescueMode) {
        const fallback = await api.search(
          new URLSearchParams({ limit: "8", dish_limit: "3" }),
        );
        setRescue(fallback.restaurants);
      } else {
        setRescue([]);
      }
    } catch (cause) {
      setError(messageOf(cause));
    }
  };

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    const el = dialog.current;
    const onClick = (event: MouseEvent) => {
      if (event.target === el) el?.close();
    };
    el?.addEventListener("click", onClick);
    return () => el?.removeEventListener("click", onClick);
  }, []);

  const openMenu = async (id: string) => {
    setError(null);
    setMenu(null);
    setMenuBusy(true);
    dialog.current?.showModal();
    try {
      setMenu(await api.menu(id, new URLSearchParams({ limit: "50" })));
    } catch (cause) {
      setError(messageOf(cause));
      dialog.current?.close();
    } finally {
      setMenuBusy(false);
    }
  };

  const add = async (dishId: string) => {
    setBusy(dishId);
    try {
      await api.addDish(dishId, 1);
      await workspace.refreshCart();
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(null);
    }
  };

  return (
    <main className="page page-discover" id="main" tabIndex={-1}>
      <header className="discover-head">
        <div>
          <h1>Discover</h1>
          <p className="page-intro">
            Browse verified menus across {me.profile.city}. Results already fit your{" "}
            {me.profile.diet} profile, with Safety Passport checks on every dish.
          </p>
        </div>
        <Link to="/" className="btn">
          Ask Genie instead
        </Link>
      </header>
      <div className="discover-shell">
        <div className="discover-browse">
          <form
            className="discover-filters"
            onSubmit={(event) => {
              event.preventDefault();
              void load();
            }}
          >
            <label>
              Search
              <input value={query} onChange={(event) => setQuery(event.target.value)} />
            </label>
            <label>
              Cuisine
              <select
                value={cuisine}
                onChange={(event) => setCuisine(event.target.value)}
              >
                <option value="">Any</option>
                {meta.cuisines.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" className="btn btn-primary">
              Search
            </button>
          </form>
          {error && <LoadError message={error} onRetry={() => void load()} />}
          {!restaurants && !error && <Loading>Looking through the catalogue</Loading>}
          {restaurants?.length === 0 && (
            <section className="rescue">
              <h2>No exact match</h2>
              <p>
                {reason === "NO_MATCH"
                  ? "Nothing in the catalogue satisfies every current filter. These nearby safe options keep diet and allergens intact."
                  : "No restaurant matched that search."}
              </p>
              <RestaurantGrid
                restaurants={rescue}
                onOpen={openMenu}
                onAdd={add}
                busy={busy}
              />
            </section>
          )}
          {restaurants && restaurants.length > 0 && (
            <RestaurantGrid
              restaurants={restaurants}
              onOpen={openMenu}
              onAdd={add}
              busy={busy}
            />
          )}
          <dialog
            ref={dialog}
            className="menu-dialog"
            aria-labelledby="menu-dialog-title"
            onClose={() => {
              setMenu(null);
              setMenuBusy(false);
            }}
          >
            <div className="menu-dialog-inner">
              <header className="menu-dialog-head">
                <div>
                  <p className="menu-dialog-kicker">
                    {menu
                      ? `${menu.restaurant.restaurant_id} · ${menu.restaurant.cuisine} · ${menu.restaurant.city}`
                      : "Full menu"}
                  </p>
                  <h2 id="menu-dialog-title">
                    {menu?.restaurant.name ?? (menuBusy ? "Loading menu" : "Menu")}
                  </h2>
                  {menu && (
                    <p className="discover-meta">
                      ★ {menu.restaurant.rating.toFixed(1)} ·{" "}
                      {menu.restaurant.is_open ? "Open" : "Closed"} ·{" "}
                      {menu.dishes.length} dish
                      {menu.dishes.length === 1 ? "" : "es"}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  className="btn btn-small btn-blue"
                  onClick={() => dialog.current?.close()}
                >
                  Close
                </button>
              </header>
              {menuBusy && !menu && <Loading>Opening the full menu</Loading>}
              {menu && menu.dishes.length === 0 && (
                <p>No dishes on this menu match your food rules.</p>
              )}
              {menu && menu.dishes.length > 0 && (
                <div className="menu-table-wrap">
                  <table className="menu-table">
                    <thead>
                      <tr>
                        <th>Dish</th>
                        <th>Price</th>
                        <th>Time</th>
                        <th>
                          <span className="sr-only">Add</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {menu.dishes.map((dish) => (
                        <tr key={dish.dish_id}>
                          <td>
                            <div className="menu-dish">
                              <DishThumb name={dish.name} />
                              <div>
                                <strong>{dish.name}</strong>
                                <span className="menu-dish-meta">
                                  <DietMark type={dish.veg_type} />{" "}
                                  <Spice level={dish.spice_level} />
                                </span>
                              </div>
                            </div>
                          </td>
                          <td className="menu-price">{money(dish.price)}</td>
                          <td>{dish.eta_minutes} min</td>
                          <td>
                            <button
                              type="button"
                              className="btn btn-small btn-green"
                              disabled={
                                busy === dish.dish_id || dish.orderable === false
                              }
                              onClick={() => void add(dish.dish_id)}
                            >
                              Add
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </dialog>
          <p>
            Prefer to talk it through? <Link to="/">Ask Genie</Link>
          </p>
        </div>
        {wide ? (
          <aside className="discover-cart" aria-label="Your ticket">
            <div className="hang">
              <div className="rail" aria-hidden="true" />
              <Ticket workspace={workspace} onAsk={() => undefined} directCheckout />
            </div>
          </aside>
        ) : (
          <TicketSheet workspace={workspace} directCheckout />
        )}
      </div>
    </main>
  );
}

function RestaurantGrid({
  restaurants,
  onOpen,
  onAdd,
  busy,
}: {
  restaurants: RestaurantHit[];
  onOpen: (id: string) => void;
  onAdd: (dishId: string) => void;
  busy: string | null;
}) {
  return (
    <ul className="discover-grid">
      {restaurants.map((restaurant) => (
        <li key={restaurant.restaurant_id}>
          <article className="discover-card">
            <div className="discover-card-top">
              <span className="discover-id">{restaurant.restaurant_id}</span>
              <span
                className={restaurant.is_open ? "discover-open" : "discover-closed"}
              >
                {restaurant.is_open ? "Open" : "Closed"}
              </span>
              <span className="discover-rating">★ {restaurant.rating.toFixed(1)}</span>
            </div>
            <h2>{restaurant.name}</h2>
            <p className="discover-meta">
              {restaurant.cuisine} · {restaurant.city}
              {restaurant.dishes[0] ? ` · ${restaurant.dishes[0].eta_minutes} min` : ""}
              {` · ${restaurant.dishes.length} safe dish${restaurant.dishes.length === 1 ? "" : "es"}`}
            </p>
            <p className="discover-pass">
              PASS · No listed allergen match on shown dishes
            </p>
            <ul>
              {restaurant.dishes.map((dish) => (
                <li key={dish.dish_id}>
                  <span className="discover-dish">
                    <DishThumb name={dish.name} />
                    <span>
                      <DietMark type={dish.veg_type} label={false} /> {dish.name} ·{" "}
                      {money(dish.price)}
                    </span>
                  </span>
                  <button
                    type="button"
                    className="btn btn-small btn-green"
                    disabled={busy === dish.dish_id}
                    onClick={() => onAdd(dish.dish_id)}
                  >
                    Add
                  </button>
                </li>
              ))}
            </ul>
            <button
              type="button"
              className="btn btn-wide btn-blue"
              onClick={() => onOpen(restaurant.restaurant_id)}
            >
              Full menu
            </button>
          </article>
        </li>
      ))}
    </ul>
  );
}

function DishThumb({ name }: { name: DishHit["name"] }) {
  const kind = dishKind(name);
  return (
    <span className={`dish-thumb dish-thumb-${kind}`} aria-hidden="true">
      <svg viewBox="0 0 48 48" width="36" height="36">
        <rect width="48" height="48" rx="10" fill="currentColor" opacity="0.16" />
        {kind === "dosa" && (
          <>
            <ellipse cx="24" cy="26" rx="16" ry="8" fill="currentColor" />
            <ellipse cx="24" cy="24" rx="12" ry="5" fill="#fff8ee" />
          </>
        )}
        {kind === "idli" && (
          <>
            <circle cx="18" cy="26" r="8" fill="currentColor" />
            <circle cx="30" cy="24" r="8" fill="currentColor" />
          </>
        )}
        {kind === "rice" && (
          <>
            <path d="M10 28c4-12 24-12 28 0v4H10z" fill="currentColor" />
            <ellipse cx="24" cy="22" rx="10" ry="5" fill="#fff8ee" />
          </>
        )}
        {kind === "curry" && (
          <>
            <path d="M12 22h24l-3 12H15z" fill="currentColor" />
            <ellipse cx="24" cy="22" rx="12" ry="4" fill="#fff8ee" />
          </>
        )}
        {kind === "sweet" && (
          <>
            <circle cx="24" cy="24" r="11" fill="currentColor" />
            <circle cx="24" cy="24" r="5" fill="#fff8ee" />
          </>
        )}
        {kind === "bowl" && (
          <>
            <path d="M11 22h26c0 10-6 14-13 14s-13-4-13-14z" fill="currentColor" />
            <ellipse cx="24" cy="22" rx="13" ry="4" fill="#fff8ee" />
          </>
        )}
      </svg>
    </span>
  );
}

function dishKind(name: string): "dosa" | "idli" | "rice" | "curry" | "sweet" | "bowl" {
  const text = name.toLowerCase();
  if (/(dosa|uttapam)/.test(text)) return "dosa";
  if (/(idli|vada|medu)/.test(text)) return "idli";
  if (/(rice|biryani|pulao|khichdi|pongal)/.test(text)) return "rice";
  if (/(jamun|halwa|kheer|jalebi|kulfi|mysore pak|laddu|payasam)/.test(text))
    return "sweet";
  if (
    /(paneer|dal|curry|masala|kadai|chole|sambar|butter|tikka|korma|gravy)/.test(text)
  )
    return "curry";
  return "bowl";
}
