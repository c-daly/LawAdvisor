import { describe, expect, it, vi } from 'vitest';
import type { Content } from '@google/generative-ai';
import { ConversationService } from '../../src/services/conversationService.js';
import type { OpenStatesClient } from '../../src/clients/openStatesClient.js';
import type { GeminiClient } from '../../src/clients/geminiClient.js';

const createStubClient = () => {
  return {
    getBills: vi.fn().mockResolvedValue({
      results: [{ id: 'bill-1', identifier: 'HB 1', title: 'Test Bill' }],
      pagination: { page: 1, perPage: 10 },
    }),
    getBillDetails: vi.fn().mockResolvedValue({
      id: 'bill-1',
      identifier: 'HB 1',
      title: 'Test Bill',
      actions: [],
      sponsorships: [],
    }),
    searchPeople: vi.fn().mockResolvedValue({
      results: [{ id: 'person-1', name: 'Jane Doe' }],
      pagination: { page: 1, perPage: 10 },
    }),
  } as unknown as OpenStatesClient;
};

const createStubGemini = (texts: string[]): GeminiClient => {
  const content: Content = {
    role: 'model',
    parts: texts.map((text) => ({ text })),
  };

  return {
    generate: vi.fn().mockResolvedValue(content),
  } as unknown as GeminiClient;
};

const createSequenceGemini = (responses: Content[]) => {
  const queue = [...responses];
  const generate = vi.fn().mockImplementation(async () => queue.shift() ?? null);
  return {
    client: { generate } as unknown as GeminiClient,
    mock: generate,
  };
};

const createEmptyGemini = (): GeminiClient => {
  const content: Content = {
    role: 'model',
    parts: [],
  };
  return {
    generate: vi.fn().mockResolvedValue(content),
  } as unknown as GeminiClient;
};

describe('ConversationService', () => {
  it('returns tool metadata', () => {
    const service = new ConversationService(createStubClient(), createStubGemini(['hi']));
    const tools = service.listTools();

    expect(tools).toHaveLength(3);
    const toolNames = tools.map((tool) => tool.name);
    expect(toolNames).toEqual(expect.arrayContaining(['fetchBills', 'fetchBillDetails', 'searchPeople']));
  });

  it('rejects tool execution when OpenStates client is unavailable', async () => {
    const service = new ConversationService(null, createStubGemini(['hi']));

    await expect(
      service.executeTool({ tool: 'fetchBills', arguments: { jurisdiction: 'California' } })
    ).rejects.toThrow(/OpenStates client is not configured/i);
  });

  it('executes fetchBills tool with validated arguments', async () => {
  const stubClient = createStubClient();
  const service = new ConversationService(stubClient, createStubGemini(['Gemini response']));

    const result = await service.executeTool({
      tool: 'fetchBills',
      arguments: { jurisdiction: 'California', perPage: 5 },
    });

    expect(result.tool).toBe('fetchBills');
    expect(result.output).toMatchObject({ pagination: { page: 1, perPage: 10 } });
  });

  it('throws when Gemini client is not configured', async () => {
    const service = new ConversationService(createStubClient(), null);

    await expect(service.handleMessage({ message: 'Hello there' })).rejects.toThrow(
      /Gemini client is not configured/i
    );
  });

  it('returns Gemini responses when the client is configured', async () => {
    const gemini = createStubGemini(['Gemini says hello']);
    const service = new ConversationService(createStubClient(), gemini);

    const response = await service.handleMessage({ message: 'Hello there' });

    expect(response.provider).toBe('gemini');
    expect(response.replies).toEqual([
      {
        role: 'assistant',
        content: 'Gemini says hello',
      },
    ]);
  });

  it('throws when Gemini returns no textual content', async () => {
    const gemini = createStubGemini(['   ']);
    const service = new ConversationService(createStubClient(), gemini);

    await expect(service.handleMessage({ message: 'Hello there' })).rejects.toThrow(
      /Gemini did not provide a textual response/i
    );
  });

  it('throws when Gemini returns an empty response', async () => {
    const gemini = createEmptyGemini();
    const service = new ConversationService(createStubClient(), gemini);

    await expect(service.handleMessage({ message: 'Hello there' })).rejects.toThrow(
      /Gemini returned an empty response/i
    );
  });

  it('executes Gemini-requested tools and returns the final response', async () => {
    const client = createStubClient();
    const responses: Content[] = [
      {
        role: 'model',
        parts: [
          {
            functionCall: {
              name: 'fetchBills',
              args: {
                jurisdiction: 'massachusetts',
                updatedSince: '2023-01-01',
              },
            },
          },
        ],
      },
      {
        role: 'model',
        parts: [{ text: 'Here are recent Massachusetts bills involving tenants.' }],
      },
    ];

    const { client: gemini, mock: generate } = createSequenceGemini(responses);
    const service = new ConversationService(client, gemini);

    const reply = await service.handleMessage({ message: 'Find recent tenant bills' });

    expect(client.getBills).toHaveBeenCalledWith(
      expect.objectContaining({
        jurisdiction: 'massachusetts',
        updatedSince: '2023-01-01',
        page: 1,
        perPage: 10,
      })
    );

    expect(reply.replies[0].content).toContain('Here are recent Massachusetts bills involving tenants.');
    expect(generate).toHaveBeenCalledTimes(2);
  });
});
