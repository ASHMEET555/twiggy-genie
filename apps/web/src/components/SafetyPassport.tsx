import { allergen, money } from "../lib/format";
import type { Cart, Profile } from "../lib/types";
import { useSession } from "../state/session";

type Check = { label: string; status: "pass" | "warn" | "fail"; detail: string };

function checksFor(cart: Cart, profile: Profile): Check[] {
  const dietOk = cart.items.every((item) => {
    if (profile.diet === "nonveg") return true;
    if (profile.diet === "eggetarian") return item.veg_type !== "nonveg";
    return item.veg_type === "veg";
  });
  const blocked = cart.items.flatMap((item) =>
    item.allergens.filter((value) => profile.allergens.includes(value)),
  );
  const checks: Check[] = [
    {
      label: "Diet",
      status: dietOk ? "pass" : "fail",
      detail: dietOk
        ? `Every dish fits a ${profile.diet} diet.`
        : "A dish on this ticket does not fit the saved diet.",
    },
    {
      label: "Allergens",
      status: blocked.length === 0 ? "pass" : "fail",
      detail:
        blocked.length === 0
          ? profile.allergens.length
            ? `No ${profile.allergens.map(allergen).join(", ")} on this ticket.`
            : "No saved allergens to check."
          : `Blocked allergens present: ${[...new Set(blocked)].map(allergen).join(", ")}.`,
    },
    {
      label: "Budget",
      status: cart.total > profile.budget ? "warn" : "pass",
      detail:
        cart.total > profile.budget
          ? `${money(cart.total)} is above the usual budget of ${money(profile.budget)}.`
          : `${money(cart.total)} is within ${money(profile.budget)}.`,
    },
    {
      label: "High total",
      status: cart.total > 2000 ? "warn" : "pass",
      detail:
        cart.total > 2000
          ? "Orders above ₹2000 need a second yes."
          : "This total does not need a second confirmation.",
    },
  ];
  if (cart.eta_breakdown) {
    checks.push({
      label: "ETA",
      status: "pass",
      detail: `${cart.eta_breakdown.prep_minutes} min prep + ${cart.eta_breakdown.travel_minutes} min travel = ${cart.eta_breakdown.total_minutes} min.`,
    });
  }
  return checks;
}

export function SafetyPassport({ cart }: { cart: Cart }) {
  const { profile } = useSession().me;
  if (cart.items.length === 0) return null;
  const checks = checksFor(cart, profile);
  return (
    <section className="passport" aria-label="Safety passport">
      <h3>Safety passport</h3>
      <ul>
        {checks.map((check) => (
          <li key={check.label} className={`passport-${check.status}`}>
            <strong>{check.label}</strong>
            <span>{check.status.toUpperCase()}</span>
            <p>{check.detail}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
