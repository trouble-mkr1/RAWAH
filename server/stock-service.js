const pool = require('./db');

class StockError extends Error {
    constructor(message) {
        super(message);
        this.name = 'StockError';
    }
}

// Every stock-changing operation, including future deliveries, must use
// this transaction helper. The lock serializes concurrent stock writes.

async function withStockTransaction(work){
    const client = await pool.connect();

    try {
        await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
        await client.query('SELECT pg_advisory_xact_lock(220,1)');
        const result = await work(client);
        await validateStockLedger(client);
        await client.query('COMMIT');
        return result;
    } catch(error) {
        await client.query('ROLLBACK').catch(()=> {});
        throw error;
    } finally {
        client.release();
    }
}

async function validateStockLedger(client) {
    const opening = await client.query(`
        SELECT to_char(adjustment_date, 'YYYY-MM-DD') AS opening_date
        FROM stock_adjustments WHERE kind = 'opening'`);
    if(opening.rowCount) {
        const earlier = await client.query(
            `SELECT 1 FROM stock_ledger WHERE entry_date < $1::date
            LIMIT 1`,
            [opening.rows[0].opening_date]
        );
        if(earlier.rowCount) {
            throw new StockError ('Stock records cannot precede Opening Stock date!!!');
        }
    }
    
    // Check every day's closing balance, not just today's stock.
    // This protects backdated entries from making past stock negative.
    const negative = await client.query(
        `WITH daily AS (
        SELECT entry_date, sum(quantity_change) AS change
        FROM stock_ledger GROUP BY entry_date),
        balances AS (
        SELECT entry_date, sum(change) OVER (ORDER BY entry_date) AS balance
        FROM daily )
        SELECT to_char(entry_date, 'YYYY-MM-DD') AS entry_date FROM balances
        WHERE balance < 0
        ORDER BY entry_date LIMIT 1`
    );

    if(negative.rowCount) {
        throw new StockError(
            'Insufficient stock on '+ negative.rows[0].entry_date + 
            '. Check production and stock entries for the date.'
        );
    }
}

module.exports = {
    StockError,
    withStockTransaction,
    validateStockLedger
};

