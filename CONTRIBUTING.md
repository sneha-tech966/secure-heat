# Contributing to Secure-Heat

Thank you for contributing!

## Running Tests

Use Docker Compose for reproducible test runs:

```powershell
docker compose -f docker-compose.test.yml run --rm --build backend-tests
docker compose -f docker-compose.test.yml run --rm --build frontend-tests
docker compose -f docker-compose.test.yml down -v
```

## Guidelines

- Keep TypeScript (`npm run typecheck`) clean in both `backend/` and `frontend/`.
- Never commit `.env` files, real secrets, or generated credentials.
- Preserve the ingestion pipeline order and fail-safe invariants.
