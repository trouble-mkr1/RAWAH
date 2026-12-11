const { moneyValue, validDate, validId } = require('./customer-validation');
const { bottleQuantity } = require('./stock-validation');

function toPaise(value) {
    const negative = value.startsWith('-');
    const unsigned = negative ? value.slice(1) : value;
    const [whole, fraction = ''] = unsigned.split('.');
    const amount = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
    return negative ? -amount : amount;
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

// Each visit contains distinct product lines, plus a single payment.
function multiDeliveryFields(body, today) {
    if (!Array.isArray(body?.items) || body.items.length > 50) {
        return null;
    }
    const common = deliveryFields({
        ...body,
        sold_qty: '0',
        sample_qty: '0',
        replacement_qty: '0',
        payment_amount: '1',
        payment_method: 'cash'
    }, today);
    const payment = moneyValue(body.payment_amount);
    if (!common || payment === null) {
        return null;
    }
    const method = payment === '0.00' ? null : body.payment_method;
    if (payment !== '0.00' && !['cash', 'upi'].includes(method)) {
        return null;
    }
    const items = [];
    const seen = new Set();
    for (const item of body.items) {
        if (!validId(item?.product_id) || seen.has(item.product_id)) {
            return null;
        }
        const line = deliveryFields({
            ...item,
            customer_id: common.customerId,
            agent_id: common.agentId,
            entry_date: common.date,
            request_id: common.requestId,
            payment_amount: '0'
        }, today);
        if (!line) {
            return null;
        }
        seen.add(item.product_id);
        items.push({
            productId: item.product_id,
            sold: line.sold,
            samples: line.samples,
            replacements: line.replacements,
            rate: line.rate,
            total: line.total
        });
    }
    if (!items.length && payment === '0.00') {
        return null;
    }
    return {
        customerId: common.customerId,
        agentId: common.agentId,
        date: common.date,
        requestId: common.requestId,
        items,
        total: items.reduce((sum, item) => sum + item.total, 0),
        payment,
        method
    };
}

module.exports = {
    deliveryFields,
    multiDeliveryFields,
    toPaise
};
