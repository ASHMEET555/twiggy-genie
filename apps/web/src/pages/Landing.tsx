import { Link } from "../lib/router";

const STEPS = [
  {
    title: "You ask",
    text: "A dish, a mood, a price, a time. “Something light in 40 minutes” is enough.",
  },
  {
    title: "Genie fills the cart",
    text: "It searches open restaurants in your city and only adds dishes that fit your diet and allergens.",
  },
  {
    title: "You check and confirm",
    text: "You see every dish, the total and the delivery time. Nothing is ordered until you say yes.",
  },
  {
    title: "You follow it home",
    text: "Placed, cooking, on the way, delivered. Cancel until the kitchen starts.",
  },
];

export function Landing() {
  return (
    <div className="landing">
      <header className="landing-top">
        <Link to="/" className="wordmark">
          Genie <span>by Twiggy</span>
        </Link>
        <nav>
          <Link to="/login">Sign in</Link>
          <Link to="/signup" className="btn btn-primary">
            Create account
          </Link>
        </nav>
      </header>
      <main className="landing-main" id="main">
        <section className="landing-hero">
          <p className="landing-kicker">Safe conversational ordering</p>
          <h1>Say what you want. Genie writes the ticket, then waits for your yes.</h1>
          <p className="landing-lead">
            120 restaurants, 3,000 dishes, six cities. Diet, allergens, budget and ETA
            are enforced by the commerce service, not by a prompt.
          </p>
          <div className="landing-actions">
            <Link to="/login" className="btn btn-primary">
              Start ordering
            </Link>
            <Link to="/signup" className="btn">
              Save your food rules
            </Link>
          </div>
        </section>
        <ol className="landing-steps">
          {STEPS.map((step, index) => (
            <li key={step.title} className={`landing-tile landing-tile-${index + 1}`}>
              <span className="mono">{String(index + 1).padStart(2, "0")}</span>
              <strong>{step.title}</strong>
              <p>{step.text}</p>
            </li>
          ))}
        </ol>
      </main>
    </div>
  );
}
