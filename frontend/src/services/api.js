const apiBaseUrl = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
const request = async (path, options = {}) => {
  const token = localStorage.getItem('gambit_token');
  let response;
  try {
    response = await fetch(`${apiBaseUrl}/api${path}`, { headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...options.headers }, ...options });
  } catch {
    throw new Error('The Gambit Guild service is unavailable. Start the backend and check its MongoDB connection.');
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) { const error = new Error(body.error || 'Request failed.'); error.fields = body.fields; throw error; }
  return body;
};
export const api = {
  get: (path) => request(path),
  post: (path, body) => request(path, { method: 'POST', body: JSON.stringify(body) }),
  patch: (path, body) => request(path, { method: 'PATCH', body: JSON.stringify(body) }),
  put: (path, body) => request(path, { method: 'PUT', body: JSON.stringify(body) }),
  delete: (path) => request(path, { method: 'DELETE' })
};

export const assetUrl = (url) => `${apiBaseUrl}${url}`;
