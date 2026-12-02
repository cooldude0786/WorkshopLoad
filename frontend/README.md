# URL Shortener Workshop Frontend

This is a small React + Vite frontend for the workshop's existing Express API. It uses the backend's `/write` endpoint to store a long URL and `/read` to exercise the read path and display latency.

## Run locally

From this directory:

```bash
npm install
npm run dev
```

The app reads its API base URL from `VITE_API_URL` in `.env`:

```text
VITE_API_URL=http://localhost:3000
```

When switching to V1, for example, edit it to:

```text
VITE_API_URL=http://localhost:80
```

Restart the Vite dev server after changing `.env`.

## CORS

The Express backend allows requests from the local Vite origin, `http://localhost:5173`, by default. To use another frontend origin, set `FRONTEND_ORIGIN` in the backend environment. Multiple origins can be supplied as a comma-separated list.

The backend generates a real six-character code and returns a link such as `http://localhost:3000/r/abc123`. Opening that link redirects to the stored destination. The `/read` endpoint remains the simple newest-row read path used for workshop load testing.
