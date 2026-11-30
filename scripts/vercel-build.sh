#!/bin/sh
# Vercel build for CronSlot (project root apps/web; this runs from the repo root).
# Railway ran migrations on every boot; on Vercel they run here, before production builds only,
# so preview builds never change the shared database.
set -e
export NODE_OPTIONS=--max-old-space-size=6144

if [ "$VERCEL_ENV" = "production" ]; then
  yarn prisma migrate deploy
fi

yarn workspace @calcom/trpc run build
yarn workspace @calcom/embed-core run build
yarn workspace @calcom/web run copy-app-store-static
yarn workspace @calcom/web run build
