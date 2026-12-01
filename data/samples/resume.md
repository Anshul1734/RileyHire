Alex Morgan
alex.morgan@example.com | github.com/alexmorgan-dev | Bengaluru, India

SUMMARY
Final-year computer science student focused on backend systems and applied machine learning. Enjoys building reliable services and measuring them.

EXPERIENCE
Software Engineering Intern, Northwind Payments (May 2026 - Aug 2026)
• Built an idempotent payment-webhook consumer in Go with Kafka, eliminating duplicate ledger entries during broker retries
• Moved session storage from PostgreSQL to Redis, cutting p95 login latency from 180 ms to 40 ms
• Added OpenTelemetry tracing across three services, which reduced mean time to diagnose incidents from 45 to 15 minutes
• Wrote load tests with k6 that found a connection-pool bottleneck before the festival sale traffic peak

Machine Learning Research Assistant, Campus AI Lab (Jan 2026 - Apr 2026)
• Fine-tuned a sentence-embedding model for Hindi-English code-mixed queries, improving recall@10 from 0.61 to 0.74
• Built an evaluation harness that compared BM25, dense and hybrid retrieval on 2,000 labelled queries
• Reduced GPU inference cost by 38% with dynamic batching and int8 quantization

Teaching Assistant, Data Structures and Algorithms (Aug 2025 - Dec 2025)
• Ran weekly problem-solving sessions for 60 students on graphs, dynamic programming and heaps
• Wrote an autograder in Python that ran student submissions in sandboxed containers

PROJECTS
Realtime Transit Tracker
• Streams bus GPS pings through Kafka into TimescaleDB and serves arrival predictions over WebSockets
• Gradient-boosted arrival-time model with mean absolute error of 1.8 minutes on a held-out month
• Handles 3,000 pings per second on a single 4-core VM after batching database writes

Open-source contribution: Vector Search Library
• Implemented payload filtering for an HNSW index and added benchmarks for filtered search
• Merged pull request reduced filtered query latency by 22% on the project's benchmark suite

Study Group Scheduler
• Next.js and PostgreSQL app used by 400 students; interval-scheduling algorithm assigns rooms with no overlaps

EDUCATION
B.Tech in Computer Science and Engineering, Indian Institute of Technology (2022 - 2026), CGPA 8.7/10
Relevant coursework: Distributed Systems, Machine Learning, Information Retrieval, Database Systems

SKILLS
Languages: Go, Python, TypeScript, SQL, C++
Systems: PostgreSQL, Redis, Kafka, Docker, Kubernetes, OpenTelemetry, Prometheus
ML: PyTorch, scikit-learn, sentence-transformers, ONNX Runtime

ACHIEVEMENTS
• Finalist, national inter-college hackathon (2025) for an offline-first health records app
• Codeforces Expert (max rating 1720)
