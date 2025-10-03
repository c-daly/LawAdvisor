import cors from 'cors';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from 'dotenv';
import {
  OpenStatesClient,
  OpenStatesError,
  OpenStatesBillResult,
  OpenStatesBillDetail,
  OpenStatesPerson,
  BillInclude,
  BILL_INCLUDE_OPTIONS,
  BillAction,
  BillSponsorship,
} from './clients/openStatesClient.js';
import { GeminiClient } from './clients/geminiClient.js';
import { ConversationService } from './services/conversationService.js';
import { createConversationRouter } from './routes/conversations.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

config();

const app = express();
const port = Number(process.env.PORT ?? 3000);

app.use(cors());
app.use(express.json());

const client = initializeOpenStatesClient();
const gemini = initializeGeminiClient();

const conversationService = new ConversationService(client, gemini);

app.get('/api/healthz', (_req, res) => {
  res.json({
    status: 'ok',
    hasApiKey: true,
  });
});

app.use('/api/conversations', createConversationRouter(conversationService));

app.get('/api/bills', async (req, res) => {
  if (!client) {
    return res.status(503).json({
      message: 'OpenStates client not initialized. Provide an API key and restart the server.',
    });
  }

  const classificationParam = req.query.classification;
  const classification = Array.isArray(classificationParam)
    ? classificationParam.map(String)
    : classificationParam
    ? [String(classificationParam)]
    : undefined;

  const page = toInteger(req.query.page, 1);
  const perPage = clampPerPage(req.query.perPage);

  try {
    const { results, pagination } = await client.getBills({
      jurisdiction: req.query.jurisdiction ? String(req.query.jurisdiction) : undefined,
      updatedSince: req.query.updatedSince ? String(req.query.updatedSince) : undefined,
      session: req.query.session ? String(req.query.session) : undefined,
      search: req.query.search ? String(req.query.search) : undefined,
      classification,
      page,
      perPage,
    });

    res.json({
      results: results.map(normalizeBillSummary),
      pagination,
    });
  } catch (error) {
    return handleOpenStatesFailure(res, error);
  }
});

app.get('/api/bills/:billId', async (req, res) => {
  if (!client) {
    return res.status(503).json({
      message: 'OpenStates client not initialized. Provide an API key and restart the server.',
    });
  }

  try {
    const detail = await client.getBillDetails(req.params.billId, parseBillIncludes(req.query.include));
    res.json(normalizeBillDetail(detail));
  } catch (error) {
    return handleOpenStatesFailure(res, error);
  }
});

app.get('/api/people', async (req, res) => {
  if (!client) {
    return res.status(503).json({
      message: 'OpenStates client not initialized. Provide an API key and restart the server.',
    });
  }

  const page = toInteger(req.query.page, 1);
  const perPage = clampPerPage(req.query.perPage);

  try {
    const { results, pagination } = await client.searchPeople({
      name: req.query.name ? String(req.query.name) : undefined,
      jurisdiction: req.query.jurisdiction ? String(req.query.jurisdiction) : undefined,
      chamber: req.query.chamber ? (String(req.query.chamber) as 'upper' | 'lower') : undefined,
      party: req.query.party ? String(req.query.party) : undefined,
      district: req.query.district ? String(req.query.district) : undefined,
      page,
      perPage,
    });

    res.json({
      results: results.map(normalizePersonSummary),
      pagination,
    });
  } catch (error) {
    return handleOpenStatesFailure(res, error);
  }
});

const publicDir = path.resolve(__dirname, '../public');
app.use(express.static(publicDir));

app.use((req, res, next) => {
  if (req.method === 'GET' && !req.path.startsWith('/api')) {
    return res.sendFile(path.join(publicDir, 'index.html'));
  }
  next();
});

app.listen(port, () => {
  console.log(`Legislative Insights server listening on http://localhost:${port}`);
});

function toInteger(value: unknown, fallback: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  const floored = Math.floor(parsed);
  return floored > 0 ? floored : fallback;
}

function clampPerPage(value: unknown, fallback = 10): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  const floored = Math.floor(parsed);
  if (floored < 1) return 1;
  if (floored > 50) return 50;
  return floored;
}

const BILL_INCLUDE_SET = new Set<BillInclude>(BILL_INCLUDE_OPTIONS);

function parseBillIncludes(value: unknown): BillInclude[] | undefined {
  if (!value) return undefined;
  const raw = Array.isArray(value) ? value : [value];
  const includes = raw
    .map(String)
    .filter((candidate): candidate is BillInclude => BILL_INCLUDE_SET.has(candidate as BillInclude));
  return includes.length ? includes : undefined;
}

function normalizeBillSummary(bill: OpenStatesBillResult) {
  return {
    id: bill.id,
    identifier: bill.identifier,
    title: bill.title,
    classification: bill.classification ?? [],
    subject: bill.subject ?? [],
    session: bill.session ?? null,
    jurisdiction: bill.jurisdiction?.name ?? null,
    fromOrganization: bill.fromOrganization?.name ?? null,
    firstActionDate: bill.firstActionDate ?? null,
    latestActionDate: bill.latestActionDate ?? null,
    latestActionDescription: bill.latestActionDescription ?? bill.latestAction?.description ?? null,
    latestAction: bill.latestAction ?? null,
    openstatesUrl: bill.openstatesUrl ?? null,
  };
}

function normalizeBillDetail(detail: OpenStatesBillDetail) {
  return {
    ...normalizeBillSummary(detail),
  actions: detail.actions.map((action: BillAction) => ({
      id: action.id,
      description: action.description,
      date: action.date ?? null,
      organization: action.organization ?? null,
      classification: action.classification,
    })),
  sponsorships: detail.sponsorships.map((sponsor: BillSponsorship) => ({
      id: sponsor.id,
      name: sponsor.name,
      classification: sponsor.classification ?? null,
      party: sponsor.party ?? null,
      role: sponsor.role ?? null,
      primary: sponsor.primary,
    })),
  };
}

function normalizePersonSummary(person: OpenStatesPerson) {
  return {
    id: person.id,
    name: person.name,
    party: person.party ?? null,
    email: person.email ?? null,
    image: person.image ?? null,
    jurisdiction: person.jurisdiction ?? null,
    currentRole: person.currentRole
      ? {
          title: person.currentRole.title ?? null,
          orgClassification: person.currentRole.orgClassification ?? null,
          district: person.currentRole.district ?? null,
          divisionId: person.currentRole.divisionId ?? null,
        }
      : null,
    openstatesUrl: person.openstatesUrl ?? null,
  };
}

function handleOpenStatesFailure(res: express.Response, error: unknown) {
  if (error instanceof OpenStatesError) {
    const openStatesError = error as OpenStatesError;
    if (openStatesError.retryAfterMs) {
      res.setHeader('Retry-After', Math.ceil(openStatesError.retryAfterMs / 1000));
    }
    return res.status(openStatesError.status ?? 500).json({ message: openStatesError.message });
  }

  console.error('[OpenStates] Unexpected failure:', error);
  return res.status(500).json({ message: 'Unexpected server error querying OpenStates.' });
}

function initializeOpenStatesClient(): OpenStatesClient {
  try {
    return new OpenStatesClient();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error('[OpenStates] Failed to initialize client:', message);
    throw error;
  }
}

function initializeGeminiClient(): GeminiClient {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.error('[Gemini] GEMINI_API_KEY is required to start the server.');
    process.exit(1);
  }

  const modelName = process.env.GEMINI_MODEL ?? 'gemini-1.5-pro-latest';
  const apiVersion = process.env.GEMINI_API_VERSION ?? 'v1beta';

  try {
    return new GeminiClient(apiKey, modelName, apiVersion);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error('[Gemini] Failed to initialize client:', message);
    throw error;
  }
}
