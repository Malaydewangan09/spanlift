# Spanlift

**Your new code is 27% faster. It also sends four times as many users into errors. Spanlift catches it before anyone wakes up, pulls it back, and asks you in the morning.**

**Live:** [landing page](https://spanlift.vercel.app) · [click-through replay of run 8](https://spanlift.vercel.app/workspace/) (real data, no install) · [77 s demo video](https://youtu.be/OQHuObASF6U) (footage from a real run, narrated with a generated voice)

It runs on self-hosted [Flagsmith](https://github.com/Flagsmith/flagsmith) experiments, with OpenFeature in your service and the OpenTelemetry collector you already run. Built for Toggle Wars, November 2026.

```sh
git clone https://github.com/Malaydewangan09/spanlift && cd spanlift
docker compose up -d postgres migrate-db flagsmith flagsmith-task-processor
python3 scripts/seed.py
docker compose up -d --build collector app-db price-api controller
docker compose --profile load run --rm load
```

Then open the workspace at http://localhost:8090 and Flagsmith at http://localhost:8000. The first pause can come 5 minutes in. Details in [Run it](#run-it).

## One real night

From run 8, recorded live on this stack:

- **22:48:** Half the users get a new price cache, started from Flagsmith.
- **22:53:** The cache is faster, and Flagsmith calls it the winner on speed. But 11.9% of its users are hitting errors, against 2.8% on the old code. Spanlift pauses it and moves 908 users back. Nobody is paged.
- **22:53:** A phone buzzes: *"Spanlift paused Cache the price book."* Two buttons: **Approve** or **Keep paused**.
- **23:12:** Keep paused, from bed. Flagsmith never shipped the broken code.

**We pressed the other button once.** In a test run we tapped *Approve anyway* against Flagsmith's verdict. Within a minute every request failed, and the service stayed down until traffic stopped.

## What Spanlift uses in Flagsmith

Everything runs on self-hosted Flagsmith, and Flagsmith's own statistics make every call. Spanlift adds no statistics of its own.

- **Self-hosted Flagsmith 2.295.2** with Experimentation enabled (`compose.yaml`).
- **Go SDK with local evaluation**, identity flags and experiment metadata (`InExperiment`, experiment ID) in `service/main.go` and `service/flags.go`.
- **Multivariate feature with variant keys:** `POST /api/v1/projects/{p}/features/` and `mv-options/` (`scripts/seed.py`).
- **Experimentation:** experiments created and started, with `experiment-metrics/` for `request_latency_ms` (mean, should decrease), `request_error` and `slow_request` (occurrence, should not increase).
- **Events API:** `POST /api/v1/events/` with a `$flag_exposure` and metric events per user, sent by our Collector exporter (`exporter/`).
- **Warehouse connection** to Flagsmith's own database (`flagsmith_database`), so events land in Flagsmith's Postgres and the controller reads them for the timeline.
- **Results:** `experiments/{id}/results/` after `exposures/refresh/` and `results/refresh/`. Flagsmith's Bayesian chance to win is both the guardrail and the verdict in the morning brief.
- **Control:** `experiments/{id}/rollout/` to 0%, `pause/`, `start/` to resume, `complete/` to ship, and `metrics/` to read what each experiment measures.
- **OpenFeature** on top of the Flagsmith SDK. Our provider records the variant and enrolment, which the upstream Go provider drops.
- **Spanlift runs on Flagsmith too.** Its auto-pause is a feature flag (`spanlift_autopause`) and its default guardrail is remote config (`spanlift_guardrail`), read with the environment key from `GET /api/v1/flags/` on every check. Turn the flag off and Spanlift still watches, but never pauses.

## Why it slips past you

Averages lie. Your dashboards see the errors but not who got the new code. Flagsmith knows who got it but not the errors. Spanlift joins the two, user by user, so damage cannot hide in an average.

Another run, 20 minutes long: the cache was 20% faster per user, but 24.6% of its users hit an error against 8.1% on the old code. Spanlift paused it at minute 10 and moved 1,012 users back. Failed requests per minute at each price publish, when the cache refills:

| Minute of the experiment | 1 | 4 | 7 | 10 (pause) | 13 | 16 |
|---|---|---|---|---|---|---|
| Failed requests | 111 | 72 | 161 | 50 | 12 | 12 |

Between publishes the baseline is 3 to 11 a minute.

## How it works

1. **Split.** `service/` evaluates `price_cache` with OpenFeature. Its 40-line Flagsmith provider (`service/flags.go`) reports the variant, and `experiment.id` only when the user is enrolled. The stock Flagsmith provider drops both, and without enrolment a paused experiment would count users in two arms.
2. **Measure.** The OpenTelemetry hook writes a `feature_flag.evaluation` span event. The collector's `flagsmith` exporter (`exporter/`) turns each enrolled server span into a `$flag_exposure` plus `request_latency_ms`, `request_error` and `slow_request` events for that user.
3. **Guard.** `controller/` refreshes Flagsmith's results every 5 minutes. When the variant is at least 95% likely to be worse on `request_error` and each arm has 200 users, it sets the rollout to 0%, which moves everyone back to control, and pauses the experiment.
4. **Decide.** The workspace at http://localhost:8090 shows the timeline and the decision log. Approve ends the experiment and makes the variant Flagsmith's value for everyone. Keep paused records the decision and changes nothing.

5. **Phone.** On a pause, the controller sends the brief to Telegram with Flagsmith's verdict and two buttons. When Flagsmith says the old code wins, Approve reads "Approve anyway". To link it, create a bot with @BotFather, put `TELEGRAM_BOT_TOKEN` in `.env`, and send the `/link` code from the controller log to the bot. Only the linked chat's buttons act.

## Run it

Needs Docker and Python 3.

```sh
docker compose up -d postgres migrate-db flagsmith flagsmith-task-processor
python3 scripts/seed.py                            # waits for Flagsmith, starts the experiment, writes .env
docker compose up -d --build collector app-db price-api controller
docker compose --profile load run --rm load        # 12 minutes of traffic, DURATION=20m for longer
```

Open the workspace at http://localhost:8090 and Flagsmith at http://localhost:8000. The first check after enough users is 5 minutes in. To warm up before anyone is exposed, seed with `--no-start` and start the experiment from Flagsmith once traffic runs.

Workspace UI: `cd workspace && npm ci && npm run build` (writes `controller/web`, which is committed, so this is only needed after changing it).

## Use it with your own Flagsmith

Spanlift needs a self-hosted Flagsmith with experimentation and events stored in its own Postgres. Three pieces, each usable on its own:

1. **Your service.** Evaluate the flag with OpenFeature, add the OpenFeature OpenTelemetry hook, and copy `service/flags.go` (about 40 lines). It reports the variant, and `experiment.id` only for enrolled users, which the stock Flagsmith provider drops.
2. **The collector.** Build it from `collector/builder-config.yaml` with the [OpenTelemetry Collector Builder](https://opentelemetry.io/docs/collector/custom-collector/), or use the `collector/Dockerfile`. Point `collector/config.yaml` at your Flagsmith with `FLAGSMITH_API_URL`, `FLAGSMITH_ENVIRONMENT_KEY` and `SPANLIFT_FEATURE`, and send your service's traces to it.
3. **The controller.** Run the `controller/` image with `FLAGSMITH_URL`, `FLAGSMITH_ENVIRONMENT_KEY`, `FLAGSMITH_ADMIN_TOKEN` and `EVENTS_DATABASE_URL` (Flagsmith's Postgres, read only is enough). Add `TELEGRAM_BOT_TOKEN` for the morning brief. Guardrail metric, threshold and minimum users are per experiment, in the workspace.

## Limits

- The demo service makes the cache refill the slow path (a 28-day price book, 340 ms against 48 ms for a single lookup), so the guardrail has something to catch.
- No logins. The workspace is for one team on a local setup, and a decision is signed with a typed name. It listens on 127.0.0.1 only.
- The database passwords and Django secret in `compose.yaml` are local demo values. Change them before running this stack anywhere but your own machine.
- Results refresh at most every 5 minutes in Flagsmith, so a pause takes 5 to 10 minutes after the harm starts.
- One guardrail metric, one variant, one environment. Flagsmith's own statistics, nothing added.
- After a pause, Flagsmith receives no events for that experiment, by design. The recovery above comes from the load generator's own request log.
- Once a rollout is approved, Spanlift stops watching. A short watch after rollout, against the error rate before it, would have caught the Approve anyway outage. It needs the exporter to keep sending events after the experiment ends, and is the next step.

## Layout

| Path | What |
|---|---|
| `service/` | Demo price API in Go, with the flag split and the planted cache stampede |
| `collector/`, `exporter/` | OpenTelemetry collector build with the Flagsmith exporter |
| `controller/` | Guardrail controller, serves the built workspace |
| `workspace/` | Workspace UI source (React, Vite, shadcn/ui) |
| `load/` | k6 traffic: 20 requests a second from 2,000 users, a price publish every 3 minutes |
| `scripts/seed.py` | Seeds Flagsmith with the experiment and metrics |
| `site/` | Landing page |

## Licence

MIT. Flagsmith is BSD-3-Clause.
