const { moneyValue, validDate, validId, validMonth, pageNumber } = require('./customer-validation');

const SHARED_CATEGORIES = ['water', 'gas', 'electricity', 'extra'];
const OPERATING_CATEGORIES = ['salary', 'rent', 'food'];

function optionalText(value, maxLength) {
    if (value === undefined || value === null) {
        return '';
    }
    if (typeof value !== 'string') {
        return null;
    }
    const text = value.trim();
    return text.length <= maxLength && !text.includes('\u0000') ? text : null;
}

function commonFields(body) {
    const amount = moneyValue(body?.amount);
    const remarks = optionalText(body?.remarks, 500);
    if (!validDate(body?.expense_date) || !amount || amount === '0.00' ||
        remarks === null) {
        return null;
    }
    return { date: body.expense_date, amount, remarks: remarks || null };
}

function productionExpenseFields(body) {
    const common = commonFields(body);
    const quantity = optionalText(body?.quantity_description, 100);
    if (!common || quantity === null || typeof body?.is_equipment !== 'boolean') {
        return null;
    }
    const shared = body.scope === 'shared';
    if (shared) {
        if (!SHARED_CATEGORIES.includes(body.category) ||
            body.product_id != null || body.material_id != null ||
            (body.category === 'extra' && !common.remarks) ||
            (body.is_equipment && body.category !== 'extra')) {
            return null;
        }
    } else if (body.scope !== 'product' || !validId(body.product_id) ||
        !validId(body.material_id) || body.category != null) {
        return null;
    }
    return {
        ...common,
        shared,
        category: shared ? body.category : null,
        productId: shared ? null : body.product_id,
        materialId: shared ? null : body.material_id,
        quantity: quantity || null,
        equipment: body.is_equipment
    };
}

function operatingExpenseFields(body) {
    const common = commonFields(body);
    if (!common || !OPERATING_CATEGORIES.includes(body.category)) {
        return null;
    }
    const salary = body.category === 'salary';
    if (salary ? !validId(body.employee_id) : body.employee_id != null) {
        return null;
    }
    return {
        ...common,
        category: body.category,
        employeeId: salary ? body.employee_id : null
    };
}

function employeeName(value) {
    const name = optionalText(value, 100);
    return name ? name.replace(/\s+/g, ' ') : null;
}

function historyFields(query) {
    const month = query.month;
    const page = pageNumber(query.page);
    if (!validMonth(month) || !page || month.slice(0, 4) === '9999') {
        return null;
    }
    return { month, page, offset: (page - 1) * 30 };
}

module.exports = {
    SHARED_CATEGORIES,
    OPERATING_CATEGORIES,
    productionExpenseFields,
    operatingExpenseFields,
    employeeName,
    historyFields
};
