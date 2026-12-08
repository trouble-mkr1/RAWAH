const { validDate } = require('./customer-validation');

function bottleQuantity(value) {
    if (typeof value !== 'string' || !/^\d{1,10}$/.test(value)) {
        return null;
    }

    const quantity = Number(value);
    if(quantity > 2147483647) {
        return null;
    }
    return quantity;
}

function productionFields(body, today) {
    const date = body?.production_date;
    const produced = bottleQuantity(body?.produced_qty);
    const rejected = bottleQuantity(body?.rejected_qty ?? '0');
    const remarks = body?.remarks ?? '';

    if (!validDate(date, today) || produced === null || produced === 0 ||
        rejected === null || rejected > produced || typeof remarks !== 'string' || remarks.length > 500)
        {
            return null;
        }
        return {
            date, 
            produced,
            rejected,
            remarks : remarks.trim() || null
        };
}

function adjustmentFields(body, today) {
    const date = body?.adjustment_date;
    const kind = body?.kind;
    const quantity = bottleQuantity(body?.quantity);
    const reason = body?.reason;
    const direction = body?.direction;

    if(!validDate(date, today) || quantity === null|| quantity === 0 ||
        !['opening', 'damage', 'correction'].includes(kind) || typeof reason !== 'string' ||
        !reason.trim() || reason.length > 500 || !['add', 'remove'].includes(direction)){
            return null;
    }

    if((kind === 'opening' && direction !== 'add') || 
        (kind === 'damage' && direction !== 'remove')){
            return null;
    }

    const change = direction === 'remove' ? -quantity : quantity;
    return { date, kind, change, reason: reason.trim() };
    
}

module.exports = {
    bottleQuantity,
    productionFields,
    adjustmentFields
};