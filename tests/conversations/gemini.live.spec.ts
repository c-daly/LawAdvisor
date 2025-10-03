import { describe, it, expect, beforeAll } from 'vitest';
import { config } from 'dotenv';
import { GeminiClient } from '../../src/clients/geminiClient.js';

config();

const apiKey = process.env.GEMINI_API_KEY;
const modelName = process.env.GEMINI_MODEL ?? 'gemini-1.5-pro-latest';
const apiVersion = process.env.GEMINI_API_VERSION ?? 'v1beta';

const suite = apiKey ? describe : describe.skip;

suite('Gemini live integration', () => {
  let client: GeminiClient;

  beforeAll(() => {
    if (!apiKey) {
      throw new Error('GEMINI_API_KEY must be set for live Gemini tests.');
    }

  client = new GeminiClient(apiKey, modelName, apiVersion);
  });

  it(
    'generates a simple response using configured model',
    { timeout: 30000 },
    async () => {
      let response;

      try {
        response = await client.generate({
          history: [
            {
              role: 'user',
              parts: [{ text: 'Respond with a short greeting.' }],
            },
          ],
          toolDeclarations: [],
        });
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : typeof error === 'string'
            ? error
            : 'Unknown Gemini failure';
        throw new Error(
          `Live Gemini test failed to reach model "${modelName}" using API version "${apiVersion}". ` +
            'Set GEMINI_MODEL and GEMINI_API_VERSION to supported values (see https://ai.google.dev/api/rest/generativelanguage/models.list) and ensure the API key has access. ' +
            `Original error: ${message}`
        );
      }

      expect(response).toBeTruthy();
      expect(Array.isArray(response?.parts)).toBe(true);
      const textPart = response?.parts?.find((part) => typeof part.text === 'string');
      if (!textPart || !textPart.text?.trim()) {
        throw new Error('Gemini did not return textual content.');
      }
    }
  );
});
