import { Router } from 'express';
import { ConversationService } from '../services/conversationService.js';

export function createConversationRouter(service: ConversationService): Router {
  const router = Router();

  router.get('/tools', (_req, res) => {
    res.json({ tools: service.listTools() });
  });

  router.post('/tools/run', async (req, res) => {
    const { tool, arguments: args } = req.body ?? {};

    if (!tool) {
      return res.status(400).json({ message: "Missing required field 'tool'." });
    }

    try {
      const result = await service.executeTool({ tool, arguments: args });
      res.json(result);
    } catch (error) {
      if (error instanceof Error) {
        return res.status(400).json({ message: error.message });
      }

      res.status(500).json({ message: 'Unexpected tool execution error.' });
    }
  });

  router.post('/message', async (req, res) => {
    const { message, conversationId } = req.body ?? {};

    if (!message || typeof message !== 'string') {
      return res.status(400).json({ message: "Missing required field 'message'." });
    }

    try {
      const response = await service.handleMessage({ message, conversationId });
      res.json(response);
    } catch (error) {
      const messageText = error instanceof Error ? error.message : 'Unexpected Gemini error.';
      res.status(502).json({ message: messageText });
    }
  });

  return router;
}
