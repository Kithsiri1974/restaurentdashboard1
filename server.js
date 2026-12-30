const express = require('express');
const { Pool } = require('pg');
const path = require('path');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 3000;

// PostgreSQL Connection Setup (Neon Cloud DB)
const rawConnectionString = process.env.DATABASE_URL || '';
const isLocalDb = !rawConnectionString || /localhost|127\.0\.0.1/.test(rawConnectionString);

// Strip sslmode from the query string if present so pg doesn't override the explicit ssl object
let connectionString = rawConnectionString;
try {
  if (rawConnectionString) {
    const parsedUrl = new URL(rawConnectionString);
    parsedUrl.searchParams.delete('sslmode');
    connectionString = parsedUrl.toString();
  }
} catch (_) {
  connectionString = rawConnectionString;
}

const pool = new Pool({
  connectionString,
  ssl: isLocalDb ? false : { rejectUnauthorized: false },
  max: 5,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000
});

pool.on('error', (err) => {
  console.error('Unexpected PostgreSQL pool error:', err);
});

// Middleware
app.use(express.json());

// Serve static assets from public and root folders without hijacking /api
const publicDir = path.join(__dirname, 'public');
app.use(express.static(publicDir, { index: false }));
app.use(express.static(__dirname, { index: false }));

// Optional separate route module for Order Requests (ord_req table)
let orderRequestsRouter;
try {
  orderRequestsRouter = require('./api/ordReq')(pool);
} catch (e) {
  try {
    orderRequestsRouter = require('./ordReq')(pool);
  } catch (err) {
    // Inline /api/ord-req routes below handle requests when no external module exists.
  }
}

if (orderRequestsRouter) {
  app.use('/api/order-requests', orderRequestsRouter);
  app.use('/api/ord-req', orderRequestsRouter);
}

const serveIndexHtml = (req, res) => {
  res.sendFile(path.join(publicDir, 'index.html'), (err) => {
    if (err) {
      res.sendFile(path.join(__dirname, 'index.html'), (err2) => {
        if (err2) {
          res.status(404).send('index.html not found');
        }
      });
    }
  });
};

// ==========================================================
// HEALTH CHECK
// ==========================================================
app.get('/api/health', async (req, res) => {
  try {
    const result = await pool.query('SELECT NOW() AS now, current_database() AS db');
    res.json({ ok: true, db: result.rows[0].db, now: result.rows[0].now });
  } catch (err) {
    console.error('Health check failed:', err);
    res.status(500).json({
      ok: false,
      hasDatabaseUrl: Boolean(rawConnectionString),
      error: err.message
    });
  }
});

// ==========================================================
// 0. USERS / STEWARDS ENDPOINT
// ==========================================================
app.get('/api/users', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT "user" AS user_name, code FROM "user" ORDER BY "user" ASC');
    res.json(rows);
  } catch (err) {
    console.warn('Could not query "user" table for /api/users:', err.message);
    res.json([
      { user_name: 'aruna' },
      { user_name: 'nilantha' }
    ]);
  }
});

// ==========================================================
// 1. STOCK MAST ENDPOINTS
// ==========================================================
app.get('/api/stock-view', async (req, res) => {
  try {
    const query = `
      SELECT 
        it_code,
        it_desc,
        item_cat,
        item_size,
        it_unit,
        item_type,
        stock_in_hnd,
        reorderlevel,
        open_stock,
        fowd_qty,
        dayopenbal,
        dayclosebal,
        it_uprise_pur,
        it_uprise_sal,
        open_stock_date,
        proces_date,
        last_purch_date,
        rack_no,
        user_name,
        softdrbeer,
        mapit_code,
        td_special,
        pic_link,
        remarks,
        CASE 
          WHEN stock_in_hnd <= 0 THEN 'OUT OF STOCK'
          WHEN stock_in_hnd <= reorderlevel THEN 'LOW STOCK'
          ELSE 'IN STOCK'
        END AS stock_status
      FROM stock_mast
      ORDER BY it_code ASC, item_size ASC
    `;
    const { rows } = await pool.query(query);
    res.json(rows);
  } catch (err) {
    console.error('Error fetching stock view:', err);
    res.status(500).json({ error: 'Failed to retrieve stock data', details: err.message });
  }
});

app.post('/api/stock', async (req, res) => {
  const {
    it_code, it_desc, item_cat, item_size, it_unit, item_type,
    stock_in_hnd, reorderlevel, open_stock, fowd_qty, dayopenbal,
    dayclosebal, it_uprise_pur, it_uprise_sal, open_stock_date,
    proces_date, last_purch_date, rack_no, user_name, softdrbeer,
    mapit_code, td_special, pic_link, remarks
  } = req.body;

  if (!it_code) {
    return res.status(400).json({ error: 'Item Code (it_code) is required' });
  }

  try {
    const insertQuery = `
      INSERT INTO stock_mast (
        it_code, it_desc, item_cat, item_size, it_unit, item_type,
        stock_in_hnd, reorderlevel, open_stock, fowd_qty, dayopenbal,
        dayclosebal, it_uprise_pur, it_uprise_sal, open_stock_date,
        proces_date, last_purch_date, rack_no, user_name, softdrbeer,
        mapit_code, td_special, pic_link, remarks
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
        $11, $12, $13, $14, $15, $16, $17, $18, $19, $20,
        $21, $22, $23, $24
      )
    `;

    const values = [
      it_code, it_desc || null, item_cat || null, (item_size || '').trim(),
      it_unit || null, item_type || null, stock_in_hnd ?? 0,
      reorderlevel ?? 0, open_stock ?? 0, fowd_qty || null,
      dayopenbal ?? 0, dayclosebal ?? 0, it_uprise_pur ?? 0,
      it_uprise_sal ?? 0, open_stock_date || null, proces_date || null,
      last_purch_date || null, rack_no || null, user_name || null,
      softdrbeer || null, mapit_code || null, td_special || null,
      pic_link || null, remarks || null
    ];

    await pool.query(insertQuery, values);
    res.status(201).json({ success: true, message: 'Stock item added successfully' });
  } catch (err) {
    console.error('Error adding stock item:', err);
    res.status(500).json({ error: 'Failed to add stock item', details: err.message });
  }
});

app.put('/api/stock/:it_code/:item_size', async (req, res) => {
  const { it_code, item_size } = req.params;
  const {
    it_desc, item_cat, item_size: newSize, it_unit, item_type,
    stock_in_hnd, reorderlevel, open_stock, fowd_qty, dayopenbal,
    dayclosebal, it_uprise_pur, it_uprise_sal, open_stock_date,
    proces_date, last_purch_date, rack_no, user_name, softdrbeer,
    mapit_code, td_special, pic_link, remarks
  } = req.body;

  try {
    const updateQuery = `
      UPDATE stock_mast 
      SET 
        it_desc = $1, item_cat = $2, item_size = $3, it_unit = $4,
        item_type = $5, stock_in_hnd = $6, reorderlevel = $7,
        open_stock = $8, fowd_qty = $9, dayopenbal = $10,
        dayclosebal = $11, it_uprise_pur = $12, it_uprise_sal = $13,
        open_stock_date = $14, proces_date = $15, last_purch_date = $16,
        rack_no = $17, user_name = $18, softdrbeer = $19,
        mapit_code = $20, td_special = $21, pic_link = $22, remarks = $23
      WHERE it_code = $24 AND COALESCE(item_size, '') = COALESCE($25, '')
    `;

    const values = [
      it_desc || null, item_cat || null, (newSize ?? item_size ?? '').trim(),
      it_unit || null, item_type || null, stock_in_hnd ?? 0,
      reorderlevel ?? 0, open_stock ?? 0, fowd_qty || null,
      dayopenbal ?? 0, dayclosebal ?? 0, it_uprise_pur ?? 0,
      it_uprise_sal ?? 0, open_stock_date || null, proces_date || null,
      last_purch_date || null, rack_no || null, user_name || null,
      softdrbeer || null, mapit_code || null, td_special || null,
      pic_link || null, remarks || null, it_code, (item_size || '').trim()
    ];

    const result = await pool.query(updateQuery, values);
    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'Item variant not found' });
    }

    res.json({ success: true, message: 'Stock item updated successfully' });
  } catch (err) {
    console.error('Error updating stock item:', err);
    res.status(500).json({ error: 'Failed to update item', details: err.message });
  }
});

app.delete('/api/stock/:it_code/:item_size', async (req, res) => {
  const { it_code, item_size } = req.params;

  try {
    const deleteQuery = `DELETE FROM stock_mast WHERE it_code = $1 AND COALESCE(item_size, '') = COALESCE($2, '')`;
    const result = await pool.query(deleteQuery, [it_code, (item_size || '').trim()]);
    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'Item variant not found' });
    }

    res.json({ success: true, message: 'Item deleted successfully' });
  } catch (err) {
    console.error('Error deleting item:', err);
    res.status(500).json({ error: 'Failed to delete item', details: err.message });
  }
});

// ==========================================================
// 2. ORDER REQUEST ENDPOINTS (ord_req table)
// ==========================================================
if (!orderRequestsRouter) {
  app.get('/api/ord-req', async (req, res) => {
    try {
      const search = String(req.query.search || '').trim();
      const tableNo = String(req.query.table_no || '').trim();
      const reqNo = String(req.query.req_no || '').trim();

      const conditions = ["(status IS DISTINCT FROM 'COMPLETED')"];
      const params = [];

      if (tableNo) {
        params.push(tableNo);
        conditions.push(`TRIM(COALESCE(table_no, '')) = $${params.length}`);
      }

      if (reqNo) {
        params.push(reqNo);
        conditions.push(`TRIM(COALESCE(req_no, '')) = $${params.length}`);
      }

      if (search) {
        params.push(`%${search}%`);
        const p = `$${params.length}`;
        conditions.push(`(
          COALESCE(req_no, '') ILIKE ${p}
          OR COALESCE(it_code, '') ILIKE ${p}
          OR COALESCE(it_desc, '') ILIKE ${p}
          OR COALESCE(item_size, '') ILIKE ${p}
          OR COALESCE(table_no, '') ILIKE ${p}
        )`);
      }

      const query = `
        SELECT *
        FROM ord_req
        WHERE ${conditions.join(' AND ')}
        ORDER BY req_date DESC, req_no DESC
      `;

      const { rows } = await pool.query(query, params);
      res.json(rows);
    } catch (err) {
      console.error('Error fetching ord_req:', err);
      res.status(500).json({ error: 'Failed to fetch order requests', details: err.message });
    }
  });

  app.get('/api/ord-req/print-bill/:req_no', async (req, res) => {
    const { req_no } = req.params;
    try {
      const query = `
        SELECT o.*, COALESCE(s.it_uprise_sal, 0) AS unit_price 
        FROM ord_req o
        LEFT JOIN stock_mast s
          ON o.it_code = s.it_code
         AND (COALESCE(o.item_size, '') = COALESCE(s.item_size, '') OR COALESCE(s.item_size, '') = '')
        WHERE o.req_no = $1
      `;
      const { rows } = await pool.query(query, [req_no]);
      if (rows.length === 0) {
        return res.status(404).json({ error: 'No items found for this request number' });
      }
      res.json(rows);
    } catch (err) {
      console.error('Error fetching bill for printing:', err);
      res.status(500).json({ error: 'Failed to retrieve bill items', details: err.message });
    }
  });

  app.post('/api/ord-req/final-bill', async (req, res) => {
    const { req_no } = req.body;
    if (!req_no) {
      return res.status(400).json({ error: 'Request number is required' });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const ordResult = await client.query(`SELECT * FROM ord_req WHERE req_no = $1`, [req_no]);
      if (ordResult.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'No records found for this Request No.' });
      }

      for (const item of ordResult.rows) {
        const saleNo = 'S' + Date.now() + Math.floor(Math.random() * 1000);
        await client.query(
          `INSERT INTO sale (sal_no, sal_date, sal_date1, table_no, it_code, item_size, qty, it_desc, teleno, req_no)
           VALUES ($1, NOW(), CURRENT_DATE, $2, $3, $4, $5, $6, $7, $8)`,
          [
            saleNo,
            item.table_no || null,
            item.it_code,
            (item.item_size || '').trim(),
            item.req_qty ?? item.qty ?? 1,
            item.it_desc || null,
            item.teleno || null,
            item.req_no
          ]
        );
      }

      await client.query(`UPDATE ord_req SET billfinal = 'Yes', status = 'COMPLETED' WHERE req_no = $1`, [req_no]);
      await client.query('COMMIT');
      res.json({ success: true, message: 'Bill finalized successfully.' });
    } catch (err) {
      await client.query('ROLLBACK');
      console.error('Error finalizing bill:', err);
      res.status(500).json({ error: 'Internal server error during bill finalization', details: err.message });
    } finally {
      client.release();
    }
  });

  app.post('/api/ord-req', async (req, res) => {
    const { req_no, req_date, table_no, it_code, it_desc, item_size, req_qty, qty, it_unit, teleno, status, req_ok, remarks, user, user_name } = req.body;

    const isOk = req_ok ?? false;
    const initialTimeOk = isOk ? new Date() : null;
    const assignedUser = (user || user_name || '').trim() || null;

    try {
      await pool.query(
        `INSERT INTO ord_req (req_no, req_date, table_no, it_code, it_desc, item_size, req_qty, it_unit, teleno, status, req_ok, time_ok, remarks, "user")
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
        [
          req_no,
          req_date || new Date(),
          table_no || null,
          it_code,
          it_desc || null,
          item_size ? String(item_size).trim() : null,
          req_qty ?? qty ?? 1,
          it_unit || null,
          teleno || null,
          status || 'PENDING',
          isOk,
          initialTimeOk,
          remarks || null,
          assignedUser
        ]
      );
      res.status(201).json({ success: true, message: 'Order request created' });
    } catch (err) {
      console.error('Error creating ord_req:', err);
      res.status(500).json({ error: 'Failed to create order request', details: err.message });
    }
  });

  const handleOrdReqUpdate = async (req, res) => {
    const {
      orig_req_no, orig_it_code, orig_item_size,
      req_no, req_date, table_no, it_code, it_desc,
      item_size, req_qty, qty, it_unit, teleno, status, req_ok, remarks,
      user, user_name, steward_name
    } = req.body;

    const matchReqNo = (req.params.req_no || orig_req_no || req_no || '').trim();
    const matchItCode = (req.params.it_code || orig_it_code || it_code || '').trim();
    const matchItemSize = (req.params.item_size ?? orig_item_size ?? item_size ?? '').trim();

    const newItCode = (it_code || matchItCode || '').trim();
    const newItemSize = (item_size ?? matchItemSize ?? '').trim();
    const assignedUser = (user || user_name || steward_name || '').trim() || null;

    if (!matchReqNo) {
      return res.status(400).json({ error: 'Order request number (req_no) is required' });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const rawQty = req_qty ?? qty;
      const parsedQty = !isNaN(parseFloat(rawQty)) ? parseFloat(rawQty) : 1;

      let parsedDate = null;
      if (req_date && !isNaN(Date.parse(req_date))) {
        parsedDate = new Date(req_date);
      }

      const isOk = typeof req_ok === 'boolean'
        ? req_ok
        : (req_ok === 'true' || req_ok === 1 || req_ok === '1');

      if (newItCode) {
        const stockResult = await client.query(
          `SELECT item_type, it_desc FROM stock_mast
           WHERE it_code = $1
             AND ($2::text = '' OR COALESCE(item_size, '') = $2::text)
           LIMIT 1`,
          [newItCode, newItemSize]
        );

        if (stockResult.rows.length > 0) {
          const itemType = (stockResult.rows[0].item_type || '').toLowerCase();
          const itemDesc = it_desc || stockResult.rows[0].it_desc || null;

          if (itemType === 'kic') {
            const kotNo = 'KOT-' + Date.now();
            await client.query('SAVEPOINT kot_insert');
            try {
              await client.query(
                `INSERT INTO "kot" (kot_no, kot_date, kot_date1, table_no, it_code, item_size, qty, it_desc, creatbill, user_name, steward_name, repprinted)
                 VALUES ($1, NOW(), CURRENT_DATE, $2, $3, $4, $5, $6, false, $7, $8, false)`,
                [kotNo, table_no || null, newItCode, newItemSize, parsedQty, itemDesc, user_name || assignedUser, steward_name || assignedUser]
              );
              await client.query('RELEASE SAVEPOINT kot_insert');
            } catch (kotErr) {
              await client.query('ROLLBACK TO SAVEPOINT kot_insert');
              console.warn('KOT insert skipped/failed:', kotErr.message);
            }
          } else if (itemType === 'bar') {
            const botNo = 'BOT-' + Date.now();
            await client.query('SAVEPOINT bot_insert');
            try {
              await client.query(
                `INSERT INTO bot (bot_no, bot_date, bot_date1, table_no, it_code, item_size, qty, it_desc)
                 VALUES ($1, NOW(), CURRENT_DATE, $2, $3, $4, $5, $6)`,
                [botNo, table_no || null, newItCode, newItemSize, parsedQty, itemDesc]
              );
              await client.query('RELEASE SAVEPOINT bot_insert');
            } catch (botErr) {
              await client.query('ROLLBACK TO SAVEPOINT bot_insert');
              console.warn('BOT insert skipped:', botErr.message);
            }
          }
        }
      }

      const existingRowQuery = await client.query(
        `SELECT req_ok, time_ok, "user" FROM ord_req
         WHERE req_no = $1
           AND ($2::text = '' OR it_code = $2::text)
           AND COALESCE(item_size, '') = $3::text
         LIMIT 1`,
        [matchReqNo, matchItCode, matchItemSize]
      );

      let finalTimeOk = null;
      let finalUser = assignedUser;

      if (existingRowQuery.rows.length > 0) {
        const currentReqOk = existingRowQuery.rows[0].req_ok;
        const currentTimeOk = existingRowQuery.rows[0].time_ok;
        finalUser = assignedUser ?? existingRowQuery.rows[0].user ?? null;
        finalTimeOk = isOk ? (!currentReqOk || !currentTimeOk ? new Date() : currentTimeOk) : null;
      }

      const result = await client.query(
        `UPDATE ord_req
         SET
           req_date = COALESCE($1, req_date),
           table_no = $2,
           it_code = COALESCE($3, it_code),
           it_desc = $4,
           item_size = $5,
           req_qty = $6,
           it_unit = $7,
           teleno = $8,
           status = $9,
           req_ok = $10,
           time_ok = $11,
           remarks = $12,
           "user" = $13
         WHERE req_no = $14
           AND ($15::text = '' OR it_code = $15::text)
           AND COALESCE(item_size, '') = $16::text`,
        [
          parsedDate,
          table_no || null,
          newItCode || null,
          it_desc || null,
          newItemSize || null,
          parsedQty,
          it_unit || null,
          teleno || null,
          status || 'PENDING',
          isOk,
          finalTimeOk,
          remarks || null,
          finalUser,
          matchReqNo,
          matchItCode,
          matchItemSize
        ]
      );

      if (result.rowCount === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Order request not found or no rows altered' });
      }

      await client.query('COMMIT');
      res.json({ success: true, message: 'Order request updated successfully' });
    } catch (err) {
      await client.query('ROLLBACK');
      console.error('FULL DATABASE ERROR UPDATING ORD_REQ:', err);
      res.status(500).json({ error: 'Failed to update order request', details: err.message });
    } finally {
      client.release();
    }
  };

  app.post('/api/ord-req/ok', async (req, res) => {
    req.body = { ...req.body, req_ok: true };
    return handleOrdReqUpdate(req, res);
  });

  app.put('/api/ord-req', handleOrdReqUpdate);
  app.put('/api/ord-req/:req_no', handleOrdReqUpdate);
  app.put('/api/ord-req/:req_no/:it_code', handleOrdReqUpdate);
  app.put('/api/ord-req/:req_no/:it_code/:item_size', handleOrdReqUpdate);

  const handleOrdReqDelete = async (req, res) => {
    const { req_no, it_code, item_size } = req.params;
    try {
      const result = await pool.query(
        `DELETE FROM ord_req 
         WHERE req_no = $1 
           AND ($2::text IS NULL OR it_code = $2::text)
           AND ($3::text IS NULL OR COALESCE(item_size, '') = $3::text)`,
        [req_no, it_code || null, item_size !== undefined ? item_size.trim() : null]
      );
      if (result.rowCount === 0) {
        return res.status(404).json({ error: 'Order request not found' });
      }
      res.json({ success: true, message: 'Order request deleted successfully' });
    } catch (err) {
      console.error('Error deleting ord_req:', err);
      res.status(500).json({ error: 'Failed to delete order request', details: err.message });
    }
  };

  app.delete('/api/ord-req/:req_no', handleOrdReqDelete);
  app.delete('/api/ord-req/:req_no/:it_code', handleOrdReqDelete);
  app.delete('/api/ord-req/:req_no/:it_code/:item_size', handleOrdReqDelete);
}

// ==========================================================
// 3. API 404 & FRONTEND ROUTES
// ==========================================================
app.use('/api', (req, res) => {
  res.status(404).json({ error: `API route not found: ${req.method} ${req.originalUrl}` });
});

app.get('/', serveIndexHtml);
app.get('/{*splat}', serveIndexHtml);

app.use((err, req, res, next) => {
  console.error('Unhandled server error:', err);
  if (req.originalUrl.startsWith('/api')) {
    return res.status(500).json({ error: 'Internal server error', details: err.message });
  }
  res.status(500).send('Internal server error');
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

module.exports = app;
