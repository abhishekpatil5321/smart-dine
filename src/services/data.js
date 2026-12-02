import { request } from './api';

export async function listFood() {
  const rows = await request('/api/food');

  return rows.map(item => ({
    ...item,
    $id: String(item.$id ?? item.Food_ID ?? ''),
    Name: item.Name ?? item.Food_Name ?? '',
    Category_ID: String(item.Category_ID ?? ''),
    Price: Number(item.Price),
    Availability:
      item.Availability === true ||
      item.Availability === 1 ||
      item.Availability === '1',
    Food_Type: item.Food_Type || 'Veg',
    Image_URL: item.Image_URL || ''
  }));
}

export async function listCategories() {
  const rows = await request('/api/categories');

  return rows.map(item => ({
    ...item,
    $id: String(item.$id ?? item.Category_ID ?? '')
  }));
}

export async function listTables() {
  const rows = await request('/api/tables');

  return rows.map(item => ({
    ...item,
    $id: String(item.$id ?? item.Table_ID ?? '')
  }));
}

export async function saveFood(item, id) {
  const name = String(item.Name || '').trim();
  const categoryId = String(item.Category_ID || '').trim();
  const priceValue = String(item.Price ?? '').trim();
  const price = Number(item.Price);
  if (!name || !categoryId || !/^\d+(?:\.\d{1,2})?$/.test(priceValue) || !Number.isFinite(price) || price <= 0) {
    throw new Error('Enter a food name, category, and price with up to two decimal places.');
  }

  const payload = {
    Name: name,
    Description: String(item.Description || '').trim(),
    Price: price,
    Category_ID: categoryId,
    Food_Type: item.Food_Type || 'Veg',
    Availability: Boolean(item.Availability),
    Image_URL: item.Image_URL || ''
  };
  return request(id ? `/api/food/${encodeURIComponent(id)}` : '/api/food', {
    method: id ? 'PUT' : 'POST',
    body: payload
  });
}

export const removeFood = (id) => request(`/api/food/${encodeURIComponent(id)}/archive`, { method: 'PATCH' });

export function saveCategory(name, id) {
  const categoryName = String(name || '').trim();
  if (!categoryName) return Promise.reject(new Error('Enter a category name.'));
  return request(id ? `/api/categories/${encodeURIComponent(id)}` : '/api/categories', {
    method: id ? 'PUT' : 'POST',
    body: { Category_Name: categoryName }
  });
}

export function saveTable(number, capacity, id) {
  const tableNumber = Number(number);
  const tableCapacity = Number(capacity);
  if (!Number.isInteger(tableNumber) || tableNumber < 1 ||
    !Number.isInteger(tableCapacity) || tableCapacity < 1) {
    return Promise.reject(new Error('Enter a valid table number and capacity.'));
  }
  return request(id ? `/api/tables/${encodeURIComponent(id)}` : '/api/tables', {
    method: id ? 'PUT' : 'POST',
    body: { Table_Number: tableNumber, Capacity: tableCapacity }
  });
}

export async function uploadFoodImage(file) {
  const allowedTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
  if (!allowedTypes.includes(file.type)) throw new Error('Choose a JPG, PNG, WebP, or GIF image.');
  if (file.size > 5 * 1024 * 1024) throw new Error('Food images must be 5 MB or smaller.');

  const data = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Could not read the selected image.'));
    reader.readAsDataURL(file);
  });
  return request('/api/uploads', { method: 'POST', body: { data } });
}
