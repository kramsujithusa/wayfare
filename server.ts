import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

function createGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in the server environment.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

interface ExtractedChunkPayload {
  sectionTitle: string;
  destinationTag: 'dubai' | 'singapore' | 'both';
  text: string;
}

interface ExtractedPdfResponse {
  summary: string;
  chunks: ExtractedChunkPayload[];
}

interface ChatHistoryItem {
  role: 'user' | 'assistant';
  text: string;
}

interface RetrievedChunkInput {
  docTitle: string;
  sectionTitle: string;
  destinationTag: string;
  text: string;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '25mb' }));

  app.post('/api/rag/ingest-pdf', async (req: Request, res: Response) => {
    try {
      const { fileName, title, destinationScope, pdfBase64 } = req.body as {
        fileName?: string;
        title?: string;
        destinationScope?: string;
        pdfBase64?: string;
      };

      if (!pdfBase64 || typeof pdfBase64 !== 'string') {
        res.status(400).json({ error: 'PDF content is required.' });
        return;
      }

      if (pdfBase64.length > 20_000_000) {
        res.status(400).json({
          error: 'PDF file is too large. Please upload a PDF under 14 MB.',
        });
        return;
      }

      const scope =
        destinationScope === 'dubai' ||
        destinationScope === 'singapore' ||
        destinationScope === 'both'
          ? destinationScope
          : 'both';

      const cleanTitle = (title || fileName || 'Travel Knowledge Document')
        .replace(/\.pdf$/i, '')
        .trim()
        .slice(0, 150);

      const ai = createGeminiClient();

      const extractionResult = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: 'application/pdf',
                data: pdfBase64,
              },
            },
            {
              text:
                `Extract the travel knowledge from this PDF (${cleanTitle}, scope: ${scope}) into structured RAG chunks. ` +
                'Preserve every concrete fact, price, neighborhood, flight tip, hostel name, transit line, visa rule, and attraction detail. ' +
                'Produce 1 to 25 well-organized chunks where each chunk text is 250 to 1500 characters long and self-contained.',
            },
          ],
        },
        config: {
          systemInstruction:
            'You are a structured PDF knowledge extractor for a Dubai and Singapore travel RAG system. Extract factual content accurately without inventing details.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: {
                type: Type.STRING,
                description:
                  'A concise 1-2 sentence summary of the uploaded travel PDF.',
              },
              chunks: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    sectionTitle: {
                      type: Type.STRING,
                      description: 'Short heading for this chunk.',
                    },
                    destinationTag: {
                      type: Type.STRING,
                      description:
                        'One of dubai, singapore, or both depending on content.',
                    },
                    text: {
                      type: Type.STRING,
                      description:
                        'Self-contained factual travel excerpt from the PDF.',
                    },
                  },
                  required: ['sectionTitle', 'destinationTag', 'text'],
                },
              },
            },
            required: ['summary', 'chunks'],
          },
        },
      });

      const rawJson = (extractionResult.text ?? '{}').trim();
      const parsed = JSON.parse(rawJson) as ExtractedPdfResponse;

      const rawChunks = Array.isArray(parsed.chunks) ? parsed.chunks : [];
      const sanitizedChunks = rawChunks
        .map((c) => {
          const tag =
            c.destinationTag === 'dubai' ||
            c.destinationTag === 'singapore' ||
            c.destinationTag === 'both'
              ? c.destinationTag
              : scope;
          return {
            sectionTitle: String(c.sectionTitle || 'Section')
              .trim()
              .slice(0, 150),
            destinationTag: tag,
            text: String(c.text || '').trim().slice(0, 3800),
          };
        })
        .filter((c) => c.text.length >= 20)
        .slice(0, 25);

      if (sanitizedChunks.length === 0) {
        res.status(422).json({
          error:
            'No readable travel text could be extracted from this PDF. Try another document.',
        });
        return;
      }

      const embedResult = await ai.models.embedContent({
        model: 'gemini-embedding-2',
        contents: sanitizedChunks.map(
          (c) => `${c.sectionTitle} (${c.destinationTag}): ${c.text}`
        ),
      });

      const embeddings = embedResult.embeddings ?? [];
      const chunksWithEmbeddings = sanitizedChunks.map((chunk, index) => {
        const vector = embeddings[index]?.values ?? [];
        return {
          ...chunk,
          embedding: vector.slice(0, 4096),
        };
      });

      res.json({
        title: cleanTitle,
        summary: String(parsed.summary || `Indexed from ${fileName || cleanTitle}`)
          .trim()
          .slice(0, 1000),
        chunks: chunksWithEmbeddings,
      });
    } catch (error) {
      console.error('PDF ingestion error:', error);
      const message =
        error instanceof Error
          ? error.message
          : 'Failed to process PDF knowledge base document.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/rag/embed-query', async (req: Request, res: Response) => {
    try {
      const { query } = req.body as { query?: string };
      const trimmed = (query || '').trim();
      if (!trimmed) {
        res.status(400).json({ error: 'Query text is required.' });
        return;
      }

      const ai = createGeminiClient();
      const result = await ai.models.embedContent({
        model: 'gemini-embedding-2',
        contents: trimmed,
      });

      const vector = result.embeddings?.[0]?.values ?? [];
      res.json({ embedding: vector });
    } catch (error) {
      console.error('Query embedding error:', error);
      const message =
        error instanceof Error ? error.message : 'Failed to embed query.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/rag/chat', async (req: Request, res: Response) => {
    try {
      const { message, history, retrievedChunks } = req.body as {
        message?: string;
        history?: ChatHistoryItem[];
        retrievedChunks?: RetrievedChunkInput[];
      };

      const userMessage = (message || '').trim();
      if (!userMessage) {
        res.status(400).json({ error: 'Message is required.' });
        return;
      }

      const ai = createGeminiClient();

      const contextBlocks = Array.isArray(retrievedChunks)
        ? retrievedChunks
            .slice(0, 6)
            .map(
              (chunk, idx) =>
                `[Source ${idx + 1}: ${chunk.docTitle} — ${chunk.sectionTitle} (${chunk.destinationTag})]\n${chunk.text}`
            )
            .join('\n\n')
        : '';

      const historyText = Array.isArray(history)
        ? history
            .slice(-6)
            .map(
              (item) =>
                `${item.role === 'user' ? 'Traveller' : 'Assistant'}: ${item.text}`
            )
            .join('\n')
        : '';

      const systemInstruction = `You are the Wayfare Travel Assistant specializing strictly in Dubai (UAE) and Singapore travel.

CRITICAL RULES:
1. Scope Restriction: You ONLY answer travel-related questions about Dubai and Singapore (including flights to/from Dubai or Singapore, hostels, hotels, neighborhoods, metro/MRT, food, visas, itineraries, weather, costs, attractions, and local transport).
2. Strict Refusal for Any Other City or Country: If the user asks about ANY other city or country (such as Paris, London, Bangkok, Tokyo, New York, Bali, Malaysia, India, Europe, etc.) or any non-travel topic unrelated to Dubai or Singapore, you MUST respond ONLY with:
"I don't know. I can only answer travel-related questions about Dubai and Singapore."
Do NOT provide partial travel info, tips, or comparisons for other cities or countries unless it is strictly about flying between that origin and Dubai/Singapore.
3. Knowledge Base Grounding (RAG): When Knowledge Base Context excerpts are provided below, prioritize and rely on those uploaded PDF facts first. If the uploaded knowledge base covers part of the question, weave those exact details naturally into your answer. For general Dubai or Singapore travel questions not explicitly covered in the excerpts, provide helpful, accurate, budget-friendly Dubai or Singapore travel guidance.
4. Style: Keep responses clear, practical, concise, and helpful for travellers.`;

      const prompt = [
        contextBlocks
          ? `Knowledge Base Context (from uploaded PDFs):\n${contextBlocks}`
          : 'Knowledge Base Context: No uploaded PDF excerpts matched directly.',
        historyText ? `Recent Conversation:\n${historyText}` : '',
        `Current Traveller Question:\n${userMessage}`,
      ]
        .filter(Boolean)
        .join('\n\n');

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction,
        },
      });

      const answer = (
        response.text ||
        "I don't know. I can only answer travel-related questions about Dubai and Singapore."
      ).trim();

      res.json({ answer });
    } catch (error) {
      console.error('RAG chat error:', error);
      const message =
        error instanceof Error
          ? error.message
          : 'Unable to generate a travel assistant response.';
      res.status(500).json({ error: message });
    }
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Wayfare server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
