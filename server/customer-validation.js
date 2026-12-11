//money is validated as decimal text
function moneyValue(value, allowNegative = false) {
    if (typeof value !== 'string'){
        return null;
    }
    const text = value.trim();
    const pattern = allowNegative 
            ?/^-?\d{1,10}(?:\.\d{1,2})?$/
            :/^\d{1,10}(?:\.\d{1,2})?$/;
    if (!pattern.test(text)) {
        return null;
    } 

    const negative = text.startsWith('-');
    const unsigned = negative ? text.slice(1) : text;
    const [whole, fraction = ''] = unsigned.split('.');
    const cents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
    const sign = negative && cents !== 0n ? '-' : '';

    return sign + String(cents / 100n) + '.' + String(cents % 100n).padStart(2,'0');
}

function businessToday() {
    const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
     }).formatToParts(new Date());

     const get = type => parts.find(part => part.type === type).value;
     return get('year') + '-' + get('month') + '-' + get('day');

}

function validDate(value, today = businessToday()){
    if(typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)){
        return false;
    }
    const date = new Date(value + 'T00:00:00Z');
    return value >= '1900-01-01' && value <= today && !Number.isNaN(date.getTime()) && 
    date.toISOString().slice(0,10) === value;   

}

function customerFields(body) {
    const name = typeof body?.shop_name === 'string' ? body.shop_name.trim() : '';
    const phone = typeof body?.phone === 'string'? body.phone.trim(): '';
    const address = typeof body?.address === 'string' ?body.address.trim(): '';
    const rawRate = body?.default_rate;
    const noRate = rawRate === null || rawRate === undefined ||
        (typeof rawRate === 'string' && rawRate.trim() === '');
    const rate = noRate ? null : moneyValue(rawRate);
    if (!name || name.length > 150 || phone.length > 40 ||
        address.length > 500 || (!noRate && (!rate || rate === '0.00')) ||
        (body?.phone != null && typeof body.phone !== 'string') ||
        (body?.address != null && typeof body.address !== 'string')) {
        return null;
    }

    return {
        name,
        phone: phone || null,
        address: address || null,
        rate
    };
}

function validId(value) {
    return typeof value === 'string' && /^[1-9]\d{0,17}$/.test(value);
}

function pageNumber(value) {
    if (value === undefined) {
        return 1;
    }

    if (typeof value !== 'string' || !/^[1-9]\d{0,4}$/.test(value)) {
        return null;
    }

    return Number(value);
}

function validMonth(value) {
    return typeof value === 'string' &&
        /^(19\d{2}|[2-9]\d{3})-(0[1-9]|1[0-2])$/.test(value);
}

module.exports = {
    moneyValue,
    businessToday,
    validDate,
    customerFields,
    validId,
    pageNumber,
    validMonth
};
