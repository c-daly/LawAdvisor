# Legislative Insights MVP

Connectivity harness for the OpenStates v3 API powering the Legislative Insights MVP.

## Prerequisites

- Node.js 20+
- An OpenStates API key stored as `OPENSTATES_API_KEY` in a local `.env` file
- A Gemini API key stored as `GEMINI_API_KEY`
- (Optional) Override the default Gemini model and API version using `GEMINI_MODEL` and `GEMINI_API_VERSION`

```
OPENSTATES_API_KEY=your-openstates-key
GEMINI_API_KEY=your-gemini-key
GEMINI_MODEL=gemini-1.5-pro-latest
GEMINI_API_VERSION=v1beta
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

Connectivity tests live in `tests/openstates/bills.spec.ts` and `tests/conversations/gemini.live.spec.ts`. They exercise:

- Fetching recent bills for a jurisdiction with classification filters
- Handling unauthorized requests (invalid API key)
- Verifying the configured Gemini model can generate content via the live API

The suite automatically skips each group if its required API key is missing. Expect occasional rate limits from OpenStates despite the built-in retry policy; Gemini failures—such as an invalid model name or incompatible API version—fail the live spec immediately, with guidance pointing to <https://ai.google.dev/api/rest/generativelanguage/models.list> to confirm supported combinations. When using function calling or tools, keep `GEMINI_API_VERSION` at `v1beta`; the stable `v1` endpoint currently omits tool support and will cause a schema error.

## Running the dashboard UI

1. Ensure your `.env` file exposes `OPENSTATES_API_KEY`.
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

With the Azure CLI logged in (`az login`) and `OPENSTATES_API_KEY` exported locally, you can deploy with a single command:

```bash
OPENSTATES_API_KEY=your-openstates-key npm run deploy:azure
```

The helper script performs the following:

- Installs dependencies, builds the project, and produces a zip payload.
- Creates (or reuses) the resource group, Linux App Service plan, and Node 20 Web App.
- Persists the generated Web App name in `.azure/webapp-name` so subsequent runs reuse the same hostname.
- Sets `OPENSTATES_API_KEY` and `NODE_ENV=production` as App Service settings.
- Deploys the zip bundle via `az webapp deploy` and prints the final site URL.

You can override defaults with environment variables such as `AZURE_RESOURCE_GROUP`, `AZURE_LOCATION`, `AZURE_PLAN_NAME`, or `AZURE_WEBAPP_NAME` before running the script.
