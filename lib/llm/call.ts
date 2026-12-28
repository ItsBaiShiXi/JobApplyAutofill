// 调 Claude 的公共部分：答题（lib/background/llm.ts）和读简历（lib/profile/resumeClaude.ts）都走这里。
// 只在 background 和设置页用：API key 只有这两处读得到。
// - 流式调用：响应头几秒内就到（Chrome 规定 fetch 的响应 30 秒内要到，不然回收后台）；收到的字数经 onChars 报出去
// - 结构化输出（betaZodOutputFormat）保证返回合法 JSON，不用“解析失败再重试”
// - 模型出于安全原因拒答：Opus / Sonnet 在服务器端换模型重答（fallbacks: "default"）；整条链都拒了才算失败

import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import type { z } from 'zod';
import { modelInfo, type LlmModel } from './models';
import type { Prompt } from './prompt';

/** 只用到 SDK 的这一个方法：测试里换成假的 */
export type LlmClient = { beta: { messages: Pick<Anthropic['beta']['messages'], 'stream'> } };

export function createClient(apiKey: string): LlmClient {
  // dangerouslyAllowBrowser 让 SDK 带上 anthropic-dangerous-direct-browser-access 头：扩展后台发出的请求带着
  // chrome-extension:// 的 Origin，API 要这个头才收。key 存在扩展自己的 IndexedDB，只有 background 和设置页读得到
  return new Anthropic({ apiKey, dangerouslyAllowBrowser: true });
}

export const FALLBACK_BETA = 'server-side-fallback-2026-07-01';
export const MAX_TOKENS = 16_000;

/** 给我看的错误（模型拒答、被截断、格式不对） */
export class LlmError extends Error {}

export type ClaudeRequest<S extends z.ZodType> = {
  client: LlmClient;
  model: LlmModel;
  prompt: Prompt;
  /** 要模型按这个格式返回 */
  schema: S;
  /** 在做什么，拒答时写进错误说明："answer these questions" */
  task: string;
  onChars?: (n: number) => void;
  signal?: AbortSignal | undefined;
};

export async function askClaude<S extends z.ZodType>({ client, model, prompt, schema, task, onChars, signal }: ClaudeRequest<S>): Promise<z.output<S>> {
  const stream = client.beta.messages.stream(
    {
      model,
      max_tokens: MAX_TOKENS,
      system: prompt.system,
      messages: [
        {
          role: 'user',
          content: prompt.blocks.map((block) => ({
            type: 'text' as const,
            text: block.text,
            ...(block.cache ? { cache_control: { type: 'ephemeral' as const } } : {}),
          })),
        },
      ],
      output_config: { effort: 'medium', format: betaZodOutputFormat(schema) },
      ...(modelInfo(model).fallbacks ? { betas: [FALLBACK_BETA], fallbacks: 'default' as const } : {}),
    },
    { signal },
  );
  for await (const event of stream) {
    if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') onChars?.(event.delta.text.length);
  }
  const message = await stream.finalMessage();
  const { usage } = message;
  console.log('[autofill] llm call', {
    model: message.model,
    stop: message.stop_reason,
    input: usage.input_tokens,
    cacheRead: usage.cache_read_input_tokens,
    cacheWrite: usage.cache_creation_input_tokens,
    output: usage.output_tokens,
  });
  if (message.stop_reason === 'refusal') {
    const category = message.stop_details?.category;
    throw new LlmError(`Claude declined to ${task}${category ? ` (${category})` : ''}.`);
  }
  if (message.stop_reason === 'max_tokens') throw new LlmError('Claude’s answer was cut off before it finished.');
  if (!message.parsed_output) throw new LlmError('Claude’s answer was not in the expected format.');
  return message.parsed_output;
}

/** 给我看的错误说明：SDK 的错误按类型认，不看文字 */
export function describeError(err: unknown): string {
  if (err instanceof LlmError) return err.message;
  if (err instanceof Anthropic.APIUserAbortError) return 'Cancelled.';
  if (err instanceof Anthropic.AuthenticationError) return 'The Claude API key was rejected: check it on the Settings page.';
  if (err instanceof Anthropic.PermissionDeniedError) return 'This API key may not use this model: check it on the Settings page.';
  if (err instanceof Anthropic.RateLimitError) return 'The Claude API is rate limiting this key: try again in a minute.';
  if (err instanceof Anthropic.OverloadedError) return 'The Claude API is overloaded: try again in a minute.';
  if (err instanceof Anthropic.APIConnectionError) return 'Could not reach the Claude API: check the network.';
  if (err instanceof Anthropic.APIError) return `Claude API error${err.status ? ` ${err.status}` : ''}: ${err.message}`;
  return err instanceof Error ? err.message : String(err);
}
