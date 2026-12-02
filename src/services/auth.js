import { request } from './api';

export async function getAdminSession() {
  const result = await request('/api/auth/session');
  return result.admin;
}

export function loginAdmin(email, password) {
  return request('/api/auth/login', { method: 'POST', body: { email, password } });
}

export function logoutAdmin() {
  return request('/api/auth/logout', { method: 'POST', body: {} });
}
