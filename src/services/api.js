export async function request(path, { method = 'GET', body } = {}) {
  let response;
  try {
    response = await fetch(path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined
    });
  } catch {
    throw new Error('Cannot reach the local database API. Make sure npm run order-server is running.');
  }

  const text = await response.text();
  let data;
  try { data = text ? JSON.parse(text) : {}; }
  catch { throw new Error(`Database API returned an invalid response (${response.status}).`); }
  if (!response.ok) {
    const error = new Error(data.error || `Database request failed (${response.status})`);
    error.status = response.status;
    throw error;
  }
  return data;
}
