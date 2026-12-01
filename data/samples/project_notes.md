# Project write-ups (Alex Morgan)

## Payment webhook consumer at Northwind Payments

Problem: the payment provider retried webhooks whenever our endpoint was slow, and during broker rebalances Kafka redelivered messages, so the ledger sometimes recorded the same payment twice. Finance found eleven duplicate entries in one week.

What I built: a Go consumer that writes each webhook to Kafka and processes it exactly once from the ledger's point of view. Every event carries the provider's event id; the consumer inserts it into a processed_events table inside the same PostgreSQL transaction as the ledger write, with a unique constraint, so a redelivered message fails the insert and is acknowledged without side effects.

Trade-offs: I considered Kafka transactions for exactly-once semantics, but the ledger lives in PostgreSQL, so the deduplication had to happen at the database anyway. The unique constraint costs one extra index write per event, which was well within budget at 300 events per second.

Result: zero duplicate ledger entries in the eight weeks after launch, and on-call pages for payment mismatches dropped from about four a week to none.

## Session store migration from PostgreSQL to Redis

Login latency spiked during traffic peaks because every request read the session row from PostgreSQL, competing with heavier queries. I proposed moving sessions to Redis with a 30-minute sliding TTL. I wrote a benchmark with k6 that replayed production-shaped traffic: p95 login latency went from 180 ms to 40 ms. We kept PostgreSQL as a fallback for one release behind a feature flag and removed it after two weeks without incidents. The main risk was losing sessions on a Redis restart; we enabled AOF persistence and accepted that a full Redis loss would log users out.

## Tracing rollout

Incidents took long to diagnose because logs from the API gateway, payments service and ledger service could not be correlated. I added OpenTelemetry tracing to all three services, propagated W3C trace context through Kafka message headers, and exported spans to Grafana Tempo. Mean time to diagnose incidents fell from about 45 minutes to 15 minutes. The hardest part was the Kafka hop: the default instrumentation did not carry context across the consumer, so I wrote a small wrapper that extracts the traceparent header before processing.

## Code-mixed retrieval research

At the Campus AI Lab I worked on search for Hindi-English code-mixed queries such as "kal ka weather kaisa hai". Off-the-shelf English sentence embeddings scored recall@10 of 0.61 on our 2,000-query labelled set. I fine-tuned a multilingual MiniLM model with contrastive loss on 40,000 mined query-passage pairs, using hard negatives from BM25. Recall@10 improved to 0.74. I also compared BM25, dense and hybrid retrieval with reciprocal rank fusion; hybrid was best on rare entity names, dense was best on paraphrases. To cut serving cost I added dynamic batching and int8 quantization with ONNX Runtime, reducing GPU cost by 38% with less than one point of recall lost.

## Realtime transit tracker

A side project that shows live bus arrival predictions. GPS pings from 600 buses stream through Kafka into TimescaleDB. A gradient-boosted model predicts arrival time from recent segment speeds, time of day and weather; on a held-out month its mean absolute error was 1.8 minutes, against 3.1 minutes for the schedule. The first version wrote each ping individually and fell over at 800 pings per second; batching writes into 500-row inserts let a single 4-core VM handle 3,000 pings per second. Predictions are pushed to browsers over WebSockets.

## Study group scheduler

A Next.js and PostgreSQL app used by about 400 students to book study rooms. Room assignment is an interval-scheduling problem: I sort requests by start time and keep a min-heap of room end times, assigning each request to the room that frees up earliest, which minimises the number of rooms needed. Conflicts dropped to zero after the switch from the first-come spreadsheet process.
