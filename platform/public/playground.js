const form = document.querySelector('#api-form');
const keyInput = document.querySelector('#api-key');
const promptInput = document.querySelector('#prompt');
const maxTokensInput = document.querySelector('#max-tokens');
const temperatureInput = document.querySelector('#temperature');
const sendButton = document.querySelector('#send');
const errorText = document.querySelector('#form-error');
const responseTitle = document.querySelector('#response-title');
const responseCode = document.querySelector('#response-code');
const responseText = document.querySelector('#response-text');
const responseMeta = document.querySelector('#response-meta');

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const key = keyInput.value.trim();
  const prompt = promptInput.value.trim();
  if (!key || !prompt) return;

  errorText.textContent = '';
  responseTitle.textContent = 'Waiting for Slate';
  responseCode.textContent = '…';
  responseText.textContent = 'Generating…';
  responseMeta.textContent = '';
  sendButton.disabled = true;

  try {
    const response = await fetch('/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'slate',
        messages: [{role: 'user', content: prompt}],
        max_tokens: Number(maxTokensInput.value),
        temperature: Number(temperatureInput.value),
      }),
    });
    const body = await response.json().catch(() => ({error: {message: response.statusText}}));
    responseCode.textContent = String(response.status);
    if (!response.ok) throw new Error(body?.error?.message || `Request failed with HTTP ${response.status}`);
    const choice = body.choices?.[0];
    responseTitle.textContent = body.pascal_meta?.source === 'slate_native' ? 'Native Slate response' : 'Response received';
    responseText.textContent = choice?.message?.content || '(empty response)';
    responseMeta.textContent = `${body.usage?.total_tokens ?? 0} tokens · ${body.pascal_meta?.source || 'unknown source'} · request ${body.id || 'unknown'}`;
  } catch (error) {
    responseTitle.textContent = 'Request failed';
    responseText.textContent = '';
    errorText.textContent = error.message;
  } finally {
    sendButton.disabled = false;
  }
});
