const $ = (selector) => document.querySelector(selector);
const state = {registering: false, account: null, keys: [], model: null, assistantMessages: []};

async function api(url, options = {}) {
  const response = await fetch(url, {credentials: 'include', headers: {'Content-Type': 'application/json', ...(options.headers || {})}, ...options});
  const text = await response.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = {error: {message: text || response.statusText}}; }
  if (!response.ok) throw new Error(body?.error?.message || `Request failed (${response.status})`);
  return body;
}

function showFlash(message, error = false) { const el = $('#flash'); el.textContent = message; el.classList.remove('hidden'); el.style.color = error ? 'var(--red)' : 'var(--cyan)'; setTimeout(() => el.classList.add('hidden'), 4500); }
function setView(authenticated) { $('#auth-view').classList.toggle('hidden', authenticated); $('#app-view').classList.toggle('hidden', !authenticated); }
function formatDate(value) { return value ? new Date(value).toLocaleString() : 'Never'; }
function esc(value) { return String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function appendAssistantMessage(role, content) { const item = document.createElement('div'); item.className = `assistant-message ${role}`; const label = document.createElement('span'); label.className = 'message-label'; label.textContent = role === 'user' ? 'You' : 'Assistant'; const text = document.createElement('p'); text.textContent = content; item.append(label, text); $('#assistant-messages').appendChild(item); $('#assistant-messages').scrollTop = $('#assistant-messages').scrollHeight; }

async function refresh() {
  const [models, usage, keys] = await Promise.all([api('/api/models'), api('/api/usage'), api('/api/keys')]);
  state.model = models.data[0]; state.keys = keys.keys;
  const summary = usage.summary;
  $('#metric-requests').textContent = Number(summary.requests || 0).toLocaleString();
  $('#metric-tokens').textContent = Number(summary.total_tokens || 0).toLocaleString();
  $('#metric-keys').textContent = state.keys.filter(k => !k.revoked_at).length;
  $('#metric-errors').textContent = Number(summary.errors || 0).toLocaleString();
  $('#provider-status').textContent = state.model.status === 'ready' ? 'Native Slate provider ready' : state.model.status === 'development_demo' ? 'Development demo mode' : 'Slate provider unavailable';
  $('#provider-reason').textContent = state.model.availability_reason || state.model.source;
  $('#provider-badge').textContent = state.model.status.replace('_', ' ').toUpperCase();
  $('#provider-badge').className = `badge ${state.model.status === 'ready' ? 'ready' : state.model.status === 'unavailable' ? 'error' : ''}`;
  $('#provider-rail').textContent = state.model.status === 'ready' ? 'Slate ready' : state.model.status === 'development_demo' ? 'Demo mode' : 'Provider unavailable';
  $('#playground-model').textContent = state.model.id;
  $('#recent-activity').innerHTML = usage.recent.length ? usage.recent.map(item => `<div class="activity"><span>${esc(item.request_id)}</span><span>${esc(item.model_id)}</span><span>${Number(item.total_tokens)} tokens</span><span class="${item.request_status === 'success' ? 'status-success' : 'status-error'}">${esc(item.request_status)}</span></div>`).join('') : '<p class="muted">No activity yet. Send a request from the playground.</p>';
  $('#keys-list').innerHTML = state.keys.length ? state.keys.map(key => `<div class="key-row"><div><h3>${esc(key.name)}</h3><code>${esc(key.key_prefix)}••••••••••••</code><div class="key-meta"><span>Created ${esc(formatDate(key.created_at))}</span><span>Last used ${esc(formatDate(key.last_used_at))}</span><span>${key.revoked_at ? 'Revoked' : 'Active'}</span></div></div>${key.revoked_at ? '<span class="badge">REVOKED</span>' : `<button class="ghost revoke-key" data-id="${esc(key.id)}">Revoke</button>`}</div>`).join('') : '<div class="panel"><p class="muted">No keys yet. Create one when you are ready to call the API.</p></div>';
}

async function boot() {
  try { const me = await api('/api/auth/me'); state.account = me.account; setView(true); $('#user-name').textContent = me.account.display_name; $('#account-email').textContent = me.account.email; $('#account-role').textContent = `Role: ${me.account.role}`; await refresh(); } catch { setView(false); }
}

$('#auth-toggle').addEventListener('click', () => { state.registering = !state.registering; $('#auth-title').textContent = state.registering ? 'Create your workspace.' : 'Build on Slate.'; $('#auth-copy').textContent = state.registering ? 'A Pascal Labs developer account keeps your keys and usage private.' : 'Create a developer account to issue keys and test the Pascal Labs API.'; $('#name-field').classList.toggle('hidden', !state.registering); $('#display-name').required = state.registering; $('#password').autocomplete = state.registering ? 'new-password' : 'current-password'; $('#auth-submit').textContent = state.registering ? 'Register' : 'Sign in'; $('#auth-toggle').textContent = state.registering ? 'Already have an account? Sign in' : 'Need an account? Register'; $('#auth-error').textContent = ''; });
$('#auth-form').addEventListener('submit', async (event) => { event.preventDefault(); $('#auth-error').textContent = ''; const payload = {email: $('#email').value, password: $('#password').value}; if (state.registering) payload.display_name = $('#display-name').value; try { const result = await api(state.registering ? '/api/auth/register' : '/api/auth/login', {method:'POST', body: JSON.stringify(payload)}); state.account = result.account; setView(true); $('#user-name').textContent = result.account.display_name; $('#account-email').textContent = result.account.email; $('#account-role').textContent = `Role: ${result.account.role}`; await refresh(); } catch (error) { $('#auth-error').textContent = error.message; } });
$('#logout').addEventListener('click', async () => { await api('/api/auth/logout', {method:'POST'}).catch(() => {}); setView(false); });

document.addEventListener('click', async (event) => { const nav = event.target.closest('[data-section], [data-section-link]'); if (nav) { const section = nav.dataset.section || nav.dataset.sectionLink; document.querySelectorAll('.nav-item').forEach(item => item.classList.toggle('active', item.dataset.section === section)); document.querySelectorAll('.section').forEach(item => item.classList.toggle('active', item.id === `section-${section}`)); $('#page-title').textContent = section[0].toUpperCase() + section.slice(1); } const revoke = event.target.closest('.revoke-key'); if (revoke && confirm('Revoke this key now? Existing requests will stop working immediately.')) { try { await api(`/api/keys/${revoke.dataset.id}/revoke`, {method:'POST'}); await refresh(); showFlash('Key revoked.'); } catch (error) { showFlash(error.message, true); } } });
$('#new-key').addEventListener('click', async () => { const name = prompt('Name this API key'); if (!name) return; try { const result = await api('/api/keys', {method:'POST', body: JSON.stringify({name})}); $('#new-secret').textContent = result.key.secret; $('#key-secret').classList.remove('hidden'); await refresh(); showFlash('Key created. Copy it now; it will not be shown again.'); } catch (error) { showFlash(error.message, true); } });
$('#copy-secret').addEventListener('click', async () => { await navigator.clipboard.writeText($('#new-secret').textContent); showFlash('Secret copied to clipboard.'); });
$('#assistant-toggle').addEventListener('click', () => { $('#assistant-panel').classList.toggle('hidden'); if (!$('#assistant-panel').classList.contains('hidden')) $('#assistant-input').focus(); });
$('#assistant-close').addEventListener('click', () => $('#assistant-panel').classList.add('hidden'));
$('#assistant-form').addEventListener('submit', async (event) => { event.preventDefault(); const input = $('#assistant-input'); const question = input.value.trim(); const error = $('#assistant-error'); if (!question) return; error.textContent = ''; state.assistantMessages.push({role: 'user', content: question}); appendAssistantMessage('user', question); input.value = ''; $('#assistant-send').disabled = true; $('#assistant-status').textContent = 'Thinking…'; try { const result = await api('/api/assistant/chat', {method: 'POST', body: JSON.stringify({messages: state.assistantMessages})}); state.assistantMessages.push({role: 'assistant', content: result.assistant}); appendAssistantMessage('assistant', result.assistant); $('#assistant-status').textContent = `Powered by ${result.model}`; } catch (assistantError) { error.textContent = assistantError.message; $('#assistant-status').textContent = 'Assistant unavailable'; } finally { $('#assistant-send').disabled = false; input.focus(); } });
$('#send-playground').addEventListener('click', async () => { const error = $('#playground-error'); error.textContent = ''; const response = $('#playground-response'); response.textContent = 'Waiting for Slate…'; const started = performance.now(); const messages = []; if ($('#system-prompt').value.trim()) messages.push({role:'system', content: $('#system-prompt').value}); messages.push({role:'user', content: $('#user-prompt').value}); try { const result = await api('/v1/chat/completions', {method:'POST', body: JSON.stringify({model: state.model.id, messages, temperature: Number($('#temperature').value), max_tokens: Number($('#max-tokens').value)})}); response.textContent = result.choices[0].message.content; $('#response-source').textContent = result.pascal_meta.source === 'slate_native' ? 'Native Slate response' : 'Development demo response'; $('#response-time').textContent = `${Math.round(performance.now() - started)} ms`; $('#response-meta').textContent = `${result.usage.total_tokens} ${result.usage.token_count_mode} tokens · request ${result.id}`; await refresh(); } catch (err) { response.textContent = ''; error.textContent = err.message; $('#response-source').textContent = 'Request failed'; $('#response-time').textContent = `${Math.round(performance.now() - started)} ms`; await refresh().catch(() => {}); } });
boot();
