const MODEL = 'gpt-6.3-astra';
const MAX_MESSAGES = 20;
const MAX_CONTENT = 12000;
const REQUEST_TIMEOUT_MS = 45000;

export function assistantModel() {
  return MODEL;
}

function normalizeMessages(messages) {
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > MAX_MESSAGES) {
    throw new Error(`Provide between 1 and ${MAX_MESSAGES} assistant messages.`);
  }
  return messages.map((message) => {
    if (!message || !['user', 'assistant'].includes(message.role) || typeof message.content !== 'string' || !message.content.trim() || message.content.length > MAX_CONTENT) {
      throw new Error('Assistant messages must have a supported role and non-empty content.');
    }
    return {role: message.role, content: message.content.trim()};
  });
}

export async function askManusAssistant(messages) {
  const baseUrl = process.env.BUILT_IN_FORGE_API_URL;
  const apiKey = process.env.BUILT_IN_FORGE_API_KEY;
  if (!baseUrl || !apiKey) {
    const error = new Error('The built-in Manus AI runtime is not configured for this project.');
    error.code = 'manus_ai_unavailable';
    error.status = 503;
    throw error;
  }

  const conversation = normalizeMessages(messages);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(`${baseUrl.replace(/\/$/, '')}/v1/chat/completions`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          {
            role: 'system',
            content: 'You are the Pascal Labs website assistant. Help users understand the Pascal Labs developer console, API authentication, usage, limits, documentation, and Slate. Be concise and accurate. Do not claim that native Slate inference succeeded unless the user is looking at an actual successful Slate API response. If a question requires unavailable product capabilities, say so clearly.',
          },
          ...conversation,
        ],
        max_completion_tokens: 512,
      }),
    });
    const text = await response.text();
    let body;
    try { body = text ? JSON.parse(text) : null; } catch { body = null; }
    if (!response.ok || body?.error) {
      const upstreamCode = body?.error?.code || body?.code;
      const message = upstreamCode === 'model_membership_required'
        ? `The configured ${MODEL} model is not enabled for this project.`
        : body?.error?.message || body?.message || `Manus AI request failed (${response.status}).`;
      const error = new Error(message);
      error.code = upstreamCode || 'manus_ai_request_failed';
      error.status = upstreamCode === 'model_membership_required' || response.status === 403 ? 503 : response.status >= 500 ? 502 : response.status;
      throw error;
    }
    const content = body?.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim()) {
      const error = new Error('Manus AI returned no assistant text.');
      error.code = 'manus_ai_empty_response';
      error.status = 502;
      throw error;
    }
    return {
      content: content.trim(),
      model: MODEL,
      source: 'manus_builtin',
      request_id: body.id || null,
      usage: body.usage || null,
    };
  } catch (error) {
    if (error.name === 'AbortError') {
      const timeout = new Error('The assistant request timed out. Try again.');
      timeout.code = 'manus_ai_timeout';
      timeout.status = 504;
      throw timeout;
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
