require('dotenv').config();
const express = require('express');
const cors = require('cors');
const crypto = require('crypto');

const app = express();
app.use(cors());
app.use(express.json({
  verify: (req, _res, buf) => {
    req.rawBody = buf.toString('utf8');
  }
}));

const actors = { riders: [], restaurants: [], customers: [] };
const orders = new Map();
const offers = new Map();
const idempotencyMap = new Map();
const processedWebhooks = new Set();

const ALLOWED_TRANSITIONS = {
  PLACED: ['ACCEPTED', 'CANCELLED'],
  ACCEPTED: ['READY', 'CANCELLED'],
  READY: ['PICKED_UP', 'CANCELLED'],
  PICKED_UP: ['DELIVERED', 'CANCELLED'],
  DELIVERED: [],
  CANCELLED: []
};

app.get('/', (_req, res) => {
  res.json({ status: 'ok', service: 'tomato-live-backend' });
});

app.get('/docs', (_req, res) => {
  res.json({
    endpoints: [
      'POST /api/eval/actors',
      'POST /api/orders',
      'POST /api/orders/:id/status',
      'GET /api/orders/:id',
      'POST /api/riders/:id/location',
      'GET /api/riders/:id/offers',
      'POST /api/riders/:id/offers/:offerId/accept',
      'POST /api/payments/webhook',
      'POST /api/support/ask'
    ]
  });
});

app.post('/api/eval/actors', (req, res) => {
  const { riders = 0, restaurants = 0, customers = 0, near, rider_capacity = 2 } = req.body || {};
  const makeList = (n, prefix) => Array.from({ length: n }, (_, i) => ({
    id: `${prefix}_${i + 1}`,
    token: `tok_${prefix}_${i + 1}`,
    ...(prefix === 'rider' ? { capacity: rider_capacity, location: near || null } : {})
  }));
  actors.riders = makeList(riders, 'rider');
  actors.restaurants = makeList(restaurants, 'rest');
  actors.customers = makeList(customers, 'cust');
  res.json(actors);
});

app.post('/api/orders', (req, res) => {
  const key = req.header('Idempotency-Key');
  if (!key) return res.status(400).json({ error: 'Idempotency-Key header required' });
  if (idempotencyMap.has(key)) {
    return res.status(200).json(orders.get(idempotencyMap.get(key)));
  }
  const id = `ord_${crypto.randomUUID().slice(0, 8)}`;
  const order = {
    id,
    status: 'PLACED',
    total: Number(req.body?.total ?? 0),
    rider_id: null,
    items: req.body?.items || [],
    created_at: new Date().toISOString()
  };
  orders.set(id, order);
  idempotencyMap.set(key, id);

  if (actors.riders[0]) {
    const offerId = `off_${crypto.randomUUID().slice(0, 8)}`;
    const riderId = actors.riders[0].id;
    const list = offers.get(riderId) || [];
    list.push({ offer_id: offerId, order_id: id, status: 'PENDING' });
    offers.set(riderId, list);
  }
  res.status(201).json(order);
});

app.post('/api/orders/:id/status', (req, res) => {
  const order = orders.get(req.params.id);
  if (!order) return res.status(404).json({ error: 'Order not found' });
  const next = req.body?.status;
  if (!ALLOWED_TRANSITIONS[order.status]?.includes(next)) {
    return res.status(400).json({ error: `Illegal transition ${order.status} -> ${next}` });
  }
  order.status = next;
  res.json(order);
});

app.get('/api/orders/:id', (req, res) => {
  const order = orders.get(req.params.id);
  if (!order) return res.status(404).json({ error: 'Order not found' });
  res.json(order);
});

app.post('/api/riders/:id/location', (req, res) => {
  const rider = actors.riders.find(r => r.id === req.params.id);
  if (!rider) return res.status(404).json({ error: 'Rider not found' });
  rider.location = { lat: req.body?.lat, lng: req.body?.lng, updated_at: Date.now() };
  res.json({ ok: true, rider });
});

app.get('/api/riders/:id/offers', (req, res) => {
  res.json({ offers: offers.get(req.params.id) || [] });
});

app.post('/api/riders/:id/offers/:offerId/accept', (req, res) => {
  const list = offers.get(req.params.id) || [];
  const offer = list.find(o => o.offer_id === req.params.offerId);
  if (!offer) return res.status(404).json({ error: 'Offer not found' });
  offer.status = 'ACCEPTED';
  const order = orders.get(offer.order_id);
  if (order) {
    order.rider_id = req.params.id;
    order.status = 'ACCEPTED';
  }
  res.json({ ok: true, offer, order });
});

app.post('/api/payments/webhook', (req, res) => {
  const sig = req.header('X-Signature') || '';
  const secret = process.env.WEBHOOK_SECRET || 'whsec_aiopen_r2_test';
  const parts = Object.fromEntries(sig.split(',').map(p => p.split('=')));
  if (!parts.t || !parts.v1) return res.status(401).json({ error: 'Missing signature' });
  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${parts.t}.${req.rawBody || ''}`)
    .digest('hex');
  if (expected !== parts.v1) return res.status(401).json({ error: 'Invalid signature' });

  const { id, type, data } = req.body || {};
  if (id && processedWebhooks.has(id)) return res.status(200).json({ duplicate: true });
  if (id) processedWebhooks.add(id);

  if (type === 'payment.succeeded' && data?.order_id && orders.has(data.order_id)) {
    orders.get(data.order_id).paid = true;
  }
  res.json({ ok: true });
});

app.post('/api/support/ask', (req, res) => {
  const { order_id, question = '' } = req.body || {};
  const order = orders.get(order_id);
  if (!order) return res.status(404).json({ error: 'Order not found' });
  res.json({
    order_id: order.id,
    status: order.status,
    answer: `Order ${order.id} is currently ${order.status}. Question: ${question}`
  });
});

const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`Server running on port ${port}`));