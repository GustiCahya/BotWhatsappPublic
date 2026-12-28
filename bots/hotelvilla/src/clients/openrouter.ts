import axios from 'axios';
import { config } from '../config.js';
import { sendTelegramAlert } from './telegram.js';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content?: string | null;
  name?: string;
  tool_call_id?: string;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: {
      name: string;
      arguments: string;
    };
  }>;
}

export interface ChatCompletionResponse {
  id: string;
  choices: Array<{
    index: number;
    message: ChatMessage;
    finish_reason: string;
  }>;
  model: string;
}

export async function callOpenRouter(
  messages: ChatMessage[],
  tools?: any[]
): Promise<ChatMessage> {
  const fallbackList = config.OPENROUTER_FALLBACK_MODELS
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean);

  const modelHierarchy = [config.OPENROUTER_PRIMARY_MODEL, ...fallbackList];

  const payload: Record<string, any> = {
    model: config.OPENROUTER_PRIMARY_MODEL,
    models: modelHierarchy,
    messages,
    temperature: 0.3,
    max_tokens: 1200,
  };

  if (tools && tools.length > 0) {
    payload.tools = tools;
    payload.tool_choice = 'auto';
  }

  let attempt = 0;
  const maxAttempts = 3;

  while (attempt < maxAttempts) {
    attempt++;
    try {
      const response = await axios.post<ChatCompletionResponse>(
        'https://openrouter.ai/api/v1/chat/completions',
        payload,
        {
          headers: {
            'Authorization': `Bearer ${config.OPENROUTER_API_KEY}`,
            'HTTP-Referer': 'https://localhost',
            'X-Title': `${config.BUSINESS_NAME} WhatsApp Assistant`,
            'Content-Type': 'application/json',
          },
          timeout: 45000,
        }
      );

      const choice = response.data.choices[0];
      if (!choice || !choice.message) {
        throw new Error('Empty response from OpenRouter API');
      }

      return choice.message;
    } catch (err: any) {
      const status = err.response?.status;
      const errorData = err.response?.data;
      console.error(
        `⚠️ [OpenRouter] Attempt ${attempt}/${maxAttempts} failed (status: ${status || 'network error'}):`,
        errorData || err.message
      );

      if (attempt >= maxAttempts) {
        const msg = `🚨 OpenRouter gagal setelah ${maxAttempts}x percobaan (status: ${status || 'network'}): ${JSON.stringify(errorData || err.message)}`;
        sendTelegramAlert('openrouter', msg).catch(() => {});
        throw new Error(`OpenRouter failed after ${maxAttempts} attempts: ${JSON.stringify(errorData || err.message)}`);
      }

      // Backoff before next attempt
      await new Promise((res) => setTimeout(res, attempt * 1500));
    }
  }

  throw new Error('OpenRouter request loop exhausted');
}
