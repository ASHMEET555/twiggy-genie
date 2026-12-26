import { LoadError, Loading } from "../components/ui";
import { api } from "../lib/api";
import { useLoad } from "../lib/hooks";

const load = () => api.evals();

export function Evals() {
  const { data, error, reload } = useLoad(load);
  return (
    <main className="page" id="main" tabIndex={-1}>
      <h1>Evaluation results</h1>
      <p className="page-intro">
        These numbers come from the last real runner output stored on the server.
        Nothing here is estimated.
      </p>
      {error && <LoadError message={error} onRetry={reload} />}
      {!data && !error && <Loading>Loading the latest eval report</Loading>}
      {data && (
        <>
          <dl className="eval-summary">
            <div>
              <dt>Model</dt>
              <dd>{data.model}</dd>
            </div>
            <div>
              <dt>When</dt>
              <dd>{data.generated_at}</dd>
            </div>
            <div>
              <dt>Passed</dt>
              <dd>
                {data.passed} / {data.cases}
              </dd>
            </div>
            <div>
              <dt>Failed</dt>
              <dd>{data.failed}</dd>
            </div>
          </dl>
          <ol className="eval-list">
            {data.results.map((result) => (
              <li
                key={result.id}
                className={result.success ? "eval-pass" : "eval-fail"}
              >
                <strong>
                  {result.id} · {result.success ? "pass" : "fail"}
                </strong>
                <p>{result.text}</p>
                <ul>
                  {result.checks.map((check) => (
                    <li key={check.key}>
                      {check.pass ? "pass" : "fail"} · {check.key}: {check.detail}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        </>
      )}
    </main>
  );
}
