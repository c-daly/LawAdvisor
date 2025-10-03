import {
  GoogleGenerativeAI,
  type Content,
  type FunctionDeclaration,
  type Tool,
} from '@google/generative-ai';

export interface GeminiGenerateOptions {
  history: Content[];
  toolDeclarations: FunctionDeclaration[];
  systemInstruction?: string | Content;
}

export class GeminiClient {
  private readonly genAI: GoogleGenerativeAI;
  private readonly modelName: string;
  private readonly apiVersion: string;

  constructor(apiKey: string, modelName: string, apiVersion = 'v1') {
    this.genAI = new GoogleGenerativeAI(apiKey);
    this.modelName = modelName;
    this.apiVersion = apiVersion;
  }

  async generate(options: GeminiGenerateOptions): Promise<Content | null> {
  const { history, toolDeclarations, systemInstruction } = options;

    const tools: Tool[] | undefined = toolDeclarations.length
      ? [{ functionDeclarations: toolDeclarations }]
      : undefined;

    if (tools && this.apiVersion !== 'v1beta') {
      throw new Error(
        `Gemini function calling requires apiVersion "v1beta". ` +
          `Current apiVersion is "${this.apiVersion}". Set GEMINI_API_VERSION=v1beta.`
      );
    }

    const model = this.genAI.getGenerativeModel(
      {
        model: this.modelName,
        tools,
        systemInstruction,
      },
      { apiVersion: this.apiVersion }
    );

    let result;
    try {
      result = await model.generateContent({ contents: history });
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : typeof error === 'string'
          ? error
          : 'Unknown Gemini error';
      throw new Error(
        `Failed to generate content with Gemini model "${this.modelName}" using API version "${this.apiVersion}". ` +
          'Verify GEMINI_MODEL, GEMINI_API_KEY, and GEMINI_API_VERSION environment variables. Original error: ' +
          message
      );
    }

    const candidate = result.response?.candidates?.[0];
    if (!candidate?.content) {
      return null;
    }

    return {
      role: candidate.content.role ?? 'model',
      parts: candidate.content.parts ?? [],
    } satisfies Content;
  }
}
