import { createServer } from 'node:http';
import {
  randomBytes,
  scrypt as scryptCallback,
  timingSafeEqual,
  createHmac
} from 'node:crypto';
import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import mysql from 'mysql2/promise';
import Razorpay from 'razorpay';

const scrypt = promisify(scryptCallback);
const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const envPath = resolve(projectRoot, '.env.server');
if (existsSync(envPath)) {
  const lines = readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (match && process.env[match[1]] === undefined) {
      process.env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2');
    }
  }
}

const port = Number(process.env.PORT || process.env.ORDER_API_PORT || 8787);
const razorpayKeyId = process.env.RAZORPAY_KEY_ID;
const razorpayKeySecret = process.env.RAZORPAY_KEY_SECRET;

const razorpay = razorpayKeyId && razorpayKeySecret ? new Razorpay({
  key_id: razorpayKeyId,
  key_secret: razorpayKeySecret
}) : null;
const pool = mysql.createPool({
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  database: process.env.DB_NAME || 'smart_dine',
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  ssl: process.env.DB_HOST
    ? { minVersion: 'TLSv1.2' }
    : undefined,
  waitForConnections: true,
  connectionLimit: 10,
  decimalNumbers: true
});
const uploadsDirectory = resolve(projectRoot, 'public', 'uploads');
const sessions = new Map();
const sessionDurationMs = 8 * 60 * 60 * 1000;

const json = (res, status, data) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
};

class HttpError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function requireRazorpay() {
  if (!razorpay) {
    throw new HttpError('Razorpay is not configured. Add RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET to .env.server.', 503);
  }
  return razorpay;
}

async function readJson(req, limit = 1_000_000) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (Buffer.byteLength(raw) > limit) throw new HttpError('Request too large', 413);
  }
  try {
    const body = JSON.parse(raw || '{}');
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError('Invalid request body');
    return body;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError('Invalid JSON body');
  }
}

function getAdmin(req) {
  const cookie = (req.headers.cookie || '').split(';').map(part => part.trim())
    .find(part => part.startsWith('smartdine_session='));
  const token = cookie?.slice('smartdine_session='.length);
  if (!token) return null;
  const session = sessions.get(token);
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    sessions.delete(token);
    return null;
  }
  return session.admin;
}

function requireAdmin(req) {
  const admin = getAdmin(req);
  if (!admin) throw new HttpError('Please sign in as an administrator.', 401);
  return admin;
}

function cookieOptions() {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `Path=/; HttpOnly; SameSite=Lax${secure}`;
}

async function verifyPassword(password, storedHash) {
  const [algorithm, salt, hash] = String(storedHash || '').split('$');
  if (algorithm !== 'scrypt' || !salt || !/^[a-f0-9]{128}$/i.test(hash || '')) return false;
  const expected = Buffer.from(hash, 'hex');
  const actual = await scrypt(password, salt, expected.length);
  return timingSafeEqual(expected, actual);
}

function foodPayload(body) {
  const name = String(body.Name || '').trim();
  const categoryId = Number(body.Category_ID);
  const priceValue = String(body.Price ?? '').trim();
  const price = Number(body.Price);
  if (!name || !Number.isInteger(categoryId) || categoryId < 1 ||
    !/^\d+(?:\.\d{1,2})?$/.test(priceValue) || !Number.isFinite(price) || price <= 0) {
    throw new HttpError('Enter a food name, category, and price with up to two decimal places.');
  }
  return {
    Name: name.slice(0, 100),
    Description: String(body.Description || '').trim().slice(0, 255),
    Price: price,
    Category_ID: categoryId,
    Food_Type: body.Food_Type === 'Non-Veg' ? 'Non-Veg' : 'Veg',
    Availability: Boolean(body.Availability),
    Image_URL: String(body.Image_URL || '').trim().slice(0, 1000)
  };
}

function categoryName(body) {
  const name = String(body.Category_Name || '').trim();
  if (!name) throw new HttpError('Enter a category name.');
  return name.slice(0, 50);
}

function tablePayload(body) {
  const number = Number(body.Table_Number);
  const capacity = Number(body.Capacity);
  if (!Number.isInteger(number) || number < 1 || !Number.isInteger(capacity) || capacity < 1) {
    throw new HttpError('Enter a valid table number and capacity.');
  }
  return { number, capacity };
}

async function listFood() {
  const [rows] = await pool.query(`SELECT Food_ID, Food_Name, Price, Description, Availability,
    Category_ID, Image_URL, Food_Type FROM Food_Item ORDER BY Food_Name LIMIT 100`);
  return rows.map(row => ({
    $id: String(row.Food_ID),
    Name: row.Food_Name,
    Price: Number(row.Price),
    Description: row.Description || '',
    Availability: Boolean(row.Availability),
    Category_ID: row.Category_ID == null ? '' : String(row.Category_ID),
    Image_URL: row.Image_URL || '',
    Food_Type: row.Food_Type || 'Veg'
  }));
}

async function listCategories() {
  const [rows] = await pool.query('SELECT Category_ID, Category_Name FROM Category ORDER BY Category_Name LIMIT 100');
  return rows.map(row => ({ $id: String(row.Category_ID), Category_Name: row.Category_Name }));
}

async function listTables() {
  const [rows] = await pool.query(
    'SELECT Table_ID, Table_Number, Capacity, Table_Status FROM Restaurant_Table ORDER BY Table_Number LIMIT 100'
  );
  return rows.map(row => ({
    $id: String(row.Table_ID),
    Table_Number: String(row.Table_Number),
    Capacity: row.Capacity,
    Table_Status: row.Table_Status || 'Available',
    Is_Active: row.Table_Status === 'Available'
  }));
}

async function prepareOrder(body) {
  const tableNumber = Number(body.tableNumber);
  const customerName = String(body.customerName || '').trim();
  const customerPhone = String(body.customerPhone || '').trim();
  const customerEmail = String(body.customerEmail || '').trim();
  const numberOfPeople = Number(body.numberOfPeople ?? 1);
  if (!Number.isInteger(tableNumber) || tableNumber < 1) throw new HttpError('Dining table is missing or invalid.');
  if (!customerName) throw new HttpError('Enter your name so the restaurant can identify this order.');
  if (!customerPhone || customerPhone.length > 15) throw new HttpError('Enter a valid phone number (up to 15 characters).');
  if (customerEmail.length > 100) throw new HttpError('Email address is too long.');
  if (!Number.isInteger(numberOfPeople) || numberOfPeople < 1) throw new HttpError('Enter a valid number of people.');
  if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 50) {
    throw new HttpError('Order items are missing or invalid.');
  }

  const requestedItems = new Map();
  for (const item of body.items) {
    if (!item || typeof item !== 'object') throw new HttpError('One or more order items are invalid.');
    const foodId = Number(item.itemId);
    const quantity = Number(item.quantity);
    if (!Number.isInteger(foodId) || foodId < 1 || !Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
      throw new HttpError('One or more order items are invalid.');
    }
    const combinedQuantity = (requestedItems.get(foodId) || 0) + quantity;
    if (combinedQuantity > 99) throw new HttpError('A single item cannot exceed 99 portions.');
    requestedItems.set(foodId, combinedQuantity);
  }

  const [tableRows] = await pool.execute(
    'SELECT Capacity, Table_Status FROM Restaurant_Table WHERE Table_Number = ?',
    [tableNumber]
  );
  const diningTable = tableRows[0];
  if (!diningTable) throw new HttpError('This table is not registered. Ask the restaurant team for help.');
  if (numberOfPeople > diningTable.Capacity) throw new HttpError(`This table seats up to ${diningTable.Capacity} people.`);
  if (['Unavailable', 'Maintenance'].includes(diningTable.Table_Status)) {
    throw new HttpError('This table is currently unavailable.');
  }

  const foodIds = [...requestedItems.keys()];
  const [menuRows] = await pool.query(
    `SELECT Food_ID, Price, Availability FROM Food_Item WHERE Food_ID IN (${foodIds.map(() => '?').join(',')})`,
    foodIds
  );
  const menuById = new Map(menuRows.map(row => [row.Food_ID, row]));
  const items = foodIds.map(foodId => {
    const menuItem = menuById.get(foodId);
    if (!menuItem || !menuItem.Availability) throw new HttpError('One or more menu items are no longer available.');
    return { foodId, quantity: requestedItems.get(foodId), unitPricePaise: Math.round(Number(menuItem.Price) * 100) };
  });
  const totalPaise = items.reduce((sum, item) => sum + item.unitPricePaise * item.quantity, 0);
  if (!Number.isSafeInteger(totalPaise) || totalPaise < 1) throw new HttpError('The order total is invalid.');

  return {
    tableNumber,
    customerName: customerName.slice(0, 50),
    customerPhone,
    customerEmail,
    numberOfPeople,
    items,
    totalPaise
  };
}

async function createBooking(connection, order) {
  const [tableRows] = await connection.execute(
    'SELECT Table_ID FROM Restaurant_Table WHERE Table_Number = ? FOR UPDATE',
    [order.tableNumber]
  );
  const diningTable = tableRows[0];
  if (!diningTable) throw new HttpError('The selected table no longer exists.', 409);

  const [customerRows] = await connection.execute(
    'SELECT Customer_ID FROM Customer WHERE Mobile_Number = ? LIMIT 1 FOR UPDATE',
    [order.customerPhone]
  );
  let customerId = customerRows[0]?.Customer_ID;
  if (customerId) {
    await connection.execute(
      'UPDATE Customer SET Customer_Name = ?, Email = ? WHERE Customer_ID = ?',
      [order.customerName, order.customerEmail || null, customerId]
    );
  } else {
    const [customerResult] = await connection.execute(
      'INSERT INTO Customer (Customer_Name, Mobile_Number, Email) VALUES (?, ?, ?)',
      [order.customerName, order.customerPhone, order.customerEmail || null]
    );
    customerId = customerResult.insertId;
  }

  const total = order.totalPaise / 100;
  const [bookingResult] = await connection.execute(
    `INSERT INTO Booking
      (Customer_ID, Table_ID, Booking_Date, Booking_Time, Number_of_People, Booking_Status, Total_Amount)
     VALUES (?, ?, CURRENT_DATE(), CURRENT_TIME(), ?, 'Pending', ?)`,
    [customerId, diningTable.Table_ID, order.numberOfPeople, total]
  );
  for (const item of order.items) {
    await connection.execute(
      'INSERT INTO Booking_Item (Booking_ID, Food_ID, Quantity, Item_Price) VALUES (?, ?, ?, ?)',
      [bookingResult.insertId, item.foodId, item.quantity, item.unitPricePaise / 100]
    );
  }
  return { bookingId: String(bookingResult.insertId), total };
}

async function createPaymentOrder(body) {
  const gateway = requireRazorpay();
  const order = await prepareOrder(body);
  const paymentOrder = await gateway.orders.create({
    amount: order.totalPaise,
    currency: 'INR',
    receipt: `sd_${randomBytes(12).toString('hex')}`
  });

  await pool.execute(
    `INSERT INTO Payment_Transaction
      (Razorpay_Order_ID, Amount_Paise, Currency, Payment_Status, Order_Data)
     VALUES (?, ?, ?, 'Created', ?)`,
    [paymentOrder.id, order.totalPaise, 'INR', JSON.stringify(order)]
  );

  return {
    keyId: razorpayKeyId,
    razorpayOrderId: paymentOrder.id,
    amount: paymentOrder.amount,
    currency: paymentOrder.currency
  };
}

async function verifyPayment(body) {
  const gateway = requireRazorpay();
  const orderId = String(body.razorpay_order_id || '');
  const paymentId = String(body.razorpay_payment_id || '');
  const signature = String(body.razorpay_signature || '');

  if (!orderId || !paymentId || !/^[a-f0-9]{64}$/i.test(signature)) {
    throw new HttpError('Invalid payment verification details.');
  }

  const [rows] = await pool.execute(
    `SELECT Razorpay_Order_ID, Razorpay_Payment_ID, Amount_Paise, Currency,
            Payment_Status, Order_Data, Booking_ID
     FROM Payment_Transaction
     WHERE Razorpay_Order_ID = ?
     LIMIT 1`,
    [orderId]
  );

  const paymentRecord = rows[0];
  if (!paymentRecord) {
    throw new HttpError('Payment order not found.', 404);
  }

  const expectedSignature = createHmac('sha256', razorpayKeySecret)
    .update(`${paymentRecord.Razorpay_Order_ID}|${paymentId}`)
    .digest('hex');

  const expected = Buffer.from(expectedSignature, 'hex');
  const received = Buffer.from(signature, 'hex');

  if (
    expected.length !== received.length ||
    !timingSafeEqual(expected, received)
  ) {
    throw new HttpError('Payment signature verification failed.', 400);
  }

  if (paymentRecord.Payment_Status === 'Paid') {
    if (paymentRecord.Razorpay_Payment_ID !== paymentId) {
      throw new HttpError('A different payment has already been applied to this order.', 409);
    }
    return { success: true, bookingId: String(paymentRecord.Booking_ID), paymentStatus: 'Paid' };
  }

  let payment = await gateway.payments.fetch(paymentId);

  if (
    payment.order_id !== paymentRecord.Razorpay_Order_ID ||
    Number(payment.amount) !== Number(paymentRecord.Amount_Paise) ||
    payment.currency !== paymentRecord.Currency
  ) {
    throw new HttpError('Payment details do not match.', 400);
  }

  if (payment.status === 'authorized') {
    payment = await gateway.payments.capture(
      paymentId,
      Number(paymentRecord.Amount_Paise),
      paymentRecord.Currency
    );
  }
  if (payment.status !== 'captured') {
    throw new HttpError('Payment was not successful, so the order was not placed.', 409);
  }

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [lockedRows] = await connection.execute(
      `SELECT Razorpay_Payment_ID, Amount_Paise, Payment_Status, Order_Data, Booking_ID
       FROM Payment_Transaction
       WHERE Razorpay_Order_ID = ?
       FOR UPDATE`,
      [orderId]
    );
    const lockedPayment = lockedRows[0];
    if (!lockedPayment) throw new HttpError('Payment order not found.', 404);
    if (lockedPayment.Payment_Status === 'Paid') {
      if (lockedPayment.Razorpay_Payment_ID !== paymentId) {
        throw new HttpError('A different payment has already been applied to this order.', 409);
      }
      await connection.commit();
      return { success: true, bookingId: String(lockedPayment.Booking_ID), paymentStatus: 'Paid' };
    }
    if (lockedPayment.Payment_Status !== 'Created') {
      throw new HttpError('This payment order cannot be confirmed.', 409);
    }

    const order = JSON.parse(lockedPayment.Order_Data);
    if (order.totalPaise !== Number(lockedPayment.Amount_Paise)) {
      throw new Error('Stored payment amount does not match the order.');
    }
    const booking = await createBooking(connection, order);
    await connection.execute(
      `UPDATE Payment_Transaction
       SET Razorpay_Payment_ID = ?, Payment_Status = 'Paid', Booking_ID = ?
       WHERE Razorpay_Order_ID = ?`,
      [paymentId, Number(booking.bookingId), orderId]
    );
    await connection.commit();
    return { success: true, bookingId: booking.bookingId, paymentStatus: 'Paid' };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function listOrders() {
  const [bookings] = await pool.query(`SELECT B.Booking_ID AS id, RT.Table_Number AS Table_ID,
    C.Customer_Name, C.Mobile_Number AS Customer_Phone,
    DATE_FORMAT(TIMESTAMP(B.Booking_Date, B.Booking_Time), '%Y-%m-%dT%H:%i:%s') AS Order_Date,
    B.Total_Amount, B.Booking_Status AS Order_Status
    FROM Booking B
    JOIN Customer C ON C.Customer_ID = B.Customer_ID
    JOIN Restaurant_Table RT ON RT.Table_ID = B.Table_ID
    ORDER BY B.Booking_Date DESC, B.Booking_Time DESC LIMIT 100`);
  if (!bookings.length) return [];

  const ids = bookings.map(booking => booking.id);
  const [details] = await pool.query(
    `SELECT BI.Booking_Item_ID AS id, BI.Booking_ID AS Order_ID, BI.Food_ID AS Item_ID,
      FI.Food_Name AS Item_Name, BI.Quantity, BI.Item_Price AS Unit_Price,
      ROUND(BI.Quantity * BI.Item_Price, 2) AS Subtotal
     FROM Booking_Item BI
     JOIN Food_Item FI ON FI.Food_ID = BI.Food_ID
     WHERE BI.Booking_ID IN (${ids.map(() => '?').join(',')})`,
    ids
  );
  const detailsByBooking = new Map();
  for (const detail of details) {
    const group = detailsByBooking.get(detail.Order_ID) || [];
    group.push({
      $id: String(detail.id),
      Order_ID: String(detail.Order_ID),
      Item_ID: String(detail.Item_ID),
      Item_Name: detail.Item_Name,
      Quantity: detail.Quantity,
      Unit_Price: Number(detail.Unit_Price),
      Subtotal: Number(detail.Subtotal)
    });
    detailsByBooking.set(detail.Order_ID, group);
  }
  return bookings.map(booking => ({
    $id: String(booking.id),
    Table_ID: String(booking.Table_ID),
    Customer_Name: booking.Customer_Name,
    Customer_Phone: booking.Customer_Phone,
    Order_Date: booking.Order_Date,
    Total_Amount: Number(booking.Total_Amount),
    Order_Status: booking.Order_Status,
    items: detailsByBooking.get(booking.id) || []
  }));
}

async function completeOrder(body) {
  const bookingId = Number(body.rowId);
  if (!Number.isInteger(bookingId) || bookingId < 1) throw new HttpError('Order ID is missing or invalid.');
  const [result] = await pool.execute(
    "UPDATE Booking SET Booking_Status = 'Completed' WHERE Booking_ID = ?",
    [bookingId]
  );
  if (!result.affectedRows) {
    const [rows] = await pool.execute('SELECT Booking_ID FROM Booking WHERE Booking_ID = ?', [bookingId]);
    if (!rows.length) throw new HttpError('Order not found.', 404);
  }
  return { success: true };
}

async function uploadImage(body) {
  if (typeof body.data !== 'string') throw new HttpError('Image data is missing.');
  const match = body.data.match(/^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/]+={0,2})$/);
  if (!match) throw new HttpError('Choose a JPG, PNG, WebP, or GIF image.');
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.length > 5 * 1024 * 1024) throw new HttpError('Food images must be 5 MB or smaller.');
  if (buffer.toString('base64') !== match[2]) throw new HttpError('The selected image is invalid.');
  const extension = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif' }[match[1]];
  const filename = `${randomBytes(16).toString('hex')}${extension}`;
  await mkdir(uploadsDirectory, { recursive: true });
  await writeFile(resolve(uploadsDirectory, filename), buffer, { flag: 'wx' });
  return { url: `/uploads/${filename}` };
}

function serveImage(pathname, res) {
  const filename = pathname.slice('/uploads/'.length);
  if (!/^[a-f0-9]{32}\.(?:jpg|png|webp|gif)$/.test(filename)) return json(res, 404, { error: 'Image not found.' });
  const filePath = resolve(uploadsDirectory, filename);
  const mimeType = { '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif' }[extname(filename)];
  const stream = createReadStream(filePath);
  stream.on('error', () => {
    if (res.headersSent) return res.destroy();
    json(res, 404, { error: 'Image not found.' });
  });
  res.writeHead(200, { 'Content-Type': mimeType, 'Cache-Control': 'public, max-age=31536000, immutable' });
  stream.pipe(res);
}

async function handleRequest(req, res, url) {
  if (req.method === 'GET' && url.pathname === '/api/auth/session') {
    return json(res, 200, { admin: getAdmin(req) });
  }
  if (req.method === 'POST' && url.pathname === '/api/auth/login') {
    const body = await readJson(req);
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (!email || !password) throw new HttpError('Enter your email and password.');
    const [admins] = await pool.execute(
      'SELECT Admin_ID, Admin_Name, Email, Password_Hash FROM Admin WHERE Email = ? LIMIT 1',
      [email]
    );
    const record = admins[0];
    if (!record || !(await verifyPassword(password, record.Password_Hash))) {
      throw new HttpError('Email or password is incorrect.', 401);
    }
    const admin = { id: String(record.Admin_ID), name: record.Admin_Name, email: record.Email };
    const token = randomBytes(32).toString('hex');
    sessions.set(token, { admin, expiresAt: Date.now() + sessionDurationMs });
    res.setHeader('Set-Cookie', `smartdine_session=${token}; Max-Age=${sessionDurationMs / 1000}; ${cookieOptions()}`);
    return json(res, 200, { admin });
  }
  if (req.method === 'POST' && url.pathname === '/api/auth/logout') {
    const cookie = (req.headers.cookie || '').split(';').map(part => part.trim())
      .find(part => part.startsWith('smartdine_session='));
    if (cookie) sessions.delete(cookie.slice('smartdine_session='.length));
    res.setHeader('Set-Cookie', `smartdine_session=; Max-Age=0; ${cookieOptions()}`);
    return json(res, 200, { success: true });
  }

  if (req.method === 'GET' && url.pathname === '/api/food') return json(res, 200, await listFood());
  if (req.method === 'GET' && url.pathname === '/api/categories') return json(res, 200, await listCategories());
  if (req.method === 'GET' && url.pathname === '/api/tables') return json(res, 200, await listTables());
  if (req.method === 'GET' && url.pathname === '/api/orders') {
    requireAdmin(req);
    return json(res, 200, { orders: await listOrders() });
  }
  if (req.method === 'POST' && url.pathname === '/api/payment/create-order') {
    return json(res, 201, await createPaymentOrder(await readJson(req)));
  }
  if (req.method === 'POST' && url.pathname === '/api/payment/verify') {
    return json(res, 200, await verifyPayment(await readJson(req)));
  }
  if (req.method === 'POST' && url.pathname === '/api/orders') {
    throw new HttpError('Pay with Razorpay before confirming an order.', 402);
  }
  if (req.method === 'POST' && url.pathname === '/api/orders/complete') {
    requireAdmin(req);
    return json(res, 200, await completeOrder(await readJson(req)));
  }
  if (req.method === 'POST' && url.pathname === '/api/uploads') {
    requireAdmin(req);
    return json(res, 201, await uploadImage(await readJson(req, 7_000_000)));
  }
  if (url.pathname.startsWith('/uploads/') && req.method === 'GET') return serveImage(url.pathname, res);

  if (req.method === 'POST' && url.pathname === '/api/food') {
    requireAdmin(req);
    const body = foodPayload(await readJson(req));
    const [result] = await pool.execute(
      `INSERT INTO Food_Item (Food_Name, Price, Description, Availability, Category_ID, Image_URL, Food_Type)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [body.Name, body.Price, body.Description, body.Availability, body.Category_ID, body.Image_URL, body.Food_Type]
    );
    return json(res, 201, { id: String(result.insertId) });
  }

  let match = url.pathname.match(/^\/api\/food\/(\d+)(\/archive)?$/);
  if (match && req.method === 'PATCH' && match[2]) {
    requireAdmin(req);
    const [result] = await pool.execute('UPDATE Food_Item SET Availability = 0 WHERE Food_ID = ?', [Number(match[1])]);
    if (!result.affectedRows) {
      const [rows] = await pool.execute('SELECT Food_ID FROM Food_Item WHERE Food_ID = ?', [Number(match[1])]);
      if (!rows.length) throw new HttpError('Food item not found.', 404);
    }
    return json(res, 200, { success: true });
  }
  if (match && req.method === 'PUT' && !match[2]) {
    requireAdmin(req);
    const body = foodPayload(await readJson(req));
    const [result] = await pool.execute(
      `UPDATE Food_Item SET Food_Name = ?, Price = ?, Description = ?, Availability = ?,
       Category_ID = ?, Image_URL = ?, Food_Type = ? WHERE Food_ID = ?`,
      [body.Name, body.Price, body.Description, body.Availability, body.Category_ID, body.Image_URL, body.Food_Type, Number(match[1])]
    );
    if (!result.affectedRows) {
      const [rows] = await pool.execute('SELECT Food_ID FROM Food_Item WHERE Food_ID = ?', [Number(match[1])]);
      if (!rows.length) throw new HttpError('Food item not found.', 404);
    }
    return json(res, 200, { success: true });
  }

  match = url.pathname.match(/^\/api\/categories(?:\/(\d+))?$/);
  if (match && req.method === 'POST' && !match[1]) {
    requireAdmin(req);
    const [result] = await pool.execute('INSERT INTO Category (Category_Name) VALUES (?)', [categoryName(await readJson(req))]);
    return json(res, 201, { id: String(result.insertId) });
  }
  if (match && req.method === 'PUT' && match[1]) {
    requireAdmin(req);
    const [result] = await pool.execute('UPDATE Category SET Category_Name = ? WHERE Category_ID = ?', [categoryName(await readJson(req)), Number(match[1])]);
    if (!result.affectedRows) {
      const [rows] = await pool.execute('SELECT Category_ID FROM Category WHERE Category_ID = ?', [Number(match[1])]);
      if (!rows.length) throw new HttpError('Category not found.', 404);
    }
    return json(res, 200, { success: true });
  }

  match = url.pathname.match(/^\/api\/tables(?:\/(\d+))?$/);
  if (match && req.method === 'POST' && !match[1]) {
    requireAdmin(req);
    const table = tablePayload(await readJson(req));
    const [result] = await pool.execute(
      'INSERT INTO Restaurant_Table (Table_Number, Capacity, Table_Status) VALUES (?, ?, ?)',
      [table.number, table.capacity, 'Available']
    );
    return json(res, 201, { id: String(result.insertId) });
  }
  if (match && req.method === 'PUT' && match[1]) {
    requireAdmin(req);
    const table = tablePayload(await readJson(req));
    const [result] = await pool.execute(
      'UPDATE Restaurant_Table SET Table_Number = ?, Capacity = ? WHERE Table_ID = ?',
      [table.number, table.capacity, Number(match[1])]
    );
    if (!result.affectedRows) {
      const [rows] = await pool.execute('SELECT Table_ID FROM Restaurant_Table WHERE Table_ID = ?', [Number(match[1])]);
      if (!rows.length) throw new HttpError('Dining table not found.', 404);
    }
    return json(res, 200, { success: true });
  }

  return json(res, 404, { error: 'Not found.' });
}

const server = createServer(async (req, res) => {
  try {
    await handleRequest(req, res, new URL(req.url, 'http://localhost'));
  } catch (error) {
    const status = error instanceof HttpError ? error.status : error.code === 'ER_DUP_ENTRY' ? 409 : 500;
    if (status === 500) console.error(error);
    if (!res.headersSent) {
      json(res, status, {
        error: status === 500 ? 'Server request failed. Check the configured services and API logs.' :
          status === 409 ? 'A record with the same unique value already exists.' : error.message
      });
    }
  }
});

server.listen(port, '0.0.0.0', () => console.log(`SMART DINE database API listening on port ${port}`));
