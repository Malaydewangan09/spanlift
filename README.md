# Spanlift

You ship faster code to half your users at night. If it starts hurting them, it stops itself before anyone wakes up. In the morning, you decide.

Spanlift runs on self-hosted [Flagsmith](https://github.com/Flagsmith/flagsmith) experiments. Your service evaluates a flag through OpenFeature, the OpenTelemetry collector turns each request span into per-user Flagsmith events, and a small controller pauses the experiment when Flagsmith says the new code is likely worse on a guardrail metric. The morning brief arrives on Telegram with Approve and Keep paused buttons. Built for Toggle Wars, November 2026. Work in progress.

## Why

Priya runs the backend at a small shop that uses Flagsmith. She puts a new price cache behind a flag and turns it on for half the users. Her dashboards show one latency line and one error line for the whole service. The cache makes half the traffic faster, so the average looks better. The errors it causes land only on that half, a few seconds after each price update, so the error line ticks up a little and nothing on it says the cache did it. She goes to sleep thinking it worked.

Flagsmith knows exactly who got the cache, but not their latency or errors. Her dashboards see latency and errors, but not who got the cache. Spanlift joins the two per user, so the damage cannot hide in an average, and acts on it while nobody is watching.

## What happened in real runs

In a 20 minute run on this stack, the cache was 20% faster per user, but 24.6% of its users hit an error against 8.1% on the old code. Spanlift paused it at minute 10, when Flagsmith was over 99% sure, and moved 1,012 users back. It waits for a person to roll out.

Failed requests per minute, all users, at each price publish (the moment the cache refills):

| Minute of the experiment | 1 | 4 | 7 | 10 (pause) | 13 | 16 |
|---|---|---|---|---|---|---|
| Failed requests | 111 | 72 | 161 | 50 | 12 | 12 |

Between publishes the baseline is 3 to 11 a minute. The run's numbers are in `site/src/data/run.json`.

In the filmed run, the cache was 27% faster per user and Flagsmith called it the winner on latency (99.9%), yet 11.9% of its users hit an error against 2.8% on the old code. Spanlift paused it at minute 5 and moved 908 users back, the brief reached a phone a second later, and the person tapped Keep paused from Telegram. Flagsmith stayed at rollout 0%.

In one test run we tapped Approve anyway against Flagsmith's verdict. Within a minute every request failed, and the service did not recover until traffic stopped. That is the outage the pause had been holding back.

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
