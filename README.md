# Legislative Insights MVP

Connectivity harness for the OpenStates v3 API powering the Legislative Insights MVP.

## Prerequisites

- Node.js 20+
- An OpenStates API key stored as `PLURAL_API_KEY` in a local `.env` file

```
PLURAL_API_KEY=your-key-here
```

## Available scripts

```bash
npm run test         # Executes Vitest in CI mode
npm run test:watch   # Watches tests during development
npm run dev          # Starts the Express server with live reload (tsx watch)
npm run build        # Compiles TypeScript to dist/ and copies static assets
npm run start        # Runs the compiled server from dist/app.js
npm run deploy:azure # Builds and deploys the app to Azure App Service (see below)
```

## Tests

Connectivity tests live in `tests/openstates/bills.spec.ts`. They exercise:

- Fetching recent bills for a jurisdiction with classification filters
- Handling unauthorized requests (invalid API key)

The suite automatically skips if `OPENSTATES_API_KEY` is not provided. The tests hit the live OpenStates API, so expect occasional rate limits; the client retries up to three times with `Retry-After` backoff.

## Running the dashboard UI

1. Ensure your `.env` file exposes `PLURAL_API_KEY`.
2. Start the server:

```bash
npm run dev
```

3. Visit <http://localhost:3000> to load the dashboard, where you can:
	- Search bills by jurisdiction (required), keyword, session, and classification, with pagination controls.
	- View full bill dossiers (actions, sponsors, deep links) via the `/api/bills/:billId` endpoint.
	- Explore the legislator directory using `/api/people`, filtering by party, chamber, district, or name.

If the API key is missing or invalid, the surface displays an actionable status message pulled from the backend.

## Azure deployment automation

With the Azure CLI logged in (`az login`) and `PLURAL_API_KEY` exported locally, you can deploy with a single command:

```bash
PLURAL_API_KEY=your-openstates-key npm run deploy:azure
```

The helper script performs the following:

- Installs dependencies, builds the project, and produces a zip payload.
- Creates (or reuses) the resource group, Linux App Service plan, and Node 20 Web App.
- Persists the generated Web App name in `.azure/webapp-name` so subsequent runs reuse the same hostname.
- Sets `PLURAL_API_KEY` and `NODE_ENV=production` as App Service settings.
- Deploys the zip bundle via `az webapp deploy` and prints the final site URL.

You can override defaults with environment variables such as `AZURE_RESOURCE_GROUP`, `AZURE_LOCATION`, `AZURE_PLAN_NAME`, or `AZURE_WEBAPP_NAME` before running the script.
