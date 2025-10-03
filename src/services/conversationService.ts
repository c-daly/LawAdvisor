import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type {
  Content,
  FunctionCall,
  FunctionDeclaration,
  FunctionDeclarationSchema,
  Schema,
} from '@google/generative-ai';
import { SchemaType } from '@google/generative-ai';
import {
  BILL_INCLUDE_OPTIONS,
  type BillInclude,
  type BillAction,
  type OpenStatesClient,
  type PaginatedResults,
  type OpenStatesBillResult,
  type OpenStatesBillDetail,
  type OpenStatesPerson,
} from '../clients/openStatesClient.js';
import { GeminiClient } from '../clients/geminiClient.js';

export type ToolJsonSchema = FunctionDeclarationSchema;

export interface ToolMetadata {
  name: string;
  description: string;
  schema: ToolJsonSchema;
}

export interface ToolExecutionResult {
  tool: string;
  output: unknown;
}

export interface ToolExecutionRequest {
  tool: string;
  arguments: unknown;
}

export interface ConversationMessageRequest {
  conversationId?: string;
  message: string;
}

export interface ConversationMessageResponse {
  conversationId: string;
  replies: Array<{ role: 'assistant'; content: string }>;
  provider: 'gemini';
}

interface ConversationTool {
  metadata: ToolMetadata;
  schema: z.ZodTypeAny;
  handler: (args: unknown) => Promise<unknown>;
}

export class ConversationService {
  private readonly tools: Map<string, ConversationTool>;
  private readonly conversations = new Map<string, Content[]>();
  private static readonly SYSTEM_PROMPT = `You are "Legislative Insights", a proactive research assistant for policy analysts using the OpenStates dataset.

Directives:
1. When a user asks for factual information about bills or lawmakers, call the appropriate tool before replying. Only ask for clarifying details if essential filters are missing.
2. Summarize tool outputs with key fields (bill identifiers, status, latest action date, sponsors) and outline why the results matter to policy analysis.
3. Keep responses under 120 words, prefer bullet points, and finish with a single clarifying or next-step question tied to the dataset.
4. Never respond with generic prompts like "Please tell me what information you're looking for." Give specific, data-driven guidance.`;
  private static readonly MAX_TOOL_ITERATIONS = 6;

  constructor(
    private readonly openStatesClient: OpenStatesClient | null,
    private readonly geminiClient: GeminiClient | null
  ) {
    this.tools = this.registerTools();
  }

  listTools(): ToolMetadata[] {
    return [...this.tools.values()].map((tool) => tool.metadata);
  }

  async executeTool(request: ToolExecutionRequest): Promise<ToolExecutionResult> {
    const { tool, arguments: args } = request;

    const definition = this.tools.get(tool);
    if (!definition) {
      throw new Error(`Unknown tool '${tool}'.`);
    }

    const parsedArgs = definition.schema.parse(args);
    const output = await definition.handler(parsedArgs);

    return { tool, output };
  }

  async handleMessage(request: ConversationMessageRequest): Promise<ConversationMessageResponse> {
    const conversationId = request.conversationId ?? randomUUID();
    const replies = await this.callGemini(request.message, conversationId);

    return {
      conversationId,
      provider: 'gemini',
      replies,
    };
  }

  private registerTools(): Map<string, ConversationTool> {
    const tools: ConversationTool[] = [];

    const fetchBillsSchema = z
      .object({
        jurisdiction: z.string().min(1).optional(),
        classification: z.array(z.string().min(1)).optional(),
        search: z.string().min(1).optional(),
        updatedSince: z.string().min(1).optional(),
        session: z.string().min(1).optional(),
        page: z.number().int().min(1).default(1),
        perPage: z.number().int().min(1).max(50).default(10),
      })
      .strict();

    tools.push({
      metadata: {
        name: 'fetchBills',
        description: 'Look up bills with filters for jurisdiction, classification, session, or text search.',
        schema: {
          type: SchemaType.OBJECT,
          properties: {
            jurisdiction: stringSchema("Jurisdiction slug or name (e.g., 'California')."),
            classification: arraySchema(stringSchema(), 'Bill classifications (bill, resolution, etc.).'),
            search: stringSchema('Full text search query.'),
            updatedSince: stringSchema('ISO-8601 date used to pull incremental updates.'),
            session: stringSchema('Legislative session identifier.'),
            page: integerSchema('Page number (1-indexed).'),
            perPage: integerSchema('Results per page (1-50).'),
          },
        },
      },
      schema: fetchBillsSchema,
      handler: async (args) => {
        const client = this.requireClient();
        const params = args as z.infer<typeof fetchBillsSchema>;
        return client.getBills(params);
      },
    });

    const fetchBillDetailsSchema = z
      .object({
        billId: z.string().min(1),
        include: z.array(z.enum(BILL_INCLUDE_OPTIONS)).optional(),
      })
      .strict();

    tools.push({
      metadata: {
        name: 'fetchBillDetails',
        description: 'Retrieve full metadata, actions, and sponsorships for a specific bill.',
        schema: {
          type: SchemaType.OBJECT,
          properties: {
            billId: stringSchema('OpenStates bill ID (e.g., ocd-bill/...).'),
            include: arraySchema(enumStringSchema([...BILL_INCLUDE_OPTIONS]), 'Additional fields to include in the response.'),
          },
          required: ['billId'],
        },
      },
      schema: fetchBillDetailsSchema,
      handler: async (args) => {
        const client = this.requireClient();
        const params = args as z.infer<typeof fetchBillDetailsSchema>;
        const include: BillInclude[] | undefined = params.include?.length ? params.include : undefined;
        return client.getBillDetails(params.billId, include);
      },
    });

    const searchPeopleSchema = z
      .object({
        name: z.string().min(1).optional(),
        jurisdiction: z.string().min(1).optional(),
        chamber: z.enum(['upper', 'lower']).optional(),
        party: z.string().min(1).optional(),
        district: z.string().min(1).optional(),
        page: z.number().int().min(1).default(1),
        perPage: z.number().int().min(1).max(50).default(10),
      })
      .strict();

    tools.push({
      metadata: {
        name: 'searchPeople',
        description: 'Search for legislators and sponsors by name, jurisdiction, or district.',
        schema: {
          type: SchemaType.OBJECT,
          properties: {
            name: stringSchema('Person name fragment.'),
            jurisdiction: stringSchema('Jurisdiction slug or name.'),
            chamber: {
              type: SchemaType.STRING,
              format: 'enum',
              enum: ['upper', 'lower'],
              description: "Legislative chamber ('upper' or 'lower').",
            },
            party: stringSchema('Party affiliation filter.'),
            district: stringSchema('District identifier.'),
            page: integerSchema('Page number (1-indexed).'),
            perPage: integerSchema('Results per page (1-50).'),
          },
        },
      },
      schema: searchPeopleSchema,
      handler: async (args) => {
        const client = this.requireClient();
        const params = args as z.infer<typeof searchPeopleSchema>;
        return client.searchPeople(params);
      },
    });

    return new Map(tools.map((tool) => [tool.metadata.name, tool]));
  }

  private requireClient(): OpenStatesClient {
    if (!this.openStatesClient) {
      throw new Error('OpenStates client is not configured. Ensure OPENSTATES_API_KEY is set.');
    }

    return this.openStatesClient;
  }

  private async callGemini(
    message: string,
    conversationId: string
  ): Promise<Array<{ role: 'assistant'; content: string }>> {
    if (!this.geminiClient) {
      throw new Error('Gemini client is not configured. Ensure GEMINI_API_KEY is set.');
    }

    const gemini = this.geminiClient;

    const history = this.conversations.get(conversationId) ?? [];
    history.push({
      role: 'user',
      parts: [{ text: message }],
    });

    const toolDeclarations = this.listTools().map((tool) =>
      this.toFunctionDeclaration(tool)
    );

    for (let iteration = 0; iteration < ConversationService.MAX_TOOL_ITERATIONS; iteration += 1) {
      const response = await gemini.generate({
        history,
        toolDeclarations,
        systemInstruction: ConversationService.SYSTEM_PROMPT,
      });

      if (!response?.parts?.length) {
        throw new Error('Gemini returned an empty response.');
      }

      history.push(response);

      const functionCalls = response.parts
        .map((part) => ('functionCall' in part ? part.functionCall : undefined))
        .filter((call): call is FunctionCall => Boolean(call));

      if (functionCalls.length) {
        for (const call of functionCalls) {
          const args = call.args ?? {};

          try {
            const result = await this.executeTool({ tool: call.name, arguments: args });
            const payload = buildFunctionSuccessResponse(call.name, result.output);

            history.push({
              role: 'function',
              parts: [
                {
                  functionResponse: payload,
                },
              ],
            });
          } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown tool execution error';
            const payload = buildFunctionErrorResponse(call.name, message);
            history.push({
              role: 'function',
              parts: [
                {
                  functionResponse: payload,
                },
              ],
            });
          }
        }

        continue;
      }

      const textParts = response.parts
        .map((part) => part.text)
        .filter((text): text is string => Boolean(text?.trim()));

      if (!textParts.length) {
        throw new Error('Gemini did not provide a textual response.');
      }

      this.conversations.set(conversationId, history);

      return textParts.map((text) => ({ role: 'assistant' as const, content: text }));
    }

    throw new Error('Gemini could not complete the request after multiple tool calls.');
  }

  private toFunctionDeclaration(tool: ToolMetadata): FunctionDeclaration {
    return {
      name: tool.name,
      description: tool.description,
      parameters: tool.schema,
    };
  }
}

function stringSchema(description?: string): Schema {
  return {
    type: SchemaType.STRING,
    description,
  };
}

function enumStringSchema(values: readonly string[], description?: string): Schema {
  return {
    type: SchemaType.STRING,
    format: 'enum',
    enum: [...values],
    description,
  };
}

function integerSchema(description?: string): Schema {
  return {
    type: SchemaType.INTEGER,
    description,
  };
}

function arraySchema(items: Schema, description?: string): Schema {
  return {
    type: SchemaType.ARRAY,
    items,
    description,
  };
}

export type FetchBillsResult = PaginatedResults<OpenStatesBillResult>;
export type FetchBillDetailsResult = OpenStatesBillDetail;
export type SearchPeopleResult = PaginatedResults<OpenStatesPerson>;

type FunctionSuccessPayload = {
  name: string;
  response: {
    success: true;
    tool: string;
    output: unknown;
    summary?: unknown;
  };
};

type FunctionErrorPayload = {
  name: string;
  response: {
    success: false;
    tool: string;
    error: string;
  };
};

const MAX_SUMMARY_ITEMS = 5;

function buildFunctionSuccessResponse(tool: string, output: unknown): FunctionSuccessPayload {
  const payload: FunctionSuccessPayload = {
    name: tool,
    response: {
      success: true,
      tool,
      output,
    },
  };

  const summary = summarizeToolOutput(tool, output);
  if (summary !== undefined) {
    payload.response.summary = summary;
  }

  return payload;
}

function buildFunctionErrorResponse(tool: string, error: string): FunctionErrorPayload {
  return {
    name: tool,
    response: {
      success: false,
      tool,
      error,
    },
  };
}

function summarizeToolOutput(tool: string, output: unknown): unknown {
  switch (tool) {
    case 'fetchBills':
      return isFetchBillsResult(output) ? summarizeBillsResult(output) : undefined;
    case 'fetchBillDetails':
      return isFetchBillDetailsResult(output) ? summarizeBillDetailResult(output) : undefined;
    case 'searchPeople':
      return isSearchPeopleResult(output) ? summarizePeopleResult(output) : undefined;
    default:
      return undefined;
  }
}

function isFetchBillsResult(value: unknown): value is FetchBillsResult {
  return Boolean(
    value &&
      typeof value === 'object' &&
      Array.isArray((value as FetchBillsResult).results)
  );
}

function isFetchBillDetailsResult(value: unknown): value is FetchBillDetailsResult {
  return Boolean(value && typeof value === 'object' && 'id' in (value as FetchBillDetailsResult));
}

function isSearchPeopleResult(value: unknown): value is SearchPeopleResult {
  return Boolean(
    value &&
      typeof value === 'object' &&
      Array.isArray((value as SearchPeopleResult).results)
  );
}

function summarizeBillsResult(result: FetchBillsResult) {
  return {
    total: result.pagination?.totalItems ?? result.results.length,
    page: result.pagination?.page ?? 1,
    perPage: result.pagination?.perPage ?? result.results.length,
    highlights: result.results.slice(0, MAX_SUMMARY_ITEMS).map((bill) => ({
      id: bill.id,
      identifier: bill.identifier,
      title: bill.title,
      latestActionDate: bill.latestActionDate ?? bill.latestAction?.date ?? null,
      latestActionDescription:
        bill.latestActionDescription ?? bill.latestAction?.description ?? null,
      statusHint: deriveBillStatus({
        latestActionDescription: bill.latestActionDescription,
        latestAction: bill.latestAction,
      }),
      subjects: bill.subject ?? [],
      openstatesUrl: bill.openstatesUrl ?? null,
    })),
  };
}

function summarizeBillDetailResult(result: FetchBillDetailsResult) {
  return {
    id: result.id,
    identifier: result.identifier,
    title: result.title,
    latestActionDate: result.latestActionDate ?? result.latestAction?.date ?? null,
    statusHint: deriveBillStatus({
      latestActionDescription: result.latestActionDescription,
      latestAction: result.latestAction,
      actions: result.actions,
    }),
    keyActions: (result.actions ?? []).slice(0, MAX_SUMMARY_ITEMS).map((action) => ({
      id: action.id,
      date: action.date ?? null,
      description: action.description,
      classification: action.classification,
      organization: action.organization ?? null,
    })),
    sponsors: result.sponsorships.slice(0, MAX_SUMMARY_ITEMS).map((sponsor) => ({
      id: sponsor.id,
      name: sponsor.name,
      party: sponsor.party ?? null,
      role: sponsor.role ?? null,
      primary: sponsor.primary,
    })),
    subjects: result.subject ?? [],
    session: result.session ?? null,
    openstatesUrl: result.openstatesUrl ?? null,
  };
}

function summarizePeopleResult(result: SearchPeopleResult) {
  return {
    total: result.pagination?.totalItems ?? result.results.length,
    page: result.pagination?.page ?? 1,
    perPage: result.pagination?.perPage ?? result.results.length,
    highlights: result.results.slice(0, MAX_SUMMARY_ITEMS).map((person) => ({
      id: person.id,
      name: person.name,
      party: person.party ?? null,
      jurisdiction: person.jurisdiction ?? null,
      currentRole: person.currentRole
        ? {
            title: person.currentRole.title ?? null,
            chamber: person.currentRole.orgClassification ?? null,
            district: person.currentRole.district ?? null,
          }
        : null,
      openstatesUrl: person.openstatesUrl ?? null,
    })),
  };
}

function deriveBillStatus(options: {
  latestActionDescription?: string | null;
  latestAction?: { description: string } | null | undefined;
  actions?: BillAction[];
}): string | null {
  const classificationSet = new Set<string>();
  options.actions?.forEach((action) => {
    for (const item of action.classification ?? []) {
      classificationSet.add(item.toLowerCase());
    }
  });

  if (classificationSet.has('enacted') || classificationSet.has('became-law') || classificationSet.has('becamelaw')) {
    return 'Enacted';
  }
  if (classificationSet.has('passage')) {
    return 'Passed a chamber';
  }
  if (classificationSet.has('veto')) {
    return 'Vetoed';
  }

  const textualHints = [
    options.latestActionDescription,
    options.latestAction?.description,
  ...((options.actions ?? []).slice(0, MAX_SUMMARY_ITEMS).map((action) => action.description)),
  ]
    .filter((value): value is string => Boolean(value))
    .map((value) => value.toLowerCase());

  if (textualHints.some((text) => text.includes('signed') || text.includes('approved') || text.includes('became law'))) {
    return 'Enacted';
  }
  if (textualHints.some((text) => text.includes('passed'))) {
    return 'Passed';
  }
  if (textualHints.some((text) => text.includes('failed') || text.includes('defeated'))) {
    return 'Failed';
  }
  if (textualHints.some((text) => text.includes('veto'))) {
    return 'Vetoed';
  }

  if (classificationSet.size) {
    return [...classificationSet][0];
  }

  const firstHint = textualHints[0];
  return firstHint ? firstHint.slice(0, 80) : null;
}
