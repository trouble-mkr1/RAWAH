const { moneyValue, validDate, validId } = require('./customer-validation');
const { bottleQuantity } = require('./stock-validation');

function toPaise(value) {
    const negative = value.startsWith('-');
    const unsigned = negative ? value.slice(1) : value;
    const [whole, fraction = ''] = unsigned.split('.');
    const amount = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
    return negative ? -amount :amount;
}

function validRequestId(value) {
    return typeof value === 'string' &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function deliveryFields(body, today) {
    const customerId = body?.customer_id;
    const agentId = body?.agent_id;
    const date = body?.entry_date;
    const requestId = body?.request_id;
    const sold = bottleQuantity(body?.sold_qty);
    const samples = bottleQuantity(body?.sample_qty);
    const payment = moneyValue(body?.payment_amount);
    const replacements = bottleQuantity(body?.replacement_qty);
    
    if (!validId(customerId) || !validId(agentId) || !validDate(date, today) ||
        !validRequestId(requestId) || sold === null || samples === null ||
        replacements === null || payment === null) {
        return null;
    }

    const total = sold + samples + replacements;
    const paid = payment !== '0.00';
    const rate = total > 0 ? moneyValue(body?.rate) : null;
    const method = paid ? body?.payment_method : null;

    if (total === 0 && !paid) {
        return null;
    }
    if (total > 0 && (!rate || rate === '0.00')) {
        return null;
    }
    if (paid && !['cash', 'upi'].includes(method)) {
        return null;
    }

    // sale_amount in the existing schema is NUMERIC(16,2).
    if (rate && BigInt(sold) * toPaise(rate) > 9999999999999999n) {
        return null;
    }

    return {
        customerId,
        agentId,
        date,
        requestId: requestId.toLowerCase(),
        sold,
        samples,
        replacements,
        total,
        rate,
        payment,
        method
    };
}

module.exports = {
    deliveryFields,
    toPaise
};
