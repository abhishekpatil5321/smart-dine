async function request(path, { method = 'GET', body } = {}) {
  let response;
  try {
    response = await fetch(path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined
    });
  } catch {
    throw new Error('Cannot reach the order server. Make sure npm run order-server is running.');
  }
  const text = await response.text();
  let data;
  try { data = text ? JSON.parse(text) : {}; }
  catch { throw new Error(`Order server returned an invalid response (${response.status}).`); }
  if (!response.ok) throw new Error(data.error || `Order request failed (${response.status})`);
  return data;
}

export async function createPaymentOrder(order) {
  return request('/api/payment/create-order', { method: 'POST', body: order });
}

export async function verifyPayment(payment) {
  return request('/api/payment/verify', { method: 'POST', body: payment });
}

export async function listOrdersWithDetails() {
  const result = await request('/api/orders');
  return result.orders || [];
}

export async function completeOrder(rowId) {
  return request('/api/orders/complete', { method: 'POST', body: { rowId } });
}
