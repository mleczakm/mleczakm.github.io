---
title: 'A Symfony monolith in one container: swoole-bundle, Mercure and a scheduler with no extra services'
description: 'No nginx, PHP-FPM, cron, queue consumer, Redis or separate Mercure hub. Kiddo runs as a single Docker container next to PostgreSQL. What replaces each of those services, what a deploy looks like and what keeps the app running when nobody is watching.'
pubDate: 2026-12-17
tags: ['PHP', 'Symfony', 'Swoole', 'Mercure', 'Docker', 'Open source']
lang: en
translationOf: 'symfony-swoole-monolit-w-jednym-kontenerze'
---

A production Symfony application usually means several services: nginx with PHP-FPM for HTTP, `messenger:consume` under a supervisor for the queue, Redis or RabbitMQ as the transport, cron or a separate consumer for recurring jobs, and a Mercure hub if anything has to reach the browser live. Each of them has to be deployed, configured and monitored.

[Kiddo](https://github.com/mleczakm/kiddo), the booking system that runs as [Warsztatownia Sensoryczna](https://warsztatowniasensoryczna.pl), has **one application container and a PostgreSQL database**. Everything else happens inside the Swoole server process. This post shows what replaces which service and how it is deployed. The technical details and the bugs that had to be fixed along the way are in a [separate post about Kiddo on Swoole](/blog/en/kiddo-on-swoole-scheduler-coroutines/).

<figure class="figure">
<svg class="diagram" viewBox="0 0 760 360" role="img" aria-label="Comparison: a typical set of six services around a Symfony application next to Kiddo, where one Swoole container holds an HTTP worker with the Mercure hub and the scheduler plus two task workers, with only PostgreSQL beside it."><title>A typical setup (example) / Kiddo</title><text class="d-h" x="20" y="28">A typical setup (example)</text><text class="d-h" x="400" y="28">Kiddo</text><rect class="d-mute" x="20" y="48" width="320" height="40" rx="8"/><text class="d-t" x="180.0" y="73.0" text-anchor="middle">nginx</text><rect class="d-mute" x="20" y="98" width="320" height="40" rx="8"/><text class="d-t" x="180.0" y="123.0" text-anchor="middle">PHP-FPM</text><rect class="d-mute" x="20" y="148" width="320" height="40" rx="8"/><text class="d-t" x="180.0" y="173.0" text-anchor="middle">messenger:consume + supervisor</text><rect class="d-mute" x="20" y="198" width="320" height="40" rx="8"/><text class="d-t" x="180.0" y="223.0" text-anchor="middle">Redis / RabbitMQ</text><rect class="d-mute" x="20" y="248" width="320" height="40" rx="8"/><text class="d-t" x="180.0" y="273.0" text-anchor="middle">cron / scheduler consumer</text><rect class="d-mute" x="20" y="298" width="320" height="40" rx="8"/><text class="d-t" x="180.0" y="323.0" text-anchor="middle">Mercure hub</text><rect class="d-good" x="400" y="48" width="340" height="226" rx="12"/><text class="d-ok-t" x="420" y="72">one container · Swoole server</text><rect class="d-box" x="420" y="86" width="300" height="56" rx="8"/><text class="d-t" x="570.0" y="110.0" text-anchor="middle">HTTP worker</text><text class="d-s" x="570.0" y="128.0" text-anchor="middle">Symfony · Mercure hub · scheduler</text><rect class="d-box" x="420" y="152" width="300" height="50" rx="8"/><text class="d-t" x="570.0" y="173.0" text-anchor="middle">2 × task worker</text><text class="d-s" x="570.0" y="191.0" text-anchor="middle">Messenger: swoole://task</text><rect class="d-box" x="420" y="212" width="300" height="46" rx="8"/><text class="d-t" x="570.0" y="240.0" text-anchor="middle">master + manager</text><rect class="d-box" x="400" y="298" width="340" height="50" rx="8"/><text class="d-t" x="570.0" y="319.0" text-anchor="middle">PostgreSQL</text><text class="d-s" x="570.0" y="337.0" text-anchor="middle">data and failed messages</text></svg>
<figcaption>On the right, everything Kiddo needs to deploy and monitor. On the left, an example set of services that fill the same roles.</figcaption>
</figure>

## What replaces what

| Need | Usually | In Kiddo |
|---|---|---|
| HTTP and static files | nginx + PHP-FPM | Swoole HTTP server ([swoole-bundle](https://github.com/symfony-swoole/swoole-bundle)) |
| Queue | `messenger:consume`, supervisor, Redis/RabbitMQ | Swoole task workers (`swoole://task`), failed messages in PostgreSQL |
| Recurring jobs | cron or `messenger:consume scheduler_default` | [swoole-bundle-scheduler](https://github.com/mleczakm/swoole-bundle-scheduler) in worker #0 |
| Push to the browser | a separate Mercure hub | [swoole-bundle-mercure](https://github.com/mleczakm/swoole-bundle-mercure) in the HTTP workers |
| Health monitoring | external monitoring | `/health` with [swoole-bundle-observability](https://github.com/mleczakm/swoole-bundle-observability) and autoheal |

The container runs five processes: the Swoole master and manager, one HTTP worker and two task workers.

## swoole-bundle: the application starts once

In PHP-FPM every request builds the kernel and the container from scratch. With [swoole-bundle](https://github.com/symfony-swoole/swoole-bundle) the application starts **once** and the same process serves the following requests. The bundle also provides task workers, which Messenger sends messages to through the `swoole://task` transport:

```dotenv
MESSENGER_TRANSPORT_DSN=swoole://task
```

There is no separate consumer and no broker. Messages that fail go to the `failed` transport in PostgreSQL (`doctrine://default?queue_name=failed`).

Kiddo has **coroutines** enabled, so one worker serves many requests at once. Both of my bundles below require that. Coroutines have a price: stateful services have to be listed explicitly, otherwise requests see each other's data. That price is what the [Kiddo post](/blog/en/kiddo-on-swoole-scheduler-coroutines/) is about.

## A scheduler without cron

Symfony Scheduler normally needs a separate `messenger:consume scheduler_default` process. [swoole-bundle-scheduler](https://github.com/mleczakm/swoole-bundle-scheduler) runs the same schedules inside the server:

```yaml
swoole_bundle_scheduler:
    enabled: true
    interval: 60
```

Regular `#[AsSchedule]` classes work unchanged. What the bundle does:

- starts the loop **after the fork, only in worker #0**, so a schedule never runs twice;
- sleeps until the next due date in the schedule, at most `interval` seconds;
- sends heavy work through Messenger to the task workers, while the loop only checks what is due;
- releases the coroutine-pooled services after each pass, and logs and retries exceptions;
- keeps a heartbeat in shared memory. The health check returns 503 when a pass is late by more than the configured limit.

Kiddo's schedule has 14 jobs. Every 30 seconds it imports bank transfer confirmation emails, every 5 minutes it checks for expired payments, every day it sends class reminders, and at night it purges old data.

## Mercure without a separate hub

[Mercure](https://mercure.rocks) sends events to the browser over Server-Sent Events. Usually it is a separate server. [swoole-bundle-mercure](https://github.com/mleczakm/swoole-bundle-mercure) embeds the hub in the Swoole server:

- the HTTP workers hold the SSE subscribers;
- `HubInterface::publish()` is a call within the same process, with no HTTP request and no publisher JWT for your own updates;
- the publishing worker passes the update to the other workers with `Server::sendMessage()`. Updates from task workers reach all HTTP workers too.

Why not a plain controller returning a `StreamedResponse`? In coroutine mode every kernel request gets its own instances of pooled services, such as database connections. An SSE connection lasts for minutes, so a few open tabs would hold the pools and block normal requests. That's why the hub runs **in front of the Symfony kernel**: one subscription is one coroutine and one bounded channel.

In Kiddo the hub refreshes the "waiting for payment" screen. When a payment's status changes, for example after a bank transfer is matched, a Doctrine listener sends a command once the transaction is committed, and its handler publishes an update to that payment's private topic:

```php
$this->hub->publish(new Update(
    PaymentStatusTopic::for($command->paymentId),
    json_encode(['payment' => $command->paymentId], \JSON_THROW_ON_ERROR),
    private: true,
));
```

Before, this view polled the server every 3 seconds. Now it waits for the push, with a 30-second poll kept as a fallback ([144bc6e](https://github.com/mleczakm/kiddo/commit/144bc6e)). Twig `mercure()`, the authorization cookie and `Discovery` from `symfony/mercure-bundle` keep working. Kiddo uses the Mercure 1.0 protocol and a 20-second heartbeat, below Cloudflare's 100-second idle timeout.

Installation:

```bash
composer require mleczakm/swoole-bundle-mercure
```

## Deployment

A tag in the repository starts the deploy. GitHub Actions builds the `prod` image and pushes it to GHCR, then Ansible on the server:

1. pulls the new image;
2. runs **the migrations on the new image before it stops the old container**, so the old code never sees a half-migrated schema;
3. runs `app:check-installation`, which aborts the deploy when required settings are missing;
4. stops the old container and starts the new one;
5. waits until `/health` returns 200 and sets up routing in Cloudflare.

Starting the container is one command (simplified):

```bash
docker run -d --name kiddo \
  --restart always \
  --label autoheal.monitor.enable=true \
  --label autoheal.restart.enable=true \
  --ulimit nofile=65536:524288 \
  --env-file kiddo.env \
  ghcr.io/mleczakm/kiddo:<tag>
```

This is not a zero-downtime deploy. Between stopping the old container and starting the new one, the site doesn't respond for a moment.

## What keeps the app running

"Low-maintenance" here means that when something breaks, the container restarts itself before a customer notices. Three things make that happen:

- the image's `HEALTHCHECK` calls `curl -f localhost:9501/health` every 5 seconds;
- `/health` returns 503 when any check fails: the database, a task worker, outgoing HTTP, the process count, memory (a 1536 MiB threshold by default) or the scheduler heartbeat. The process, memory and HTTP checks come from [swoole-bundle-observability](https://github.com/mleczakm/swoole-bundle-observability), which reads the container's `/proc`;
- a container with the autoheal label is restarted when Docker marks it `unhealthy`. `--restart always` covers the case where the process simply exits.

It didn't start out this way. For a long time `/health` returned 200 even while the application hung. That only changed once the checks started measuring what was actually breaking. That story is also in the [Kiddo post](/blog/en/kiddo-on-swoole-scheduler-coroutines/#the-observability-without-which-none-of-this-would-have-worked).

## When this makes sense

It's a good setup when you have one application on one server and don't want to maintain five services around it. The cost is:

- **knowing long-running PHP**: state outlives the request, stateful services have to be listed explicitly, and code before `fork()` runs in every process;
- **coroutines**, which both bundles require;
- **shared Mercure history across several servers**: by default the hub keeps no history. To let clients replay events after reconnecting, you provide a cache pool and a lock, for example backed by Redis when there are several servers.

The code of all three bundles is open source under the MIT license: [swoole-bundle-scheduler](https://github.com/mleczakm/swoole-bundle-scheduler), [swoole-bundle-mercure](https://github.com/mleczakm/swoole-bundle-mercure) and [swoole-bundle-observability](https://github.com/mleczakm/swoole-bundle-observability). The full production configuration is in the [Kiddo repository](https://github.com/mleczakm/kiddo).
