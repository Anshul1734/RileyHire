#!/bin/sh
# Start command for single-service hosts such as Render: apply pending database migrations,
# then start the API and workers. docker compose runs migrations in its own service instead.
# A script rather than an inline `sh -c "..."`, because Render passes the quotes through literally.
set -e
npx prisma migrate deploy
exec node --import ./dist/instrumentation.js dist/main.js
