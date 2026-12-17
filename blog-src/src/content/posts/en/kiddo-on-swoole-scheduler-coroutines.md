---
title: 'Kiddo on Swoole: a scheduler in the event loop, coroutines and hunting memory leaks'
description: 'A year and a half of Symfony on Swoole in a production booking system: from Timer::tick in a configurator, through coroutines, z-engine and io_uring, to a dedicated scheduler bundle and a leak that cost 1.5 GiB of RAM per 5,000 requests.'
pubDate: 2026-11-28
tags: ['PHP', 'Symfony', 'Swoole', 'Coroutines', 'Scheduler', 'Open source']
featured: true
lang: en
translationOf: 'kiddo-swoole-scheduler-coroutines'
---

[Kiddo](https://github.com/mleczakm/kiddo) is an open-source booking and management system for children's workshops. In production it runs as [Warsztatownia Sensoryczna](https://warsztatowniasensoryczna.pl). Parents sign their children up for classes, buy passes and pay by BLIK phone transfer, with no payment provider in between. Kiddo reads the bank notifications from an IMAP mailbox itself, matches payments by their payment code, sends reminders and expires unpaid bookings.

Since the very first commit the application has run on **Symfony inside a Swoole server**, not in classic PHP-FPM. This post describes what that meant in practice: how the task scheduler ended up in the HTTP server's event loop, what happened when I turned on coroutines, which fixes had to be sent to libraries, why the scheduler finally got its own repository, and how I got from memory that grew without bound to a flat line.

Almost everything below can be checked in the repositories' history: [kiddo](https://github.com/mleczakm/kiddo), [my swoole-bundle fork](https://github.com/mleczakm/swoole-bundle), [swoole-bundle-scheduler](https://github.com/mleczakm/swoole-bundle-scheduler) and the pull requests in [symfony-swoole](https://github.com/symfony-swoole). The numbers come from commit messages and from the measurements I recorded in them.

<figure class="figure figure-pair">
<div><img src="/assets/kiddo-workshops.webp" width="1200" height="653" loading="lazy" alt="Kiddo workshop list: three cards with date, price and available places"><img src="/assets/kiddo-admin.webp" width="1200" height="668" loading="lazy" alt="Kiddo admin dashboard: booking statistics, upcoming classes and the nearest bookings"></div>
<figcaption>Kiddo in production: the public workshop list and the admin panel with bookings. Demo data, Polish interface.</figcaption>
</figure>

## Why Swoole and swoole-bundle

In PHP-FPM every request starts from scratch: the Symfony kernel, the container, the database connection. In Swoole the application starts **once**, and the same process then serves subsequent requests. You gain speed and the ability to do things FPM cannot: timers, background jobs, long-lived connections. The price is that **state outlives the request**. Whatever one request leaves in a service, the next one will see.

The Symfony integration is provided by [swoole-bundle](https://github.com/symfony-swoole/swoole-bundle). The bundle runs the HTTP server, maps requests to `HttpKernel`, has task workers for Messenger and an optional **coroutines** mode. In that mode a single worker serves many requests at once, switching between them at every I/O operation.

Kiddo's first configuration (May 2025) was minimal. One server, task workers for sending emails, and coroutines off. It stayed that way for over a year.

## A scheduler as `Timer::tick` in a configurator

The first recurring job was importing bank transfer confirmations: regularly check the IMAP mailbox, parse the emails and match the payments. The standard Symfony route is the [Scheduler](https://symfony.com/doc/current/scheduler.html) plus a separate `messenger:consume scheduler_default` process. That process is, in practice, a loop with `sleep()`.

I didn't want a second long-running process next to a server that already has an event loop and timers. In May 2025 I described the idea in [swoole-bundle#200](https://github.com/symfony-swoole/swoole-bundle/issues/200). The plan was to rewrite `Symfony\Component\Scheduler\Scheduler` so that it doesn't block (no `while` and no `sleep`), and to call it from a Swoole timer in the server configurator.

The first version, from [e6357e8](https://github.com/mleczakm/kiddo/commit/e6357e8f), was a dozen or so lines:

```php
final class WithScheduler implements Configurator
{
    private int $tickId;

    public function __construct(private readonly Scheduler $scheduler) {}

    public function configure(Server $server): void
    {
        $this->tickId = Timer::tick(1000, function (): void {
            $this->scheduler->run();
        });

        $server->on('shutdown', fn () => Timer::clear($this->tickId));
    }
}
```

`Scheduler::run()` went through the `MessageGenerator`s of all schedules and dispatched whatever was due onto the bus. In doing so it emitted the same `PreRunEvent`, `PostRunEvent` and `FailureEvent` as the original Symfony worker. No loop and no waiting: one pass, then back to the event loop.

That was enough for a long time. A few lessons from that period:

- **Resetting services after every tick.** In July 2025 I added a `ResetInterface::reset()` call after each `run()` ([867d02a](https://github.com/mleczakm/kiddo/commit/867d02a5)) so that services wouldn't carry state between ticks. In May 2026 I dropped it ([067ad7e](https://github.com/mleczakm/kiddo/commit/067ad7e3)): a global reset called every second from a timer is too blunt a tool in a process that is also serving HTTP. The right solution, resetting only what a unit of work touched, appeared only with coroutines (more on that below).
- **Retry and failure transport for Swoole tasks.** The task handler in swoole-bundle caught and logged exceptions from tasks, so Messenger's retry mechanism never received the failure. I reported it in [#205](https://github.com/symfony-swoole/swoole-bundle/issues/205), and the fix in [#206](https://github.com/symfony-swoole/swoole-bundle/pull/206) restored Messenger's default behavior.
- **`with()` instead of `add()` lost the schedule's state.** In Symfony `Schedule::with()` is a *static* method. Called on an instance (`new Schedule()->stateful($cache)->with(...)`) it returns a **new** object, and `stateful()` and `processOnlyLastMissedRun()` silently vanish. The fix is a single word ([c02969e](https://github.com/mleczakm/kiddo/commit/c02969e6)) plus a test assertion that `getState()` is not `null`.
- **Heavy work doesn't belong in the tick.** Recurring jobs are wrapped in `RedispatchMessage(..., 'async')` ([815b9b8](https://github.com/mleczakm/kiddo/commit/815b9b89)). The tick only notices that something is due, and a task worker does the job.
- **The database connection dies silently.** A long-running process holds a PostgreSQL connection for hours. The commits from June and July 2026 are the evolution of `ConnectionEnsurer`: `SELECT 1` with retries and discarding a dangling transaction, called before the scheduler tick, before Messenger messages and before requests. Along the way there was a Messenger middleware, which I eventually removed.

## Turning on coroutines

In August 2026 it was time for coroutines. Without them a single worker serves one request at a time, so a slow query or a sluggish SMTP server blocks everyone. With them, `PDO`, `curl`, `sleep` and sockets are "hooked": instead of blocking the process, they hand control to another coroutine.

There is a catch that defines the rest of this story. **Symfony services are shared in the container.** When two requests handled at once in one process use the same `EntityManager`, `TokenStorage` or form registry, they also share its state. swoole-bundle solves this by **replacing services considered stateful** (the `kernel.reset` tag, a list of known services, the `stateful_services` configuration) **with proxies**. Each proxy delegates to an instance from a pool assigned to the current coroutine. When the coroutine finishes, the instances go back to the pool and are reset.

To build a proxy for a `final` class, the bundle has to strip the `final` flag from it. It does this through [z-engine](https://github.com/symfony-swoole/z-engine), a library that modifies Zend Engine structures at runtime via FFI. That's where the trouble started.

### z-engine and `class_alias()`

Everything worked in dev, but the production build (`composer install --no-dev --optimize-autoloader`) fell over already at `cache:warmup`:

```
In ReflectionValue.php line 243:
  Class entry available only for the type IS_PTR or IS_INDIRECT
```

The cause: `sentry/sentry-symfony` defines `TraceableCacheAdapter` via `class_alias()` to one of three versions, depending on the installed `cache-contracts`. In the Zend Engine class table an alias has the type `IS_ALIAS_PTR`. `ReflectionValue::getRawClass()` in z-engine accepted only `IS_PTR` and `IS_INDIRECT`, even though the class itself declared an `IS_ALIAS_PTR` constant and never checked it. The same bug had already been fixed once, when `IS_INDIRECT` was added.

I reported it in [swoole-bundle#355](https://github.com/symfony-swoole/swoole-bundle/issues/355), because z-engine has issues disabled. I sent the fix with a regression test in [z-engine#5](https://github.com/symfony-swoole/z-engine/pull/5). The maintainer ported it by hand to all PHP branches ([#6](https://github.com/symfony-swoole/z-engine/pull/6)–[#9](https://github.com/symfony-swoole/z-engine/pull/9)), so my PR was closed and the fix landed in the releases. Until then Kiddo used a fork pinned in `composer.json`.

### An io_uring that isn't there

Another build, another crash, this time only in production. In coroutine mode Swoole 6 uses **io_uring**, including the `futex_wait`/`futex_wakeup` operations, which require kernel 6.7+. The production host is an LXC container on Proxmox's 5.15 kernel. Docker's default seccomp profile blocks those syscalls and the process dies. A custom seccomp profile lets them through, but then Swoole itself reports that the kernel is too old, and dies too. The documented fallback to epoll worked in neither case ([333c56a](https://github.com/mleczakm/kiddo/commit/333c56af)).

Swoole doesn't let you disable io_uring at runtime, because it is a compile-time decision. What remained was to compile the extension without it:

```dockerfile
# io_uring is unavailable inside the production LXC guest even on a new-enough
# host kernel. Compile Swoole without it so coroutine mode uses epoll instead.
ENV IPE_SWOOLE_WITHOUT_IOURING=1
```

Along the way it turned out that on Debian `install-php-extensions` deliberately builds Swoole **without native cURL** (because of [swoole-src#5365](https://github.com/swoole/swoole-src/issues/5365)). The userland replacement doesn't support `CURLOPT_HTTP_VERSION` or `CURLOPT_SHARE`, which Symfony's `CurlHttpClient` needs, so logging in (which sends a notification email) returned HTTP 500. The fix was an Alpine image with `curl-native => enabled` ([a61dc04](https://github.com/mleczakm/kiddo/commit/a61dc043)).

### The tests took a ricochet too

After turning coroutines on, all `WebTestCase`-based tests started falling over (`Call to a member function hasParameter() on null` in `tearDown`). In coroutine mode the bundle replaces the `kernel` service with a clone (`kernel_proxy`) that deliberately shares bundle objects with the original. `KernelBrowser` restarts that clone between requests, and its first `shutdown()` nulls the container in bundles shared with the kernel that `KernelTestCase` is watching. The fix was to disable coroutines in `when@test`, since PHPUnit never runs inside a Swoole worker anyway ([d5520c3](https://github.com/mleczakm/kiddo/commit/d5520c3d)). After that change 545 tests passed without errors.

## Memory: 1 GB on a single worker

A few days after enabling coroutines in production, one worker's RSS passed 1 GB and coroutines went back off ([f21dce1](https://github.com/mleczakm/kiddo/commit/f21dce12)). The first diagnosis, from a separate `memory-debug` branch, found two things ([ec8a557](https://github.com/mleczakm/kiddo/commit/ec8a557e)):

1. **Unbounded pools.** Apart from the Doctrine connections (`doctrine_processor_config.global_limit`), no stateful-service pool had an upper limit. The default limit was `max_coroutines`, which is 100,000 instances of *each* of several dozen proxied services. After setting `max_concurrency`, memory held at 223–291 MiB over ~1,000 requests in 4 minutes.
2. **The HTTP client out of the proxifier's reach.** Symfony's `http_client.transport` is built from a factory, so at container compile time its class is unknown and the proxifier skips it. All coroutines shared a single `CurlHttpClient` with native curl handles, and Swoole rightly refused concurrent use: `This cURL handle is currently executing in coroutine#N`. Once I pinned the class explicitly in `services.yaml`, the proxifier saw it and it could be added to `stateful_services`.

That helped, but not completely. Memory still grew slowly, about 40 MiB per hour, and meanwhile things much more serious than slow RSS growth started to happen.

## Scheduler versus coroutines

The scheduler tick turned out to be the weakest point of the whole construction. Every problem below was reproduced locally before I fixed it.

### A tick that hung forever

After 6–8 ticks the timer's coroutine hung in `executeQuery('SELECT 1')` and never came back. No error and no concurrency. The trail led to `LockRegistry` from Symfony Cache, a stampede protection based on a pool of ~20 `flock()` locks on vendor files. The scheduler's `Checkpoint::save()` pushed every tick through it (`beta=INF`). An A/B test: with `LockRegistry::setFiles([])`, 370+ ticks over 6 minutes without a break; without it, a hang within a few seconds ([31de6a2](https://github.com/mleczakm/kiddo/commit/31de6a27)). I never fully worked out the mechanism and said so plainly in a comment. Along the way I added a guard against overlapping ticks, because `Timer::tick` fires a new coroutine every second regardless of whether the previous one has finished.

### Nobody reset the tick's services

HTTP requests and Messenger messages release services back to the pool through `CoWrapper::defer()`, which registers a `Co::defer()` at the end of the coroutine. The timer's coroutine is created directly by Swoole, so it bypassed both mechanisms. Everything `Scheduler::run()` touched never returned to the pool. A single `$this->coWrapper->defer()` call at the start of the tick closed that gap generically, without hand-picking services to reset ([743aa5c](https://github.com/mleczakm/kiddo/commit/743aa5cc)).

### An exception in the tick kills the process

`Timer::tick` has no caller to hand an exception to. Under Symfony's `ErrorHandler` and Swoole's hooks, an unhandled exception becomes a `Swoole\ExitException` and ends the **whole process**. The test: stopping the database produced 7–9 container restarts in 30 seconds, caused solely by the scheduler. A `catch (Throwable)` with logging helped ([f060607](https://github.com/mleczakm/kiddo/commit/f0606077)). While at it, I removed two "restart the worker on error" mechanisms. One of them, during a brief IMAP outage, raced with Swoole's process management and led to 5.5 GB RSS, ~1,030 orphaned processes and an OOM kill ([e8b19e9](https://github.com/mleczakm/kiddo/commit/e8b19e91)).

### A tick in a process where it shouldn't exist

This is the strangest bug. A timer registered once in the master process fired during `Server::reload()` **also in the manager process**, and without a coroutine (`Coroutine::getCid() === -1`). `CoWrapper::defer()` threw a `Swoole\Error` there in a way that even the surrounding `try` didn't catch, and the manager died. What helped was checking `getCid()` *before* the call ([80cd903](https://github.com/mleczakm/kiddo/commit/80cd903a)).

Worse, in production this "phantom tick" fired on practically every tick. The whole schedule ran twice, a few hundred microseconds apart, so **every notification email went out twice**. The `$running` flag protected only within a single process, so a SysV semaphore visible to both processes was added ([7457a99](https://github.com/mleczakm/kiddo/commit/7457a993)).

A SysV semaphore isn't released when the coroutine holding it hangs. The next version hung for 2.5 hours, logging `Failed to acquire the app-scheduler-tick lock` every second, while `/health` returned OK the whole time. So more was added:

- a **heartbeat**, that is, a timestamp of the last successful tick, and a healthcheck that returns 503 when the silence lasts longer than 90 seconds, after which autoheal restarts the container ([f9f7aee](https://github.com/mleczakm/kiddo/commit/f9f7aeef));
- a **watchdog** on `Timer::after`, which after 15 seconds releases the lock of a hanging tick. I gave up on `Coroutine::cancel()` because under Xdebug with coverage it segfaulted CI when the process shut down ([493ebf8](https://github.com/mleczakm/kiddo/commit/493ebf84), [da2cc8e](https://github.com/mleczakm/kiddo/commit/da2cc8e0)).

By September 2026 `WithScheduler` was 232 lines long, most of them comments explaining why each line was needed. It worked, but it was a pile of patches on symptoms.

## A leak in swoole-bundle itself

The slow memory growth was still there. This time the cause sat in the bundle itself, in `Proxifier`.

A stateful service with the definition `shared: false` (in Symfony by default that includes `router.default`, `translator.default` and every `cache.*.traceable`) got a pool also set to `shared: false`, with the `NonSharedSvcPoolConfigurator` configurator. The configurator ran on **every retrieval** of the service and appended a new `ServicePoolEntry` to `ServicePoolContainer::$poolEntries`. That array only grows. Every request left a `DiServicePool`, a `ServicePoolEntry`, a `ChannelMutex`, a `Swoole\Coroutine\Channel` and a wrapped instance in memory forever. `max_concurrency` didn't help, because it limits the number of instances in a pool, not the number of pools.

The fix removes more code than it adds:

```php
private function prepareServicePool(string $wrappedServiceId, Definition $serviceDef, Tags $serviceTags): Definition
{
    $svcPoolDef = new Definition(DiServicePool::class);
-   $svcPoolDef->setShared($serviceDef->isShared());
-
-   if (!$serviceDef->isShared()) {
-       $svcPoolDef->setConfigurator([new Reference(NonSharedSvcPoolConfigurator::class), 'configure']);
-   }
+   // The pool is always one instance per worker. BaseServicePool does its own
+   // per-coroutine assignment and freePool reuse, and newServiceInstance() fetches a
+   // fresh instance from the (non-shared) wrapped service.
+   $svcPoolDef->setShared(true);
```

By nature a pool exists once per worker: it assigns instances to coroutines itself and fetches new ones from the still-non-shared base service itself. It is enough for it to be shared and registered statically, so that it is emptied after every request.

The result in prod mode: **142 → 1,496 MiB after 5,000 requests before the fix, ~104 MiB after 12,000 requests after it** (starting point 103 MiB). I first pinned a fork ([3d5d260](https://github.com/mleczakm/kiddo/commit/3d5d2604)), and the PR [swoole-bundle#400](https://github.com/symfony-swoole/swoole-bundle/pull/400) was merged a day later. In production the HTTP worker settled at ~180 MiB and holds that value for hours.

<figure class="figure">
<svg class="chart" viewBox="0 0 720 340" role="img" aria-label="Bar chart: before the fix memory grows from 142 to 1,496 MiB after 5,000 requests; after the fix it stays at about 104 MiB after 12,000 requests."><title>Worker memory before and after the Proxifier pool fix</title><text class="c-axis" x="60" y="22" text-anchor="end">MiB</text><line class="c-grid" x1="70" x2="700" y1="260.0" y2="260.0"/><text class="c-axis" x="60" y="264.0" text-anchor="end">0</text><line class="c-grid" x1="70" x2="700" y1="205.0" y2="205.0"/><text class="c-axis" x="60" y="209.0" text-anchor="end">400</text><line class="c-grid" x1="70" x2="700" y1="150.0" y2="150.0"/><text class="c-axis" x="60" y="154.0" text-anchor="end">800</text><line class="c-grid" x1="70" x2="700" y1="95.0" y2="95.0"/><text class="c-axis" x="60" y="99.0" text-anchor="end">1,200</text><line class="c-grid" x1="70" x2="700" y1="40.0" y2="40.0"/><text class="c-axis" x="60" y="44.0" text-anchor="end">1,600</text><rect class="c-start" x="150" y="240.5" width="70" height="19.5" rx="3"/><text class="c-val" x="185" y="232.5" text-anchor="middle">142</text><rect class="c-bad" x="240" y="54.3" width="70" height="205.7" rx="3"/><text class="c-val" x="275" y="46.3" text-anchor="middle">1,496</text><rect class="c-start" x="460" y="245.8" width="70" height="14.2" rx="3"/><text class="c-val" x="495" y="237.8" text-anchor="middle">103</text><rect class="c-good" x="550" y="245.7" width="70" height="14.3" rx="3"/><text class="c-val" x="585" y="237.7" text-anchor="middle">~104</text><text class="c-sub" x="185" y="278" text-anchor="middle">start</text><text class="c-sub" x="275" y="278" text-anchor="middle">after 5,000 requests</text><text class="c-sub" x="495" y="278" text-anchor="middle">start</text><text class="c-sub" x="585" y="278" text-anchor="middle">after 12,000 requests</text><text class="c-group" x="225" y="306" text-anchor="middle">Before the fix</text><text class="c-group" x="535" y="306" text-anchor="middle">After the fix</text></svg>
<figcaption>Prod mode, memory of a single worker. Source: measurements from the commit message and swoole-bundle#400.</figcaption>
</figure>

That let me disable `worker_max_request` ([d8a902e](https://github.com/mleczakm/kiddo/commit/d8a902e5)). Recycling the worker after N requests was only a safeguard against growing RSS. With `worker_count: 1` it was also the most frequent trigger of the `stop_async_worker(): ... No such process` race, which brought the whole site down four times in a single day. Without recycling, that race is gone too.

## A dedicated repository: swoole-bundle-scheduler

In August I proposed moving the scheduler into swoole-bundle itself ([#369](https://github.com/symfony-swoole/swoole-bundle/pull/369)): optional configuration, a `Scheduler` interface, a default implementation with no Doctrine dependency and tests with a real server. In the end I closed that PR and on 3 September 2026 split the code out into a separate package, [mleczakm/swoole-bundle-scheduler](https://github.com/mleczakm/swoole-bundle-scheduler), with its own release cycle independent of upstream. The code was still changing quickly, and this way I could release and fix it right away.

Version 0.1 was a faithful port of what worked in Kiddo: a tick every second, an optional lock between processes, a watchdog, a heartbeat in the cache and a `pre_run` hook for checking the connection. What stayed in Kiddo was `MainSchedule` with `#[AsSchedule('main')]` and the `SchedulerConnectionGuard` adapter.

### 0.3: less code, fewer assumptions

<figure class="figure">
<svg class="diagram" viewBox="0 0 760 500" role="img" aria-label="Diagram: in 0.2 a timer registered in the master before fork() also fires a tick in the manager; in 0.3 the loop starts after the fork, only in worker number 0."><title>0.2 · timer registered in master, before fork() / 0.3 · loop starts after fork(), in worker #0</title><defs><marker id="ah" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path class="d-head" d="M0 0L10 5L0 10z"/></marker></defs><text class="d-h" x="20" y="28">0.2 · timer registered in master, before fork()</text><rect class="d-box" x="20" y="62" width="150" height="56" rx="8"/><text class="d-t" x="95.0" y="86.0" text-anchor="middle">master</text><text class="d-s" x="95.0" y="104.0" text-anchor="middle">Timer::tick()</text><path class="d-arrow" d="M170 90 C235.0 90 235.0 66 293 66" marker-end="url(#ah)"/><path class="d-arrow" d="M170 90 C235.0 90 235.0 134 293 134" marker-end="url(#ah)"/><text class="d-s" x="238" y="94" text-anchor="middle">fork()</text><rect class="d-bad" x="300" y="40" width="170" height="52" rx="8"/><text class="d-t" x="385.0" y="71.0" text-anchor="middle">manager</text><rect class="d-box" x="300" y="110" width="170" height="52" rx="8"/><text class="d-t" x="385.0" y="141.0" text-anchor="middle">worker #0</text><path class="d-arrow d-red" d="M470 66 C495.0 66 495.0 66 513 66" marker-end="url(#ah)"/><path class="d-arrow" d="M470 136 C495.0 136 495.0 136 513 136" marker-end="url(#ah)"/><text class="d-bad-t" x="530" y="62">tick outside a coroutine</text><text class="d-s" x="530" y="80">getCid() = -1</text><text class="d-ok-t" x="530" y="140">tick</text><text class="d-bad-t d-b" x="300" y="188">same schedule twice → duplicate emails</text><line class="c-grid" x1="20" x2="740" y1="214" y2="214"/><text class="d-h" x="20" y="244">0.3 · loop starts after fork(), in worker #0</text><text class="d-s" x="20" y="482">Atomic PID in shared memory: a single owner of the run, even during a reload</text><rect class="d-box" x="20" y="304" width="150" height="56" rx="8"/><text class="d-t" x="95.0" y="328.0" text-anchor="middle">master</text><text class="d-s" x="95.0" y="346.0" text-anchor="middle">no timer</text><path class="d-arrow" d="M170 332 C235.0 332 235.0 290 293 290" marker-end="url(#ah)"/><path class="d-arrow" d="M170 332 C235.0 332 235.0 358 293 358" marker-end="url(#ah)"/><path class="d-arrow" d="M170 332 C235.0 332 235.0 426 293 426" marker-end="url(#ah)"/><rect class="d-mute" x="300" y="266" width="170" height="48" rx="8"/><text class="d-t" x="385.0" y="286.0" text-anchor="middle">manager</text><text class="d-s" x="385.0" y="304.0" text-anchor="middle">runs no application code</text><rect class="d-good" x="300" y="334" width="170" height="48" rx="8"/><text class="d-t" x="385.0" y="354.0" text-anchor="middle">worker #0</text><text class="d-s" x="385.0" y="372.0" text-anchor="middle">WorkerStartedEvent → loop</text><rect class="d-mute" x="300" y="402" width="170" height="48" rx="8"/><text class="d-t" x="385.0" y="422.0" text-anchor="middle">worker #1…</text><text class="d-s" x="385.0" y="440.0" text-anchor="middle">no loop</text><text class="d-ok-t d-b" x="490" y="363">tick ✓</text></svg>
<figcaption>What that one decision cost: the getCid() guard, the SysV semaphore and the duplicate emails all disappear once the timer moves behind the fork.</figcaption>
</figure>

In November 2026 I rewrote the bundle from scratch, starting from the question of *why* all those patches had been needed. I added a lab to the repository (`dev/kiddo/lab`) that runs Kiddo's real `MainSchedule` against a local database, with switches that turn individual safeguards off. The conclusions:

- **The phantom tick is a consequence of registering the timer before `fork()`.** A timer created in the master is inherited by the manager process, which you can see in Swoole's [`manager.cc`](https://github.com/swoole/swoole-src/blob/v6.2.5/src/server/manager.cc). I reproduced it from the v0.2.0 tag. In 0.3 the loop starts **after the fork, in the `WorkerStartedEvent` of worker #0**. The manager never executes application code at all, so the `getCid()` guard and the SysV semaphore are gone.
- **Worker #0 alone doesn't guarantee exclusivity.** With an asynchronous reload Swoole lets the old and the new worker #0 run at the same time. So ownership of the run is held by an atomic PID in shared memory (`Swoole\Atomic\Long`, allocated before the fork), with recovery from a dead owner via `Process::kill($pid, 0)`.
- **I replaced the one-second `Timer::tick` with a chain of `Timer::after`.** Each pass schedules the next one itself: for the nearest due date in the schedule, but no later than `interval`. By definition passes never overlap, and the idle remainder of the schedule doesn't wake the process every second. After an error the retry uses exponential backoff: 1, 2, 4… seconds.
- **The watchdog only reports.** The prototype restarted scheduling while a hanging coroutine was still using the same `MessageGenerator`s. That is dangerous concurrency, even with a limit on abandoned passes. Now the watchdog logs and waits. A persistent hang is detected by the healthcheck, and an external supervisor does the restart. I verified this in Kiddo: a database paused for 7 seconds, a schedule every second, a 2-second watchdog. Exactly one pass entered the outage, the timeout was logged once, and after unpausing scheduling returned to normal.
- **A heartbeat without a database.** Two timestamps in shared memory: the last completed pass and the expected time of the next one. The healthcheck measures *lateness relative to the expected time*, not the time since the last tick, so a loop sleeping for an hour until the next job isn't "dead".
- **`LockRegistry` is no longer modified globally**, and `CoWrapper::defer()` remains as the reset boundary of every pass.

```php
private function arm(int $delayMs, bool $expect): void
{
    if ($expect) {
        $this->heartbeat->expect($this->clock->now()->modify(sprintf('+%d milliseconds', $delayMs)));
    }

    $this->timerId = Timer::after($delayMs, function (): void {
        // CoWrapper::defer() is fatal outside a coroutine - make sure of one rather than assume.
        if (Coroutine::getCid() === -1) {
            Coroutine::create($this->tick(...));

            return;
        }

        $this->tick();
    });
}
```

There is one deliberate trade-off. Symfony offers no public API for getting the next run time, so the adaptive delay reads the private field `MessageGenerator::$waitUntil` through a bound closure. The documentation describes this as a risk on upgrades. If the field disappears, the bundle falls back to polling every second.

Kiddo's configuration after the migration:

```yaml
swoole_bundle_scheduler:
    enabled: true
    interval: 60          # maximum idle sleep; due dates wake the loop earlier
    pre_run: 'App\Infrastructure\Doctrine\SchedulerConnectionGuard'
    watchdog:
        enabled: true
        timeout: '%env(int:SCHEDULER_TICK_TIMEOUT_SECONDS)%'
    health_check:
        enabled: true
        max_silence: '%env(int:HEALTHCHECK_SCHEDULER_MAX_SILENCE_SECONDS)%'
```

## Wrapping the right services

After the pool fix and the new scheduler, one problem remained that no library fix will make go away: **which services need a separate instance per coroutine, and which must not be wrapped.** Automatic detection by the `kernel.reset` tag catches most cases, but not all. Every case it misses is a different class of bug.

The most dangerous was a leak of *data*, not memory. In Symfony `security.token_storage` is a `UsageTrackingTokenStorage`, which doesn't implement `ResetInterface`, so the bundle's detection skipped it. Two parallel requests in one worker could read another user's token. On 19 August 2026 a customer's booking and payment were created on the account of another person who happened to be active at that moment ([d76051b](https://github.com/mleczakm/kiddo/commit/d76051bb)). Since then Kiddo's `stateful_services` list has been explicit, and every entry carries a comment with its justification:

```yaml
swoole:
  platform:
    coroutines:
      enabled: true
      stateful_services:
        - security.token_storage            # no ResetInterface -> missed by auto-detection
        - security.untracked_token_storage
        - form.registry                     # mutable resolution stack -> false "circular reference"
        - ux.twig_component.component_stack # concurrent renders popped each other's components
        - Sentry\SentryBundle\Tracing\HttpClient\TraceableHttpClient.inner
        - DirectoryTree\ImapEngine\MailboxInterface  # one IMAP stream per coroutine
      doctrine_processor_config:
        global_limit: 5
      max_concurrency: 25
```

Each entry is a story of its own:

- **`form.registry`** holds a stack of types being resolved. Shared between coroutines, it produced false "circular reference" errors when forms were rendered concurrently.
- **`ux.twig_component.component_stack`** has no tag, so behind every pooled `ComponentRenderer` a single shared instance of the stack was left. Since `symfony/ux-twig-component` 3.7, `reset()` clears that stack after every request, including under renders that were waiting on the database in other coroutines. Their `pop()` returned `null` ([cec9db5](https://github.com/mleczakm/kiddo/commit/cec9db51)).
- **The IMAP mailbox** has one mutable stream. `reconnect()` in one import closed the stream of another import in mid-work.
- **`doctrine_processor_config.global_limit: 5`**: with a dozen or so processes and a scheduler running every second, no limit exhausted PostgreSQL's `max_connections` within seconds of startup.

There are also the opposite cases, services that **must not** be wrapped:

- `WebProfilerBundle` tags its Twig extension `kernel.reset`, so the bundle proxified it. Compiled templates look the extension up by its real class, so every page in debug mode ended with `Undefined array key ...WebProfilerExtension`. The fix: a compiler pass that removes the tag ([16f6411](https://github.com/mleczakm/kiddo/commit/16f64116)).
- Twig 3.30 introduced `BlockChain`, which rejects templates from outside its own `Environment`. swoole-bundle pooled both `twig` and `twig.form.engine`, and the form engine held a proxy to `twig` instead of the current coroutine's `Environment`. Every form ended with "A block chain cannot contain templates from different Twig environments". Temporarily Kiddo ran a `CoroutineAwareTwigRendererEngine` that bound the engine to the current coroutine's `Environment` ([17b5c1a](https://github.com/mleczakm/kiddo/commit/17b5c1a1)). When upstream did the same ([#419](https://github.com/symfony-swoole/swoole-bundle/pull/419)), the local code went away.
- Resetting `BacktraceDebugDataHolder` in the tick turned out to be a no-op in production, because Doctrine's debug middleware only works with `kernel.debug`. Removing it also let me drop an exception from the pooling ([e488c3a](https://github.com/mleczakm/kiddo/commit/e488c3a8)).

On 15 November 2026 Kiddo moved from the fork to upstream **swoole-bundle 0.35.6** and Swoole 6.2.5 ([80f52c6](https://github.com/mleczakm/kiddo/commit/80f52c6c)). All the fixes that previously lived in the fork are now in the releases.

## The observability without which none of this would have worked

Almost every one of these bugs had one thing in common: **`/health` said everything was fine**. The production LXC host has no cgroup memory accounting, so `docker stats` showed 0 B. I had to build a few things ([983d6e5](https://github.com/mleczakm/kiddo/commit/983d6e56), [1c8f9e5](https://github.com/mleczakm/kiddo/commit/1c8f9e5a)):

- summing `VmRSS` across all processes in the container's PID namespace, plus counters of open descriptors and TCP socket statistics from `/proc/net/sockstat`;
- a `memory_usage` healthcheck with a threshold (1,536 MiB by default) as the last line of defense, returning 503, after which autoheal restarts the container;
- sampling the same numbers every 60 seconds into Sentry metrics, so that a slow leak is a time series rather than a last reading;
- a process-count healthcheck, in case of orphaned processes;
- the scheduler heartbeat described above.

Only with this data was it possible to tell "the pool grows because it has no limit" from "a leak on every request" from "a process hangs and the metrics are frozen".

## Timeline

| When | What |
|---|---|
| May 2025 | Kiddo starts on swoole-bundle; scheduler as `Timer::tick` in a configurator ([#200](https://github.com/symfony-swoole/swoole-bundle/issues/200)) |
| Aug 2025 | Messenger retry/failure for Swoole tasks ([#206](https://github.com/symfony-swoole/swoole-bundle/pull/206)) |
| May–Jul 2026 | `RedispatchMessage`, `with()` → `add()`, `ConnectionEnsurer` |
| 7–10 Aug 2026 | Coroutines: z-engine and `class_alias()` ([z-engine#5](https://github.com/symfony-swoole/z-engine/pull/5)), io_uring, native cURL |
| 13 Aug 2026 | 1 GB RSS → coroutines off → bounded pools → coroutines on |
| 14–25 Aug 2026 | Hanging tick, resetting the tick's services, process crash, phantom tick and duplicate emails |
| 19 Aug 2026 | Security token leaked between users → explicit `stateful_services` |
| 1–2 Sep 2026 | Heartbeat, watchdog; pool leak in `Proxifier` ([#400](https://github.com/symfony-swoole/swoole-bundle/pull/400)), end of `worker_max_request` |
| 3 Sep 2026 | `swoole-bundle-scheduler` 0.1.0 |
| Nov 2026 | Twig 3.30 and UX 3.7 under coroutines; back on upstream 0.35.6; scheduler 0.3.0 |

## What I learned

1. **In long-running PHP every unit-of-work boundary has to be explicit.** An HTTP request, a message, a timer tick: if something creates a coroutine outside the standard path, nobody cleans up after us. Most of the scheduler tick's problems came down to it being the only unit of work without a boundary.
2. **Code that runs before `fork()` lives in every process.** The phantom tick, the duplicate emails, the SysV semaphore and the `getCid()` guard all had one source: where the timer was registered. Moving it behind the fork removed a whole class of bugs together with the code that patched them.
3. **"Memory is growing" is several different problems.** An unbounded pool, a leak on every request and a hanging coroutine holding references look the same on an RSS chart. Telling them apart takes numbers: objects per request, RSS after N requests, the number of processes.
4. **Automatic detection of stateful services is a starting point, not a guarantee.** The most expensive bug in this story, the leak of a user's token, left no trace in memory metrics. An explicit `stateful_services` list with a justification next to every entry is documentation worth maintaining.
5. **A healthcheck that always answers OK is worse than no healthcheck.** Every real hang slipped past `/health` until it started measuring what was actually breaking.
6. **A fix in the library beats a workaround in the application.** A fork with one fix, a regression test and an upstream PR cost more at first, but `ForceStatefulServicesSharedPass` and `CoroutineAwareTwigRendererEngine` no longer exist in Kiddo today. I removed them once the fixes reached the releases.

Swoole with Symfony can be run in production, and it is worth it if you need timers, background jobs and concurrency without separate infrastructure. You just have to accept that the whole application becomes a long-lived program, with all the consequences that brings.
